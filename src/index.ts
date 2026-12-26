#!/usr/bin/env node
/**
 * Quire MCP server. stdio by default; set MCP_TRANSPORT=http for HTTP with
 * OAuth. All logging goes to stderr so stdout stays JSON-RPC only.
 */

import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { createServer, SERVER_NAME, VERSION } from "./create-server.js";
import { createClientFromAuth } from "./quire/auth.js";
import { parseToolFilter } from "./tools/toolsets.js";

async function main(): Promise<void> {
  const filter = parseToolFilter(process.env);
  const transport = process.env["MCP_TRANSPORT"] ?? "stdio";
  console.error(
    `[${SERVER_NAME}] Starting v${VERSION} (${transport} transport)`
  );

  if (transport !== "http") {
    serveStdio(() => createServer({ getClient: createClientFromAuth, filter }));
    return;
  }

  const { getHttpServerConfig } = await import("./server/config.js");
  const { startHttpServer } = await import("./server/http-server.js");
  const config = getHttpServerConfig();
  if (!config) {
    throw new Error(
      "HTTP mode needs QUIRE_OAUTH_CLIENT_ID and QUIRE_OAUTH_CLIENT_SECRET."
    );
  }
  await startHttpServer(config, filter);
}

main().catch((error: unknown) => {
  console.error(
    `[${SERVER_NAME}] Fatal:`,
    error instanceof Error ? error.message : error
  );
  process.exit(1);
});
