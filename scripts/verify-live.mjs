#!/usr/bin/env node
/**
 * Verify what a published page actually renders.
 *
 *   npm run verify -- https://canyonexteriors.com/some-post/
 *   npm run verify -- some-post          (slug, resolved against WP_SITE_URL)
 *   npm run verify -- --json <url>
 *
 * Everything else in this repo checks what we *sent* to WordPress. This checks
 * what a visitor and a crawler actually receive, which is a different thing.
 *
 * The gap it exists to close: SEO plugin meta keys are not writable over REST,
 * so the documented workaround is to set the post excerpt and rely on Yoast or
 * Rank Math to fall back to it for the meta description. Nothing confirmed that
 * fallback ever happened. If the plugin is configured to use a template
 * instead, the excerpt is silently ignored and every post ships with a
 * generic description. That failure is invisible from the API side.
 *
 * Checks derived from claude-seo (MIT, agricidaniel), skills/seo-drift
 * comparison rules, reimplemented with no dependencies.
 */

import { loadDotEnv } from "../mcp/wordpress/wp-client.mjs";
import { htmlToPlainText, decodeEntities } from "../mcp/wordpress/markdown.mjs";

loadDotEnv();

const argv = process.argv.slice(2);
const asJson = argv.includes("--json");
const target = argv.find((arg) => !arg.startsWith("--"));

if (!target) {
  console.error("Usage: node scripts/verify-live.mjs [--json] <url or slug>");
  process.exit(2);
}

const base = (process.env.WP_SITE_URL || "").replace(/\/+$/, "");
const url = /^https?:\/\//i.test(target)
  ? target
  : base
    ? `${base}/${target.replace(/^\/+/, "").replace(/\/*$/, "")}/`
    : null;

if (!url) {
  console.error("Pass a full URL, or set WP_SITE_URL so a slug can be resolved.");
  process.exit(2);
}

let response;
let html;
try {
  response = await fetch(url, {
    redirect: "follow",
    headers: { "User-Agent": "canyon-verify/1.0" },
    signal: AbortSignal.timeout(Number(process.env.WP_TIMEOUT_MS || 30000)),
  });
  html = await response.text();
} catch (error) {
  console.error(`Could not fetch ${url}: ${error.message}`);
  process.exit(1);
}

const findings = [];
const pass = (label, detail) => findings.push({ level: "PASS", label, detail });
const warn = (label, detail) => findings.push({ level: "WARN", label, detail });
const fail = (label, detail) => findings.push({ level: "FAIL", label, detail });

const attr = (tag, name) => {
  const match = tag.match(new RegExp(`${name}\\s*=\\s*["']([^"']*)["']`, "i"));
  return match ? decodeEntities(match[1]) : null;
};

const metaTag = (nameOrProperty) => {
  const pattern = new RegExp(
    `<meta[^>]*(?:name|property)\\s*=\\s*["']${nameOrProperty}["'][^>]*>`,
    "i",
  );
  const found = html.match(pattern);
  return found ? attr(found[0], "content") : null;
};

// --- Reachability -------------------------------------------------------------

if (response.status !== 200) {
  fail("HTTP status", `${response.status} from ${response.url}`);
} else if (response.url.replace(/\/+$/, "") !== url.replace(/\/+$/, "")) {
  warn("Redirected", `${url} -> ${response.url}`);
} else {
  pass("HTTP status", "200");
}

// --- Title -------------------------------------------------------------------

const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
const title = titleMatch ? htmlToPlainText(titleMatch[1]) : null;

if (!title) {
  fail("Title tag", "Missing entirely.");
} else if (title.length > 65) {
  warn("Title tag", `${title.length} chars, truncates in results around 60: "${title}"`);
} else {
  pass("Title tag", `${title.length} chars: "${title}"`);
}

// --- Meta description ---------------------------------------------------------
//
// The check this script mainly exists for.

const description = metaTag("description");

if (!description) {
  fail(
    "Meta description",
    "No <meta name=\"description\"> on the page. The excerpt did not become a meta description, so the SEO plugin is either inactive or configured not to fall back to the excerpt. See docs/SEO.md.",
  );
} else if (description.length > 160) {
  warn("Meta description", `${description.length} chars, truncates around 155: "${description.slice(0, 80)}..."`);
} else if (description.length < 50) {
  warn("Meta description", `Only ${description.length} chars, likely auto-generated: "${description}"`);
} else {
  pass("Meta description", `${description.length} chars: "${description.slice(0, 80)}${description.length > 80 ? "..." : ""}"`);
}

// --- Headings -----------------------------------------------------------------

const h1s = [...html.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/gi)].map((match) => htmlToPlainText(match[1]));

