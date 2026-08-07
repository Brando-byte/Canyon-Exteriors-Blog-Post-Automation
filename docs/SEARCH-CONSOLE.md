# Google Search Console

Optional. Everything else in this repo works without it.

**What it adds:** real data on what people actually search to reach
canyonexteriors.com. Keyword tools sell estimates for phrases you might rank
for. Search Console reports the queries you *already* get impressions on, which
is the difference between guessing at a topic and knowing there is demand.

**Cost:** free. The API has no billing, only quotas, and they are far beyond
what a site this size uses.

---

## One-time setup

### 1. Confirm the property exists

Open [search.google.com/search-console](https://search.google.com/search-console)
and check that canyonexteriors.com is verified there.

If it is not, verify it first. The easiest route for a WordPress site is the
HTML tag method, or DNS verification if you control the domain records. Note
**which Google account** you use, because you must authorize with the same one.

### 2. Create Google Cloud credentials

The API needs OAuth credentials. This is a one-time, free setup.

1. **Create a project** at [console.cloud.google.com/projectcreate](https://console.cloud.google.com/projectcreate).
   Any name. `canyon-seo` is fine.

2. **Enable the API** at
   [console.cloud.google.com/apis/library/searchconsole.googleapis.com](https://console.cloud.google.com/apis/library/searchconsole.googleapis.com).
   Confirm your new project is selected in the top bar, then click **Enable**.

3. **Configure the consent screen** at
   [console.cloud.google.com/apis/credentials/consent](https://console.cloud.google.com/apis/credentials/consent).
   - User type: **External**
   - Fill in an app name and your own email for both contact fields
   - Add your own Google account under **Test users**
   - Then click **PUBLISH APP**

   > **Publishing is the step people skip, and it is the one that matters.**
   > While the consent screen sits in Testing mode, Google expires refresh
   > tokens after **7 days**, so this breaks every single week. Publishing an
   > External app that only you use requires no verification review. It just
   > stops the 7-day expiry.

4. **Create the OAuth client** at
   [console.cloud.google.com/apis/credentials](https://console.cloud.google.com/apis/credentials).
   - **Create Credentials → OAuth client ID**
   - Application type: **Desktop app**
   - Copy the **Client ID** and **Client secret**

5. **Add them to `.env`:**

   ```
   GSC_CLIENT_ID=xxxxx.apps.googleusercontent.com
   GSC_CLIENT_SECRET=xxxxx
   ```

### 3. Authorize

```bash
npm run gsc-auth
```

It prints a URL. Open it, approve access with the same Google account that owns
the Search Console property, and the script catches the redirect automatically.
Nothing to copy out of the address bar.

Google will warn that the app is not verified. That is expected for an app you
made for yourself. Click **Advanced**, then **Go to ... (unsafe)**.

The script then lists the properties your account can read and offers to append
`GSC_REFRESH_TOKEN` and `GSC_SITE_URL` to `.env`.

### 4. Verify

```bash
npm run gsc-auth -- --list
```

Your property should appear with `<- configured` beside it.

> **`GSC_SITE_URL` must match the property string exactly**, character for
> character. Search Console has two property types and they are written
> differently:
>
> - Domain property: `sc-domain:canyonexteriors.com`
> - URL-prefix property: `https://canyonexteriors.com/` (**with** the trailing slash)
>
> A mismatch produces a 404 that looks like a permissions problem. The `--list`
> output shows the exact strings.

---

## What you get

Five read-only tools. The OAuth scope is `webmasters.readonly`, so they cannot
change anything in Search Console even if asked.

| Tool | Use it for |
| --- | --- |
| `gsc_list_sites` | Confirm access, get the exact property string |
| `gsc_top_queries` | What people actually search to find the site |
| `gsc_page_performance` | Clicks, impressions, CTR and position per page, or per query for one page |
| `gsc_opportunities` | The one that matters. See below. |
| `gsc_compare_periods` | Whether things improved after publishing or editing |

### `gsc_opportunities`

Three reports in one call:

**Striking distance** — queries ranking 5 to 20. Close enough that a sharper,
better-targeted post moves them onto page one, far enough that they are not
already winning. For a young site this is the highest-return list there is.

**Low CTR queries** — ranking on page one but rarely clicked. That is a title
and meta description problem, not a content problem. Cheap to fix, and it does
not require writing anything new.

**Low CTR pages** — the same diagnosis at page level.

The real move is cross-referencing striking distance against
`content/blog-index.md`. A query with genuine impressions and no dedicated post
is the best topic proposal available: demand is proven rather than guessed. The
`seo-analyst` subagent does this automatically during `/blog-ideas`.

---

## Reading the data honestly

**Data lags 2 to 3 days.** Every tool here defaults to a window ending 3 days
back for that reason. If you ask for yesterday you will get nothing and it will
look like a traffic collapse.

**Low-volume queries are omitted entirely.** Google withholds queries below a
privacy threshold, so the long tail is invisible. Your real query count is higher
than what is reported. This matters for a small site: absence of a query in the
report is not evidence nobody searched it.

**Average position is an average.** A position of 8.5 might mean consistently 8th,
or 3rd for one query and 15th for another. Break down by query before drawing a
conclusion.

**Impressions without clicks is not automatically a failure.** Ranking 15th for a
high-volume term produces impressions and no clicks, and that is normal, not
broken.

---

## Troubleshooting

| Error | Cause and fix |
| --- | --- |
| `invalid_grant` | Usually the consent screen is still in Testing mode, so the token expired after 7 days. Publish the app, then re-run `npm run gsc-auth`. Also happens if access was revoked or the Google password changed. |
| `403` | The authorized account cannot read this property, or the API is not enabled in the Cloud project. Run `npm run gsc-auth -- --list` to see what it can actually read. |
| `404` | `GSC_SITE_URL` does not match the property string exactly. Check the trailing slash and the `sc-domain:` prefix. |
| Empty results everywhere | Usually genuine for a young site. Widen the range with `start_date`, and confirm in the Search Console web UI that data exists at all. |
| `Port 8787 is in use` | Set `GSC_AUTH_PORT` to a free port in `.env` and re-run. |
| Tools missing entirely | Search Console is not configured. The server still starts and each call explains what is missing. |

---

## Security

- The scope is **read-only**. This cannot modify Search Console, submit sitemaps or request indexing.
- The refresh token lives in `.env`, which is gitignored, exactly like the WordPress password.
- Revoke access any time at [myaccount.google.com/permissions](https://myaccount.google.com/permissions). It affects nothing else in this repo.
- Deleting the three `GSC_*` lines from `.env` cleanly disables the feature.
