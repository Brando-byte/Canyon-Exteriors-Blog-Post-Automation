# Day-to-day workflow

## The loop

```
/blog-ideas              propose topics, duplicate-checked against everything published
   ↓
/blog-new <topic>        Step 0 gate → keyword → outline → draft → critic → WordPress draft
   ↓
   (human edit in WordPress. The SOP requires this. It is not optional.)
   ↓
/blog-publish <id>       pre-flight checklist → publish
   or
/blog-schedule <id> <date>
   ↓
/wp-sync                 ledger picks up the new post
```

## Commands

| Command | What it does |
| --- | --- |
| `/blog-ideas [theme]` | 6 to 8 topic proposals, each duplicate-checked. Appends approved ones to `content/ideas.md`. |
| `/blog-new <topic>` | Full SOP: gut check, keyword, outline (approval gate), draft, critic pass, then optionally a WordPress draft. |
| `/blog-publish <id>` | Pre-flight checklist, then publish after explicit confirmation. |
| `/blog-schedule <id> <date>` | Same checks plus timezone resolution and a look at what is already scheduled. |
| `/page-edit <slug> <change>` | Snapshot, diff, approval, apply, with a rollback path. |
| `/wp-sync` | Rebuild the ledger from WordPress. |
| `/blog-index` | Refresh post summaries and keywords in the ledger. |
| `/context-refresh` | Re-compile `context/` from Notion after editing the SOPs there. |
| `/fact-capture <what happened>` | File a counter story, gotcha or confirmed fact before it is forgotten. |
| `/doctor` | Diagnose the connection and setup. |

See **[docs/SEO.md](SEO.md)** before adding any schema, meta description or
AI-search feature. Several 2023-era practices are now dead weight, and one of
them is still written into the Blog Copy SOP.

## Scripts

```bash
npm run doctor            # connection diagnostics with specific fixes
npm run sync              # rebuild the ledger from WordPress
npm run sync -- --no-archive   # ledger only, skip the body archive
npm run dupe -- "topic"   # duplicate check, zero tokens, zero API calls
npm run dupe -- --json "topic"
npm run prose -- draft.md   # AI-tell and prose-rhythm check, zero tokens
npm run links             # internal link graph: orphans, one-way, dead links
npm run verify -- <url>   # verify a published page actually renders correctly
npm test                  # offline tests, no credentials needed
npm run gsc-auth          # one-time Search Console setup (optional)
npm run gsc-auth -- --list   # which Search Console properties are readable
```

## Which model does what

Drafting stays on Opus because voice is the hard part and generic-sounding copy
is the exact failure this system exists to prevent. Everything mechanical is
pushed down.

Three checks run as scripts rather than as model judgment, because they are
things a model reads straight past: prose rhythm (`npm run prose`), the internal
link graph (`npm run links`), and what a live page actually renders
(`npm run verify`). Deterministic, zero tokens, and they cannot rationalize a
finding away.

| Work | Agent | Model |
| --- | --- | --- |
| Listing, statuses, term IDs, media uploads | `wp-operator` | Haiku |
| Ledger maintenance, writing summaries | `content-indexer` | Haiku |
| Keyword targeting, duplicate judgment, SERP gaps | `seo-analyst` | Sonnet |
| Critic standards pass over a draft | `brand-critic` | Sonnet |
| Outlining and drafting | main session | Opus |

## Token efficiency

Choices made specifically to keep sessions cheap:

- **`CLAUDE.md` is a routing table, not a knowledge base.** It is in every
  request, so it stays under ~700 tokens and points at files to read on demand.
- **`context/` is tiered.** `brand-core.md` for any content task,
  `blog-sop.md` and `fact-bank.md` only when actually writing. Loading all three
  costs roughly what fetching one Notion page costs, and it is one Read instead
  of several MCP round trips.
- **Every WordPress read is trimmed.** The server requests only the fields it
  needs and strips `_links` and rendered wrappers. A raw WP post response can
  run 10k+ tokens.
- **Bodies come back as markdown**, roughly 40% cheaper than WordPress HTML and
  much easier to edit.
- **`wp_get_content(format: "none")`** returns metadata with no body at all.
- **Duplicate detection is a local script**, not a model call. Checking 8 topic
  ideas against 50 posts costs zero tokens. A hand-kept domain synonym table
  catches pairs like ventilation/venting and siding/cladding that token matching
  misses, without the ~100MB of native dependencies a local embedding model
  would add.
- **The ledger is one flat file.** Answering "have we covered this?" is one Read,
  not a database query across dozens of Notion sub-pages.

## Where truth lives

| Thing | Authoritative source | Why |
| --- | --- | --- |
| What is published | WordPress | It is the live site. `npm run sync` pulls from it. |
| Brand voice, SOP, facts | Notion | Where a human edits them. `context/` is a compiled cache. |
| Post summaries, keywords, performance notes | `content/blog-index.jsonl` | Written by this system, preserved across syncs. |
| Idea backlog | `content/ideas.md` | |
| Unconfirmed fact candidates | `content/fact-bank-intake.md` | A staging queue. Never a source for a draft. |
| Search performance | Google Search Console | Read-only. Lags 2 to 3 days and withholds low-volume queries. |
| Tools and instructions | this repo | Committed, so every device matches. |

Never hand-edit `content/blog-index.md` or `content/posts/`. Both are generated
and will be overwritten on the next sync.

## Safety rails

- Content is created as `draft`. Publishing is always a separate, explicit step.
- `wp_create_content`, `wp_update_content`, `wp_upload_media` and
  `wp_trash_content` prompt for permission (`.claude/settings.json`).
- `/page-edit` shows a diff before touching a live page and records a rollback target.
- `wp_trash_content` trashes rather than deletes unless `force: true`.
- Set `WP_READONLY=1` in `.env` to block every write, for safe exploration.
- A PreToolUse hook (`.claude/hooks/guard-publish.mjs`) enforces the approval
  rule in the harness rather than in prose: draft creates pass silently,
  publishing/scheduling/trashing always stops for confirmation, and permanent
  deletion is denied. It fails open, so a bug in the hook cannot wedge a session.
- Writes return a `warnings` array covering a stray `<h1>`, missing alt text, em
  dashes, over-long titles and SEO meta keys that would silently fail to save.
- WordPress revisions are the real backup. `wp_list_revisions` and
  `wp_get_revision` recover any earlier version.

## Recovering from a bad edit

```
wp_list_revisions(id, type)         # find the revision from before
wp_get_revision(id, revision_id)    # read its body
wp_update_content(id, content: ...) # put it back
```

The `content/posts/` archive is a second copy, committed to git, so
`git log -p content/posts/page-window-quote.md` shows how a page changed over
time even if WordPress revisions were pruned.
