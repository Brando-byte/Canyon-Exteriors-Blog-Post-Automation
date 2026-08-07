# Canyon Exteriors — Blog Post Automation

Manage [canyonexteriors.com](https://canyonexteriors.com) from the Claude Code
terminal. Draft, edit, schedule and publish blog posts. Edit site pages. Keep a
running index of everything ever published so the same post never gets written
twice.

Works identically on every device, because the connector, the instructions and
the content ledger all live in this repo instead of in one machine's config.

---

## Quick start

```bash
git clone https://github.com/Brando-byte/Canyon-Exteriors-Blog-Post-Automation.git
cd Canyon-Exteriors-Blog-Post-Automation
cp .env.example .env        # fill in WP_USERNAME and WP_APP_PASSWORD
npm run doctor              # verify the connection
claude                      # approve the project MCP server when prompted
```

Then, inside Claude Code:

```
/wp-sync          pull the site into the local ledger
/blog-ideas       propose topics that do not repeat anything
/blog-new <topic> draft one, following the Blog Copy SOP
```

**New here? Follow [docs/GETTING-STARTED.md](docs/GETTING-STARTED.md).** It is a
tickable checklist that takes about 20 minutes, with the fix for each step's
likely failure right underneath it.

Getting the WordPress Application Password is the only part that needs the
WordPress admin, and it takes about a minute. It is core WordPress, not a plugin.

---

## What is here

```
.mcp.json          Portable MCP config. Committed, so every clone gets it.
mcp/wordpress/     The WordPress MCP server. Zero dependencies.
.claude/
  commands/        Slash commands: /blog-new, /blog-publish, /page-edit, ...
  agents/          Subagents, each pinned to an appropriate model
  hooks/           PreToolUse guard enforcing the never-publish-unasked rule
  settings.json    Permission rules. Writes prompt, reads do not.
context/           Brand voice, Blog Copy SOP and fact bank, compiled from Notion
content/
  blog-index.jsonl The running ledger: title, summary, keyword, per post
  blog-index.md    Human-readable view of the same
  posts/           Archived post bodies, for diffing and rollback
  ideas.md         Topic backlog
  fact-bank-intake.md  Unconfirmed facts awaiting Branden's yes/no
mcp/search-console/  Optional read-only Google Search Console server
data/              confirmed Google update ledger, for reading GSC drift
scripts/           doctor, sync, dupe, prose, links, verify, GSC auth, tests
docs/              GETTING-STARTED, SETUP, PORTABILITY, WORKFLOW, SEO, SEARCH-CONSOLE
```

---

## The three problems this solves

### 1. The connector died with the old computer

Claude Code stores MCP servers in `~/.claude.json` by default, which is
machine-local and invisible to git. This repo uses a **project-scoped
`.mcp.json`**, committed alongside the server it points at. Clone the repo, add
one secrets file, and any device behaves identically.

Secrets never enter git. The server reads real environment variables first and
falls back to a gitignored `.env`, so the same committed code works from a
laptop, a web session or CI without modification.

Details: **[docs/PORTABILITY.md](docs/PORTABILITY.md)**.

### 2. Ideas were getting repeated

`npm run sync` pulls every post from WordPress into `content/blog-index.jsonl`:
title, one-line summary, primary keyword, status, word count. `npm run dupe --
"topic"` scores a proposed topic against all of it using local text similarity.

Zero tokens, zero API calls, and it runs automatically inside `/blog-ideas` and
`/blog-new`. Curated summaries and keywords survive every re-sync.

```bash
$ npm run dupe -- "ascend composite siding lead times"

STRONG OVERLAP     0.377  Ascend Composite Cladding in Twin Falls
  publish | 2026-05-14 | https://canyonexteriors.com/ascend-composite-cladding-twin-falls/
  keyword: ascend composite cladding twin falls
  shared terms: composite, siding
```

A domain synonym table collapses the terms that matter here, so "cladding"
matches "siding" and "venting" matches "ventilation". Token matching alone would
score those as unrelated and let a near-duplicate through.

### 3. Context was expensive to load

Your brand voice guide, Blog Copy SOP and fact bank live in Notion, which is the
right place for a human to edit them. Fetching all three through the Notion API
on every session is slow and costs thousands of tokens.

`context/` holds compiled markdown snapshots, tiered so only what a task needs
gets read. `/context-refresh` re-pulls them from Notion and shows a diff, calling
out any changed number, spec or rule.

---

## Capabilities

| | |
| --- | --- |
| **Posts** | create, read, update, draft, schedule, publish, trash, restore from revision |
| **Pages** | read and edit any page, with a diff and rollback path |
| **Media** | upload from a local file or a URL, with required alt text |
| **Taxonomy** | list categories and tags, resolve names to IDs, create missing ones |
| **Content** | written in markdown, converted to native Gutenberg blocks |
| **History** | list and restore revisions |
| **Anything else** | `wp_rest_request` reaches any REST endpoint with no dedicated tool |
| **Search data** | Optional Search Console tools: striking-distance queries, low-CTR pages, period comparison |

---

## Safety

- New content is created as `draft`. Publishing is always a separate, explicit step.
- A **PreToolUse hook** enforces that at the harness level rather than trusting
  the model to remember: draft creates pass silently, anything that publishes,
  schedules or trashes stops for confirmation, and permanent deletion is denied
  outright.
- Writes return warnings for a stray `<h1>`, missing alt text, an em dash, an
  over-long title, or SEO meta keys that would silently fail to save.
- Write tools prompt for permission. Read tools do not.
- `/page-edit` shows a diff of a live page before changing it.
- `WP_READONLY=1` blocks every write, for safe exploration.
- The Application Password grants REST access only, and is revocable on its own
  without changing your WordPress login.
- `.env` is gitignored and reads of it are denied in `.claude/settings.json`.

---

## Development

```bash
npm test          # 125 offline tests. No network, no credentials.
npm run doctor    # live connection diagnostics
```

Four checks are deterministic scripts rather than model judgment, because they
catch what reading past a draft never will:

```bash
npm run dupe -- "topic"     # is this already written?
npm run prose -- draft.md   # AI tells, and the prose rhythm behind them
npm run links               # orphans, one-way links, dead internal links
npm run verify -- <url>     # what the published page actually renders
```

`npm run prose` is the one that matters most. It separates **first order** (the
banned phrase list) from **second order** (repeated openers, metronomic sentence
length, hedge stacking, uniform lists). A draft can pass every phrase check and
still read generated, because a vocabulary swap does not change the shape of the
prose. That is the exact failure the SOP names in the old posts.

Ideas borrowed from two open-source projects are credited in
**[ATTRIBUTION.md](ATTRIBUTION.md)**.

Requires Node 18.17+. No dependencies to install.

SEO and AI-search decisions, including several things that were standard advice
in 2023 and are now dead, are documented in **[docs/SEO.md](docs/SEO.md)**.
