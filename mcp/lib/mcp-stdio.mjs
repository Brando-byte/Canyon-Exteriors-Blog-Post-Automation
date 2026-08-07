/**
 * Minimal MCP stdio transport: JSON-RPC 2.0 over newline-delimited stdio.
 *
 * Shared by every MCP server in this repo so the protocol is implemented once.
 * No SDK, no dependencies: nothing to install on a new machine, nothing to
 * audit, and nothing upstream that can break.
 *
 *   serve({
 *     name: "my-server",
 *     version: "1.0.0",
 *     tools: [{ name, description, inputSchema, handler }],
 *     getContext: () => sharedThing,   // passed as the handler's first argument
 *   });
 */

import { createInterface } from "node:readline";

const DEFAULT_PROTOCOL_VERSION = "2025-06-18";
const SUPPORTED_PROTOCOL_VERSIONS = new Set(["2024-11-05", "2025-03-26", "2025-06-18"]);

export function serve({ name, version, tools, getContext = () => null }) {
  const byName = new Map(tools.map((tool) => [tool.name, tool]));

  const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
  const respond = (id, result) => send({ jsonrpc: "2.0", id, result });
  const respondError = (id, code, message) => send({ jsonrpc: "2.0", id, error: { code, message } });

  async function callTool(params) {
    const tool = byName.get(params?.name);
    if (!tool) {
      return {
        content: [
          {
            type: "text",
            text: `Unknown tool "${params?.name}". Available: ${[...byName.keys()].join(", ")}`,
          },
        ],
        isError: true,
      };
    }

    try {
      const result = await tool.handler(getContext(), params.arguments || {});
      const text = typeof result === "string" ? result : JSON.stringify(result, null, 2);
      return { content: [{ type: "text", text }] };
    } catch (error) {
      return {
        content: [{ type: "text", text: error?.message || String(error) }],
        isError: true,
      };
    }
  }

  async function handleMessage(message) {
    const { id, method, params } = message;
    const isNotification = id === undefined || id === null;

    switch (method) {
      case "initialize": {
        const requested = params?.protocolVersion;
        respond(id, {
          protocolVersion: SUPPORTED_PROTOCOL_VERSIONS.has(requested) ? requested : DEFAULT_PROTOCOL_VERSION,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name, version },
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
        respond(id, {
          tools: tools.map(({ name: toolName, description, inputSchema }) => ({
            name: toolName,
            description,
            inputSchema: { type: "object", properties: {}, ...inputSchema },
          })),
        });
        return;

      case "tools/call":
        respond(id, await callTool(params));
        return;

      // Advertised as unsupported, but some clients probe anyway.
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

  // Requests still awaiting a handler. Exiting the moment stdin closes would
  // truncate any in-flight async call, losing a response the client is waiting
  // on. That is easy to miss because it only shows up when a slow call races
  // the end of input.
  let inFlight = 0;
  let stdinClosed = false;

  function maybeExit() {
    if (stdinClosed && inFlight === 0) process.exit(0);
  }

  function dispatch(item) {
    inFlight += 1;
    handleMessage(item)
      .catch((error) => {
        respondError(item?.id ?? null, -32603, `Internal error: ${error?.message || error}`);
      })
      .finally(() => {
        inFlight -= 1;
        maybeExit();
      });
  }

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

    for (const item of Array.isArray(message) ? message : [message]) dispatch(item);
  });

  reader.on("close", () => {
    stdinClosed = true;
    maybeExit();
    // Backstop: never hang forever on a handler that will not settle.
    setTimeout(() => process.exit(0), 30_000).unref();
  });

  // stdout carries the protocol, so stray output there corrupts the stream.
  process.on("uncaughtException", (error) => {
    process.stderr.write(`[${name}] uncaught: ${error?.stack || error}\n`);
  });
  process.on("unhandledRejection", (error) => {
    process.stderr.write(`[${name}] unhandled rejection: ${error?.stack || error}\n`);
  });
}
