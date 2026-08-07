#!/usr/bin/env node
/**
 * Offline test suite. No network, no credentials required.
 *
 * Covers the logic most likely to break silently and corrupt real content:
 * markdown conversion, schedule/timezone handling, and duplicate scoring.
 *
 *   npm test
 */

import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync, rmSync, existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { markdownToBlocks, htmlToMarkdown, htmlToPlainText, countWords } from "../mcp/wordpress/markdown.mjs";
import { TOOLS_BY_NAME } from "../mcp/wordpress/tools.mjs";
import { REPO_ROOT, fieldSource } from "../mcp/wordpress/wp-client.mjs";
import { TOOLS as GSC_TOOLS } from "../mcp/search-console/tools.mjs";
import { daysAgo, DATA_LAG_DAYS, round } from "../mcp/search-console/gsc-client.mjs";

let passed = 0;
const failures = [];

function check(label, condition, detail) {
  if (condition) {
    passed += 1;
  } else {
    failures.push(`${label}${detail ? `\n    ${detail}` : ""}`);
  }
}

function equal(label, actual, expected) {
  check(label, actual === expected, `expected: ${JSON.stringify(expected)}\n    actual:   ${JSON.stringify(actual)}`);
}

// --- Markdown to blocks -------------------------------------------------------

{
  const blocks = markdownToBlocks("## Lead times\n\nSpecial orders batch **twice a month**.");
  check("heading becomes an h2 block", blocks.includes("<!-- wp:heading -->\n<h2>Lead times</h2>"));
  check("paragraph becomes a paragraph block", blocks.includes("<!-- wp:paragraph -->"));
  check("bold survives", blocks.includes("<strong>twice a month</strong>"));
}

{
  const blocks = markdownToBlocks("- one\n- two\n- three");
  equal("list produces three list-item blocks", (blocks.match(/<!-- wp:list-item -->/g) || []).length, 3);
  check("unordered list is a ul", blocks.includes('<ul class="wp-block-list">'));
}

{
  const blocks = markdownToBlocks("1. first\n2. second");
  check("ordered list carries the ordered attribute", blocks.includes('<!-- wp:list {"ordered":true} -->'));
  check("ordered list is an ol", blocks.includes('<ol class="wp-block-list">'));
}

{
  const blocks = markdownToBlocks("See the [spec sheet](https://example.com/a) and [our page](/pro-account).");
  check("external link gets rel", blocks.includes('href="https://example.com/a" rel="noreferrer noopener"'));
  check("internal link gets no rel", blocks.includes('<a href="/pro-account">our page</a>'));
}

{
  const blocks = markdownToBlocks("Costs 5 < 10 & rising > ever");
  check("bare angle brackets are escaped", blocks.includes("5 &lt; 10 &amp; rising &gt; ever"));
}

{
  const blocks = markdownToBlocks("| A | B |\n| --- | --- |\n| 1 | **2** |");
  check("table becomes a wp:table block", blocks.includes("<!-- wp:table -->"));
  check("header cells use th", blocks.includes("<th>A</th>"));
  check("body cells use td", blocks.includes("<td>1</td>"));
  check("inline markup survives inside cells", blocks.includes("<strong>2</strong>"));
  equal("table round-trips back to markdown", htmlToMarkdown(blocks).split("\n")[0], "| A | B |");
}

{
  const notATable = markdownToBlocks("Costs | benefits are discussed below.");
  check("a stray pipe is not treated as a table", !notATable.includes("wp:table"));
}

{
  const already = markdownToBlocks("## Hi");
  equal("conversion is idempotent", markdownToBlocks(already), already);
}

{
  const blocks = markdownToBlocks('![Ascend siding on a Twin Falls home](https://x.test/a.jpg)');
  check("standalone image becomes an image block", blocks.includes("<!-- wp:image -->"));
  check("alt text is preserved", blocks.includes('alt="Ascend siding on a Twin Falls home"'));
}

// --- HTML back to markdown ----------------------------------------------------

