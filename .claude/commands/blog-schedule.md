---
description: Schedule a draft to publish at a future date and time
argument-hint: [post id or slug] [date, e.g. 2026-09-03 09:00]
allowed-tools: Read, Bash, Agent, mcp__wordpress__wp_get_content, mcp__wordpress__wp_update_content, mcp__wordpress__wp_list_content, mcp__wordpress__wp_site_info
---

Schedule: **$ARGUMENTS**

## 1. Resolve the time

Call `wp_site_info` and note the site timezone. **The `date` field is site local
wall-clock time, not your local time and not UTC.** Getting this wrong publishes
at the wrong hour, which is the single most common scheduling mistake.

If the user gave a bare date with no time, default to 09:00 site time and say so.
If the requested time is in the past, stop and ask.

State the resolved time back to the user in both site local time and UTC before
scheduling.

## 2. Pre-flight

Same checklist as `/blog-publish`. A scheduled post goes live unattended, so it
gets the same scrutiny, not less. Delegate content checks to `brand-critic`.

## 3. Check the calendar

Run `wp_list_content` with `status: "future"` and list everything already
scheduled. Cadence is a few posts a month, so flag it if this would stack two
posts within a couple of days of each other and suggest a better slot.

## 4. Schedule

After explicit confirmation:

```
wp_update_content(id, status: "future", date: "YYYY-MM-DDTHH:MM:SS")
```

The server converts `publish` plus a future date to `future` automatically, but
pass `future` explicitly so the intent is unambiguous.

## 5. Confirm

Read the post back and confirm `status` is `future` and `date` is what you
intended. Report the scheduled time and the URL it will live at.

Then run `npm run sync` so the ledger shows it as scheduled.
