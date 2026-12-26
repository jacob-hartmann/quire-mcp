/**
 * Build one MCP server instance for one user.
 */

import { createRequire } from "node:module";
import { McpServer } from "@modelcontextprotocol/server";
import type { QuireClient } from "./quire/client.js";
import { createCompleter, registerResources } from "./resources.js";
import { registerPrompts } from "./prompts.js";
import { registerTools, type ToolFilter } from "./tools/toolsets.js";

const require = createRequire(import.meta.url);
export const VERSION = (require("../package.json") as { version: string })
  .version;
export const SERVER_NAME = "quire-mcp";

const INSTRUCTIONS = `Quire project management. Records are addressed by OID (globally unique) or by readable ID plus their parent, as in a project ID and task number. "-" as a project ID means My Tasks. Find projects with quire.listProjects and tasks with quire.searchTasks. Quire limits requests per hour and minute, so prefer bulk tools and compact returns for large changes.`;

const STATIC = { ttlMs: 3_600_000, cacheScope: "public" } as const;

export function createServer(options: {
  getClient: () => Promise<QuireClient>;
  filter: ToolFilter;
}): McpServer {
  const server = new McpServer(
    { name: SERVER_NAME, version: VERSION },
    {
      instructions: INSTRUCTIONS,
      cacheHints: {
        "server/discover": STATIC,
        "tools/list": STATIC,
        "prompts/list": STATIC,
        "resources/list": STATIC,
        "resources/templates/list": STATIC,
      },
    }
  );
  const complete = createCompleter(options.getClient);
  registerTools(server, options.filter, options.getClient);
  registerResources(server, options.getClient, complete);
  registerPrompts(server, complete);
  return server;
}
