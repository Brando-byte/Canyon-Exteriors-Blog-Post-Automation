---
description: Propose new blog topics that do not repeat anything already published
argument-hint: [optional theme, season, or product line]
allowed-tools: Read, Bash, Glob, Grep, WebSearch, Agent, mcp__wordpress__wp_list_content, mcp__search-console__gsc_opportunities, mcp__search-console__gsc_top_queries
---

Propose blog topics for canyonexteriors.com. Focus: **$ARGUMENTS** (if blank,
propose a general mix).

## Process

1. Read `content/blog-index.md` in full. This is everything already written.
   If the file is missing or older than a week, run `npm run sync` first.
2. Read `context/fact-bank.md`, especially the internal topic-selection data.
   Category share tells you what Canyon actually sells, which is the best signal
   for what to write about. **Never print those figures.**
3. Read the Content Mix Guidance in `context/blog-sop.md`.
4. Check `content/ideas.md` for anything already queued, so you do not re-propose it.
5. If Search Console is configured, call `gsc_opportunities`. Queries with real
   impressions and no dedicated post are the strongest proposals available,
   because the demand is observed rather than guessed. Lead with those. If it
   reports "not configured", skip it and continue.

## Propose 6 to 8 topics

Cover the four trigger types: product spotlight, seasonal or timely, contractor
tip, customer question. Aim for variety. Two product posts in a row is fine,
three feels like a catalog.

Weight toward:
- Categories that actually move volume (soffit, vinyl siding, Ascend, fascia, trim)
- Seasonality (busiest spring through fall, heaviest late summer into October)
- The dark-trim-with-light-siding local color story
- Real failure modes: heat warping on dark vinyl, over and under estimating material

## Validate every one

For each candidate, run:

```bash
npm run dupe -- "the candidate topic"
```

Drop anything scoring LIKELY DUPLICATE. For STRONG OVERLAP, either narrow the
angle until it targets a different query or drop it.

## Output

A table, ranked by your recommendation:

| # | Working title | Type | Primary keyword | Canyon Edge angle | Dupe check | Demand |
|---|---|---|---|---|---|---|

In the Demand column put the Search Console impressions and average position when
the data exists, or `no data` when it does not. Never invent a search volume.

Then, below the table, for the top 3 only: two sentences on why this one is
worth writing now.

## Save

Append the approved ideas to `content/ideas.md` with today's date and status
`proposed`. Do not create anything in WordPress.
