/**
 * Minimal WordPress REST API client.
 *
 * Zero dependencies on purpose. This talks to core WordPress endpoints that have
 * been stable since WP 5.6 (Application Passwords), so it should keep working
 * without maintenance for years.
 */

import { readFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { basename } from "node:path";

const HERE = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(HERE, "..", "..");

/**
 * Load KEY=VALUE pairs from a .env file at the repo root.
 *
 * Real environment variables always win, so a device that injects secrets
 * properly (CI, a web session's environment config, 1Password's `op run`)
 * never needs a .env file on disk at all.
 */
export function loadDotEnv(root = REPO_ROOT) {
  const path = resolve(root, ".env");
  if (!existsSync(path)) return;
  for (const rawLine of readFileSync(path, "utf8").split("\n")) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = value;
  }
}

export class WordPressError extends Error {
  constructor(message, { status, code, endpoint, body } = {}) {
    super(message);
    this.name = "WordPressError";
    this.status = status;
    this.code = code;
    this.endpoint = endpoint;
    this.body = body;
  }
}

export class WordPressClient {
  constructor(config = {}) {
    const siteUrl = config.siteUrl || process.env.WP_SITE_URL;
    const username = config.username || process.env.WP_USERNAME;
    const appPassword = config.appPassword || process.env.WP_APP_PASSWORD;

    if (!siteUrl) throw new WordPressError("WP_SITE_URL is not set. See .env.example.");
    if (!username) throw new WordPressError("WP_USERNAME is not set. See .env.example.");
    if (!appPassword) {
      throw new WordPressError("WP_APP_PASSWORD is not set. See .env.example.");
    }

    this.siteUrl = siteUrl.replace(/\/+$/, "");
    this.username = username;
    // WordPress shows application passwords with spaces for readability. The
    // spaces are cosmetic and must be stripped before use.
    this.appPassword = appPassword.replace(/\s+/g, "");
    this.readOnly = /^(1|true|yes)$/i.test(process.env.WP_READONLY || "");
    this.timeoutMs = Number(process.env.WP_TIMEOUT_MS || 30000);
  }

  get authHeader() {
    const raw = `${this.username}:${this.appPassword}`;
    return `Basic ${Buffer.from(raw, "utf8").toString("base64")}`;
  }

  endpoint(path, query = {}) {
    const base = path.startsWith("http")
      ? path
      : `${this.siteUrl}/wp-json/${path.replace(/^\/+/, "")}`;
    const url = new URL(base);
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined || value === null || value === "") continue;
      url.searchParams.set(key, Array.isArray(value) ? value.join(",") : String(value));
    }
    return url.toString();
  }

  assertWritable(method) {
    if (this.readOnly && method !== "GET") {
      throw new WordPressError(
        `Refusing ${method}: WP_READONLY is enabled. Unset WP_READONLY to allow writes.`,
      );
    }
  }

  async request(method, path, { query, body, headers = {}, raw = false } = {}) {
    this.assertWritable(method);
    const url = this.endpoint(path, query);

    const init = {
      method,
      headers: { Authorization: this.authHeader, Accept: "application/json", ...headers },
      signal: AbortSignal.timeout(this.timeoutMs),
    };

    if (body !== undefined) {
      if (raw) {
        init.body = body;
      } else {
        init.headers["Content-Type"] = "application/json";
        init.body = JSON.stringify(body);
      }
    }

    let response;
    try {
      response = await fetch(url, init);
    } catch (error) {
      const hint =
        error?.name === "TimeoutError"
          ? `Timed out after ${this.timeoutMs}ms.`
          : "Could not reach the site. Check WP_SITE_URL, DNS and any network egress policy.";
      throw new WordPressError(`${hint} (${method} ${url}): ${error.message}`, {
        endpoint: url,
      });
    }

    const text = await response.text();
    let payload = null;
    if (text) {
      try {
        payload = JSON.parse(text);
      } catch {
        payload = text;
      }
    }

    if (!response.ok) {
      const code = payload?.code;
      throw new WordPressError(explainFailure(response.status, code, payload, url), {
        status: response.status,
        code,
        endpoint: url,
        body: payload,
      });
    }

    return {
      data: payload,
      total: numberOrNull(response.headers.get("x-wp-total")),
      totalPages: numberOrNull(response.headers.get("x-wp-totalpages")),
    };
  }

  get(path, query) {
    return this.request("GET", path, { query });
  }

  post(path, body, query) {
    return this.request("POST", path, { body, query });
  }

  del(path, query) {
    return this.request("DELETE", path, { query });
  }

  /** Walk a paginated collection endpoint and return every item. */
  async getAll(path, query = {}, { max = 2000 } = {}) {
    const perPage = Math.min(Number(query.per_page) || 100, 100);
    const items = [];
    let page = 1;
    for (;;) {
      const { data, totalPages } = await this.get(path, { ...query, per_page: perPage, page });
      if (!Array.isArray(data) || data.length === 0) break;
      items.push(...data);
      if (items.length >= max) break;
      if (totalPages !== null && page >= totalPages) break;
      if (data.length < perPage) break;
      page += 1;
    }
    return items.slice(0, max);
  }

  /** Upload a file to the media library. `data` must be a Buffer or Uint8Array. */
  async uploadMedia(filename, data, { mimeType, title, altText, caption } = {}) {
    const { data: media } = await this.request("POST", "wp/v2/media", {
      body: Buffer.from(data),
      raw: true,
      headers: {
        "Content-Type": mimeType || guessMimeType(filename),
        "Content-Disposition": `attachment; filename="${basename(filename).replace(/"/g, "")}"`,
      },
    });

    const patch = {};
    if (title) patch.title = title;
    if (altText) patch.alt_text = altText;
    if (caption) patch.caption = caption;
    if (Object.keys(patch).length === 0) return media;

    const { data: updated } = await this.post(`wp/v2/media/${media.id}`, patch);
    return updated;
  }
}

