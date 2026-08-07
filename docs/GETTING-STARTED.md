# Getting started

A checklist you can run start to finish on your own. Tick each box.

**Time:** about 20 minutes for Steps 1 to 6, which is everything you need to
start writing. Step 7 (Search Console) is optional and adds about 15 minutes.

**You will need:** your WordPress admin login, a terminal, and Node.js 18.17 or
newer. That is all. There is nothing to `npm install`.

Every step ends with a way to verify it worked. If a step fails, its
troubleshooting is right there. Do not move on until a step verifies.

---

## Step 0: Check you have Node

```bash
node --version
```

- [ ] Prints `v18.17` or higher

<details>
<summary>It says "command not found" or the version is too old</summary>

Install from [nodejs.org](https://nodejs.org) (take the LTS build), or:

```bash
# macOS with Homebrew
brew install node

# Windows with winget
winget install OpenJS.NodeJS.LTS
```

Close and reopen your terminal afterwards, then check again.
</details>

---

## Step 1: Get the repo onto this machine

```bash
git clone https://github.com/Brando-byte/Canyon-Exteriors-Blog-Post-Automation.git
cd Canyon-Exteriors-Blog-Post-Automation
```

Verify:

```bash
npm test
```

- [ ] Prints `64 passed, 0 failed`

This runs entirely offline. It needs no password and touches nothing on your
site. If it passes, the code is intact.

> **Every command from here on runs from inside this folder.** If you open a new
> terminal later, `cd` back here first.

---

## Step 2: Make sure WordPress will accept API requests

Open this in a browser:

```
https://canyonexteriors.com/wp-json/
```

- [ ] You see a wall of JSON (it will look messy, that is correct)

<details>
<summary>I got a 404 or "page not found"</summary>

Permalinks are set to Plain, which disables the REST API.

WordPress admin → **Settings → Permalinks** → choose **Post name** → **Save
Changes**. Reload the URL.
</details>

<details>
<summary>I got a 403 Forbidden</summary>

A security plugin is blocking `/wp-json/`. Usually Wordfence, iThemes Security
or All In One WP Security.

Find its REST API or firewall setting and allow REST access for logged-in users.
You do not need to allow anonymous access.
</details>

---

## Step 3: Create an Application Password

This is the only step that needs the WordPress admin. It is core WordPress, not
a plugin.

1. Log in to `https://canyonexteriors.com/wp-admin/`
2. Go to **Users → Profile**
3. **Write down the value in the `Username` field.** Not your display name, not
   your email. This is the single most common mistake in this whole setup.
4. Scroll to the bottom, to **Application Passwords**
5. In "New Application Password Name" type: `claude-code-laptop`
   (name it after this device, so you can revoke one device later without
   breaking the others)
6. Click **Add New Application Password**
7. **Copy the password that appears immediately.** It is shown once and never
   again.

- [ ] I have my Username
- [ ] I have the generated password, something like `abcd EFGH ijkl MNOP qrst UVWX`

The spaces are cosmetic and get stripped automatically. Paste it either way.

<details>
<summary>There is no Application Passwords section on the page</summary>

Two possible causes:

- **The site is not on HTTPS.** Application Passwords are disabled on non-HTTPS sites. Check that `https://canyonexteriors.com` loads with a padlock.
- **A security plugin disabled the feature.** Look for a setting named "Disable Application Passwords" and turn it off.
</details>

<details>
<summary>What exactly am I handing over?</summary>

An Application Password grants REST API access only. It cannot be used to log in
to wp-admin. You can revoke this one password from the same screen at any time
without changing your real password and without affecting your other devices.
</details>

---

## Step 4: Put the credentials in place

```bash
cp .env.example .env
```

Now open `.env` in any text editor and fill in three lines:

```
WP_SITE_URL=https://canyonexteriors.com
WP_USERNAME=paste-your-username-here
WP_APP_PASSWORD=paste the generated password here
```

- [ ] All three have values
- [ ] `WP_SITE_URL` has no trailing slash
- [ ] `WP_USERNAME` is the login username, not the display name

`.env` is gitignored. It will never be committed, and it is not shared between
devices. Each device gets its own.

---

## Step 5: Verify the connection

```bash
npm run doctor
```

- [ ] Every line says `PASS`
- [ ] The last line says "All checks passed. You are connected."

This is the real test. It checks reachability, authentication, read access on
posts/pages/media/categories, your WordPress capabilities, and which SEO plugin
is active.

**If anything says FAIL, the fix is printed directly underneath it.** The most
common ones:

| It says | Do this |
| --- | --- |
| Missing credentials | Step 4 was skipped or `.env` was saved somewhere else. It belongs in the repo root. |
| Authentication rejected | Almost always the username. Go back to Step 3.3 and use the `Username` field value. |
| Authorization header is being stripped | A server config issue, not a wrong password. The doctor prints the exact Apache and nginx fix. Send it to your host if you do not manage the server. |
| Missing WordPress capabilities | Your account is not an Administrator or Editor. |
| Could not reach the site | Check `WP_SITE_URL` spelling and that you are online. |

Do not continue until this passes. Everything after this assumes a working
connection.

---

## Step 6: Start Claude Code and pull your site

```bash
claude
```

- [ ] Claude Code asks whether to trust the MCP servers from `.mcp.json`. **Approve.**

It asks once per project and remembers. If you decline by accident, run
`claude mcp reset-project-choices` and restart.

Now, inside Claude Code, type:

```
/doctor
```

- [ ] It reports the WordPress connection is live

Then pull everything on your site into the local index:

```
/wp-sync
```

- [ ] It reports how many posts and pages it found
- [ ] `content/blog-index.md` now lists your real content

**You are set up.** Try it:

```
/blog-ideas
```

It will read everything already published, propose topics, and duplicate-check
each one before showing it to you.

---

## Step 7 (optional): Google Search Console

Skip this for now if you want. Everything above works without it.

What it adds: real data on which searches actually bring people to the site, so
topic proposals are grounded in proven demand rather than guesses. Free.

Full walkthrough: **[SEARCH-CONSOLE.md](SEARCH-CONSOLE.md)**.

Short version:

```bash
npm run gsc-auth
```

It prints exactly what to do, including the Google Cloud steps, and catches the
browser redirect for you. Then verify:

```bash
npm run gsc-auth -- --list
```

- [ ] Your property is listed with `<- configured` next to it

> **One thing that matters:** publish the OAuth consent screen instead of leaving
> it in Testing mode. Testing-mode tokens expire every 7 days and you will have
> to redo this weekly. The script says so at the right moment.

---

## Setting up a second device

Much shorter, because everything except the secret is in the repo.

```bash
git clone https://github.com/Brando-byte/Canyon-Exteriors-Blog-Post-Automation.git
cd Canyon-Exteriors-Blog-Post-Automation
cp .env.example .env
```

1. Generate a **new** Application Password named for that device (`claude-code-desktop`). Do not reuse the laptop's.
2. Fill in `.env`.
3. `npm run doctor`
4. `claude`, approve the MCP servers.

- [ ] `npm run doctor` passes on the new device

Same commands, same brand rules, same post index. Nothing else to configure.

---

## Using it from claude.ai/code in a browser

Two differences from a local terminal:

1. **Allow `canyonexteriors.com` in the environment's network policy.** Web sessions run behind an egress proxy that blocks everything not on the list. Without this, every WordPress request fails with a proxy 403.
2. **Set the secrets as environment variables in the environment configuration**, not in a `.env` file. The container starts from a fresh clone each time and `.env` is gitignored, so it will not be there. Real environment variables take precedence, so the same code works either way.

Set `WP_SITE_URL`, `WP_USERNAME`, `WP_APP_PASSWORD`, and optionally the `GSC_*`
values.

---

## When something breaks later

Run `npm run doctor` first. It diagnoses most problems and prints the fix.

| Symptom | Likely cause |
| --- | --- |
| The `wp_*` tools vanished | Claude Code was started outside the repo folder. `cd` back and restart. |
| Was working, now 401 | The Application Password was revoked, or someone changed the WordPress password. Generate a new one (Step 3) and update `.env`. |
| Search Console says `invalid_grant` | The OAuth consent screen is still in Testing mode, so the token expired after 7 days. Publish it, then re-run `npm run gsc-auth`. |
| Sporadic failures under load | Host rate limiting. Avoid bulk operations, or space them out. |

More detail: [SETUP.md](SETUP.md) has a fuller troubleshooting table.

---

## What to read next

| You want to | Read |
| --- | --- |
| Know the daily commands | [WORKFLOW.md](WORKFLOW.md) |
| Understand why this works on any device | [PORTABILITY.md](PORTABILITY.md) |
| Add anything SEO or schema related | [SEO.md](SEO.md) |
| Set up Search Console properly | [SEARCH-CONSOLE.md](SEARCH-CONSOLE.md) |
