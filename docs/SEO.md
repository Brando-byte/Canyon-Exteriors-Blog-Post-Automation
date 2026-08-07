# SEO and AI-search notes

Researched August 2026. Recheck the dated items yearly, since several of them
reversed inside the last two years.

**Read this before adding any SEO feature to the pipeline.** Several things that
were standard advice as recently as 2023 are now dead weight, and one of them is
still written into the Blog Copy SOP.

---

## Action required: the SOP's FAQ schema step is obsolete

`context/blog-sop.md` Step 4 asks for a paste-ready **FAQ schema** block. That
instruction predates Google's changes and should be dropped.

- Aug 2023: Google restricted FAQ rich results to authoritative government and health sites. Canyon never qualified.
- May 2026: FAQ rich results were removed entirely, for all sites. Reporting is being withdrawn from Search Console through mid-2026.

FAQPage markup is still valid schema.org and still parsed for page
understanding, but it produces **zero** search enhancement. Generating it is
busywork.

**What to keep:** the FAQ *content* block. Two to four real customer questions as
H3s with tight answers is still excellent structure. It reads well, it is what
gets extracted by AI answer engines, and it is how featured snippets are won.
Only the JSON-LD deliverable is dead.

**HowTo schema is also dead** (deprecated 2023, no surface renders it). Do not
add it.