{
  const html = '<!-- wp:heading --><h2>Soffit</h2><!-- /wp:heading --><p>Vents move <strong>3.9</strong> sq in.</p>';
  const md = htmlToMarkdown(html);
  check("block comments are stripped", !md.includes("wp:"));
  check("heading round-trips", md.includes("## Soffit"));
  check("bold round-trips", md.includes("**3.9**"));
}

{
  const md = htmlToMarkdown("<ul><li>alpha</li><li>beta</li></ul>");
  equal("list items stay tight", md, "- alpha\n- beta");
}

{
  equal("entities are decoded", htmlToPlainText("<p>Bob&#039;s &amp; Sons</p>"), "Bob's & Sons");
  equal("word count ignores markup", countWords("<p>one two three</p>"), 3);
}

// --- Scheduling and timezone handling ----------------------------------------

const createTool = TOOLS_BY_NAME.get("wp_create_content");

/** Captures the payload the tool would send, without touching the network. */
function fakeClient() {
  const calls = [];
  return {
    siteUrl: "https://example.test",
    calls,
    post: async (path, body) => {
      calls.push({ path, body });
      return { data: { id: 1, type: "post", status: body.status || "draft", slug: "s", title: { rendered: "t" }, link: "https://example.test/s" } };
    },
  };
}

{
  const client = fakeClient();
  await createTool.handler(client, { title: "T", content: "hi" });
  equal("create defaults to draft", client.calls[0].body.status, "draft");
}

{
  const client = fakeClient();
  const future = new Date(Date.now() + 7 * 86400e3).toISOString().slice(0, 19);
  await createTool.handler(client, { title: "T", content: "hi", status: "publish", date: future });
  equal("future date upgrades publish to future", client.calls[0].body.status, "future");
  equal("naive local time is sent as date", client.calls[0].body.date, future);
  check("naive local time does not set date_gmt", client.calls[0].body.date_gmt === undefined);
}

{
  const client = fakeClient();
  const past = new Date(Date.now() - 86400e3).toISOString().slice(0, 19);
  await createTool.handler(client, { title: "T", content: "hi", status: "publish", date: past });
  equal("past date stays publish", client.calls[0].body.status, "publish");
}

{
  const client = fakeClient();
  await createTool.handler(client, { title: "T", content: "hi", status: "publish", date: "2099-01-15T09:00:00-07:00" });
  const body = client.calls[0].body;
  equal("offset-bearing date converts to UTC", body.date_gmt, "2099-01-15T16:00:00");
  check("offset-bearing date does not also set local date", body.date === undefined);
}

{
  const client = fakeClient();
  await createTool.handler(client, { title: "T", content: "# Head", content_format: "html" });
  equal("html passthrough is not converted", client.calls[0].body.content, "# Head");
}

// --- fieldSource: raw vs rendered --------------------------------------------
//
// Regression guard. Preferring `rendered` here silently destroys Gutenberg
// block structure on every edit, so these assertions matter more than they look.

{
  const editContext = {
    raw: "<!-- wp:paragraph -->\n<p>Hi</p>\n<!-- /wp:paragraph -->",
    rendered: "<p>Hi</p>",
  };
  equal("fieldSource prefers raw over rendered", fieldSource(editContext), editContext.raw);
  check("raw keeps block comments", fieldSource(editContext).includes("<!-- wp:"));

  equal("falls back to rendered when raw absent", fieldSource({ rendered: "<p>x</p>" }), "<p>x</p>");
  equal("falls back to rendered when raw is empty", fieldSource({ raw: "", rendered: "auto excerpt" }), "auto excerpt");
  equal("passes plain strings through", fieldSource("plain"), "plain");
  equal("handles null", fieldSource(null), "");
  equal("handles undefined", fieldSource(undefined), "");
}

// --- Write-time warnings ------------------------------------------------------

{
  const client = fakeClient();
  const result = await createTool.handler(client, {
    title: "T",
    content: "# Body heading\n\nSome copy with an em dash — right here.",
  });
  const joined = (result.warnings || []).join(" | ");
  check("warns about an h1 in the body", /h1/i.test(joined), joined);
  check("warns about an em dash", /em dash/i.test(joined), joined);
}

