/**
 * Google Search Console tools.
 *
 * Scoped to what actually changes editorial decisions: which queries the site
 * already gets impressions for, which pages underperform their impressions, and
 * where a small push would move a result onto page one. Deliberately not a
 * general wrapper around the whole API.
 *
 * Everything here is read-only. The OAuth scope is `webmasters.readonly`, so
 * these tools cannot change anything in Search Console even if asked to.
 */

import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { daysAgo, DATA_LAG_DAYS, round } from "./gsc-client.mjs";
import { REPO_ROOT } from "../wordpress/wp-client.mjs";

/**
 * Confirmed Google ranking updates overlapping a date window.
 *
 * The mistake this prevents: seeing traffic move and attributing it to
 * something Canyon did, when a core update rolled out across the whole web that
 * week. Correlation is not proof either way, but not knowing an update happened
 * guarantees the wrong conclusion.
 */
function updatesBetween(startDate, endDate) {
  const path = resolve(REPO_ROOT, "data", "google-updates.json");
  if (!existsSync(path)) return null;

  let data;
  try {
    data = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }

  const overlapping = (data.updates || []).filter(
    (update) => update.date >= startDate && update.date <= endDate,
  );

  // A stale ledger reporting "no updates" is worse than no ledger, because it
  // reads as evidence rather than as absence of data. Say so explicitly.
  const verifiedAt = data.last_verified;
  const ageDays = verifiedAt
    ? Math.floor((Date.now() - new Date(verifiedAt).getTime()) / 86400000)
    : null;
  const stale = ageDays !== null && ageDays > 120;

  return {
    last_verified: verifiedAt,
    ...(stale
      ? {
          STALE: `The update ledger was last verified ${ageDays} days ago, so it may not cover this window. Treat "no updates" as unknown rather than as no update. Refresh data/google-updates.json.`,
        }
      : {}),
    overlapping,
    ...(overlapping.length === 0 && !stale
      ? { note: "No confirmed Google update in this window, so a change here is more likely to be yours." }
      : {}),
  };
}

/** Default window: 3 months, ending where the data is actually complete. */
function defaultRange(args = {}) {
  return {
    startDate: args.start_date || daysAgo(90 + DATA_LAG_DAYS),
    endDate: args.end_date || daysAgo(DATA_LAG_DAYS),
  };
}

function emptyNote(range) {
  return (
    `No data for ${range.startDate} to ${range.endDate}. For a young site this usually means ` +
    `the pages have not accumulated impressions yet rather than that something is broken. ` +
    `Search Console also lags about ${DATA_LAG_DAYS} days, and only reports queries above a ` +
    `privacy threshold, so low-volume long-tail terms are omitted entirely.`
  );
}