> This repo cannot fix the SOP, because `context/blog-sop.md` is a compiled cache
> that `/context-refresh` overwrites. **Edit the Notion page** ("Blog Copy SOP —
> Canyon Exteriors") to drop the FAQ schema deliverable from Step 4, then run
> `/context-refresh`.

---

## Schema: what is worth having

| Type | Status Aug 2026 | Do |
| --- | --- | --- |
| FAQPage | Removed May 2026 | Skip |
| HowTo | Deprecated 2023 | Skip |
| Article / BlogPosting | Alive, standard | Let the SEO plugin emit it |
| LocalBusiness | Alive, rich result | One-time site setup, must match GBP exactly |
| BreadcrumbList | Alive | Let the SEO plugin emit it |
| Product / Offer | N/A | Skip. Canyon has no public pricing, and pricing is a do-not-publish item |

**Do not hand-write JSON-LD into post bodies.** If Yoast or Rank Math is active
it already emits Article, BreadcrumbList and (if configured) LocalBusiness.
Adding our own creates duplicate, conflicting schema, which is worse than none.

Check which plugin is active with `wp_site_info`, which reports `seo_plugin`. If
it says `none detected`, then and only then consider a JSON-LD block, and put it
in the theme or a plugin rather than in post content where it is invisible to
whoever edits the post next.

---

## Writing SEO meta from the REST API

**This is a trap.** Yoast and Rank Math store their title, meta description and
focus keyword in post meta keys that are **not registered with `show_in_rest`**:

```
_yoast_wpseo_title, _yoast_wpseo_metadesc, _yoast_wpseo_focuskw
rank_math_title,    rank_math_description, rank_math_focus_keyword
```

Send those in a `meta` object and WordPress returns **200 OK and writes
nothing**. Silent success. `wp_create_content` and `wp_update_content` now
return an explicit warning when they see these keys, but the warning is a
consolation prize, not a fix.

**Two real options:**

**1. Use the excerpt, plus a one-time Yoast template.** The excerpt is where the
SOP puts the meta description and `wp_create_content` accepts it. But the
excerpt alone is not enough.

**Yoast does not fall back to the excerpt on its own.** Verified 2026-08-07 on
canyonexteriors.com against posts 2636 to 2639: each was created with a
populated `excerpt`, and each rendered `og:description` and `twitter` cards from
that excerpt but produced **no `<meta name="description">` tag at all**. The
returned `yoast_head` carried Yoast's own admin notice, "this page does not show
a meta description because it does not have one." An earlier version of this doc
claimed the fallback was automatic. It is not.

The fallback has to be configured once, by hand:

```
Yoast SEO > Settings > Content types > Posts > Search appearance
  > Meta description > insert the %%excerpt%% variable > Save
```

Repeat under Pages if page excerpts carry meta descriptions too.

**This is not writable over REST.** Yoast stores it in the `wpseo_titles`
option, which is not registered with `/wp/v2/settings` and has no write route
under `/yoast/v1/` (checked against the live endpoint list). Do not burn a turn
trying to automate it.

Until that template is set, every post ships with no meta description and Google
writes its own snippet from the body copy.

**2. Register the meta (exact control, needs a file on the server). Preferred.**

The file is kept in this repo at **`wp-mu-plugins/canyon-seo-meta.php`**. Upload
it to `wp-content/mu-plugins/canyon-seo-meta.php` on the server, creating the
`mu-plugins` directory if it does not exist. It auto-loads with no activation
step, does not appear on the Plugins screen, and survives theme and plugin
changes.

Prefer this over option 1. The `%%excerpt%%` template applies to every post and
page at once and auto-generates a snippet from body copy wherever a real excerpt
is missing. Registering the meta changes nothing that already exists and lets
each meta description be set deliberately, per post.

Verify after uploading: `GET wp-json/wp/v2/posts/<id>` and confirm
`_yoast_wpseo_metadesc` appears in the `meta` object. If the key is absent, the
file is not loading. Then set it normally through `wp_update_content`.

The contents, for reference:

```php
<?php
/**
 * Expose SEO plugin meta to the REST API so it can be set programmatically.
 * Restricted to users who can already edit the post.
 */
add_action('init', function () {
    $keys = [
        '_yoast_wpseo_title', '_yoast_wpseo_metadesc', '_yoast_wpseo_focuskw',
        'rank_math_title', 'rank_math_description', 'rank_math_focus_keyword',
    ];
    foreach (['post', 'page'] as $type) {
        foreach ($keys as $key) {
            register_post_meta($type, $key, [
                'type'          => 'string',
                'single'        => true,
                'show_in_rest'  => true,
                'auth_callback' => function ($allowed, $meta_key, $post_id) {
                    return current_user_can('edit_post', $post_id);
                },
            ]);
        }
    }
});
```

Keep this block and `wp-mu-plugins/canyon-seo-meta.php` in sync if either
changes.

---

## Getting cited by AI answer engines

Google's own guidance: AI Overviews and AI Mode run on core Search ranking. There
is no special markup, no separate file, and no AI-specific submission. Writing a
distinct "AI version" of a page is explicitly flagged as a scaled-content-abuse
risk.

What the research does support (Princeton GEO study, KDD 2024, tested against
Perplexity, so directional rather than gospel):

| Change | Reported visibility effect |
| --- | --- |
| Citing sources and statistics | +37 to +40% |
| Quoting an expert | +30% |
| Authoritative tone | +25% |
| Clearer, simpler writing | +20% |
| Keyword stuffing | **-10%** |

Two things matter for Canyon specifically. First, **low-authority sites gained
the most** in that study, which is exactly Canyon's position. Second, every
winning factor is already a Blog Copy SOP rule. The Canyon Edge rule (two
concrete supplier-only facts per post) *is* the "cite statistics" factor. The
anti-AI writing rules *are* the clarity factor. Nothing new needs building.

**Structure that gets extracted:**

- Lead each H2 with a direct, self-contained answer in 40 to 60 words, then elaborate. That paragraph is what gets lifted.
- Phrase headings the way a customer would type the question.
- Comparison tables beat prose for "X vs Y". The markdown converter now emits real `wp:table` blocks, so use them.
- The SOP's "Straight answer: [answer]" phrasing is close to ideal for this.

**llms.txt:** adoption is around 10% and the evidence on whether major crawlers
actually read it is genuinely contradictory across sources. It costs almost
nothing to add a static file at the site root, but do not expect a measurable
result and do not build pipeline logic around it.

**Measurement:** there is no Search Console equivalent for AI citations. Either
pay for a tracker or spot-check target queries manually every month or two. Not
automatable here.

**One-time check worth doing:** confirm `robots.txt` does not block `GPTBot`,
`ClaudeBot`, `PerplexityBot`, `Google-Extended` or `Bingbot`. Blocking them
guarantees zero citations.

---

## The scaled content abuse risk

This is the policy most relevant to an AI-assisted publishing pipeline, and the
one that could actually cost Canyon its rankings.

March 2024 introduced **scaled content abuse**: "many pages generated for the
primary purpose of manipulating search rankings and not helping users." It is
explicitly **method-agnostic**, covering "automation, humans or a combination."
Using AI is not the trigger. Volume without value is.

Enforcement since May 2024 reportedly cut low-quality results by 40 to 45%.

**The specific failure mode to avoid: templated near-duplicate pages.** Auto
generating "[product] in [city]" pages across every Magic Valley town is the
textbook doorway-page pattern. One documented case: a regional HVAC company
built hundreds of near-identical suburb pages and lost over 80% of its rankings
in the March 2024 core update.

Canyon has an obvious temptation here (Twin Falls, Jerome, Kimberly, Buhl,
Burley, Rupert) and a pipeline capable of producing them quickly. **Do not.**
Location content is fine when each page carries genuinely different substance:
real delivery terms for that area, actual project examples, local specifics from
the fact bank. That is editorial work, not template-filling, and it is capped by
how much real material exists.

**The existing hard rules in `CLAUDE.md` are already the defense:** measured
cadence, fact-bank sourcing, mandatory human review before publish, and the
duplicate check. Do not relax them for volume.

---

## On-page mechanics

- **Title:** 55 to 60 characters, keyword front-loaded. Keep it semantically aligned with the H1, because Google rewrites the title tag when the two diverge. `wp_create_content` warns above 60.
- **Meta description:** under 155 characters. Google rewrites these often, so treat it as a CTR nudge, not a ranking lever. Warned above 155.
- **One H1 per page.** WordPress renders the post title as the H1, so body headings start at H2. The converter warns if an `<h1>` appears in the body.
- **Alt text on every image**, descriptive rather than keyword-stuffed. `wp_upload_media` requires it, and writes warn when an `<img>` lacks it.
- **Never lazy-load the lead image.** It is usually the LCP element and lazy-loading it directly harms Core Web Vitals. Lazy-load everything below the fold.
- **Internal links:** one minimum per the SOP, sourced from `content/blog-index.md` rather than memory. Topic clusters (a pillar page per category, posts linking up, pillar linking down) work at this site's size and are worth building toward as the post count grows.
- **INP** (which replaced FID) is mostly a theme and plugin concern. The one content-level lever: do not embed heavy third-party widgets in post bodies.

---

## Sources

Findings were assembled from search-result summaries citing Google Search
Central, schema.org and the Princeton GEO study. Direct fetches to
`developers.google.com` and `support.google.com` were blocked by network policy
during research, so the primary sources were not read firsthand. Everything
above was corroborated across three or more independent secondary sources, but
**spot-check the dated claims against Google's own documentation** before making
an expensive decision on one.
