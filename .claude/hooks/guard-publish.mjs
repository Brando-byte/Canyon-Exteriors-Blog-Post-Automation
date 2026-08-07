#!/usr/bin/env node
/**
 * PreToolUse guard for anything that changes what the public can see.
 *
 * Hard rule #1 in CLAUDE.md is "never publish without explicit approval".
 * Written in a markdown file, that rule depends on the model reading and
 * honouring it every single time. This hook makes the harness enforce it
 * instead, which is a different and much stronger guarantee.
 *
 * It also reduces friction in the other direction: creating a draft is
 * harmless, so it is auto-allowed rather than prompting. The prompts that
 * remain are the ones that actually deserve a human.
 *
 * Contract: reads a JSON event on stdin, writes a JSON decision on stdout.
 * Any failure here must fail OPEN (emit nothing, exit 0) so a bug in this
 * file can never wedge the whole session.
 */

const PUBLIC_STATUSES = new Set(["publish", "future", "private"]);

function decide(event) {
  const tool = event?.tool_name || "";
  const input = event?.tool_input || {};

  if (!tool.startsWith("mcp__wordpress__")) return null;

  if (tool.endsWith("wp_trash_content")) {
    return input.force
      ? {
          permissionDecision: "deny",
          permissionDecisionReason:
            "Permanent deletion (force: true) is blocked. Trash it instead, which is reversible from the WordPress admin, and delete from there if that is really the intent.",
        }
      : {
          permissionDecision: "ask",
          permissionDecisionReason: `About to TRASH ${input.type || "post"} ${input.id}. Confirm this is the right item.`,
        };
  }

  // The generic escape hatch can reach any endpoint, so any write through it
  // needs a human. Otherwise it becomes a way around every check above.
  if (tool.endsWith("wp_rest_request")) {
    const method = String(input.method || "GET").toUpperCase();
    if (method === "GET") return { permissionDecision: "allow", permissionDecisionReason: "Read-only REST call." };
    return {
      permissionDecision: "ask",
      permissionDecisionReason: `Raw ${method} to /wp-json/${input.path}. This bypasses the validation in the dedicated tools. Confirm the endpoint and body are correct.`,
    };
  }

  const isCreate = tool.endsWith("wp_create_content");
  const isUpdate = tool.endsWith("wp_update_content");
  if (!isCreate && !isUpdate) return null;

  const status = input.status;

  if (PUBLIC_STATUSES.has(status)) {
    const when = status === "future" ? `scheduled for ${input.date || input.date_gmt || "an unspecified time"}` : "live immediately";
    return {
      permissionDecision: "ask",
      permissionDecisionReason:
        `PUBLISHING ACTION: status "${status}" makes this ${when}.\n` +
        `Target: ${input.type || "post"}${input.id ? ` #${input.id}` : " (new)"}${input.title ? ` "${input.title}"` : ""}\n` +
        `CLAUDE.md hard rule #1 requires explicit approval for this. Approve only if you asked for it to go public.`,
    };
  }

  // Creating a draft changes nothing the public can see. Let it through.
  if (isCreate && (status === undefined || status === "draft" || status === "pending")) {
    return {
      permissionDecision: "allow",
      permissionDecisionReason: "Creating a draft. Not publicly visible.",
    };
  }

  // Updates fall through to the normal permission rules: an update can be
  // rewriting a live page even when no status field is present.
  return null;
}

let raw = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  raw += chunk;
});
process.stdin.on("end", () => {
  try {
    const decision = decide(JSON.parse(raw));
    if (decision) {
      process.stdout.write(
        JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", ...decision } }),
      );
    }
  } catch (error) {
    // Fail open. A broken guard must not become a broken session.
    process.stderr.write(`[guard-publish] ${error?.message || error}\n`);
  }
  process.exit(0);
});
