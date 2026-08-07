/**
 * Tool definitions and handlers for the WordPress MCP server.
 *
 * Design notes:
 * - Posts and pages share one set of CRUD tools via a `type` parameter, because
 *   they are the same thing in the WordPress REST API. Fewer tools means fewer
 *   tokens spent on schemas in every single request.
 * - Every read is trimmed by default. Raw WordPress responses carry `_links`,
 *   rendered/protected wrappers and full HTML, which can run 10k+ tokens for a
 *   single post. Callers opt in to the heavy fields.
 * - Creates default to `draft`. Publishing is always an explicit act.
 */

import { readFileSync } from "node:fs";
import { resolve, basename } from "node:path";
import { markdownToBlocks, htmlToMarkdown, htmlToPlainText, countWords } from "./markdown.mjs";
import { WordPressError, REPO_ROOT, guessMimeType, fieldSource } from "./wp-client.mjs";

const POST_TYPE_ROUTES = { post: "wp/v2/posts", page: "wp/v2/pages" };

const LIST_FIELDS = "id,slug,status,type,date,modified,link,title,excerpt,categories,tags,featured_media,author";
const DETAIL_FIELDS = `${LIST_FIELDS},content,meta,template,parent`;

function routeFor(type) {
  const route = POST_TYPE_ROUTES[type || "post"];
  if (!route) {
    throw new WordPressError(`Unknown content type "${type}". Use "post" or "page".`);
  }
  return route;
}

/** Compact shape used for every list result. */
function summarize(item) {
  const summary = {
    id: item.id,
    type: item.type,
    status: item.status,
    slug: item.slug,
    title: htmlToPlainText(fieldSource(item.title)),
    date: item.date,
    modified: item.modified,
    link: item.link,
  };
  const excerpt = htmlToPlainText(fieldSource(item.excerpt));
  if (excerpt) summary.excerpt = excerpt.slice(0, 300);
  if (item.categories?.length) summary.categories = item.categories;
  if (item.tags?.length) summary.tags = item.tags;
  if (item.featured_media) summary.featured_media = item.featured_media;
  if (item.parent) summary.parent = item.parent;
  return summary;
}

/**
 * WordPress expects site-local wall-clock time in `date` and UTC in `date_gmt`.
 * Accepting an ISO string with an offset and silently passing it to `date` is a
 * classic way to schedule a post at the wrong hour, so normalize explicitly.
 */
function normalizeSchedule({ date, date_gmt, status }) {
  const patch = {};
  if (date_gmt) {
    patch.date_gmt = String(date_gmt).replace(/Z$/, "");
  }
  if (date) {
    const raw = String(date);
    if (/[+-]\d{2}:?\d{2}$|Z$/.test(raw)) {
      // Has an explicit offset, so it is unambiguous. Send it as UTC and let
      // WordPress derive the local time.
      patch.date_gmt = new Date(raw).toISOString().replace(/\.\d{3}Z$/, "");
    } else {
      patch.date = raw;
    }
  }

  const scheduledFor = patch.date_gmt
    ? new Date(`${patch.date_gmt}Z`)
    : patch.date
      ? new Date(patch.date)
      : null;

  // A future date with status "publish" would publish immediately. WordPress
  // wants "future" for a scheduled post.
  if (scheduledFor && !Number.isNaN(scheduledFor.getTime())) {
    const isFuture = scheduledFor.getTime() > Date.now() + 60_000;
    if (isFuture && (status === "publish" || status === undefined)) {
      patch.status = "future";
    }
  }
  if (status && !patch.status) patch.status = status;
  return patch;
}

/**
 * Cheap structural checks run at write time, returned alongside the result.
 *
 * These are the mistakes that are invisible until someone looks at the live
 * page, so surfacing them at the moment of writing is worth the few lines.
 */