{
  const client = fakeClient();
  const result = await createTool.handler(client, {
    title: "T",
    content: "text",
    meta: { _yoast_wpseo_metadesc: "hello", rank_math_title: "x", safe_key: "y" },
  });
  const joined = (result.warnings || []).join(" | ");
  check("warns that SEO plugin meta silently no-ops", /NOT exposed to the REST API/.test(joined), joined);
  check("names the offending keys", joined.includes("_yoast_wpseo_metadesc") && joined.includes("rank_math_title"));
  check("does not flag unrelated meta keys", !joined.includes("safe_key"));
}

{
  const client = fakeClient();
  const result = await createTool.handler(client, {
    title: "T",
    content: '<figure><img src="a.jpg"/></figure>',
    content_format: "html",
  });
  check("warns about a missing alt attribute", /alt text/i.test((result.warnings || []).join(" ")));
}

{
  const client = fakeClient();
  const result = await createTool.handler(client, { title: "T", content: "clean copy, no problems here" });
  check("clean content produces no warnings", result.warnings === undefined, JSON.stringify(result.warnings));
}

// --- Escape hatch -------------------------------------------------------------

{
  const restTool = TOOLS_BY_NAME.get("wp_rest_request");
  const client = {
    siteUrl: "https://example.test",
    request: async (method, path, opts) => ({
      data: { method, path, query: opts.query },
      total: null,
      totalPages: null,
    }),
  };
  const result = await restTool.handler(client, { path: "/wp/v2/settings" });
  equal("escape hatch defaults to GET", result.method, "GET");
  equal("escape hatch strips the leading slash", result.path, "wp/v2/settings");

  let rejected = false;
  try {
    await restTool.handler(client, { path: "https://evil.test/wp-json/wp/v2/users" });
  } catch {
    rejected = true;
  }
  check("escape hatch refuses an absolute URL", rejected);
}

// --- Publish guard hook -------------------------------------------------------

{
  const hook = resolve(REPO_ROOT, ".claude", "hooks", "guard-publish.mjs");
  const ask = (event) => {
    const run = spawnSync(process.execPath, [hook], { input: JSON.stringify(event), encoding: "utf8" });
    if (!run.stdout.trim()) return null;
    return JSON.parse(run.stdout).hookSpecificOutput;
  };

  equal(
    "hook allows a draft create",
    ask({ tool_name: "mcp__wordpress__wp_create_content", tool_input: { status: "draft" } })?.permissionDecision,
    "allow",
  );
  equal(
    "hook stops a publish",
    ask({ tool_name: "mcp__wordpress__wp_create_content", tool_input: { status: "publish" } })?.permissionDecision,
    "ask",
  );
  equal(
    "hook stops a schedule",
    ask({ tool_name: "mcp__wordpress__wp_update_content", tool_input: { id: 1, status: "future" } })?.permissionDecision,
    "ask",
  );
  equal(
    "hook blocks permanent deletion",
    ask({ tool_name: "mcp__wordpress__wp_trash_content", tool_input: { id: 1, force: true } })?.permissionDecision,
    "deny",
  );
  equal(
    "hook allows a read-only escape-hatch call",
    ask({ tool_name: "mcp__wordpress__wp_rest_request", tool_input: { path: "wp/v2/settings" } })?.permissionDecision,
    "allow",
  );
  equal(
    "hook stops an escape-hatch write",
    ask({ tool_name: "mcp__wordpress__wp_rest_request", tool_input: { path: "wp/v2/settings", method: "POST" } })
      ?.permissionDecision,
    "ask",
  );
  check("hook defers on a plain content update", ask({ tool_name: "mcp__wordpress__wp_update_content", tool_input: { id: 1, content: "x" } }) === null);
  check("hook ignores unrelated tools", ask({ tool_name: "Read", tool_input: {} }) === null);
  check("hook fails open on malformed input", ask({ nonsense: true }) === null);
}

// --- Prose check --------------------------------------------------------------
//
// The value of this script is discrimination: it must flag generated-sounding
// prose and stay quiet on good Canyon-voice prose. A checker that fires on
// everything gets ignored, which is worse than not having one.

