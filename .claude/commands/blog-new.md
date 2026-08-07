---
description: Draft a new blog post end to end, following the Blog Copy SOP
argument-hint: [topic or angle]
allowed-tools: Read, Write, Edit, Bash, Glob, Grep, WebSearch, WebFetch, Agent, mcp__wordpress__wp_create_content, mcp__wordpress__wp_search, mcp__wordpress__wp_list_content, mcp__wordpress__wp_ensure_terms, mcp__wordpress__wp_get_content
---

Draft a new blog post for canyonexteriors.com about: **$ARGUMENTS**

Follow the Blog Copy SOP exactly. It is a staged process with approval gates,
and the gates are the point. Do not skip ahead to a finished draft.

## Before you start

Read in this order:
1. `context/brand-core.md`
2. `context/blog-sop.md`
3. `context/fact-bank.md`

## Step 0: Supply-only gut check

Apply the three questions in the SOP. If the topic fails, say so and propose a
reframed angle before doing anything else.

## Step 1: Angle, keyword and duplicate check

Delegate to the `seo-analyst` subagent (Sonnet). Give it the topic and ask for
the full Step 1 block plus the duplicate verdict and internal link suggestion.

If the verdict is **LIKELY DUPLICATE**, stop. Report which existing post covers
it and offer to update that post instead.

Then present the Step 1 block to the user and ask any clarifying question you
genuinely need. Batch the optional SERP gap-check into the same message as a
yes/no. **Wait for the answer.**

## Step 2: Outline

Produce the outline in the SOP's format. Note where the two Canyon Edge details
will land, and which are being pulled from the fact bank.

**Wait for approval or edits before writing the draft.**

## Step 3: Draft

Write it yourself. Do not delegate the drafting. Voice is the hard part and
getting it wrong is the specific failure mode this whole system exists to fix.

Write to `.scratch/<slug>.md` so it can be diffed and revised without churning
WordPress.

## Step 4: Mechanical pass, then critic

Run the deterministic check first, since it costs nothing and catches what
reading cannot:

```bash
npm run prose -- .scratch/<slug>.md
```

Fix every blocking item (house style and banned vocabulary). Weigh the
second-order observations: repeated openers, flat sentence rhythm, hedge
stacking and uniform lists are the tells that survive a vocabulary edit, and
they are the specific reason the old posts read AI-heavy.

Then delegate to the `brand-critic` subagent (Sonnet) with the draft path for
the judgment calls: Canyon Edge details, fact-bank sourcing, supply-only
framing. Apply every blocking fix. If the verdict is FAIL, fix and re-run
before showing the user anything.

## Step 5: Deliver

Present in the SOP's output order: title, meta description, full draft, SEO notes.

**Deviation from the SOP, deliberate:** skip the FAQ schema block. Google removed
FAQ rich results entirely in May 2026, so the markup now produces nothing. Keep
the FAQ *content* section (2 to 4 real questions as H3s), which still earns
snippets and is what AI answer engines extract. See `docs/SEO.md`. Mention the
skip once so the user knows it was a choice, not an omission.

Structure each H2 so it opens with a direct, self-contained answer in roughly 40
to 60 words before elaborating. That paragraph is what gets extracted by both
featured snippets and AI answer engines.

Then ask whether to push it to WordPress as a draft. **Do not create it in
WordPress until the user says to.** When they do:

```
wp_create_content(
  title, content (markdown), slug, excerpt (the meta description),
  status: "draft"
)
```

Resolve categories with `wp_ensure_terms` first if any were specified. Report
the post ID, the edit URL and the preview URL.

Finally, remind the user to run `/wp-sync` so the ledger picks up the new draft.
