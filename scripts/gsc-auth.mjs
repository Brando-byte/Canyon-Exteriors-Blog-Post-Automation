#!/usr/bin/env node
/**
 * One-time Google Search Console authorization.
 *
 *   npm run gsc-auth            authorize, then print the line to add to .env
 *   npm run gsc-auth -- --list  list the properties the saved token can read
 *
 * Runs a throwaway local HTTP server to catch the OAuth redirect, so there is
 * nothing to copy and paste out of a browser address bar. Zero dependencies.
 */

import { createServer } from "node:http";
import { createInterface } from "node:readline";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { loadDotEnv, REPO_ROOT } from "../mcp/wordpress/wp-client.mjs";
import { SearchConsoleClient, SCOPE } from "../mcp/search-console/gsc-client.mjs";

loadDotEnv();

const PORT = Number(process.env.GSC_AUTH_PORT || 8787);
const REDIRECT_URI = `http://localhost:${PORT}`;
const ENV_PATH = resolve(REPO_ROOT, ".env");

if (process.argv.includes("--list")) {
  await listProperties();
  process.exit(0);
}

const clientId = process.env.GSC_CLIENT_ID;
const clientSecret = process.env.GSC_CLIENT_SECRET;

if (!clientId || !clientSecret) {
  console.error(`
Google Search Console setup
${"-".repeat(60)}

GSC_CLIENT_ID and GSC_CLIENT_SECRET are not set. Get them once, free:

  1. Open  https://console.cloud.google.com/projectcreate
     Create a project. Any name. "canyon-seo" is fine.

  2. Open  https://console.cloud.google.com/apis/library/searchconsole.googleapis.com
     Make sure your new project is selected, then click ENABLE.

  3. Open  https://console.cloud.google.com/apis/credentials/consent
     User type: External. Fill in an app name and your own email.
     Add yourself under "Test users".
     Then click PUBLISH APP.

     Publishing matters. While the consent screen is in Testing mode Google
     expires refresh tokens after 7 days, and this breaks every week.
     Publishing an External app used only by you needs no verification review.

  4. Open  https://console.cloud.google.com/apis/credentials
     CREATE CREDENTIALS > OAuth client ID > Application type: Desktop app.
     Copy the client ID and client secret.

  5. Add both to .env:

       GSC_CLIENT_ID=...apps.googleusercontent.com
       GSC_CLIENT_SECRET=...

  6. Run this again:  npm run gsc-auth

The Search Console API is free. This is optional: the rest of the repo works
without it.
`);
  process.exit(1);
}

const state = randomBytes(16).toString("hex");
const authUrl =
  "https://accounts.google.com/o/oauth2/v2/auth?" +
  new URLSearchParams({
    client_id: clientId,
    redirect_uri: REDIRECT_URI,
    response_type: "code",
    scope: SCOPE,
    access_type: "offline",
    prompt: "consent", // force a refresh token even on re-authorization
    state,
  });

console.log(`
Open this URL in your browser and approve access:

${authUrl}

Google will warn that the app is not verified. That is expected for an app you
made for yourself. Click "Advanced", then "Go to ... (unsafe)".

Waiting for the redirect on ${REDIRECT_URI} ...
`);

const code = await waitForCode();
const tokens = await exchangeCode(code);

if (!tokens.refresh_token) {
  console.error(
    "\nGoogle did not return a refresh token. Revoke the app's access at " +
      "https://myaccount.google.com/permissions and run this again.\n",
  );
  process.exit(1);
}

console.log(`
Authorized.
${"-".repeat(60)}`);

const client = new SearchConsoleClient({ clientId, clientSecret, refreshToken: tokens.refresh_token });
const sites = await client.listSites().catch((error) => {
  console.error(`Could not list properties: ${error.message}`);
  return null;
});