export const TOOLS = [
  {
    name: "gsc_list_sites",
    description:
      "List the Search Console properties this Google account can read, with the exact property strings. Use this first to confirm access and to get the value for GSC_SITE_URL.",
    inputSchema: { type: "object", properties: {} },
    handler: async (client) => {
      const result = await client.listSites();
      const sites = (result?.siteEntry || []).map((entry) => ({
        site_url: entry.siteUrl,
        permission: entry.permissionLevel,
      }));
      return {
        configured_site: client.siteUrl || "(GSC_SITE_URL not set)",
        sites,
        note:
          sites.length === 0
            ? "This Google account has no Search Console properties. Verify the site in Search Console first, using the same account you authorized."
            : "GSC_SITE_URL must match one of these strings exactly, including any trailing slash or sc-domain: prefix.",
      };
    },
  },

  {
    name: "gsc_top_queries",
    description:
      "The search queries actually bringing impressions and clicks to the site. This is real demand data, unlike keyword-tool estimates. Use it to ground topic proposals and to see which phrases the site already has a foothold on.",
    inputSchema: {
      type: "object",
      properties: {
        start_date: { type: "string", description: "YYYY-MM-DD. Defaults to 90 days ago." },
        end_date: { type: "string", description: "YYYY-MM-DD. Defaults to 3 days ago, since data lags." },
        limit: { type: "number", description: "Rows to return. Defaults to 25." },
        contains: { type: "string", description: "Only queries containing this substring." },
        page: { type: "string", description: "Only queries for this exact page URL." },
      },
    },
    handler: async (client, args) => {
      const range = defaultRange(args);
      const filters = [];
      if (args.contains) filters.push({ dimension: "query", operator: "contains", expression: args.contains });
      if (args.page) filters.push({ dimension: "page", operator: "equals", expression: args.page });

      const rows = await client.query({ ...range, dimensions: ["query"], rowLimit: args.limit || 25, filters });
      return {
        range,
        count: rows.length,
        ...(rows.length === 0 ? { note: emptyNote(range) } : {}),
        queries: rows,
      };
    },
  },

  {
    name: "gsc_page_performance",
    description:
      "Clicks, impressions, CTR and average position per page. Use it to see which posts earn traffic and which are invisible, and to check how a specific post is doing after publishing.",
    inputSchema: {
      type: "object",
      properties: {
        start_date: { type: "string", description: "YYYY-MM-DD. Defaults to 90 days ago." },
        end_date: { type: "string", description: "YYYY-MM-DD. Defaults to 3 days ago." },
        limit: { type: "number", description: "Rows to return. Defaults to 25." },
        page: { type: "string", description: "One exact page URL. Also returns that page's top queries." },
      },
    },
    handler: async (client, args) => {
      const range = defaultRange(args);

      if (args.page) {
        const filters = [{ dimension: "page", operator: "equals", expression: args.page }];
        const [totals, queries] = await Promise.all([
          client.query({ ...range, dimensions: [], rowLimit: 1, filters }),
          client.query({ ...range, dimensions: ["query"], rowLimit: args.limit || 15, filters }),
        ]);
        return {
          range,
          page: args.page,
          totals: totals[0] || null,
          ...(totals.length === 0 ? { note: emptyNote(range) } : {}),
          top_queries: queries,
        };
      }

      const rows = await client.query({ ...range, dimensions: ["page"], rowLimit: args.limit || 25 });
      return {
        range,
        count: rows.length,
        ...(rows.length === 0 ? { note: emptyNote(range) } : {}),
        pages: rows,
      };
    },
  },

  {
    name: "gsc_opportunities",
    description:
      "The highest-leverage report here. Finds three things: striking-distance queries ranking just off page one, pages with impressions but a poor click-through rate (a title or meta description problem, not a content problem), and queries the site ranks for with no dedicated page. Use this before proposing topics or rewriting a title.",
    inputSchema: {
      type: "object",
      properties: {
        start_date: { type: "string", description: "YYYY-MM-DD. Defaults to 90 days ago." },
        end_date: { type: "string", description: "YYYY-MM-DD. Defaults to 3 days ago." },
        min_impressions: {
          type: "number",
          description: "Ignore rows below this many impressions. Defaults to 10, which suits a small site.",
        },
      },
    },
    handler: async (client, args) => {
      const range = defaultRange(args);
      const floor = args.min_impressions ?? 10;

      const [queries, pages] = await Promise.all([
        client.query({ ...range, dimensions: ["query"], rowLimit: 500 }),
        client.query({ ...range, dimensions: ["page"], rowLimit: 200 }),
      ]);

      if (queries.length === 0 && pages.length === 0) {
        return { range, note: emptyNote(range) };
      }

      const eligible = queries.filter((row) => row.impressions >= floor);

      // Positions 5 to 20: close enough that better targeting moves them up,
      // far enough that they are not already winning.
      const strikingDistance = eligible
        .filter((row) => row.position >= 5 && row.position <= 20)
        .sort((a, b) => b.impressions - a.impressions)
        .slice(0, 20);

      // Ranking well but not being clicked is a title/meta problem.
      const poorCtr = eligible
        .filter((row) => row.position <= 10 && row.ctr < 2)
        .sort((a, b) => b.impressions - a.impressions)
        .slice(0, 15);

      const weakPages = pages
        .filter((row) => row.impressions >= floor * 2 && row.ctr < 1.5)
        .sort((a, b) => b.impressions - a.impressions)
        .slice(0, 15);

      return {
        range,
        min_impressions: floor,
        totals: {
          queries_seen: queries.length,
          above_floor: eligible.length,
          clicks: round(eligible.reduce((sum, row) => sum + row.clicks, 0)),
          impressions: round(eligible.reduce((sum, row) => sum + row.impressions, 0)),
        },
        striking_distance: {
          what: "Ranking 5 to 20. A sharper, better-targeted post can move these onto page one.",
          rows: strikingDistance,
        },
        low_ctr_queries: {
          what: "Ranking on page one but rarely clicked. Fix the title and meta description, not the content.",
          rows: poorCtr,
        },
        low_ctr_pages: {
          what: "Pages earning impressions but almost no clicks. Same diagnosis, at page level.",
          rows: weakPages,
        },
        next_step:
          "Cross-reference striking_distance against content/blog-index.md. A query with real impressions and no " +
          "dedicated post is the best possible topic proposal: demand is proven rather than guessed.",
      };
    },
  },

  {
    name: "gsc_compare_periods",
    description:
      "Compare two equal-length periods to see whether the site is gaining or losing. Use after publishing a batch of posts, or when checking whether an edit helped. Also reports any confirmed Google ranking update that overlaps the window, so a site-wide movement is not mistaken for the result of an edit.",
    inputSchema: {
      type: "object",
      properties: {
        days: { type: "number", description: "Length of each period in days. Defaults to 28." },
        dimension: {
          type: "string",
          enum: ["query", "page", "none"],
          description: "Break down by query or page, or none for site totals. Defaults to page.",
        },
        limit: { type: "number", description: "Rows to return. Defaults to 20." },
      },
    },
    handler: async (client, args) => {
      const days = args.days || 28;
      const dimension = args.dimension || "page";
      const dimensions = dimension === "none" ? [] : [dimension];

      const recent = { startDate: daysAgo(days + DATA_LAG_DAYS), endDate: daysAgo(DATA_LAG_DAYS) };
      const prior = { startDate: daysAgo(days * 2 + DATA_LAG_DAYS), endDate: daysAgo(days + DATA_LAG_DAYS + 1) };

      const [now, before] = await Promise.all([
        client.query({ ...recent, dimensions, rowLimit: 500 }),
        client.query({ ...prior, dimensions, rowLimit: 500 }),
      ]);

      const googleUpdates = updatesBetween(prior.startDate, recent.endDate);

      if (dimension === "none") {
        return {
          recent_period: recent,
          prior_period: prior,
          recent: now[0] || null,
          prior: before[0] || null,
          ...(googleUpdates ? { google_updates: googleUpdates } : {}),
        };
      }

      const priorByKey = new Map(before.map((row) => [row[dimension], row]));
      const rows = now
        .map((row) => {
          const was = priorByKey.get(row[dimension]);
          return {
            [dimension]: row[dimension],
            clicks: row.clicks,
            clicks_change: row.clicks - (was?.clicks || 0),
            impressions: row.impressions,
            impressions_change: row.impressions - (was?.impressions || 0),
            position: row.position,
            position_change: was ? round(was.position - row.position, 1) : null,
            is_new: !was,
          };
        })
        .sort((a, b) => Math.abs(b.clicks_change) - Math.abs(a.clicks_change))
        .slice(0, args.limit || 20);

      return {
        recent_period: recent,
        prior_period: prior,
        note: "position_change is positive when the ranking improved (moved closer to 1).",
        ...(googleUpdates ? { google_updates: googleUpdates } : {}),
        rows,
      };
    },
  },
];
