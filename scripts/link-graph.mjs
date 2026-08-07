#!/usr/bin/env node
/**
 * Internal link graph for canyonexteriors.com.
 *
 *   npm run links            report orphans, one-way links and dead links
 *   npm run links -- --json  machine-readable
 *
 * Internal linking is one of the few ranking levers a young site fully
 * controls. No budget, no backlinks, no authority: just whether the site is
 * wired together. Three problems are worth catching, and all three are
 * invisible without building the graph:
 *
 *   ORPHANS     a published post nothing links to. Crawlers reach it only via
 *               the sitemap, and no reader ever browses into it.
 *   ONE-WAY     A links to B, B never links back. The reciprocal link is
 *               usually free to add and is the cheapest relevance signal there is.
 *   DEAD        a link to a slug that no longer exists. Usually a slug rename.
 *
 * Runs entirely against the committed archive in content/, so it costs no API
 * calls and no tokens.
 *
 * The bidirectional-link and orphan-detection ideas are adapted from
 * claude-blog (MIT, AgriciDaniel), references/internal-linking.md.
 */

import { readFileSync, existsSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { REPO_ROOT } from "../mcp/wordpress/wp-client.mjs";

const INDEX_JSONL = resolve(REPO_ROOT, "content", "blog-index.jsonl");
const POSTS_DIR = resolve(REPO_ROOT, "content", "posts");

const argv = process.argv.slice(2);
const asJson = argv.includes("--json");

if (!existsSync(INDEX_JSONL)) {
  console.error(`No index at ${INDEX_JSONL}. Run \`npm run sync\` first.`);
  process.exit(1);
}

const entries = readFileSync(INDEX_JSONL, "utf8")
  .split("\n")
  .filter((line) => line.trim())
  .map((line) => {
    try {
      return JSON.parse(line);
    } catch {
      return null;
    }
  })
  .filter(Boolean);

if (entries.length === 0) {
  console.error("The index is empty. Run `npm run sync`.");
  process.exit(1);
}

/** Host of the site, taken from the indexed URLs rather than assumed. */
const siteHost = (() => {
  for (const entry of entries) {
    try {
      return new URL(entry.url).host;
    } catch {
      /* keep looking */
    }
  }
  return null;
})();

const bySlug = new Map(entries.map((entry) => [entry.slug, entry]));

/** Reduce a href to an on-site slug, or null when it is external. */
function toSlug(href) {
  if (!href || href.startsWith("#") || /^(mailto|tel):/i.test(href)) return null;

  let path;
  if (/^https?:\/\//i.test(href)) {
    let url;
    try {
      url = new URL(href);
    } catch {
      return null;
    }
    if (siteHost && url.host !== siteHost) return null;
    if (!siteHost) return null;
    path = url.pathname;
  } else if (href.startsWith("/")) {
    path = href;
  } else {
    return null;
  }

  const segments = path.split("/").filter(Boolean);
  if (segments.length === 0) return "";
  return segments[segments.length - 1];
}

// --- Build the graph ----------------------------------------------------------

const outbound = new Map(); // slug -> Set of slugs it links to
const inbound = new Map(); // slug -> Set of slugs linking to it
const dead = []; // { from, href, slug }
const external = new Map(); // slug -> count

for (const entry of entries) {
  outbound.set(entry.slug, new Set());
  inbound.set(entry.slug, new Set());
}

const archives = existsSync(POSTS_DIR)
  ? readdirSync(POSTS_DIR).filter((file) => file.endsWith(".md"))
  : [];

if (archives.length === 0) {
  console.error(
    "No archived post bodies in content/posts/. Run `npm run sync` without --no-archive so the link graph has something to read.",
  );
  process.exit(1);
}

for (const file of archives) {
  const body = readFileSync(resolve(POSTS_DIR, file), "utf8");

  // Front matter carries the authoritative slug, since a filename can be
  // sanitized differently.
  const slugMatch = body.match(/^slug:\s*(.+)$/m);
  const from = slugMatch ? slugMatch[1].trim() : file.replace(/^(post|page)-/, "").replace(/\.md$/, "");
  if (!outbound.has(from)) continue;

  const content = body.replace(/^---[\s\S]*?\n---\n/, "");
  let externalCount = 0;

  for (const match of content.matchAll(/(?<!!)\[[^\]]*\]\(([^)\s]+)[^)]*\)/g)) {
    const href = match[1];
    const slug = toSlug(href);

    if (slug === null) {
      if (/^https?:\/\//i.test(href)) externalCount += 1;
      continue;
    }
    if (slug === from || slug === "") continue;

    if (!bySlug.has(slug)) {
      dead.push({ from, href, slug });
      continue;
    }

    outbound.get(from).add(slug);
    inbound.get(slug).add(from);
  }

  external.set(from, externalCount);
}