if (h1s.length === 0) {
  fail("H1", "No H1 on the page.");
} else if (h1s.length > 1) {
  fail("H1", `${h1s.length} H1 elements: ${h1s.map((h) => `"${h}"`).join(", ")}. There should be exactly one.`);
} else {
  pass("H1", `"${h1s[0]}"`);

  // Google rewrites the title tag when it diverges from the H1.
  if (title) {
    const normalize = (text) => text.toLowerCase().replace(/[^a-z0-9 ]/g, "").split(/\s+/).filter(Boolean);
    const h1Words = new Set(normalize(h1s[0]));
    const titleWords = normalize(title);
    const shared = titleWords.filter((word) => h1Words.has(word)).length;
    const overlap = titleWords.length ? shared / titleWords.length : 0;
    if (overlap < 0.4) {
      warn(
        "Title and H1 alignment",
        `Only ${Math.round(overlap * 100)}% word overlap. Google tends to rewrite the title tag when it diverges from the H1.`,
      );
    } else {
      pass("Title and H1 alignment", `${Math.round(overlap * 100)}% word overlap`);
    }
  }
}

// --- Canonical and indexability -----------------------------------------------

const canonicalMatch = html.match(/<link[^>]*rel\s*=\s*["']canonical["'][^>]*>/i);
const canonical = canonicalMatch ? attr(canonicalMatch[0], "href") : null;

if (!canonical) {
  warn("Canonical", "No canonical link. Usually the SEO plugin adds one.");
} else if (canonical.replace(/\/+$/, "") !== response.url.replace(/\/+$/, "")) {
  warn("Canonical", `Points elsewhere: ${canonical}`);
} else {
  pass("Canonical", canonical);
}

const robots = metaTag("robots");
if (robots && /noindex/i.test(robots)) {
  fail("Indexability", `meta robots is "${robots}". This page will not be indexed.`);
} else {
  pass("Indexability", robots ? `meta robots: ${robots}` : "No noindex");
}

// --- Images -------------------------------------------------------------------

const imgTags = [...html.matchAll(/<img[^>]*>/gi)].map((match) => match[0]);
const contentImages = imgTags.filter((tag) => {
  const src = attr(tag, "src") || "";
  return !/logo|icon|avatar|spacer|pixel|emoji/i.test(src);
});
const missingAlt = contentImages.filter((tag) => {
  const alt = attr(tag, "alt");
  return alt === null || alt.trim() === "";
});

if (contentImages.length === 0) {
  warn("Images", "No content images found.");
} else if (missingAlt.length) {
  fail("Image alt text", `${missingAlt.length} of ${contentImages.length} content images have no alt text.`);
} else {
  pass("Image alt text", `All ${contentImages.length} content images have alt text`);
}

// Lazy-loading the LCP image is a direct Core Web Vitals regression.
const firstImage = contentImages[0];
if (firstImage && /loading\s*=\s*["']lazy["']/i.test(firstImage)) {
  warn(
    "Lead image loading",
    'The first content image is loading="lazy". If it is the LCP element this measurably hurts load time. Eager-load the lead image only.',
  );
}

// --- Structured data ----------------------------------------------------------

const jsonLdBlocks = [...html.matchAll(/<script[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
const types = new Set();
let invalidJsonLd = 0;

for (const block of jsonLdBlocks) {
  try {
    const parsed = JSON.parse(block[1].trim());
    const collect = (node) => {
      if (!node || typeof node !== "object") return;
      if (Array.isArray(node)) return node.forEach(collect);
      if (node["@type"]) {
        for (const type of [].concat(node["@type"])) types.add(type);
      }
      if (node["@graph"]) collect(node["@graph"]);
    };
    collect(parsed);
  } catch {
    invalidJsonLd += 1;
  }
}

if (invalidJsonLd) {
  fail("Structured data", `${invalidJsonLd} JSON-LD block(s) failed to parse. Invalid schema is ignored entirely by Google.`);
} else if (types.size === 0) {
  warn("Structured data", "No JSON-LD found. An SEO plugin normally emits Article and BreadcrumbList.");
} else {
  pass("Structured data", [...types].join(", "));
  if (types.has("FAQPage")) {
    warn(
      "FAQPage schema",
      "Present, but Google removed FAQ rich results entirely in May 2026. It produces nothing now. Harmless, just not worth maintaining. See docs/SEO.md.",
    );
  }
}

// --- Open Graph ---------------------------------------------------------------

const ogTitle = metaTag("og:title");
const ogImage = metaTag("og:image");
if (!ogTitle || !ogImage) {
  warn(
    "Open Graph",
    `Missing ${[!ogTitle && "og:title", !ogImage && "og:image"].filter(Boolean).join(" and ")}. Affects how the link looks when shared.`,
  );
} else {
  pass("Open Graph", "og:title and og:image present");
}

// --- Report -------------------------------------------------------------------

const counts = {
  pass: findings.filter((f) => f.level === "PASS").length,
  warn: findings.filter((f) => f.level === "WARN").length,
  fail: findings.filter((f) => f.level === "FAIL").length,
};

if (asJson) {
  console.log(JSON.stringify({ url: response.url, status: response.status, counts, findings }, null, 2));
  process.exit(counts.fail > 0 ? 1 : 0);
}

console.log(`\nLive page check: ${response.url}\n`);
console.log("=".repeat(72));
for (const finding of findings) {
  console.log(`\n${finding.level.padEnd(4)}  ${finding.label}`);
  console.log(`      ${finding.detail}`);
}
console.log(`\n${"=".repeat(72)}`);
console.log(`\n${counts.pass} passed, ${counts.warn} warning(s), ${counts.fail} failure(s).\n`);

process.exit(counts.fail > 0 ? 1 : 0);
