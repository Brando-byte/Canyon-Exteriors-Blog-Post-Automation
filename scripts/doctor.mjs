#!/usr/bin/env node
/**
 * Connection diagnostics.
 *
 * Run `npm run doctor` on any new device. Every check that fails prints the
 * specific fix, so a broken setup never turns into a guessing game.
 */

import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { WordPressClient, loadDotEnv, REPO_ROOT } from "../mcp/wordpress/wp-client.mjs";

loadDotEnv();

const PASS = "[32mPASS[0m";
const FAIL = "[31mFAIL[0m";
const WARN = "[33mWARN[0m";

let failures = 0;
let warnings = 0;

function report(status, label, detail) {
  console.log(`${status}  ${label}`);
  if (detail) {
    for (const line of String(detail).split("\n")) console.log(`      ${line}`);
  }
  if (status === FAIL) failures += 1;
  if (status === WARN) warnings += 1;
}

console.log("\nCanyon Exteriors WordPress connection check\n" + "-".repeat(46));

// 1. Runtime
const [major, minor] = process.versions.node.split(".").map(Number);
if (major > 18 || (major === 18 && minor >= 17)) {
  report(PASS, `Node.js ${process.versions.node}`);
} else {
  report(FAIL, `Node.js ${process.versions.node} is too old`, "Requires Node 18.17+ for built-in fetch. Install a newer Node.");
}

// 2. Credentials present
const envPath = resolve(REPO_ROOT, ".env");
const missing = ["WP_SITE_URL", "WP_USERNAME", "WP_APP_PASSWORD"].filter((key) => !process.env[key]);

if (missing.length === 0) {
  report(PASS, "Credentials found", `Source: ${existsSync(envPath) ? ".env and/or process environment" : "process environment"}`);
} else {
  report(
    FAIL,
    `Missing credentials: ${missing.join(", ")}`,
    existsSync(envPath)
      ? "A .env exists but does not define these. Compare it against .env.example."
      : "No .env file found. Run:  cp .env.example .env   then fill it in.",
  );
  console.log("\nStopping. Fix credentials before rerunning.\n");
  process.exit(1);
}

let client;
try {
  client = new WordPressClient();
  report(PASS, `Target site: ${client.siteUrl}`, client.readOnly ? "WP_READONLY is ON. Writes are blocked." : null);
} catch (error) {
  report(FAIL, "Could not build client", error.message);
  process.exit(1);
}

// 3. Reachability, unauthenticated
try {
  const response = await fetch(`${client.siteUrl}/wp-json/`, { signal: AbortSignal.timeout(client.timeoutMs) });
  if (response.ok) {
    report(PASS, "REST API is reachable");
  } else {
    report(
      FAIL,
      `REST API returned HTTP ${response.status}`,
      "If 404: permalinks may be set to Plain, or REST is disabled. Set Settings > Permalinks to Post name.\n" +
        "If 403: a security plugin or a firewall is blocking /wp-json/.",
    );
  }
} catch (error) {
  report(
    FAIL,
    "Could not reach the site",
    `${error.message}\n` +
      "Check WP_SITE_URL, your internet connection, and any outbound network policy.\n" +
      "On claude.ai/code, the site's domain must be allowed by the environment's network policy.",
  );
}

// 4. Authentication
try {
  const { data } = await client.get("wp/v2/users/me", { context: "edit" });
  const roles = data.roles || [];
  report(PASS, `Authenticated as "${data.slug}" (${roles.join(", ") || "no roles reported"})`);

  const canEdit = roles.some((role) => ["administrator", "editor"].includes(role));
  if (!canEdit) {
    report(
      WARN,
      "Account may not have edit permission",
      "Publishing and editing others' content needs the Editor or Administrator role.",
    );
  }
} catch (error) {
  // "Bad password" and "the server ate the Authorization header" both surface
  // as a 401 and get debugged very differently, so separate them here.
  //
  // WordPress answers `rest_not_logged_in` only when it saw NO credentials at
  // all. Getting that back while sending a correct header means the header
  // never reached PHP.
  const code = error.code || error.body?.code;
  const headerStripped = code === "rest_not_logged_in";

  if (headerStripped) {
    report(
      FAIL,
      "Authorization header is being stripped before WordPress sees it",
      "The credentials were sent but WordPress reports no user was authenticated.\n" +
        "This is a server configuration issue, not a wrong password.\n" +
        "  Apache: add to .htaccess ->  SetEnvIf Authorization \"(.*)\" HTTP_AUTHORIZATION=$1\n" +
        "          or               ->  CGIPassAuth On\n" +
        "  Nginx + php-fpm: add    ->  fastcgi_param HTTP_AUTHORIZATION $http_authorization;\n" +
        "  On managed hosting, ask support to pass the Authorization header through to PHP.",
    );
  } else {
    report(
      FAIL,
      "Authentication rejected",
      `${error.message}\n` +
        "Most likely, in order:\n" +
        "  1. WP_USERNAME is the display name. It must be the login username from Users > Profile.\n" +
        "  2. WP_APP_PASSWORD is the account password. It must be an Application Password.\n" +
        "  3. The Application Password was revoked. Generate a new one.",
    );
  }
}

