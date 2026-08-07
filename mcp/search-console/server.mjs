#!/usr/bin/env node
/**
 * Google Search Console MCP server (read-only).
 *
 * Optional. Everything else in this repo works without it. When Search Console
 * is not configured, this server still starts and lists its tools, and each
 * call returns a clear message explaining how to set it up, rather than the
 * client reporting a dead server.
 */

import { serve } from "../lib/mcp-stdio.mjs";
import { loadDotEnv } from "../wordpress/wp-client.mjs";
import { SearchConsoleClient } from "./gsc-client.mjs";
import { TOOLS } from "./tools.mjs";

loadDotEnv();

let client = null;
let clientError = null;

function getClient() {
  if (client) return client;
  if (clientError) throw clientError;
  try {
    client = new SearchConsoleClient();
    return client;
  } catch (error) {
    clientError = error;
    throw error;
  }
}

serve({
  name: "canyon-search-console",
  version: "1.0.0",
  tools: TOOLS,
  getContext: getClient,
});