function contentWarnings(payload, args) {
  const warnings = [];
  const body = payload.content || "";
  const source = args.content_format === "html" ? body : String(args.content || "");

  if (/<h1[\s>]/i.test(body)) {
    warnings.push(
      "Body contains an <h1>. WordPress already renders the post title as the page H1, so this creates a second one. Google also tends to rewrite the title tag when it diverges from the H1. Start body headings at H2.",
    );
  }

  const imagesWithoutAlt = (body.match(/<img(?![^>]*\balt=)[^>]*>/gi) || []).length;
  const emptyAlt = (body.match(/<img[^>]*\balt=""[^>]*>/gi) || []).length;
  if (imagesWithoutAlt + emptyAlt > 0) {
    warnings.push(
      `${imagesWithoutAlt + emptyAlt} image(s) have no alt text. Alt text is required on every image by the Blog Copy SOP.`,
    );
  }

  if (source.includes("—")) {
    warnings.push("Content contains an em dash. House style is no em dashes. Use a period, a comma or a parenthesis.");
  }

  if (payload.excerpt !== undefined && payload.excerpt.length > 155) {
    warnings.push(
      `Excerpt is ${payload.excerpt.length} characters. Meta descriptions truncate around 155, so trim it.`,
    );
  }

  if (typeof payload.title === "string" && payload.title.length > 60) {
    warnings.push(`Title is ${payload.title.length} characters. Target 55 to 60 so it does not truncate in results.`);
  }

  // The publish/future auto-upgrade compares a naive date string against this
  // machine's clock, but WordPress reads that same string as SITE local time.
  // When the two timezones differ the comparison can be off by hours, which
  // near the boundary means publishing now instead of scheduling. Passing the
  // status explicitly removes the guesswork, so say so.
  if (args.date && !/[+-]\d{2}:?\d{2}$|Z$/.test(String(args.date)) && !args.status) {
    warnings.push(
      "A date was given with no timezone offset and no explicit status. WordPress reads it as site local time, " +
        "which may not match this machine's timezone. Pass status \"future\" to schedule, or an offset-bearing " +
        "date, rather than relying on the automatic upgrade.",
    );
  }

  // SEO plugin meta keys are not registered with show_in_rest by default, so
  // WordPress accepts them, returns 200 OK, and silently writes nothing. That
  // silent success is the worst possible failure mode, so name it explicitly.
  const seoKeys = Object.keys(payload.meta || {}).filter((key) => SEO_META_KEY.test(key));
  if (seoKeys.length) {
    warnings.push(
      `Meta keys ${seoKeys.join(", ")} belong to an SEO plugin. Those are NOT exposed to the REST API by default: ` +
        `WordPress will return success and write nothing. Verify by reading the post back. ` +
        `To make them writable, see docs/SEO.md (a small mu-plugin registering them with show_in_rest). ` +
        `Until then, set the excerpt instead, which Yoast and Rank Math both fall back to for the meta description.`,
    );
  }

  return warnings;
}

const SEO_META_KEY = /^(_yoast_wpseo_|rank_math_|_seopress_|_aioseo_)/i;

function buildContentPayload(args) {
  const payload = {};
  if (args.title !== undefined) payload.title = args.title;
  if (args.slug !== undefined) payload.slug = args.slug;
  if (args.excerpt !== undefined) payload.excerpt = args.excerpt;
  if (args.categories !== undefined) payload.categories = args.categories;
  if (args.tags !== undefined) payload.tags = args.tags;
  if (args.featured_media !== undefined) payload.featured_media = args.featured_media;
  if (args.author !== undefined) payload.author = args.author;
  if (args.parent !== undefined) payload.parent = args.parent;
  if (args.template !== undefined) payload.template = args.template;
  if (args.meta !== undefined) payload.meta = args.meta;
  if (args.comment_status !== undefined) payload.comment_status = args.comment_status;

  if (args.content !== undefined) {
    payload.content =
      args.content_format === "html" ? args.content : markdownToBlocks(args.content);
  }

  Object.assign(payload, normalizeSchedule(args));
  return payload;
}