{
  const script = resolve(REPO_ROOT, "scripts", "prose-check.mjs");
  const tmp = resolve(REPO_ROOT, ".scratch");
  mkdirSync(tmp, { recursive: true });

  const runProse = (markdown) => {
    const file = resolve(tmp, `prose-test-${Math.random().toString(36).slice(2)}.md`);
    writeFileSync(file, markdown, "utf8");
    const run = spawnSync(process.execPath, [script, "--json", file], { encoding: "utf8" });
    rmSync(file, { force: true });
    return JSON.parse(run.stdout);
  };

  {
    const clean = runProse(
      "## Ascend ships 14 pieces per box\n\n" +
        "Straight answer: the 7 inch plank runs 14 pieces to a box. Plan elevations off\nthat number.\n\n" +
        "Special orders batch twice a month. Miss the batch and you wait three to four\nweeks.\n\n" +
        "## What crews notice\n\nThe panels are light. One person can hang a course that would take two in fiber\ncement.\n",
    );
    equal("clean draft has no blocking issues", clean.blocking, 0);
    equal("clean draft has no house-style violations", clean.house_style_violations.length, 0);
    equal("clean draft has no structural findings", clean.second_order.length, 0);
  }

  {
    const result = runProse("We stock siding, soffit, and fascia.\n");
    equal("Oxford comma in a real list is caught", result.house_style_violations.length, 1);
  }

  {
    // The classic false positive: same comma shape, contrastive clause, not a list.
    const result = runProse("Plan off that, not off square footage, or you will run short.\n");
    equal("contrastive clause is not mistaken for an Oxford comma", result.house_style_violations.length, 0);
  }

  {
    const result = runProse("The finish held up well — better than we expected.\n");
    equal("em dash is caught", result.house_style_violations.length, 1);
    equal("em dash names the right rule", result.house_style_violations[0].rule, "em dash");
  }

  {
    const result = runProse("When it comes to siding, it's important to note that we leverage synergy.\n");
    const terms = result.first_order.map((f) => f.term);
    check("AI tell is caught", terms.includes("when it comes to"), terms.join(","));
    check("stiff phrase is caught", terms.includes("it's important to note"));
    check("corporate jargon is caught", terms.includes("synergy") && terms.includes("leverage"));
  }

  {
    const questionHeadings = runProse(
      "## Why does color matter?\n\nText here.\n\n## Why do lead times slip?\n\nMore text.\n\n" +
        "## Why should you care?\n\nEven more.\n\n## What we stock\n\nFinal text.\n",
    );
    const patterns = questionHeadings.second_order.map((o) => o.pattern);
    check("question-cadence headings are flagged", patterns.includes("question-cadence headings"), patterns.join(","));
    check("repeated heading opener is flagged", patterns.includes("repeated heading opener"));
  }

  {
    const metronome = runProse(
      "The panels expand less, they hold color, and they resist heat.\n" +
        "The install goes faster, the crew needs fewer, and the finish looks clean.\n" +
        "The boxes ship complete, the trim matches exact, and the job wraps sooner.\n",
    );
    check(
      "three-clause rhythm is flagged",
      metronome.second_order.some((o) => o.pattern === "three-clause rhythm"),
      JSON.stringify(metronome.second_order.map((o) => o.pattern)),
    );
  }

  {
    const hedged = runProse("The panels may often behave differently and could possibly warp.\n");
    check(
      "hedge stacking is flagged",
      hedged.second_order.some((o) => o.pattern === "hedge stacking"),
    );
  }

  {
    const padded = runProse(
      "- Ships fourteen pieces per box covering a standard elevation nicely\n" +
        "- Colors typically hold up well in the summer sun without fading\n" +
        "- Trim pieces are matched exactly so the exterior looks properly unified\n" +
        "- Panels are lightweight enough that fewer hands are needed here\n",
    );
    check(
      "uniform list items are flagged",
      padded.second_order.some((o) => o.pattern === "symmetric list bloat"),
    );
  }

  {
    const summary = runProse("The bottom line is that it works. Simply put, it holds up.\n");
    equal(
      "explicit summary openers are flagged",
      summary.second_order.filter((o) => o.pattern === "explicit summary opener").length,
      2,
    );
  }

  {
    // Code blocks and tables are not prose and must not be scored as rhythm.
    const fenced = runProse("```\nconst a = 1;\nconst b = 2;\n```\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n");
    equal("code and tables are excluded from prose analysis", fenced.second_order.length, 0);
    equal("code and tables produce no word count", fenced.words, 0);
  }
}