let suggestedSite = process.env.GSC_SITE_URL || "";
if (sites) {
  const entries = sites.siteEntry || [];
  if (entries.length === 0) {
    console.log(`
This account has no Search Console properties. Verify canyonexteriors.com at
https://search.google.com/search-console using this same Google account, then
run \`npm run gsc-auth -- --list\`.`);
  } else {
    console.log("\nProperties this account can read:\n");
    for (const entry of entries) {
      console.log(`  ${entry.siteUrl}    (${entry.permissionLevel})`);
    }
    if (!suggestedSite) {
      const host = (process.env.WP_SITE_URL || "canyonexteriors.com").replace(/^https?:\/\//, "").replace(/\/$/, "");
      suggestedSite =
        entries.find((entry) => entry.siteUrl === `sc-domain:${host}`)?.siteUrl ||
        entries.find((entry) => entry.siteUrl.includes(host))?.siteUrl ||
        entries[0].siteUrl;
    }
  }
}

const lines = [
  `GSC_REFRESH_TOKEN=${tokens.refresh_token}`,
  ...(suggestedSite ? [`GSC_SITE_URL=${suggestedSite}`] : []),
];

console.log(`
${"-".repeat(60)}
Add these to .env:

${lines.join("\n")}
`);

if (existsSync(ENV_PATH)) {
  const current = readFileSync(ENV_PATH, "utf8");
  const alreadySet = /^GSC_REFRESH_TOKEN=.+/m.test(current);
  if (alreadySet) {
    console.log("A GSC_REFRESH_TOKEN is already in .env. Replace it by hand with the value above.\n");
  } else if (await confirm("Append them to .env now? [y/N] ")) {
    const prefix = current.endsWith("\n") ? "" : "\n";
    appendFileSync(ENV_PATH, `${prefix}\n# Google Search Console\n${lines.join("\n")}\n`, "utf8");
    console.log("\nWritten to .env. Verify with:  npm run gsc-auth -- --list\n");
  }
} else {
  console.log("No .env found. Create one from .env.example first, then add the lines above.\n");
}

process.exit(0);

// ---------------------------------------------------------------------------

function waitForCode() {
  return new Promise((resolvePromise, rejectPromise) => {
    const server = createServer((request, response) => {
      const url = new URL(request.url, REDIRECT_URI);
      const returnedCode = url.searchParams.get("code");
      const error = url.searchParams.get("error");
      const returnedState = url.searchParams.get("state");

      const reply = (message) => {
        response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        response.end(
          `<!doctype html><meta charset="utf-8"><title>Canyon Exteriors</title>` +
            `<body style="font:16px system-ui;padding:3rem;max-width:34rem;margin:auto">` +
            `<h1 style="color:#0A2448">${message}</h1>` +
            `<p style="color:#5C789E">You can close this tab and return to the terminal.</p>`,
        );
      };

      if (error) {
        reply("Authorization denied");
        server.close();
        rejectPromise(new Error(`Google returned: ${error}`));
        return;
      }
      if (returnedState !== state) {
        reply("State mismatch, request rejected");
        server.close();
        rejectPromise(new Error("OAuth state mismatch. Start over."));
        return;
      }
      if (!returnedCode) {
        response.writeHead(400).end("Missing code");
        return;
      }

      reply("Authorized");
      server.close();
      resolvePromise(returnedCode);
    });

    server.on("error", (error) => {
      rejectPromise(
        error.code === "EADDRINUSE"
          ? new Error(`Port ${PORT} is in use. Set GSC_AUTH_PORT to a free port and retry.`)
          : error,
      );
    });

    server.listen(PORT);
    setTimeout(() => {
      server.close();
      rejectPromise(new Error("Timed out after 5 minutes waiting for authorization."));
    }, 300000).unref();
  });
}

async function exchangeCode(authCode) {
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code: authCode,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: REDIRECT_URI,
      grant_type: "authorization_code",
    }),
  });
  const payload = await response.json();
  if (!response.ok) {
    throw new Error(`Token exchange failed: ${payload.error_description || payload.error}`);
  }
  return payload;
}

async function listProperties() {
  let client;
  try {
    client = new SearchConsoleClient();
  } catch (error) {
    console.error(`\n${error.message}\n`);
    process.exit(1);
  }

  const result = await client.listSites().catch((error) => {
    console.error(`\n${error.message}\n`);
    process.exit(1);
  });

  const entries = result?.siteEntry || [];
  console.log(`\nConfigured GSC_SITE_URL: ${client.siteUrl || "(not set)"}`);
  console.log(`\nProperties readable by this account (${entries.length}):\n`);
  for (const entry of entries) {
    const marker = entry.siteUrl === client.siteUrl ? " <- configured" : "";
    console.log(`  ${entry.siteUrl}    (${entry.permissionLevel})${marker}`);
  }
  if (client.siteUrl && !entries.some((entry) => entry.siteUrl === client.siteUrl)) {
    console.log(
      `\nWARNING: GSC_SITE_URL does not exactly match any property above. ` +
        `It must match character for character, including a trailing slash or an sc-domain: prefix.`,
    );
  }
  console.log("");
}

function confirm(question) {
  return new Promise((resolvePromise) => {
    const reader = createInterface({ input: process.stdin, output: process.stdout });
    reader.question(question, (answer) => {
      reader.close();
      resolvePromise(/^y(es)?$/i.test(answer.trim()));
    });
  });
}
