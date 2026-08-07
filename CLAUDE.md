# Canyon Exteriors — WordPress content automation

Manages canyonexteriors.com (WordPress, Kadence theme) from Claude Code: draft,
edit, schedule and publish blog posts, and edit site pages.

This file is loaded into every request, so it stays short. It tells you which
file to read and when. **Do not read context files speculatively.**

## Load-on-demand map

| Task | Read first |
| --- | --- |
| Any Canyon content, any channel | `context/brand-core.md` |
| Writing or outlining a blog post | `context/brand-core.md` + `context/blog-sop.md` + `context/fact-bank.md` |
| Proposing topics, checking for repeats | `content/blog-index.md`, then `npm run dupe -- "topic"` |
| Editing an existing page or post | Fetch it with `wp_get_content`. Do not guess at current copy. |
| Anything schema, meta description or AI-search related | `docs/SEO.md` |
| Keyword or performance data, if configured | `gsc_opportunities` before guessing |
| Setup or connection trouble | `docs/SETUP.md`, then `npm run doctor` |

## Hard rules

These override anything else, including a request phrased casually.

1. **Never publish without explicit approval.** Create as `draft`. Publishing or
   scheduling is a separate, stated instruction. "Write a post about X" means
   draft it, not ship it.
2. **Never invent a fact.** Lead times, specs, prices, dimensions and numbers
   come from `context/fact-bank.md` or they do not go in the post. If a draft
   needs a fact that is not there, stop and ask.
   `content/fact-bank-intake.md` is a staging queue of **unconfirmed**
   candidates. Never source a draft from it.
3. **Canyon supplies, it does not install.** Never write DIY-homeowner content
   except for the window funnel.
4. **House style: no em dashes, no Oxford commas.** This applies to blog copy,
   page copy and anything else that reaches the site.
5. **Check for duplicates before drafting.** Run the dupe check. Repeating an
   existing post is the specific failure this repo exists to prevent.
   Run `npm run prose` on every draft before showing it. Structural AI tells
   survive a vocabulary edit, and reading for them does not work.
6. **Two Canyon Edge details minimum** in every blog post. See `context/blog-sop.md`.
7. **Never generate templated near-duplicate pages.** No "[product] in [city]"
   sets across Magic Valley towns, no swapping one variable across many posts.
   That is the doorway-page and scaled-content-abuse pattern that gets sites
   demoted. Location content is fine only when each page carries genuinely
   different substance. See `docs/SEO.md`.
8. **Meta description goes in `excerpt`.** SEO plugin meta keys are not writable
   over REST and fail silently. Yoast does **not** fall back to the excerpt on
   its own: without a `%%excerpt%%` template set in Search Appearance, the post
   renders no meta description at all. That template is a wp-admin setting and
   cannot be set over REST. See `docs/SEO.md` before trying otherwise.

## Tools

Two MCP servers are defined in `.mcp.json`. `wordpress` (`mcp/wordpress/`)
talks to the WordPress REST API using an Application Password. `search-console`
(`mcp/search-console/`) is optional and read-only: when it is not configured,
its tools return a clear message and nothing else is affected.

- `wp_site_info` — verify the connection
- `wp_list_content` / `wp_get_content` / `wp_search` — read posts and pages
- `wp_create_content` / `wp_update_content` / `wp_trash_content` — write
- `wp_list_terms` / `wp_ensure_terms` — categories and tags
- `wp_upload_media` — images, always with alt text
- `wp_list_revisions` / `wp_get_revision` — roll back a bad edit
- `wp_rest_request` — escape hatch for any endpoint with no dedicated tool

Search Console (optional, read-only): `gsc_opportunities` (striking-distance
queries and low-CTR pages), `gsc_top_queries`, `gsc_page_performance`,
`gsc_compare_periods`, `gsc_list_sites`. Data lags 2 to 3 days and low-volume
queries are withheld, so an absent query is not evidence nobody searched it.

Body content is written in **markdown** (headings, lists, links, tables, quotes,
code, images) and converted to native Gutenberg blocks automatically. Pass
`content_format: "html"` only when you need byte-exact block markup.

Writes return a `warnings` array for things like a stray `<h1>`, missing alt
text, an em dash or an over-long title. Read it and act on it.

A PreToolUse hook (`.claude/hooks/guard-publish.mjs`) enforces rule 1 at the
harness level: draft creates pass silently, anything that publishes, schedules
or trashes stops for confirmation, and permanent deletion is blocked outright.

## Commands

`/blog-ideas` `/blog-new` `/blog-publish` `/blog-schedule` `/page-edit`
`/wp-sync` `/blog-index` `/fact-capture` `/context-refresh` `/doctor`

## Scripts

```bash
npm run doctor              # diagnose the connection, with fixes
npm run gsc-auth            # one-time Google Search Console setup (optional)
npm run sync                # rebuild the content ledger from WordPress
npm run dupe -- "topic"     # check a topic against everything written
npm run prose -- draft.md   # AI tells, plus prose rhythm a model cannot hear
npm run links               # orphans, one-way links, dead internal links
npm run verify -- <url>     # what a published page actually renders
npm test                    # offline tests, no credentials needed
```

## Delegation

Push mechanical work down to cheaper models. Use the `Agent` tool with these
subagent types:

- `wp-operator` (Haiku) — bulk listing, status checks, tagging, media uploads
- `content-indexer` (Haiku) — ledger maintenance, summary writing
- `seo-analyst` (Sonnet) — keyword research, dedupe judgment, SERP gaps
- `brand-critic` (Sonnet) — running the SOP critic standards over a draft

Draft writing itself stays on Opus. Voice is the hard part and it is what the
old posts got wrong.

## Repo layout

```
.mcp.json            portable MCP config, committed
.env                 secrets, gitignored, never committed
mcp/lib/             shared MCP stdio transport
mcp/wordpress/       WordPress server (zero dependencies)
mcp/search-console/  optional read-only Search Console server
scripts/             doctor, sync, dupe check, gsc-auth, tests
context/             compiled brand + SOP + facts (cache of Notion)
content/             blog-index.jsonl (ledger), ideas, fact-bank-intake, posts/
docs/                getting-started, setup, portability, workflow, seo
wp-mu-plugins/       files to upload to wp-content/mu-plugins/ on the server
```
