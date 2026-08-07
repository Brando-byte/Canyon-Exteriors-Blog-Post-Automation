# Why this works on every device

The original problem: an MCP connector was configured on one computer and stayed
there. This document explains what was changed so that never happens again.

## Where Claude Code stores MCP servers

There are three scopes, and only one of them travels.

| Scope | Stored in | Travels between devices? |
| --- | --- | --- |
| `local` | `~/.claude.json`, keyed by directory | No |
| `user` | `~/.claude.json`, global to the machine | No |
| `project` | **`.mcp.json` in the repo** | **Yes** |

A connector added with `claude mcp add` defaults to `local`. It lives in a
dotfile in your home directory, so it is invisible to git and dies with the
machine. That is what happened before.

This repo uses **project scope**. `.mcp.json` is committed. Any clone of this
repo on any machine gets the same server definition automatically.

## Why the server itself is in the repo

Pointing `.mcp.json` at a published npm package would reintroduce a dependency
on something outside your control: it can be abandoned, break on a major
release, or ship a compromised version. The server in `mcp/wordpress/` is about
1,600 lines of plain JavaScript with **zero runtime dependencies**. There is
nothing to install, nothing to audit on each update, and nothing upstream that
can change under you.

It uses only WordPress core REST endpoints and Application Passwords, both
stable since WordPress 5.6 (December 2020). No plugin is installed on the site.

That choice has already paid off. Two prominent WordPress MCP projects were
archived within months of each other: Automattic's `wordpress-mcp` (archived
January 2026, ~944 stars) and `mcp-wp/mcp-server` (archived December 2025).
Anything built on either would now be stranded. Core REST endpoints do not get
archived.

## How secrets travel (and why they do not travel in git)

`.mcp.json` contains no credentials. The server reads them at startup from, in
order of precedence:

1. **Real environment variables** — `WP_SITE_URL`, `WP_USERNAME`, `WP_APP_PASSWORD`
2. **A `.env` file at the repo root** — gitignored, never committed

That ordering is the portability trick. The same committed code works whether
secrets arrive from a local file, a CI secret store, a password manager, or a
cloud environment's configuration, with no code change and no per-device branch.

### Per-device options

**Local machine, simplest:**
```bash
cp .env.example .env   # then fill it in
```

**Local machine, no secret on disk** (1Password CLI):
```bash
# .env contains op:// references instead of values
op run --env-file=.env -- claude
```

**claude.ai/code web sessions:** set the three variables in the environment's
configuration. No `.env` needed, and none is possible, since the container
starts from a fresh clone.

**GitHub Actions:** repository secrets, mapped in the workflow's `env:` block.
See `.github/workflows/sync-content.yml`.

## What "same results" means

Three things have to match across devices, not just the connection:

1. **The tools** — `.mcp.json` plus `mcp/wordpress/`. Committed.
2. **The instructions** — `CLAUDE.md`, `.claude/commands/`, `.claude/agents/`. Committed.
3. **The knowledge** — `context/` (brand, SOP, facts) and `content/` (the post ledger). Committed.

The third one is the part that is easy to miss. A connector alone gets you API
access. It does not get you the same voice rules, the same fact bank, or the
same memory of what has already been published. All three are in git, so a fresh
clone behaves identically to a machine that has been running this for a year.

## Recommended per-device Application Passwords

Generate a separate Application Password per device and name it accordingly
(`claude-code-laptop`, `claude-code-desktop`, `claude-code-web`). If one device
is lost, revoke just that one from WordPress → Users → Profile without disturbing
anything else.

## Verifying a new device

```bash
git clone https://github.com/Brando-byte/Canyon-Exteriors-Blog-Post-Automation.git
cd Canyon-Exteriors-Blog-Post-Automation
cp .env.example .env    # fill in
npm test                # offline, no credentials needed
npm run doctor          # live connection check
claude                  # approve the project MCP server when asked
```

If `npm run doctor` passes, the device is fully set up. There is no other state.
