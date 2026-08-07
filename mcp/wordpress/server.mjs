#!/usr/bin/env node
/**
 * Canyon Exteriors WordPress MCP server.
 *
 * Talks to the WordPress REST API using an Application Password. Protocol
 * handling lives in ../lib/mcp-stdio.mjs; this file is just wiring.
 *
 * Credentials come from the process environment, falling back to a .env file at
 * the repo root. That is what makes the setup portable: clone the repo, provide
 * secrets however that device prefers, and behavior is identical everywhere.
 */

import { serve } from "../lib/mcp-stdio.mjs";
import { WordPressClient, loadDotEnv } from "./wp-client.mjs";
import { TOOLS } from "./tools.mjs";

loadDotEnv();

/**
 * The client is built lazily. If credentials are missing we still want the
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

serve({
  name: "canyon-wordpress",
  version: "1.1.0",
  tools: TOOLS,
  getContext: getClient,
});
