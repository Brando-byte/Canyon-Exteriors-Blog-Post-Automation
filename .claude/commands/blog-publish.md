---
description: Publish an existing draft immediately, after a final pre-flight check
argument-hint: [post id or slug]
allowed-tools: Read, Bash, Grep, Agent, mcp__wordpress__wp_get_content, mcp__wordpress__wp_update_content, mcp__wordpress__wp_list_content, mcp__wordpress__wp_ensure_terms, mcp__wordpress__wp_list_terms
---

Publish: **$ARGUMENTS**

Publishing is irreversible in the sense that it goes live to the public and to
search engines. Run the pre-flight before touching anything.

## 1. Fetch it

Use `wp_get_content` with the id or slug. Confirm it is currently a draft. If it
is already published, stop and say so.

## 2. Pre-flight

Report a checklist with a pass or fail on each:

- [ ] Title is 55 to 60 characters, primary keyword front-loaded
- [ ] Slug is short, lowercase, hyphens only, keyword-based
- [ ] Excerpt / meta description is set and under 155 characters
- [ ] At least one category assigned
- [ ] Featured image set (`featured_media` is non-zero)
- [ ] At least one internal link in the body
- [ ] At least one external manufacturer link if product specs are cited
- [ ] Every image has alt text
- [ ] Two Canyon Edge details present
- [ ] No em dashes, no Oxford commas
- [ ] No unsourced numbers, no do-not-publish violations

Delegate the content-quality items to the `brand-critic` subagent. Do the
metadata items yourself, they are cheap.

## 3. Report and wait

Show the checklist. If anything fails, list what to fix and **stop**. Offer to
fix the metadata items yourself.

If everything passes, show the title, slug and final URL, then ask for explicit
confirmation to publish. **Never publish without it.**

## 4. Publish

```
wp_update_content(id, status: "publish")
```

Report the live URL.

## 5. Update the ledger

Run `npm run sync`, then set the `primary_keyword` on the new entry in
`content/blog-index.jsonl` if it is not already there. Remind the user that the
SOP calls for a rank check at 60 to 90 days, recorded in `performance_note`.
