#!/usr/bin/env node
/**
 * Pull every post and page from WordPress and rebuild the local content ledger.
 *
 * WordPress is the source of truth for what exists. This repo holds the index,
 * which is what makes "have we already written about this?" answerable in one
 * file read instead of a dozen API calls.
 *
 * Outputs:
 *   content/blog-index.jsonl   machine-readable, one post per line
 *   content/blog-index.md      human-readable table
 *   content/posts/<slug>.md    archived body, for diffing and rollback
 *
 * Hand-written summaries are preserved across syncs. When a post's body changes,
 * its summary is flagged stale rather than silently thrown away.
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, unlinkSync } from "node:fs";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import { WordPressClient, loadDotEnv, REPO_ROOT } from "../mcp/wordpress/wp-client.mjs";
import { htmlToMarkdown, htmlToPlainText, countWords } from "../mcp/wordpress/markdown.mjs";

loadDotEnv();

const CONTENT_DIR = resolve(REPO_ROOT, "content");
const POSTS_DIR = resolve(CONTENT_DIR, "posts");
const INDEX_JSONL = resolve(CONTENT_DIR, "blog-index.jsonl");
const INDEX_MD = resolve(CONTENT_DIR, "blog-index.md");

const args = new Set(process.argv.slice(2));
const skipArchive = args.has("--no-archive");

function loadExistingIndex() {
  if (!existsSync(INDEX_JSONL)) return new Map();
  const entries = new Map();
  for (const line of readFileSync(INDEX_JSONL, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const entry = JSON.parse(trimmed);
      entries.set(`${entry.type}:${entry.id}`, entry);
    } catch {
      // A corrupt line should not destroy the whole ledger.
    }
  }
  return entries;
}

function hashContent(text) {
  return createHash("sha256").update(text).digest("hex").slice(0, 12);
}

function firstSentences(text, max = 220) {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  const lastStop = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
  return (lastStop > 80 ? cut.slice(0, lastStop + 1) : `${cut.trimEnd()}...`).trim();
}

const client = new WordPressClient();
const previous = loadExistingIndex();

console.log(`Syncing from ${client.siteUrl} ...`);

mkdirSync(POSTS_DIR, { recursive: true });

const fields = "id,slug,status,type,date,modified,link,title,excerpt,content,categories,tags,featured_media";
const [posts, pages, categories, tags] = await Promise.all([
  client.getAll("wp/v2/posts", { status: "publish,draft,future,pending,private", context: "edit", _fields: fields }),
  client.getAll("wp/v2/pages", { status: "publish,draft,future,pending,private", context: "edit", _fields: fields }),
  client.getAll("wp/v2/categories", { _fields: "id,name,slug" }).catch(() => []),
  client.getAll("wp/v2/tags", { _fields: "id,name,slug" }).catch(() => []),
]);

const categoryNames = new Map(categories.map((term) => [term.id, term.name]));
const tagNames = new Map(tags.map((term) => [term.id, term.name]));

const rendered = (field) => (typeof field === "string" ? field : (field?.rendered ?? field?.raw ?? ""));

const entries = [];
const seenSlugs = new Set();

for (const item of [...posts, ...pages]) {
  const html = rendered(item.content);
  const markdown = htmlToMarkdown(html);
  const plain = htmlToPlainText(html);
  const contentHash = hashContent(plain);
  const key = `${item.type}:${item.id}`;
  const prior = previous.get(key);

  const excerpt = htmlToPlainText(rendered(item.excerpt));
  const contentChanged = prior && prior.content_hash !== contentHash;

  // Keep a curated summary unless the body actually changed.
  let summary;
  let summaryStale = false;
  if (prior?.summary && prior.summary_source === "curated") {
    summary = prior.summary;
    summaryStale = Boolean(contentChanged);
  } else {
    summary = excerpt || firstSentences(plain);
  }

  const entry = {
    id: item.id,
    type: item.type,
    status: item.status,
    slug: item.slug,
    title: htmlToPlainText(rendered(item.title)),
    date: item.date,
    modified: item.modified,
    url: item.link,
    word_count: countWords(html),
    categories: (item.categories || []).map((id) => categoryNames.get(id)).filter(Boolean),
    tags: (item.tags || []).map((id) => tagNames.get(id)).filter(Boolean),
    summary,
    summary_source: prior?.summary_source === "curated" ? "curated" : "auto",
    content_hash: contentHash,
  };

  if (summaryStale) entry.summary_stale = true;
  if (prior?.primary_keyword) entry.primary_keyword = prior.primary_keyword;
  if (prior?.performance_note) entry.performance_note = prior.performance_note;

  entries.push(entry);

  if (!skipArchive) {
    const filename = `${item.type}-${item.slug || item.id}.md`;
    seenSlugs.add(filename);
    const frontMatter = [
      "---",
      `id: ${item.id}`,
      `type: ${item.type}`,
      `title: ${JSON.stringify(entry.title)}`,
      `slug: ${item.slug}`,
      `status: ${item.status}`,
      `date: ${item.date}`,
      `modified: ${item.modified}`,
      `url: ${item.link}`,
      "---",
      "",
    ].join("\n");
    writeFileSync(resolve(POSTS_DIR, filename), frontMatter + markdown + "\n", "utf8");
  }
}

entries.sort((a, b) => String(b.date).localeCompare(String(a.date)));

// Drop archives for content that no longer exists upstream.
if (!skipArchive) {
  for (const file of readdirSync(POSTS_DIR)) {
    if (file.endsWith(".md") && !seenSlugs.has(file)) {
      unlinkSync(resolve(POSTS_DIR, file));
      console.log(`  removed stale archive: ${file}`);
    }
  }
}

writeFileSync(INDEX_JSONL, entries.map((entry) => JSON.stringify(entry)).join("\n") + "\n", "utf8");

// Human-readable view.
const postEntries = entries.filter((entry) => entry.type === "post");
const pageEntries = entries.filter((entry) => entry.type === "page");

const renderRows = (rows) =>
  rows
    .map((entry) => {
      const date = String(entry.date || "").slice(0, 10);
      const keyword = entry.primary_keyword ? ` \`${entry.primary_keyword}\`` : "";
      const stale = entry.summary_stale ? " **(summary stale)**" : "";
      return `### ${entry.title}\n\n- **Status:** ${entry.status} | **Date:** ${date} | **Words:** ${entry.word_count} | **Slug:** \`${entry.slug}\`${keyword}\n- **URL:** ${entry.url}\n- **Summary:** ${entry.summary}${stale}\n`;
    })
    .join("\n");

const markdownIndex = `# Canyon Exteriors Content Index

<!-- GENERATED FILE. Rebuilt by \`npm run sync\`. Curated summaries and keywords
     live in content/blog-index.jsonl and are preserved across syncs. -->

Last synced: ${new Date().toISOString()}
Source: ${client.siteUrl}

**${postEntries.length} posts** (${postEntries.filter((e) => e.status === "publish").length} published, ${postEntries.filter((e) => e.status === "draft").length} draft, ${postEntries.filter((e) => e.status === "future").length} scheduled) and **${pageEntries.length} pages**.

Read this file before proposing any new blog topic. If a proposed angle overlaps
an entry below, either pick a different angle or plan to update the existing post
instead of writing a second one that competes with it.

---

## Posts

${postEntries.length ? renderRows(postEntries) : "_No posts yet._"}

---

## Pages

${pageEntries.length ? renderRows(pageEntries) : "_No pages yet._"}
`;

writeFileSync(INDEX_MD, markdownIndex, "utf8");

const staleCount = entries.filter((entry) => entry.summary_stale).length;

console.log(`\nSynced ${entries.length} items (${postEntries.length} posts, ${pageEntries.length} pages).`);
console.log(`  ${INDEX_JSONL.replace(REPO_ROOT + "/", "")}`);
console.log(`  ${INDEX_MD.replace(REPO_ROOT + "/", "")}`);
if (!skipArchive) console.log(`  content/posts/ (${seenSlugs.size} archived bodies)`);
if (staleCount) {
  console.log(`\n${staleCount} curated summary(ies) are stale because the post changed.`);
  console.log("Run /blog-index in Claude Code to refresh them.");
}
