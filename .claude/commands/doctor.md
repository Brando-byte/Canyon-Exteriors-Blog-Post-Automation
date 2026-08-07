---
description: Diagnose the WordPress connection and repo setup
allowed-tools: Read, Bash, Glob, mcp__wordpress__wp_site_info
---

Diagnose this setup and report what is wrong and how to fix it.

## 1. Repo health

```bash
node --version
ls -la .env 2>/dev/null || echo "NO .env FILE"
npm test
```

## 2. Connection

```bash
npm run doctor
```

## 3. MCP server

Confirm the `wordpress` MCP server is connected by calling `wp_site_info`.

If the tool is not available at all, the server did not load. Check in order:

1. `.mcp.json` exists at the repo root and is valid JSON.
2. Claude Code was started from the repo root. Project-scoped MCP servers only
   load for the project they belong to.
3. The user approved the project MCP server when prompted. Claude Code asks once
   per project and remembers the answer. If it was declined, run
   `claude mcp reset-project-choices`.
4. `node mcp/wordpress/server.mjs` starts without an immediate crash.

## 4. Ledger freshness

```bash
ls -la content/blog-index.jsonl 2>/dev/null && wc -l content/blog-index.jsonl
```

If it is missing or more than a week old, recommend `/wp-sync`.

## 5. Report

For each failure, give the specific fix, not a general direction. Point at
`docs/SETUP.md` for anything that needs a step-by-step.
