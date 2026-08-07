# Attribution

This repo borrows ideas from open-source projects. Both are MIT licensed, which
permits reuse with attribution. Nothing here is a verbatim copy: each item was
reimplemented to fit a zero-dependency Node codebase and a single small local
business, and in several cases the mechanism was deliberately changed.

---

## claude-blog

MIT, Copyright (c) 2025-2026 AgriciDaniel
https://github.com/AgriciDaniel/claude-blog

### Two-tier prose review, adapted in `scripts/prose-check.mjs`

Source: `skills/blog/references/ai-slop-detection.md`

The idea is that AI-sounding prose has two separable layers. **First order** is
vocabulary, the phrase list. **Second order** is structure and rhythm: repeated
paragraph openers, question-cadence headings, three-clause sentence cadence,
hedge stacking, uniformly padded list items. The insight worth having is that a
draft can score zero on the phrase list and still read generated, because a
vocabulary swap does not change the shape of the prose.

That is the exact failure the Blog Copy SOP names: the old posts "read AI-heavy."

**What changed here.** Upstream frames the second-order pass as guidance a model
reads and applies while reviewing. Prose rhythm is precisely what a language
model is worst at hearing in its own output, so this repo computes it instead:
sentence-length variation, opener repetition, clause cadence and list uniformity
are measured deterministically, cost no tokens, and cannot be talked out of a
finding. House-style violations block; structural findings are advisory, since a
pattern that fits the material is not a defect.

Upstream in turn credits the two-tier model to **impeccable** (Apache 2.0,
Copyright 2024-2026 Paul Bakaus, https://github.com/pbakaus/impeccable), which
applies it to UI design cliches rather than prose.

### Bidirectional linking and orphan detection, adapted in `scripts/link-graph.mjs`

Source: `skills/blog/references/internal-linking.md`

Two practices: when a post links to another, check whether the target links
back, and periodically confirm no published post has zero inbound internal
links. For a site with no backlinks and no authority, internal linking is one of
the only levers fully under its own control.

**What changed here.** Upstream describes these as review habits. This repo
builds the whole graph from the committed `content/posts/` archive, so orphans,
one-way links and dead internal links are reported mechanically rather than
noticed by eye.

### Not adopted

The pillar-and-spoke cluster architecture, the 12 SEO content templates, the
100-point scoring rubric, the multi-artifact delivery contract (Playwright,
weasyprint, PDF rendering), the external-citation fact checker and the
author-bio E-E-A-T apparatus. All are built for agency-scale multi-client
publishing. The templates in particular conflict directly with this repo's rule
against templated near-duplicate content.

---

## claude-seo

MIT, Copyright (c) 2026 agricidaniel
https://github.com/AgriciDaniel/claude-seo

### Google update ledger, adapted in `data/google-updates.json`

Source: `data/google-updates.json`

A dated, sourced index of confirmed Google ranking updates. Consumed by
`gsc_compare_periods` so that a traffic movement can be checked against
whether Google changed something that week, before concluding Canyon caused it.

**What changed here.** Entries were filtered to those with a Google-owned source
URL, and kinds irrelevant to a local supply blog (Merchant Center, Discover,
shopping) were dropped: 23 of 32 entries kept. A staleness guard was added,
because the strongest argument against shipping this file is that a stale ledger
reporting "no updates in this window" reads as evidence when it is really
absence of data. Past 120 days since `last_verified`, the tool says so instead.

### Live-page verification, reimplemented in `scripts/verify-live.mjs`

Source: `skills/seo-drift/references/comparison-rules.md`, the rule shapes only

Checks that a published page actually renders its title, meta description, a
single H1, canonical, alt text and valid JSON-LD. This closes a loop this repo
had already identified and left open: SEO plugin meta keys are not writable over
REST, so the documented workaround is to set the post excerpt and rely on the
plugin to fall back to it. Nothing verified that the fallback ever happened.

**What changed here.** Upstream delivers this through a Python, Playwright and
SQLite pipeline with a stored baseline. This is a single dependency-free Node
script using built-in `fetch`, checking the current page rather than diffing
against a baseline.

### Image weight thresholds, in `wp_upload_media`

Source: `skills/seo-page/SKILL.md`, images section

Warn above 200KB, warn harder above 500KB, suggest WebP over JPEG and PNG.
Two conditionals, folded into the existing upload warnings.

### SERP overlap tiebreaker, in `.claude/agents/seo-analyst.md`

Source: `skills/seo-cluster/references/serp-overlap-methodology.md`

Counting shared URLs between two queries' top-10 results to decide whether they
are the same post, the same cluster, or genuinely separate. Applied only to the
ambiguous 0.12 to 0.25 band from `npm run dupe`, where lexical similarity is
least reliable and two searches are worth the cost.

### Not adopted

Every paid-API extension (DataForSEO, Ahrefs, SEranking, Profound, Firecrawl,
Bing Webmaster, Unlighthouse), the multi-hundred-page crawl infrastructure, the
programmatic SEO and hreflang skills, and the ecommerce skills. The programmatic
page generation skill is the doorway-page pattern this repo explicitly refuses.