export const TOOLS = [
  {
    name: "wp_site_info",
    description:
      "Get the connected WordPress site's name, URL, timezone, authenticated user and detected SEO plugin. Call this first when verifying the connection works.",
    inputSchema: { type: "object", properties: {} },
    handler: async (client) => {
      const [root, me] = await Promise.all([
        client.get("").catch(() => ({ data: {} })),
        client.get("wp/v2/users/me", { context: "edit" }).catch(() => ({ data: {} })),
      ]);
      const site = root.data || {};
      const settings = await client
        .get("wp/v2/settings")
        .then((r) => r.data)
        .catch(() => ({}));

      const namespaces = site.namespaces || [];
      const seoPlugin = namespaces.includes("yoast/v1")
        ? "Yoast SEO"
        : namespaces.includes("rankmath/v1")
          ? "Rank Math"
          : namespaces.some((ns) => ns.startsWith("seopress"))
            ? "SEOPress"
            : "none detected";

      return {
        name: site.name,
        description: site.description,
        url: site.url || client.siteUrl,
        timezone: settings.timezone_string || settings.gmt_offset,
        date_format: settings.date_format,
        authenticated_as: me.data?.slug
          ? { id: me.data.id, username: me.data.slug, roles: me.data.roles }
          : "unknown (could not read /users/me)",
        seo_plugin: seoPlugin,
        read_only_mode: client.readOnly,
      };
    },
  },

  {
    name: "wp_list_content",
    description:
      "List posts or pages as compact summaries (no body HTML). Use this to survey the site, find an item's ID, or check what is already published before writing something new.",
    inputSchema: {
      type: "object",
      properties: {
        type: { type: "string", enum: ["post", "page"], description: "Defaults to post." },
        status: {
          type: "string",
          description:
            "Comma-separated: publish, draft, future, pending, private, trash. Defaults to all non-trash statuses.",
        },
        search: { type: "string", description: "Full-text search across title and content." },
        slug: { type: "string", description: "Find by exact slug." },
        categories: { type: "string", description: "Comma-separated category IDs." },
        tags: { type: "string", description: "Comma-separated tag IDs." },
        after: { type: "string", description: "ISO date. Only items published after this." },
        before: { type: "string", description: "ISO date. Only items published before this." },
        orderby: {
          type: "string",
          enum: ["date", "modified", "title", "slug", "relevance"],
          description: "Defaults to date.",
        },
        order: { type: "string", enum: ["asc", "desc"], description: "Defaults to desc." },
        per_page: { type: "number", description: "1-100. Defaults to 20." },
        page: { type: "number", description: "Page number for pagination. Defaults to 1." },
        all: { type: "boolean", description: "Fetch every matching item across all pages." },
      },
    },
    handler: async (client, args) => {
      const route = routeFor(args.type);
      const query = {
        _fields: LIST_FIELDS,
        status: args.status || "publish,draft,future,pending,private",
        search: args.search,
        slug: args.slug,
        categories: args.categories,
        tags: args.tags,
        after: args.after,
        before: args.before,
        orderby: args.orderby,
        order: args.order,
      };

      if (args.all) {
        const items = await client.getAll(route, query);
        return { count: items.length, items: items.map(summarize) };
      }

      const { data, total, totalPages } = await client.get(route, {
        ...query,
        per_page: Math.min(args.per_page || 20, 100),
        page: args.page || 1,
      });
      return {
        count: Array.isArray(data) ? data.length : 0,
        total_matching: total,
        total_pages: totalPages,
        items: (data || []).map(summarize),
      };
    },
  },

  {
    name: "wp_get_content",
    description:
      "Get one post or page in full, including its body. Look it up by numeric id or by slug. Returns the body as markdown by default, which is both easier to edit and far cheaper in tokens than WordPress HTML.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "number", description: "Numeric ID. Provide this or slug." },
        slug: { type: "string", description: "URL slug. Provide this or id." },
        type: { type: "string", enum: ["post", "page"], description: "Defaults to post." },
        format: {
          type: "string",
          enum: ["markdown", "html", "none"],
          description:
            "markdown (default) converts the body for editing. html returns raw block markup, needed for byte-exact edits. none omits the body entirely.",
        },
      },
    },
    handler: async (client, args) => {
      const route = routeFor(args.type);
      let item;

      if (args.id) {
        const { data } = await client.get(`${route}/${args.id}`, {
          context: "edit",
          _fields: DETAIL_FIELDS,
        });
        item = data;
      } else if (args.slug) {
        const { data } = await client.get(route, {
          slug: args.slug,
          context: "edit",
          status: "publish,draft,future,pending,private",
          _fields: DETAIL_FIELDS,
        });
        item = Array.isArray(data) ? data[0] : data;
        if (!item) throw new WordPressError(`No ${args.type || "post"} found with slug "${args.slug}".`);
      } else {
        throw new WordPressError("Provide either id or slug.");
      }

      const raw = fieldSource(item.content);
      const result = summarize(item);
      result.word_count = countWords(raw);
      if (item.meta && Object.keys(item.meta).length) result.meta = item.meta;
      if (item.template) result.template = item.template;

      const format = args.format || "markdown";
      if (format === "markdown") result.content_markdown = htmlToMarkdown(raw);
      else if (format === "html") result.content_html = raw;

      return result;
    },
  },

  {
    name: "wp_create_content",
    description:
      "Create a new post or page. Body content is written in markdown and converted to native Gutenberg blocks. Creates a DRAFT unless status is set explicitly. To schedule, pass a future date and status 'future'.",
    inputSchema: {
      type: "object",
      required: ["title", "content"],
      properties: {
        title: { type: "string" },
        content: { type: "string", description: "Body in markdown (default) or HTML." },
        content_format: {
          type: "string",
          enum: ["markdown", "html"],
          description: "Defaults to markdown. Use html to pass block markup through untouched.",
        },
        type: { type: "string", enum: ["post", "page"], description: "Defaults to post." },
        status: {
          type: "string",
          enum: ["draft", "publish", "future", "pending", "private"],
          description: "Defaults to draft. A future date auto-upgrades publish to future.",
        },
        date: {
          type: "string",
          description:
            "Publish/schedule time in SITE LOCAL time, e.g. 2026-09-01T09:00:00. Include an offset or use date_gmt if you mean UTC.",
        },
        date_gmt: { type: "string", description: "Publish/schedule time in UTC." },
        slug: { type: "string", description: "URL slug. WordPress derives one from the title if omitted." },
        excerpt: { type: "string", description: "Also used as the meta description by some SEO plugins." },
        categories: { type: "array", items: { type: "number" }, description: "Category IDs. Posts only." },
        tags: { type: "array", items: { type: "number" }, description: "Tag IDs. Posts only." },
        featured_media: { type: "number", description: "Media ID for the featured image." },
        parent: { type: "number", description: "Parent page ID. Pages only." },
        template: { type: "string", description: "Theme template slug. Pages only." },
        meta: { type: "object", description: "Registered custom fields, e.g. SEO plugin meta." },
      },
    },
    handler: async (client, args) => {
      const route = routeFor(args.type);
      const payload = buildContentPayload({ status: "draft", ...args });
      const warnings = contentWarnings(payload, args);
      const { data } = await client.post(route, payload);
      const result = summarize(data);
      result.created = true;
      if (warnings.length) result.warnings = warnings;
      result.edit_url = `${client.siteUrl}/wp-admin/post.php?post=${data.id}&action=edit`;
      if (data.status !== "publish") {
        result.preview_url = `${client.siteUrl}/?p=${data.id}&preview=true`;
      }
      return result;
    },
  },

  {
    name: "wp_update_content",
    description:
      "Update an existing post or page. Only the fields you pass are changed. Use this to edit a page's copy, fix a draft, publish a draft (status: publish), or schedule one (status: future plus a date).",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: {
        id: { type: "number" },
        type: { type: "string", enum: ["post", "page"], description: "Defaults to post." },
        title: { type: "string" },
        content: { type: "string", description: "Replaces the whole body. Markdown by default." },
        content_format: { type: "string", enum: ["markdown", "html"] },
        status: {
          type: "string",
          enum: ["draft", "publish", "future", "pending", "private", "trash"],
        },
        date: { type: "string", description: "Site local time. Set with status future to schedule." },
        date_gmt: { type: "string", description: "UTC time." },
        slug: { type: "string" },
        excerpt: { type: "string" },
        categories: { type: "array", items: { type: "number" } },
        tags: { type: "array", items: { type: "number" } },
        featured_media: { type: "number" },
        parent: { type: "number" },
        template: { type: "string" },
        meta: { type: "object" },
      },
    },
    handler: async (client, args) => {
      const route = routeFor(args.type);
      const payload = buildContentPayload(args);
      if (Object.keys(payload).length === 0) {
        throw new WordPressError("Nothing to update. Pass at least one field besides id.");
      }
      const warnings = contentWarnings(payload, args);
      const { data } = await client.post(`${route}/${args.id}`, payload);
      const result = summarize(data);
      result.updated = true;
      result.changed_fields = Object.keys(payload);
      if (warnings.length) result.warnings = warnings;
      result.edit_url = `${client.siteUrl}/wp-admin/post.php?post=${data.id}&action=edit`;
      return result;
    },
  },

  {
    name: "wp_trash_content",
    description:
      "Move a post or page to the trash. Reversible from the WordPress admin. Set force to true only to delete permanently, which cannot be undone.",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: {
        id: { type: "number" },
        type: { type: "string", enum: ["post", "page"], description: "Defaults to post." },
        force: {
          type: "boolean",
          description: "true deletes permanently and irreversibly. Defaults to false (trash).",
        },
      },
    },
    handler: async (client, args) => {
      const route = routeFor(args.type);
      const { data } = await client.del(`${route}/${args.id}`, { force: args.force ? true : undefined });
      return {
        deleted: true,
        permanent: Boolean(args.force),
        id: args.id,
        title: htmlToPlainText(fieldSource(data?.title || data?.previous?.title)),
      };
    },
  },

  {
    name: "wp_search",
    description:
      "Search across all published content and return compact hits. Cheaper than wp_list_content when you only need to know whether the site already covers a topic.",
    inputSchema: {
      type: "object",
      required: ["query"],
      properties: {
        query: { type: "string" },
        type: { type: "string", enum: ["post", "page", "any"], description: "Defaults to any." },
        per_page: { type: "number", description: "Defaults to 10." },
      },
    },
    handler: async (client, args) => {
      const query = { search: args.query, per_page: Math.min(args.per_page || 10, 100) };
      if (args.type && args.type !== "any") query.subtype = args.type;
      const { data, total } = await client.get("wp/v2/search", query);
      return {
        total_matching: total,
        results: (data || []).map((hit) => ({
          id: hit.id,
          type: hit.subtype,
          title: htmlToPlainText(hit.title),
          url: hit.url,
        })),
      };
    },
  },

  {
    name: "wp_list_terms",
    description: "List categories or tags with their IDs, slugs and post counts.",
    inputSchema: {
      type: "object",
      properties: {
        taxonomy: { type: "string", enum: ["categories", "tags"], description: "Defaults to categories." },
        search: { type: "string" },
        per_page: { type: "number", description: "Defaults to 100." },
      },
    },
    handler: async (client, args) => {
      const taxonomy = args.taxonomy || "categories";
      const { data } = await client.get(`wp/v2/${taxonomy}`, {
        _fields: "id,name,slug,count,parent",
        search: args.search,
        per_page: Math.min(args.per_page || 100, 100),
        orderby: "count",
        order: "desc",
      });
      return { taxonomy, terms: data || [] };
    },
  },

  {
    name: "wp_ensure_terms",
    description:
      "Resolve category or tag names to IDs, creating any that do not exist yet. Returns the IDs ready to pass to wp_create_content. Matching is case-insensitive.",
    inputSchema: {
      type: "object",
      required: ["names"],
      properties: {
        names: { type: "array", items: { type: "string" } },
        taxonomy: { type: "string", enum: ["categories", "tags"], description: "Defaults to categories." },
        create_missing: {
          type: "boolean",
          description: "Defaults to true. Set false to report missing terms instead of creating them.",
        },
      },
    },
    handler: async (client, args) => {
      const taxonomy = args.taxonomy || "categories";
      const createMissing = args.create_missing !== false;
      const existing = await client.getAll(`wp/v2/${taxonomy}`, { _fields: "id,name,slug" });
      const byName = new Map(existing.map((term) => [term.name.toLowerCase(), term]));
      const bySlug = new Map(existing.map((term) => [term.slug.toLowerCase(), term]));

      const resolved = [];
      const created = [];
      const missing = [];

      for (const name of args.names) {
        const key = name.toLowerCase().trim();
        const hit = byName.get(key) || bySlug.get(key);
        if (hit) {
          resolved.push({ id: hit.id, name: hit.name, slug: hit.slug });
          continue;
        }
        if (!createMissing) {
          missing.push(name);
          continue;
        }
        const { data } = await client.post(`wp/v2/${taxonomy}`, { name });
        resolved.push({ id: data.id, name: data.name, slug: data.slug });
        created.push(data.name);
      }

      return { taxonomy, ids: resolved.map((t) => t.id), terms: resolved, created, missing };
    },
  },

  {
    name: "wp_upload_media",
    description:
      "Upload an image to the media library from a local file path or a remote URL, and set its alt text. Returns the media ID to use as featured_media. Alt text is an SEO requirement, so always provide it.",
    inputSchema: {
      type: "object",
      properties: {
        file_path: { type: "string", description: "Local path, absolute or relative to the repo root." },
        url: { type: "string", description: "Remote image URL to fetch and re-upload." },
        filename: { type: "string", description: "Override the stored filename. Keep it keyword-based." },
        alt_text: { type: "string", description: "Descriptive alt text. Required for accessibility and SEO." },
        title: { type: "string" },
        caption: { type: "string" },
      },
    },
    handler: async (client, args) => {
      let bytes;
      let filename = args.filename;

      if (args.file_path) {
        const path = resolve(REPO_ROOT, args.file_path);
        bytes = readFileSync(path);
        filename = filename || basename(path);
      } else if (args.url) {
        const response = await fetch(args.url, { signal: AbortSignal.timeout(client.timeoutMs) });
        if (!response.ok) {
          throw new WordPressError(`Could not fetch ${args.url}: HTTP ${response.status}`);
        }
        bytes = Buffer.from(await response.arrayBuffer());
        filename = filename || basename(new URL(args.url).pathname) || "upload.jpg";
      } else {
        throw new WordPressError("Provide either file_path or url.");
      }

      const warnings = [];
      if (!args.alt_text || !args.alt_text.trim()) {
        warnings.push(
          "No alt text. The Blog Copy SOP requires descriptive alt text on every image, and a screen reader has nothing to announce without it. Set it with wp_update_content or in the media library.",
        );
      }

      // Image weight is the one Core Web Vitals lever content actually controls.
      // A 2MB hero straight off a phone camera will dominate LCP no matter what
      // the theme does.
      const kb = Math.round(bytes.length / 1024);
      if (kb > 500) {
        warnings.push(`Image is ${kb}KB. Anything over 500KB noticeably hurts load time. Compress it before publishing.`);
      } else if (kb > 200) {
        warnings.push(`Image is ${kb}KB. Over 200KB is worth compressing, especially if this becomes the featured image.`);
      }

      const extension = filename.split(".").pop()?.toLowerCase();
      if (["jpg", "jpeg", "png"].includes(extension) && kb > 150) {
        warnings.push(
          `${extension.toUpperCase()} at ${kb}KB. WebP typically saves 25 to 35% at the same visible quality and is supported everywhere that matters.`,
        );
      }

      const media = await client.uploadMedia(filename, bytes, {
        mimeType: guessMimeType(filename),
        altText: args.alt_text,
        title: args.title,
        caption: args.caption,
      });

      return {
        id: media.id,
        url: media.source_url,
        filename,
        size_kb: kb,
        alt_text: media.alt_text,
        mime_type: media.mime_type,
        ...(warnings.length ? { warnings } : {}),
      };
    },
  },

  {
    name: "wp_list_revisions",
    description:
      "List saved revisions of a post or page, newest first. Use with wp_get_revision to recover an earlier version after a bad edit.",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: {
        id: { type: "number" },
        type: { type: "string", enum: ["post", "page"], description: "Defaults to post." },
      },
    },
    handler: async (client, args) => {
      const route = routeFor(args.type);
      const { data } = await client.get(`${route}/${args.id}/revisions`, {
        _fields: "id,date,modified,author,title",
        per_page: 30,
      });
      return {
        parent_id: args.id,
        revisions: (data || []).map((rev) => ({
          id: rev.id,
          date: rev.date,
          author: rev.author,
          title: htmlToPlainText(fieldSource(rev.title)),
        })),
      };
    },
  },

  {
    name: "wp_get_revision",
    description:
      "Get the full body of one revision as markdown. Pass that content back to wp_update_content to roll a page back to this version.",
    inputSchema: {
      type: "object",
      required: ["id", "revision_id"],
      properties: {
        id: { type: "number", description: "The parent post or page ID." },
        revision_id: { type: "number" },
        type: { type: "string", enum: ["post", "page"], description: "Defaults to post." },
      },
    },
    handler: async (client, args) => {
      const route = routeFor(args.type);
      const { data } = await client.get(`${route}/${args.id}/revisions/${args.revision_id}`, {
        context: "edit",
      });
      return {
        id: data.id,
        parent_id: args.id,
        date: data.date,
        title: htmlToPlainText(fieldSource(data.title)),
        content_markdown: htmlToMarkdown(fieldSource(data.content)),
      };
    },
  },
  {
    name: "wp_rest_request",
    description:
      "Escape hatch: call any WordPress REST endpoint directly. Use only when no dedicated tool covers what is needed, for example reading SEO plugin routes, custom post types, menus or settings. Prefer the dedicated tools, which trim responses and validate input. Responses here are raw and can be very large, so always pass _fields in query to limit them.",
    inputSchema: {
      type: "object",
      required: ["path"],
      properties: {
        path: {
          type: "string",
          description:
            'Route below /wp-json/, e.g. "wp/v2/settings", "wp/v2/types", "yoast/v1/get_head". No leading slash, no host.',
        },
        method: {
          type: "string",
          enum: ["GET", "POST", "PUT", "PATCH", "DELETE"],
          description: "Defaults to GET. WordPress accepts POST for updates.",
        },
        query: { type: "object", description: "Query string parameters. Use _fields to trim the response." },
        body: { type: "object", description: "JSON request body for write methods." },
        max_chars: {
          type: "number",
          description: "Truncate the response to this many characters. Defaults to 20000.",
        },
      },
    },
    handler: async (client, args) => {
      const path = String(args.path || "").replace(/^\/+/, "");
      if (/^https?:\/\//i.test(path)) {
        throw new WordPressError(
          "Pass a route below /wp-json/ such as \"wp/v2/settings\", not a full URL. This tool only reaches the configured site.",
        );
      }

      const method = (args.method || "GET").toUpperCase();
      const { data, total, totalPages } = await client.request(method, path, {
        query: args.query,
        body: args.body,
      });

      const limit = args.max_chars || 20000;
      const serialized = JSON.stringify(data, null, 2) ?? "null";
      const truncated = serialized.length > limit;

      return {
        method,
        path,
        ...(total !== null ? { total_matching: total } : {}),
        ...(totalPages !== null ? { total_pages: totalPages } : {}),
        ...(truncated
          ? {
              truncated: true,
              note: `Response was ${serialized.length} characters, truncated to ${limit}. Narrow it with _fields or per_page.`,
              data: serialized.slice(0, limit),
            }
          : { data }),
      };
    },
  },
];

export const TOOLS_BY_NAME = new Map(TOOLS.map((tool) => [tool.name, tool]));