/**
 * Read a WordPress "rendered field" (title, content, excerpt).
 *
 * With `context=edit` the API returns BOTH `raw` and `rendered`:
 *
 *   raw       what is stored in the database. Includes Gutenberg block
 *             comments (`<!-- wp:paragraph -->`) and unexpanded shortcodes.
 *   rendered  the processed front-end output. Block comments stripped,
 *             shortcodes expanded, filters applied.
 *
 * Anything that will be written back MUST round-trip `raw`. Saving `rendered`
 * back into post_content destroys the block structure, collapsing the post
 * into a single Classic block, and freezes expanded shortcode output into the
 * stored content. On a live page that is unrecoverable except via revisions.
 *
 * `raw` is legitimately empty for an auto-generated excerpt, so fall back to
 * `rendered` when it has no content.
 */
export function fieldSource(field) {
  if (field == null) return "";
  if (typeof field === "string") return field;
  if (typeof field.raw === "string" && field.raw.trim() !== "") return field.raw;
  if (typeof field.rendered === "string") return field.rendered;
  return typeof field.raw === "string" ? field.raw : "";
}

function numberOrNull(value) {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * WordPress error responses are terse and the common failures all have the same
 * few root causes. Translate them into something actionable.
 */
function explainFailure(status, code, payload, url) {
  const detail = payload?.message || (typeof payload === "string" ? payload.slice(0, 300) : "");

  if (status === 401 && code === "rest_not_logged_in") {
    return (
      `401 rest_not_logged_in from ${url}. Credentials were sent but WordPress saw no ` +
      `authenticated user, which means the server stripped the Authorization header before ` +
      `PHP received it. This is a server config issue, not a wrong password. Apache: add ` +
      `\`CGIPassAuth On\` or \`SetEnvIf Authorization "(.*)" HTTP_AUTHORIZATION=$1\` to .htaccess. ` +
      `Nginx + php-fpm: add \`fastcgi_param HTTP_AUTHORIZATION $http_authorization;\`. ` +
      `Run \`npm run doctor\` for the full diagnosis. Detail: ${detail}`
    );
  }
  if (status === 401) {
    return (
      `401 Unauthorized from ${url}. The username or application password was rejected. ` +
      `Use your WordPress login name (not the display name) and an Application Password ` +
      `from Users > Profile > Application Passwords, not your account password. ` +
      `Detail: ${detail}`
    );
  }
  if (status === 429 || status === 503) {
    return (
      `HTTP ${status} from ${url}. The host is rate limiting or throttling, which is a ` +
      `hosting/WAF behaviour rather than anything in WordPress. Slow down: avoid \`all: true\` ` +
      `listings, lower per_page, and space out bulk operations. Detail: ${detail}`
    );
  }
  if (status === 403 && code === "rest_cannot_edit") {
    return `403 rest_cannot_edit from ${url}. The account authenticated but lacks permission to edit this item. It needs the Editor or Administrator role. Detail: ${detail}`;
  }
  if (status === 403) {
    return (
      `403 Forbidden from ${url}. Common causes: a security plugin (Wordfence, iThemes) ` +
      `blocking the REST API, the server stripping the Authorization header, or an ` +
      `outbound network policy blocking the host. Detail: ${detail}`
    );
  }
  if (status === 404 && code === "rest_no_route") {
    return `404 rest_no_route from ${url}. That endpoint does not exist on this site. If it is an SEO or custom field route, the relevant plugin may be inactive. Detail: ${detail}`;
  }
  if (status === 404) {
    return `404 from ${url}. The item does not exist, or permalinks/REST are disabled. Detail: ${detail}`;
  }
  if (status === 400 && code === "rest_invalid_param") {
    const params = payload?.data?.params;
    return `400 rest_invalid_param from ${url}. Invalid: ${JSON.stringify(params || detail)}`;
  }
  return `HTTP ${status}${code ? ` (${code})` : ""} from ${url}. ${detail}`;
}

const MIME_TYPES = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  svg: "image/svg+xml",
  pdf: "application/pdf",
  mp4: "video/mp4",
};

export function guessMimeType(filename) {
  const ext = filename.split(".").pop()?.toLowerCase() || "";
  return MIME_TYPES[ext] || "application/octet-stream";
}
