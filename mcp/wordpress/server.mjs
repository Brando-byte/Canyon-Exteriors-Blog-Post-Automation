#!/usr/bin/env node
/**
 * Canyon Exteriors WordPress MCP server (stdio transport).
 *
 * Implements JSON-RPC 2.0 over newline-delimited stdio, which is all the MCP
 * stdio transport is. Written without the MCP SDK so that this repo has zero
 * runtime dependencies: nothing to install on a new machine, nothing to audit,
 * and nothing that can break from an upstream release.
 *
 * Credentials come from the process environment, falling back to a .env file at
 * the repo root. That is what makes the setup portable: clone the repo, provide
 * secrets however that device prefers, and behavior is identical everywhere.
 */

import { createInterface } from "node:readline";
import { WordPressClient, WordPressError, loadDotEnv } from "./wp-client.mjs";
import { TOOLS, TOOLS_BY_NAME } from "./tools.mjs";

const SERVER_INFO = { name: "canyon-wordpress", version: "1.0.0" };
const DEFAULT_PROTOCOL_VERSION = "2025-06-18";
const SUPPORTED_PROTOCOL_VERSIONS = new Set([
  "2024-11-05",
  "2025-03-26",
  "2025-06-18",
]);

loadDotEnv();

/**
 * The client is created lazily. If credentials are missing we still want the
 * server to start and advertise its tools, so the failure surfaces as a clear
 * tool error rather than as "MCP server failed to connect".
 */
let client = null;
let clientError = null;

function getClient() {
  if (client) return client;
  if (clientError) throw clientError;
  try {
    client = new WordPressClient();
    return client;
  } catch (error) {
    clientError = error;
    throw error;
  }
}

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function respond(id, result) {
  send({ jsonrpc: "2.0", id, result });
}

function respondError(id, code, message, data) {
  send({ jsonrpc: "2.0", id, error: { code, message, ...(data ? { data } : {}) } });
}

function toolListPayload() {
  return {
    tools: TOOLS.map(({ name, description, inputSchema }) => ({
      name,
      description,
      inputSchema: { type: "object", properties: {}, ...inputSchema },
    })),
  };
}

async function callTool(params) {
  const tool = TOOLS_BY_NAME.get(params?.name);
  if (!tool) {
    return {
      content: [
        {
          type: "text",
          text: `Unknown tool "${params?.name}". Available: ${TOOLS.map((t) => t.name).join(", ")}`,
        },
      ],
      isError: true,
    };
  }

  try {
    const result = await tool.handler(getClient(), params.arguments || {});
    return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
  } catch (error) {
    const message =
      error instanceof WordPressError
        ? error.message
        : `${error?.name || "Error"}: ${error?.message || String(error)}`;
    return { content: [{ type: "text", text: message }], isError: true };
  }
}

async function handleMessage(message) {
  const { id, method, params } = message;
  const isNotification = id === undefined || id === null;

  switch (method) {
    case "initialize": {
      const requested = params?.protocolVersion;
      const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.has(requested)
        ? requested
        : DEFAULT_PROTOCOL_VERSION;
      respond(id, {
        protocolVersion,
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
      });
      return;
    }

    case "notifications/initialized":
    case "notifications/cancelled":
      return;

    case "ping":
      if (!isNotification) respond(id, {});
      return;

    case "tools/list":
      respond(id, toolListPayload());
      return;

    case "tools/call":
      respond(id, await callTool(params));
      return;

    // Advertised as unsupported in capabilities, but some clients probe anyway.
    case "resources/list":
      respond(id, { resources: [] });
      return;

    case "resources/templates/list":
      respond(id, { resourceTemplates: [] });
      return;

    case "prompts/list":
      respond(id, { prompts: [] });
      return;

    default:
      if (!isNotification) respondError(id, -32601, `Method not found: ${method}`);
  }
}

const reader = createInterface({ input: process.stdin, crlfDelay: Infinity });

reader.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;

  let message;
  try {
    message = JSON.parse(trimmed);
  } catch {
    respondError(null, -32700, "Parse error: message was not valid JSON.");
    return;
  }

  // Batches are legal JSON-RPC and some clients still send them.
  const messages = Array.isArray(message) ? message : [message];
  for (const item of messages) {
    handleMessage(item).catch((error) => {
      respondError(item?.id ?? null, -32603, `Internal error: ${error?.message || error}`);
    });
  }
});

reader.on("close", () => process.exit(0));

// stdout carries the protocol, so anything that would otherwise print to it
// must be routed to stderr or it corrupts the stream.
process.on("uncaughtException", (error) => {
  process.stderr.write(`[canyon-wordpress] uncaught: ${error?.stack || error}\n`);
});
process.on("unhandledRejection", (error) => {
  process.stderr.write(`[canyon-wordpress] unhandled rejection: ${error?.stack || error}\n`);
});
