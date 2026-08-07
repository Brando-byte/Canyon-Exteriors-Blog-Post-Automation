/**
 * Google Search Console API client.
 *
 * Zero dependencies. Uses the OAuth 2.0 refresh-token flow: a one-time browser
 * consent (see scripts/gsc-auth.mjs) produces a long-lived refresh token that
 * goes in .env, and this client exchanges it for short-lived access tokens as
 * needed. No service account, no key file on disk, no domain-wide delegation.
 *
 * The Search Console API is free. Quotas are generous for a site this size.
 */

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const API_BASE = "https://searchconsole.googleapis.com/webmasters/v3";

export const SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";

export class SearchConsoleError extends Error {
  constructor(message, { status, body } = {}) {
    super(message);
    this.name = "SearchConsoleError";
    this.status = status;
    this.body = body;
  }
}

export class SearchConsoleClient {
  constructor(config = {}) {
    this.clientId = config.clientId || process.env.GSC_CLIENT_ID;
    this.clientSecret = config.clientSecret || process.env.GSC_CLIENT_SECRET;
    this.refreshToken = config.refreshToken || process.env.GSC_REFRESH_TOKEN;
    this.siteUrl = config.siteUrl || process.env.GSC_SITE_URL || process.env.WP_SITE_URL;
    this.timeoutMs = Number(process.env.GSC_TIMEOUT_MS || 30000);

    const missing = [
      ["GSC_CLIENT_ID", this.clientId],
      ["GSC_CLIENT_SECRET", this.clientSecret],
      ["GSC_REFRESH_TOKEN", this.refreshToken],
    ]
      .filter(([, value]) => !value)
      .map(([key]) => key);

    if (missing.length) {
      throw new SearchConsoleError(
        `Search Console is not configured. Missing: ${missing.join(", ")}. ` +
          `Run \`npm run gsc-auth\` to set it up, or see docs/SEARCH-CONSOLE.md. ` +
          `Search Console is optional: everything else in this repo works without it.`,
      );
    }

    this.accessToken = null;
    this.accessTokenExpiry = 0;
  }

  async getAccessToken() {
    // 60s of slack so a token cannot expire mid-request.
    if (this.accessToken && Date.now() < this.accessTokenExpiry - 60_000) {
      return this.accessToken;
    }

    const body = new URLSearchParams({
      client_id: this.clientId,
      client_secret: this.clientSecret,
      refresh_token: this.refreshToken,
      grant_type: "refresh_token",
    });

    const response = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    const payload = await response.json().catch(() => ({}));

    if (!response.ok) {
      if (payload.error === "invalid_grant") {
        throw new SearchConsoleError(
          "Refresh token rejected (invalid_grant). This happens when the token was revoked, " +
            "the Google Cloud OAuth consent screen is still in Testing mode (those tokens expire " +
            "after 7 days), or the account password changed. Re-run `npm run gsc-auth`, and " +
            "publish the consent screen to stop it recurring. See docs/SEARCH-CONSOLE.md.",
          { status: response.status, body: payload },
        );
      }
      throw new SearchConsoleError(
        `Could not refresh the Google access token: ${payload.error_description || payload.error || response.status}`,
        { status: response.status, body: payload },
      );
    }

    this.accessToken = payload.access_token;
    this.accessTokenExpiry = Date.now() + (payload.expires_in || 3600) * 1000;
    return this.accessToken;
  }

  async request(method, path, body) {
    const token = await this.getAccessToken();
    const response = await fetch(`${API_BASE}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    const payload = await response.json().catch(() => null);

    if (!response.ok) {
      const message = payload?.error?.message || `HTTP ${response.status}`;
      if (response.status === 403) {
        throw new SearchConsoleError(
          `403 from Search Console: ${message}. The authenticated Google account may not have ` +
            `access to this property, or the Search Console API is not enabled in the Google Cloud ` +
            `project. Run \`npm run gsc-auth -- --list\` to see which properties this account can read.`,
          { status: 403, body: payload },
        );
      }
      if (response.status === 404) {
        throw new SearchConsoleError(
          `404 from Search Console: ${message}. GSC_SITE_URL must match the property EXACTLY as ` +
            `Search Console lists it, including the trailing slash for URL-prefix properties ` +
            `("https://canyonexteriors.com/") or the "sc-domain:" prefix for domain properties ` +
            `("sc-domain:canyonexteriors.com"). Run \`npm run gsc-auth -- --list\` to see the exact strings.`,
          { status: 404, body: payload },
        );
      }
      throw new SearchConsoleError(`Search Console error: ${message}`, {
        status: response.status,
        body: payload,
      });
    }

    return payload;
  }

  listSites() {
    return this.request("GET", "/sites");
  }

  /**
   * Search Analytics query.
   *
   * Note on dates: Search Console data lags roughly 2 to 3 days, so "yesterday"
   * is usually empty. Callers should default to a window that ends 3 days back.
   */
  async query({
    startDate,
    endDate,
    dimensions = ["query"],
    rowLimit = 25,
    startRow = 0,
    filters = [],
    searchType = "web",
    dataState = "final",
  }) {
    const site = requireSite(this.siteUrl);
    const body = {
      startDate,
      endDate,
      dimensions,
      rowLimit: Math.min(rowLimit, 25000),
      startRow,
      type: searchType,
      dataState,
    };
    if (filters.length) {
      body.dimensionFilterGroups = [{ groupType: "and", filters }];
    }

    const result = await this.request(
      "POST",
      `/sites/${encodeURIComponent(site)}/searchAnalytics/query`,
      body,
    );

    return (result?.rows || []).map((row) => {
      const entry = {
        clicks: row.clicks,
        impressions: row.impressions,
        ctr: round(row.ctr * 100, 2),
        position: round(row.position, 1),
      };
      dimensions.forEach((dimension, index) => {
        entry[dimension] = row.keys?.[index];
      });
      return entry;
    });
  }
}

function requireSite(siteUrl) {
  if (!siteUrl) {
    throw new SearchConsoleError(
      "GSC_SITE_URL is not set. It must match the Search Console property exactly, e.g. " +
        '"https://canyonexteriors.com/" or "sc-domain:canyonexteriors.com". ' +
        "Run `npm run gsc-auth -- --list` to see the exact strings.",
    );
  }
  return siteUrl;
}

export function round(value, places = 2) {
  if (typeof value !== "number" || Number.isNaN(value)) return value;
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
}

/** ISO date N days before today, in UTC. */
export function daysAgo(days) {
  const date = new Date(Date.now() - days * 86400000);
  return date.toISOString().slice(0, 10);
}

/**
 * Search Console finalizes data with a lag. Anything inside this window is
 * incomplete and will look like a traffic drop if you report it as real.
 */
export const DATA_LAG_DAYS = 3;
