---
description: Re-compile the brand, SOP and fact-bank context files from Notion
allowed-tools: Read, Write, Edit, Bash, mcp__Notion__notion-fetch, mcp__Notion__notion-search
---

Refresh `context/` from Notion.

Notion is where a human edits the brand and SOP docs. `context/` is the compiled
cache Claude actually reads, because one local file read costs a fraction of the
tokens that fetching several Notion pages does. Run this after editing any of
those Notion pages.

## 1. Fetch

Read `context/SOURCES.md` for the page IDs, then fetch each with
`mcp__Notion__notion-fetch`:

| Local file | Notion page ID |
| --- | --- |
| `context/brand-core.md` | `32dba962-2ccc-81a6-9213-f23bdeaba06d` |
| `context/blog-sop.md` | `32dba962-2ccc-8190-97eb-e0f820cbfcb7` |
| `context/fact-bank.md` | `381ba962-2ccc-819c-9d3c-df2e182f150f` |

If a fetch fails because the page moved, use `mcp__Notion__notion-search` to
find it by title and update the ID in `context/SOURCES.md`.

## 2. Compile, do not transcribe

These files are read on almost every content task, so tokens matter. Rewrite each
page as compact markdown:

- Drop Notion chrome: `<page>`, `<ancestor-path>`, `<properties>`, `<empty-block/>`, callout wrappers.
- Convert Notion tables to markdown tables.
- Keep every rule, number, spec and constraint **verbatim in meaning**. Never summarize away a fact, a threshold or a prohibition.
- Compress prose that restates itself. Keep prose that carries nuance.
- Preserve the `<!-- Compiled from Notion ... -->` header comment at the top of each file.

## 3. Diff before writing

Show the user what changed:

```bash
git diff --stat context/
git diff context/
```

Call out specifically:
- Any new or changed **number, spec or lead time** in the fact bank
- Any new or removed **rule** in the SOP or brand guide
- Any item that moved between NEEDS INPUT and confirmed

Those are the changes that alter what future drafts are allowed to say.

## 4. Commit

```bash
git add context/ && git commit -m "context: refresh from Notion"
```