// --- Internal link graph ------------------------------------------------------

{
  const script = resolve(REPO_ROOT, "scripts", "link-graph.mjs");
  const indexPath = resolve(REPO_ROOT, "content", "blog-index.jsonl");
  const postsDir = resolve(REPO_ROOT, "content", "posts");
  const hadIndex = existsSync(indexPath);
  const backup = hadIndex ? readFileSync(indexPath, "utf8") : null;

  const entry = (id, slug, title) => ({
    id, type: "post", status: "publish", slug, title,
    url: `https://canyonexteriors.com/${slug}/`,
    summary: "s", summary_source: "auto", content_hash: `h${id}`, word_count: 100,
  });

  const fixtures = [entry(1, "alpha", "Alpha"), entry(2, "beta", "Beta"), entry(3, "gamma", "Gamma")];
  writeFileSync(indexPath, fixtures.map((e) => JSON.stringify(e)).join("\n") + "\n", "utf8");

  const written = [];
  const writePost = (slug, body) => {
    const file = resolve(postsDir, `post-${slug}.md`);
    writeFileSync(file, `---\nid: 1\ntype: post\ntitle: "t"\nslug: ${slug}\nstatus: publish\n---\n\n${body}\n`, "utf8");
    written.push(file);
  };

  writePost("alpha", "See [beta](https://canyonexteriors.com/beta/) and [gone](/no-such-slug/). Spec: [Alside](https://alside.com/x).");
  writePost("beta", "No internal links. Only [Gentek](https://gentek.com/y).");
  writePost("gamma", "Nothing links here and I link nowhere.");

  const run = spawnSync(process.execPath, [script, "--json"], { encoding: "utf8" });
  const graph = JSON.parse(run.stdout);

  const orphanSlugs = graph.orphans.map((o) => o.slug).sort();
  equal("orphans are detected", orphanSlugs.join(","), "alpha,gamma");
  check("a linked-to post is not an orphan", !orphanSlugs.includes("beta"));

  equal("dead internal links are detected", graph.dead.length, 1);
  equal("dead link names the missing slug", graph.dead[0].slug, "no-such-slug");

  equal("one-way links are detected", graph.one_way.length, 1);
  equal("one-way link direction is right", `${graph.one_way[0].from}->${graph.one_way[0].to}`, "alpha->beta");

  equal("posts with no outbound internal link are listed", graph.no_outbound.sort().join(","), "beta,gamma");
  equal("posts with no external link are listed", graph.no_external.join(","), "gamma");

  check("external links are not treated as internal", !graph.dead.some((d) => d.href.includes("alside.com")));
  equal("site host is derived from the index", graph.site, "canyonexteriors.com");

  for (const file of written) rmSync(file, { force: true });
  if (hadIndex) writeFileSync(indexPath, backup, "utf8");
  else rmSync(indexPath, { force: true });
}

// --- Google update ledger -----------------------------------------------------

