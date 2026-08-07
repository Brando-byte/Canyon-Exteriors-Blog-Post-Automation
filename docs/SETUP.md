# Setup

One-time on the WordPress side, then a few minutes on each device.

---

## Part 1: WordPress (once, ever)

### 1. Confirm the REST API is reachable

Open `https://canyonexteriors.com/wp-json/` in a browser. You should see JSON.

- **404 or a "page not found"** → WordPress admin → Settings → Permalinks → set to **Post name** → Save. Plain permalinks break the REST API.
- **403** → a security plugin (Wordfence, iThemes Security, All In One WP Security) is blocking `/wp-json/`. Allow REST API access for authenticated users.

### 2. Create an Application Password

Application Passwords are core WordPress since 5.6. No plugin needed.

1. Log in to `https://canyonexteriors.com/wp-admin/`
2. Go to **Users → Profile** (or Users → All Users → your user → Edit)
3. Scroll to **Application Passwords**
4. Name it `claude-code` and click **Add New Application Password**
5. **Copy the generated password now.** It is shown once and never again.

It looks like `abcd EFGH ijkl MNOP qrst UVWX`. The spaces are cosmetic and get
stripped automatically, so paste it either way.

This is not your account password. It only grants REST API access, and you can
revoke just this one from the same screen without changing your login.

> **If the Application Passwords section is missing**, the site is not being
> served over HTTPS, or a plugin disabled the feature. HTTPS is required.

### 3. Note your username

On the same profile page, the **Username** field. Not your display name, not
your email. This is the single most common setup mistake.

### 4. Check your role

You need **Administrator** or **Editor** to publish and to edit others' posts.
An Author role can only touch its own content.

---

## Part 2: This machine

### 1. Clone and configure

```bash
git clone https://github.com/Brando-byte/Canyon-Exteriors-Blog-Post-Automation.git
cd Canyon-Exteriors-Blog-Post-Automation
cp .env.example .env
```

Edit `.env`:

```
WP_SITE_URL=https://canyonexteriors.com
WP_USERNAME=your-login-username
WP_APP_PASSWORD=abcd EFGH ijkl MNOP qrst UVWX
```

`.env` is gitignored. It must never be committed.

### 2. Verify

```bash
npm run doctor
```

Every check should pass. Each failure prints its own fix.

### 3. Start Claude Code from the repo root

```bash
claude
```

Claude Code will ask once whether to trust the project's MCP server from
`.mcp.json`. **Approve it.** It remembers per project.

### 4. Confirm inside Claude Code

```
/doctor
```

Then pull the site content:

```
/wp-sync
```

---

## Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| `401 Unauthorized` | Wrong username (used display name), or used the account password instead of an Application Password. |
| `401` with the right credentials | The server strips the `Authorization` header. On Apache, add to `.htaccess`: `SetEnvIf Authorization "(.*)" HTTP_AUTHORIZATION=$1` |
| `403` on every request | A security plugin blocking the REST API, or an outbound network policy. See below for claude.ai/code. |
| `404 rest_no_route` | Permalinks set to Plain. Change to Post name. |
| `rest_cannot_edit` | The account lacks the Editor or Administrator role. |
| MCP tools missing entirely | Claude Code was not started from the repo root, or the project server was declined. Run `claude mcp reset-project-choices`. |
| `Could not reach the site` | Check `WP_SITE_URL` has no trailing slash and uses `https://`. Raise `WP_TIMEOUT_MS` (default 30000) if the host is slow. |
| `401 rest_not_logged_in` | Credentials arrived but WordPress saw no user, meaning the server stripped the `Authorization` header. This is a server config issue, not a wrong password. `npm run doctor` says so explicitly and prints the Apache and nginx fixes. |
| Sporadic `429` or `503` | The host is rate limiting. Avoid `all: true` listings, lower `per_page`, and space out bulk work. Not a WordPress setting, it is host or WAF behaviour. |
| SEO title/description will not save | Expected. Those meta keys are not REST-writable by default and fail silently. See [SEO.md](SEO.md). |

### Using this from claude.ai/code (web sessions)

Web sessions run in a sandboxed container behind an egress proxy. Two things
differ from a local terminal:

1. **`canyonexteriors.com` must be allowed by the environment's network policy**,
   or every request fails with a proxy `403`. Set this in the environment
   configuration for the session. Without it, you can still write and review
   drafts, but nothing can reach WordPress.
2. **Secrets come from the environment configuration**, not from a `.env` file,
   since the container is rebuilt from a fresh clone each time and `.env` is
   gitignored. Set `WP_SITE_URL`, `WP_USERNAME` and `WP_APP_PASSWORD` as
   environment variables there. Real environment variables take precedence over
   `.env`, so the same code works in both places with no changes.

### Rotating the Application Password

If a device is lost or a password leaks:

1. WordPress → Users → Profile → Application Passwords → **Revoke** the old one.
2. Create a new one.
3. Update `.env` on each device you still use.

Revoking does not affect your login or any other device's separate password,
which is why it is worth naming them per device (`claude-code-laptop`,
`claude-code-desktop`) rather than sharing one.
