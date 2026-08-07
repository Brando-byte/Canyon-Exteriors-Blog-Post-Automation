---
description: Edit an existing page or post safely, with a diff and a rollback path
argument-hint: [page slug or id] [what to change]
allowed-tools: Read, Write, Edit, Bash, Grep, Agent, mcp__wordpress__wp_get_content, mcp__wordpress__wp_update_content, mcp__wordpress__wp_list_content, mcp__wordpress__wp_search, mcp__wordpress__wp_list_revisions, mcp__wordpress__wp_get_revision
---

Edit: **$ARGUMENTS**

Editing live pages is the highest-risk thing in this repo. A published page is
already ranking and already converting. Follow this exactly.

## 1. Find it

If given a slug, use `wp_get_content(slug, type)`. Try `page` first, then `post`.
If the target is ambiguous, use `wp_list_content` or `wp_search` to list
candidates and ask which one. **Never guess between two similar pages.**

## 2. Snapshot before touching anything

Save the current body to `.scratch/<slug>.before.md`. Record the current
revision list via `wp_list_revisions` so there is a known-good rollback target.

## 3. Propose the change as a diff

Write the proposed version to `.scratch/<slug>.after.md`, then show the user:

```bash
diff -u .scratch/<slug>.before.md .scratch/<slug>.after.md
```

**Show the diff and wait for approval.** Never apply an edit to a live page
without the user seeing exactly what changes.

## 4. Check it against the brand

For anything more than a typo fix, delegate to `brand-critic`. Page copy carries
the same house style rules as blog copy: no em dashes, no Oxford commas, no
installer positioning, no unsourced numbers.

If the page is a conversion page (the window funnel, a pro account page, a
service page), be conservative. Say so if a proposed change would alter the
conversion path or the CTA.

## 5. Apply

```
wp_update_content(id, type, content: <the new markdown>)
```

Only pass the fields that actually change. `wp_update_content` is a partial
update, so there is no need to resend the title or slug if they are unchanged.

Changing a **published page's slug breaks its inbound links and its ranking.**
If a slug change is requested, warn about it and confirm a redirect is in place
before proceeding.

## 6. Verify and offer rollback

Read the page back and confirm the change landed. Report the live URL.

Tell the user how to roll back:

```
wp_list_revisions(id, type)      # find the revision from before the edit
wp_get_revision(id, revision_id) # get its body
wp_update_content(id, content: <that body>)
```
