---
description: Refresh the running title and summary index so ideas never get repeated
allowed-tools: Read, Edit, Bash, Glob, Grep, Agent
---

Refresh the running index of every post: title, one-line summary, primary
keyword. This is the mechanism that stops the same post from being written
twice, so it needs to stay current and accurate.

## 1. Sync from WordPress first

```bash
npm run sync
```

The ledger is only trustworthy if it reflects what is actually on the site.

## 2. Refresh summaries

Delegate to the `content-indexer` subagent (Haiku). It handles entries where
`summary_source` is `"auto"` or `summary_stale` is `true`, reads the archived
body, and writes a one-sentence summary that makes topical overlap obvious.

This is mechanical work. Do not do it on a large model.

## 3. Fill in missing keywords

For any entry with no `primary_keyword`, infer it from the title, slug and H2s.
Leave it out rather than guessing wildly, since a wrong keyword is worse than a
missing one for duplicate detection.

## 4. Sanity check the whole index

```bash
npm run dupe -- "soffit ventilation"
npm run dupe -- "ascend composite siding"
```

If two existing posts score as LIKELY DUPLICATE against each other's topic,
that is keyword cannibalization already on the site. Report it. The fix is
usually to consolidate them and redirect one, which is a decision for the user.

## 5. Report and commit

Report:
- How many summaries were written or refreshed
- Any post that could not be summarized confidently
- Any cannibalization found
- Total indexed items, and the split across published / draft / scheduled

```bash
git add content/ && git commit -m "index: refresh post summaries"
```
