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
  report(
    FAIL,
    "Authentication failed",
    `${error.message}\n` +
      "Most common causes:\n" +
      "  1. WP_USERNAME is the display name. It must be the login username.\n" +
      "  2. WP_APP_PASSWORD is the account password. It must be an Application Password.\n" +
      "  3. The server strips the Authorization header. On Apache add to .htaccess:\n" +
      "       SetEnvIf Authorization \"(.*)\" HTTP_AUTHORIZATION=$1",
  );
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

// 6. Write permission, without actually creating anything.
// The OPTIONS verb reports which methods the current user is allowed to use.
try {
  const response = await fetch(client.endpoint("wp/v2/posts"), {
    method: "OPTIONS",
    headers: { Authorization: client.authHeader },
    signal: AbortSignal.timeout(client.timeoutMs),
  });
  const body = await response.json().catch(() => ({}));
  const methods = body?.methods || [];
  if (methods.includes("POST")) {
    report(PASS, "Write permission confirmed (POST allowed on /wp/v2/posts)");
  } else {
    report(WARN, "Could not confirm write permission", `Allowed methods: ${methods.join(", ") || "unknown"}`);
  }
} catch (error) {
  report(WARN, "Write permission probe failed", error.message);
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

console.log("-".repeat(46));
if (failures > 0) {
  console.log(`\n${failures} check(s) failed, ${warnings} warning(s). Fix the failures above.\n`);
  process.exit(1);
}
console.log(`\nAll checks passed${warnings ? `, with ${warnings} warning(s)` : ""}. You are connected.\n`);