{
  const ledgerPath = resolve(REPO_ROOT, "data", "google-updates.json");
  check("the update ledger exists", existsSync(ledgerPath));

  const ledger = JSON.parse(readFileSync(ledgerPath, "utf8"));
  check("ledger records when it was last verified", Boolean(ledger.last_verified));
  check("ledger has entries", (ledger.updates || []).length > 0);
  check(
    "every entry carries a source URL",
    ledger.updates.every((update) => /^https?:\/\//.test(update.source || "")),
  );
  check(
    "every entry is dated ISO",
    ledger.updates.every((update) => /^\d{4}-\d{2}-\d{2}$/.test(update.date)),
  );
  check(
    "entries are sorted by date",
    ledger.updates.every((update, index) => index === 0 || ledger.updates[index - 1].date <= update.date),
  );
  check(
    "irrelevant update kinds were filtered out",
    !ledger.updates.some((update) => ["product", "discover", "merchant"].includes(update.kind)),
  );
}

// --- Search Console -----------------------------------------------------------

{
  check("daysAgo returns an ISO date", /^\d{4}-\d{2}-\d{2}$/.test(daysAgo(5)));
  check("daysAgo(0) is later than daysAgo(30)", daysAgo(0) > daysAgo(30));
  equal("round trims to given places", round(0.123456 * 100, 2), 12.35);
}

{
  const byName = new Map(GSC_TOOLS.map((tool) => [tool.name, tool]));

  /** Records the query options a tool would send. */
  function fakeGsc(rows = []) {
    const queries = [];
    return {
      siteUrl: "sc-domain:example.test",
      queries,
      listSites: async () => ({
        siteEntry: [{ siteUrl: "sc-domain:example.test", permissionLevel: "siteOwner" }],
      }),
      query: async (options) => {
        queries.push(options);
        return typeof rows === "function" ? rows(options) : rows;
      },
    };
  }

  {
    const client = fakeGsc();
    await byName.get("gsc_top_queries").handler(client, {});
    const sent = client.queries[0];
    // Search Console data is incomplete for the last few days. Reporting it as
    // real reads as a traffic collapse that never happened.
    check("default window ends before the data lag", sent.endDate <= daysAgo(DATA_LAG_DAYS), sent.endDate);
    check("default window starts before it ends", sent.startDate < sent.endDate);
  }

  {
    const client = fakeGsc();
    const result = await byName.get("gsc_top_queries").handler(client, {});
    check("empty results explain themselves", /No data for/.test(result.note || ""));
  }

  {
    const client = fakeGsc([{ query: "soffit vent", clicks: 1, impressions: 40, ctr: 2.5, position: 9 }]);
    await byName.get("gsc_top_queries").handler(client, { contains: "soffit", page: "https://x.test/a" });
    const filters = client.queries[0].filters;
    equal("both filters are applied", filters.length, 2);
    check("substring filter uses contains", filters.some((f) => f.dimension === "query" && f.operator === "contains"));
    check("page filter uses equals", filters.some((f) => f.dimension === "page" && f.operator === "equals"));
  }

  {
    const rows = [
      { query: "a", clicks: 0, impressions: 200, ctr: 0, position: 12 },  // striking distance
      { query: "b", clicks: 0, impressions: 150, ctr: 0.5, position: 4 }, // page one, poor CTR
      { query: "c", clicks: 9, impressions: 100, ctr: 9, position: 2 },   // already winning
      { query: "d", clicks: 0, impressions: 3, ctr: 0, position: 11 },    // below the floor
      { query: "e", clicks: 0, impressions: 90, ctr: 0, position: 40 },   // too far back
    ];
    const client = fakeGsc((options) => (options.dimensions[0] === "query" ? rows : []));
    const result = await byName.get("gsc_opportunities").handler(client, { min_impressions: 10 });

    const striking = result.striking_distance.rows.map((r) => r.query);
    equal("striking distance is positions 5-20 only", striking.join(","), "a");
    check("below-floor rows are excluded", !striking.includes("d"));
    check("deep results are excluded", !striking.includes("e"));

    const lowCtr = result.low_ctr_queries.rows.map((r) => r.query);
    equal("low CTR finds page-one underperformers", lowCtr.join(","), "b");
    check("a well-performing query is not flagged", !lowCtr.includes("c"));
    equal("totals count only eligible rows", result.totals.above_floor, 4);
  }

  {
    let call = 0;
    const client = {
      siteUrl: "s",
      query: async () =>
        call++ === 0
          ? [{ page: "/a", clicks: 10, impressions: 100, ctr: 10, position: 5 }]
          : [{ page: "/a", clicks: 4, impressions: 80, ctr: 5, position: 9 }],
    };
    const result = await byName.get("gsc_compare_periods").handler(client, { days: 28 });
    equal("clicks delta is computed", result.rows[0].clicks_change, 6);
    // Lower position numbers are better, so an improvement must read positive.
    equal("improving rank reports a positive change", result.rows[0].position_change, 4);
    equal("known page is not marked new", result.rows[0].is_new, false);
  }

  {
    let call = 0;
    const client = {
      siteUrl: "s",
      query: async () =>
        call++ === 0 ? [{ page: "/new", clicks: 3, impressions: 20, ctr: 15, position: 7 }] : [],
    };
    const result = await byName.get("gsc_compare_periods").handler(client, {});
    equal("a page absent from the prior period is flagged new", result.rows[0].is_new, true);
    equal("position change is null with nothing to compare", result.rows[0].position_change, null);
  }

  check(
    "every GSC tool has a description and schema",
    GSC_TOOLS.every((tool) => tool.description && tool.inputSchema?.type === "object"),
  );
}

{
  // The server must start and list tools with no credentials, so a missing
  // optional integration surfaces as a clear tool error, not a dead server.
  const server = resolve(REPO_ROOT, "mcp", "search-console", "server.mjs");
  const input = [
    JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {} } }),
    JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
    JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "gsc_list_sites", arguments: {} } }),
  ].join("\n");

  const env = { ...process.env };
  delete env.GSC_CLIENT_ID;
  delete env.GSC_CLIENT_SECRET;
  delete env.GSC_REFRESH_TOKEN;

  const run = spawnSync(process.execPath, [server], { input, encoding: "utf8", timeout: 15000, env });
  const lines = run.stdout.trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));

  equal("gsc server identifies itself", lines.find((l) => l.id === 1)?.result?.serverInfo?.name, "canyon-search-console");
  equal("gsc server lists tools without credentials", lines.find((l) => l.id === 2)?.result?.tools?.length, 5);

  const call = lines.find((l) => l.id === 3)?.result;
  equal("unconfigured call is a tool error, not a crash", call?.isError, true);
  check("the error names the missing variables", /GSC_CLIENT_ID/.test(call?.content?.[0]?.text || ""));
  check("the error says the feature is optional", /optional/i.test(call?.content?.[0]?.text || ""));
}

