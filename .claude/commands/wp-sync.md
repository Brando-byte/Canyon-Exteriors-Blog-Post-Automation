---
description: Pull all content from WordPress and rebuild the local ledger
allowed-tools: Read, Bash, Glob, Agent
---

Rebuild the content ledger from WordPress.

## 1. Sync

```bash
npm run sync
```

This rewrites `content/blog-index.jsonl`, `content/blog-index.md` and the body
archive in `content/posts/`. Curated summaries, primary keywords and performance
notes are preserved.

## 2. Handle stale summaries

If the sync reports stale summaries, delegate to the `content-indexer` subagent
(Haiku) to refresh them. That is mechanical work and does not need a large model.

## 3. Report

Summarize what changed:
- New posts or pages since the last sync
- Anything whose status changed (draft to published, scheduled to published)
- Anything that disappeared upstream
- Drafts that have been sitting untouched for more than 30 days

## 4. Commit

The ledger is version-controlled on purpose, so its history is a record of the
site over time. Commit it:

```bash
git add content/ && git commit -m "sync: content ledger $(date +%Y-%m-%d)"
```

Only commit if something actually changed. Do not create an empty commit.