// 5. Capability probes
for (const [label, path] of [
  ["Read posts", "wp/v2/posts"],
  ["Read pages", "wp/v2/pages"],
  ["Read media", "wp/v2/media"],
  ["Read categories", "wp/v2/categories"],
]) {
  try {
    const { total } = await client.get(path, { per_page: 1, _fields: "id" });
    report(PASS, `${label} (${total ?? "?"} items)`);
  } catch (error) {
    report(FAIL, label, error.message);
  }
}

// 6. Write permission.
//
// Checked via the user's own capability map rather than an OPTIONS request.
// OPTIONS reports what the *route* supports, not what this *user* may do, so
// it returns POST for every authenticated caller including a Subscriber. That
// is false confidence, which is worse than no check.
try {
  const { data } = await client.get("wp/v2/users/me", { context: "edit" });
  const caps = { ...(data.capabilities || {}), ...(data.extra_capabilities || {}) };

  if (Object.keys(caps).length === 0) {
    report(WARN, "Could not read capability map", "The site may filter it. Check permissions manually.");
  } else {
    const required = [
      ["edit_posts", "create and edit drafts"],
      ["publish_posts", "publish and schedule"],
      ["edit_published_posts", "edit posts that are already live"],
      ["edit_pages", "edit site pages"],
      ["upload_files", "upload images to the media library"],
    ];
    const missing = required.filter(([cap]) => !caps[cap]);
    if (missing.length === 0) {
      report(PASS, "Write permissions confirmed", "edit, publish, schedule, edit pages, upload media");
    } else {
      report(
        FAIL,
        "Missing WordPress capabilities",
        missing.map(([cap, what]) => `${cap} -> cannot ${what}`).join("\n") +
          "\nGrant the Editor or Administrator role to this user.",
      );
    }
  }
} catch (error) {
  report(WARN, "Write permission check failed", error.message);
}

// 7. SEO plugin detection
try {
  const { data } = await client.get("");
  const namespaces = data?.namespaces || [];
  const seo = namespaces.includes("yoast/v1")
    ? "Yoast SEO"
    : namespaces.includes("rankmath/v1")
      ? "Rank Math"
      : namespaces.find((ns) => ns.startsWith("seopress"))
        ? "SEOPress"
        : null;
  if (seo) report(PASS, `SEO plugin detected: ${seo}`);
  else report(WARN, "No SEO plugin REST namespace detected", "Meta descriptions will fall back to the post excerpt.");
} catch {
  report(WARN, "Could not read REST namespaces");
}

// 8. Google Search Console (optional).
//
// Absence is not a failure. Only report a problem when it is half-configured,
// which is the state that actually confuses people.
{
  const gscVars = ["GSC_CLIENT_ID", "GSC_CLIENT_SECRET", "GSC_REFRESH_TOKEN"];
  const present = gscVars.filter((key) => process.env[key]);

  if (present.length === 0) {
    console.log("SKIP  Google Search Console not configured (optional)");
    console.log("      Run `npm run gsc-auth` to add real search-demand data to topic proposals.");
  } else if (present.length < gscVars.length) {
    report(
      WARN,
      "Google Search Console is partially configured",
      `Missing: ${gscVars.filter((key) => !process.env[key]).join(", ")}\nRun \`npm run gsc-auth\` to finish, or remove the GSC_ lines to disable it.`,
    );
  } else {
    try {
      const { SearchConsoleClient } = await import("../mcp/search-console/gsc-client.mjs");
      const gsc = new SearchConsoleClient();
      const sites = await gsc.listSites();
      const entries = sites?.siteEntry || [];
      const configured = gsc.siteUrl;
      const match = entries.find((entry) => entry.siteUrl === configured);

      if (!configured) {
        report(WARN, "Search Console connected but GSC_SITE_URL is not set", `Readable properties: ${entries.map((e) => e.siteUrl).join(", ") || "none"}`);
      } else if (match) {
        report(PASS, `Search Console connected (${configured}, ${match.permissionLevel})`);
      } else {
        report(
          WARN,
          "GSC_SITE_URL does not match any readable property",
          `Configured: ${configured}\nReadable:   ${entries.map((e) => e.siteUrl).join(", ") || "none"}\n` +
            "It must match character for character, including a trailing slash or an sc-domain: prefix.",
        );
      }
    } catch (error) {
      report(WARN, "Search Console check failed", `${error.message}`);
    }
  }
}

console.log("-".repeat(46));
if (failures > 0) {
  console.log(`\n${failures} check(s) failed, ${warnings} warning(s). Fix the failures above.\n`);
  process.exit(1);
}
console.log(`\nAll checks passed${warnings ? `, with ${warnings} warning(s)` : ""}. You are connected.\n`);