// --- Duplicate detection ------------------------------------------------------

{
  const script = resolve(REPO_ROOT, "scripts", "check-duplicate.mjs");
  const run = spawnSync(process.execPath, [script, "--json", "ascend composite siding lead times"], {
    encoding: "utf8",
  });
  // Exit code 1 just means the index has not been synced yet, which is fine
  // in a fresh clone. Only a crash is a failure.
  check(
    "duplicate checker runs without crashing",
    run.status === 0 || (run.status === 1 && run.stderr.includes("Run `npm run sync`")),
    `status=${run.status} stderr=${run.stderr.trim().slice(0, 200)}`,
  );

  if (run.status === 0) {
    const parsed = JSON.parse(run.stdout);
    check("duplicate checker emits valid json", Array.isArray(parsed.matches));
  }
}

// --- MCP server handshake -----------------------------------------------------

{
  const server = resolve(REPO_ROOT, "mcp", "wordpress", "server.mjs");
  const input = [
    JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {} } }),
    JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
  ].join("\n");

  const run = spawnSync(process.execPath, [server], { input, encoding: "utf8", timeout: 15000 });
  const lines = run.stdout.trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));

  const init = lines.find((line) => line.id === 1);
  const list = lines.find((line) => line.id === 2);

  equal("server negotiates the protocol version", init?.result?.protocolVersion, "2025-06-18");
  equal("server identifies itself", init?.result?.serverInfo?.name, "canyon-wordpress");
  check("server advertises tools", (list?.result?.tools?.length || 0) >= 12, `got ${list?.result?.tools?.length}`);
  check(
    "every tool has a description and schema",
    (list?.result?.tools || []).every((tool) => tool.description && tool.inputSchema?.type === "object"),
  );
}

// --- Results ------------------------------------------------------------------

console.log(`\n${passed} passed, ${failures.length} failed\n`);
if (failures.length) {
  for (const failure of failures) console.log(`  FAIL  ${failure}`);
  console.log("");
  process.exit(1);
}
console.log("All tests passed.\n");
