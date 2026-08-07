#!/usr/bin/env node
/**
 * Check a proposed topic against everything already written.
 *
 * Deterministic and local, so it costs zero tokens and zero API calls. Run it
 * before drafting anything. It reports overlap; a human or Claude still makes
 * the judgment call about whether the overlap matters.
 *
 *   node scripts/check-duplicate.mjs "ascend composite siding lead times"
 *   node scripts/check-duplicate.mjs --json "soffit ventilation math"
 */

import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { REPO_ROOT } from "../mcp/wordpress/wp-client.mjs";

const INDEX_JSONL = resolve(REPO_ROOT, "content", "blog-index.jsonl");

// Words too common in this niche to signal topical overlap on their own.
const STOP_WORDS = new Set(
  `a an and are as at be but by for from how if in into is it its of on or that the to
   what when where which who why with your you our we us this these those does do can
   guide tips best top vs versus need know about more most all over out up
   canyon exteriors twin falls magic valley idaho southern`
    .split(/\s+/)
    .filter(Boolean),
);

function tokenize(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/[\s-]+/)
    .filter((word) => word.length > 2 && !STOP_WORDS.has(word))
    .map(stem);
}

/** Crude suffix stemmer. Enough to match "siding"/"sidings", "lead"/"leads". */
function stem(word) {
  for (const suffix of ["ing", "ers", "er", "ies", "es", "s"]) {
    if (word.length > suffix.length + 3 && word.endsWith(suffix)) {
      return word.slice(0, -suffix.length);
    }
  }
  return word;
}

function jaccard(a, b) {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const item of a) if (b.has(item)) shared += 1;
  return shared / (a.size + b.size - shared);
}

function trigrams(text) {
  const clean = String(text || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const set = new Set();
  for (let i = 0; i + 3 <= clean.length; i += 1) set.add(clean.slice(i, i + 3));
  return set;
}

const argv = process.argv.slice(2);
const asJson = argv.includes("--json");
const query = argv.filter((arg) => !arg.startsWith("--")).join(" ").trim();

if (!query) {
  console.error('Usage: node scripts/check-duplicate.mjs [--json] "proposed topic or title"');
  process.exit(2);
}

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

const queryTokens = new Set(tokenize(query));
const queryTrigrams = trigrams(query);

const scored = entries
  .map((entry) => {
    const titleTokens = new Set(tokenize(entry.title));
    const bodyTokens = new Set([
      ...tokenize(entry.title),
      ...tokenize(entry.summary),
      ...tokenize(entry.primary_keyword),
      ...tokenize((entry.tags || []).join(" ")),
    ]);

    // Title overlap is weighted heaviest: two posts with the same title-level
    // subject are competing for the same query no matter how the bodies differ.
    const titleScore = jaccard(queryTokens, titleTokens);
    const bodyScore = jaccard(queryTokens, bodyTokens);
    const stringScore = jaccard(queryTrigrams, trigrams(entry.title));
    const score = titleScore * 0.5 + bodyScore * 0.3 + stringScore * 0.2;

    const shared = [...queryTokens].filter((token) => bodyTokens.has(token));

    return { entry, score, shared };
  })
  .filter((row) => row.score > 0.04)
  .sort((a, b) => b.score - a.score)
  .slice(0, 6);

function verdict(score) {
  if (score >= 0.45) return "LIKELY DUPLICATE";
  if (score >= 0.25) return "STRONG OVERLAP";
  if (score >= 0.12) return "SOME OVERLAP";
  return "WEAK OVERLAP";
}

if (asJson) {
  console.log(
    JSON.stringify(
      {
        query,
        indexed_items: entries.length,
        matches: scored.map(({ entry, score, shared }) => ({
          title: entry.title,
          slug: entry.slug,
          status: entry.status,
          url: entry.url,
          date: entry.date,
          primary_keyword: entry.primary_keyword,
          summary: entry.summary,
          score: Number(score.toFixed(3)),
          verdict: verdict(score),
          shared_terms: shared,
        })),
      },
      null,
      2,
    ),
  );
  process.exit(0);
}

console.log(`\nProposed: "${query}"`);
console.log(`Checked against ${entries.length} indexed items.\n`);

if (scored.length === 0) {
  console.log("No meaningful overlap found. This topic looks new.\n");
  process.exit(0);
}

for (const { entry, score, shared } of scored) {
  console.log(`${verdict(score).padEnd(18)} ${score.toFixed(3)}  ${entry.title}`);
  console.log(`  ${entry.status} | ${String(entry.date).slice(0, 10)} | ${entry.url}`);
  if (entry.primary_keyword) console.log(`  keyword: ${entry.primary_keyword}`);
  if (shared.length) console.log(`  shared terms: ${shared.join(", ")}`);
  console.log(`  ${entry.summary}\n`);
}

const top = scored[0].score;
if (top >= 0.45) {
  console.log("Verdict: this is very close to existing content. Update that post instead of writing a new one.\n");
} else if (top >= 0.25) {
  console.log("Verdict: real overlap. Narrow the angle, or plan to internally link and differentiate clearly.\n");
} else {
  console.log("Verdict: related content exists but the angle looks distinct. Link to the closest match.\n");
}
