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
import { WordPressError, REPO_ROOT, guessMimeType } from "./wp-client.mjs";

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

function rendered(field) {
  if (field == null) return "";
  if (typeof field === "string") return field;
  return field.rendered ?? field.raw ?? "";
}

/** Compact shape used for every list result. */
function summarize(item) {
  const summary = {
    id: item.id,
    type: item.type,
    status: item.status,
    slug: item.slug,
    title: htmlToPlainText(rendered(item.title)),
    date: item.date,
    modified: item.modified,
    link: item.link,
  };
  const excerpt = htmlToPlainText(rendered(item.excerpt));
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

      const raw = rendered(item.content);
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
      const { data } = await client.post(route, payload);
      const result = summarize(data);
      result.created = true;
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
      const { data } = await client.post(`${route}/${args.id}`, payload);
      const result = summarize(data);
      result.updated = true;
      result.changed_fields = Object.keys(payload);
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
        title: htmlToPlainText(rendered(data?.title || data?.previous?.title)),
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
        alt_text: media.alt_text,
        mime_type: media.mime_type,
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
          title: htmlToPlainText(rendered(rev.title)),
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
        title: htmlToPlainText(rendered(data.title)),
        content_markdown: htmlToMarkdown(rendered(data.content)),
      };
    },
  },
];

export const TOOLS_BY_NAME = new Map(TOOLS.map((tool) => [tool.name, tool]));