// --- Analyse ------------------------------------------------------------------

const published = entries.filter((entry) => entry.status === "publish");

const orphans = published.filter((entry) => (inbound.get(entry.slug)?.size || 0) === 0);

const noOutbound = published.filter(
  (entry) => entry.type === "post" && (outbound.get(entry.slug)?.size || 0) === 0,
);

const oneWay = [];
for (const [from, targets] of outbound) {
  for (const to of targets) {
    if (!outbound.get(to)?.has(from)) {
      const fromEntry = bySlug.get(from);
      const toEntry = bySlug.get(to);
      if (fromEntry?.status === "publish" && toEntry?.status === "publish") {
        oneWay.push({ from, to, from_title: fromEntry.title, to_title: toEntry.title });
      }
    }
  }
}

const noExternal = published.filter(
  (entry) => entry.type === "post" && (external.get(entry.slug) || 0) === 0,
);

const ranked = published
  .map((entry) => ({
    slug: entry.slug,
    title: entry.title,
    inbound: inbound.get(entry.slug)?.size || 0,
    outbound: outbound.get(entry.slug)?.size || 0,
  }))
  .sort((a, b) => a.inbound - b.inbound);

if (asJson) {
  console.log(
    JSON.stringify(
      { site: siteHost, published: published.length, orphans, one_way: oneWay, dead, no_outbound: noOutbound.map((e) => e.slug), no_external: noExternal.map((e) => e.slug), graph: ranked },
      null,
      2,
    ),
  );
  process.exit(0);
}

console.log(`\nInternal link graph: ${siteHost || "unknown host"}`);
console.log(`${published.length} published items, ${archives.length} archived bodies\n`);
console.log("=".repeat(72));

console.log(`\nORPHANS: published content nothing links to  (${orphans.length})\n`);
if (orphans.length === 0) {
  console.log("  None. Everything published has at least one inbound internal link.\n");
} else {
  for (const entry of orphans) {
    console.log(`  ${entry.type.padEnd(4)} ${entry.slug}`);
    console.log(`       ${entry.title}`);
    console.log(`       ${entry.url}\n`);
  }
  console.log("  Fix by linking to these from a related post. Pick the closest topic.\n");
}

console.log("-".repeat(72));
console.log(`\nDEAD INTERNAL LINKS  (${dead.length})\n`);
if (dead.length === 0) {
  console.log("  None.\n");
} else {
  for (const link of dead) {
    console.log(`  ${link.from}`);
    console.log(`       links to "${link.href}" but no content has slug "${link.slug}"`);
    console.log(`       Usually a renamed slug. Fix the link or add a redirect.\n`);
  }
}

console.log("-".repeat(72));
console.log(`\nONE-WAY LINKS: reciprocal link is free relevance  (${oneWay.length})\n`);
if (oneWay.length === 0) {
  console.log("  None. Every internal link between published posts is reciprocated.\n");
} else {
  for (const link of oneWay.slice(0, 20)) {
    console.log(`  ${link.from}`);
    console.log(`    -> ${link.to}   (no link back)`);
  }
  if (oneWay.length > 20) console.log(`  ... and ${oneWay.length - 20} more`);
  console.log("\n  Add a link back only where it genuinely helps the reader. A reciprocal");
  console.log("  link that makes no sense in context is worse than none.\n");
}

console.log("-".repeat(72));
console.log(`\nPOSTS WITH NO OUTBOUND INTERNAL LINK  (${noOutbound.length})\n`);
if (noOutbound.length === 0) {
  console.log("  None. Every published post links somewhere on-site.\n");
} else {
  for (const entry of noOutbound) console.log(`  ${entry.slug}`);
  console.log("\n  The SOP requires at least one internal link per post.\n");
}

if (noExternal.length) {
  console.log("-".repeat(72));
  console.log(`\nPOSTS WITH NO EXTERNAL LINK  (${noExternal.length})\n`);
  for (const entry of noExternal) console.log(`  ${entry.slug}`);
  console.log("\n  The SOP asks for one external manufacturer link when citing product detail.");
  console.log("  Only a problem on posts that actually cite specs.\n");
}

console.log("=".repeat(72));
console.log("\nLeast-linked published content:\n");
for (const row of ranked.slice(0, 10)) {
  console.log(`  in:${String(row.inbound).padStart(2)}  out:${String(row.outbound).padStart(2)}  ${row.slug}`);
}
console.log("");
