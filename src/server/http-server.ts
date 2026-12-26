/**
 * HTTP transport: one stateless /mcp endpoint behind bearer auth, plus the
 * OAuth proxy that signs users in with Quire.
 */

import type { Server } from "node:http";
import express from "express";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import {
  localhostHostValidation,
  requireBearerAuth,
} from "@modelcontextprotocol/express";
import { toNodeHandler } from "@modelcontextprotocol/node";
import {
  createMcpHandler,
  type AuthInfo,
  type McpHttpHandler,
} from "@modelcontextprotocol/server";
import { mcpAuthRouter } from "@modelcontextprotocol/server-legacy/auth";

import { createServer } from "../create-server.js";
import { QuireClient } from "../quire/client.js";
import type { ToolFilter } from "../tools/toolsets.js";
import { escapeHtml } from "../utils/html.js";
import type { HttpServerConfig } from "./config.js";
import { isCorsAllowedPath } from "./cors.js";
import {
  handleQuireOAuthCallback,
  QuireProxyOAuthProvider,
} from "./quire-oauth-provider.js";
import { getServerTokenStore } from "./server-token-store.js";

const TOKEN_CLEANUP_INTERVAL_MS = 5 * 60 * 1000;
const RATE_LIMIT_MAX = 100;
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
/** Authenticated MCP requests may carry file uploads. */
const MCP_BODY_LIMIT = "4mb";
const SHUTDOWN_GRACE_MS = 5000;

const clientFor = (authInfo: AuthInfo | undefined): Promise<QuireClient> => {
  const token = authInfo?.extra?.["quireToken"];
  // HTTP requests never fall back to the server's own Quire credentials.
  return typeof token === "string" && token !== ""
    ? Promise.resolve(new QuireClient({ token }))
    : Promise.reject(new Error("Not signed in to Quire."));
};

/** The MCP endpoint. A fresh server is built for each request. */
export function createHandler(filter: ToolFilter): McpHttpHandler {
  return createMcpHandler(
    ({ authInfo }) =>
      createServer({ filter, getClient: () => clientFor(authInfo) }),
    {
      onerror: (error) => {
        console.error("[quire-mcp] MCP error:", error.message);
      },
    }
  );
}

function errorPage(title: string, detail: string): string {
  return `<!DOCTYPE html>
<html>
<head><title>${escapeHtml(title)}</title></head>
<body>
  <h1>${escapeHtml(title)}</h1>
  <p>${escapeHtml(detail)}</p>
</body>
</html>`;
}

export function createApp(
  config: HttpServerConfig,
  handler: McpHttpHandler
): express.Express {
  const { host, issuerUrl } = config;
  const provider = new QuireProxyOAuthProvider(config);
  const app = express();

  // DNS rebinding protection when bound to loopback.
  if (["127.0.0.1", "localhost", "::1"].includes(host)) {
    app.use(localhostHostValidation());
  }

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'none'"],
          objectSrc: ["'none'"],
          frameAncestors: ["'none'"],
        },
      },
      // COEP would break streamed MCP responses.
      crossOriginEmbedderPolicy: false,
    })
  );

  const limiter = rateLimit({
    windowMs: RATE_LIMIT_WINDOW_MS,
    limit: RATE_LIMIT_MAX,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many requests, please try again later" },
  });
  app.use("/oauth", limiter);
  app.use("/mcp", limiter);

  // Browsers may call the OAuth endpoints cross-origin, never /mcp.
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (!origin) {
      next();
      return;
    }
    if (!isCorsAllowedPath(req.path)) {
      res.status(403).json({ error: "Cross-origin requests not allowed" });
      return;
    }
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader(
      "Access-Control-Allow-Headers",
      "Content-Type, Authorization"
    );
    res.setHeader("Access-Control-Max-Age", "86400");
    if (req.method === "OPTIONS") {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use(
    ["/oauth", "/mcp", "/authorize", "/token", "/register", "/.well-known"],
    (_req, res, next) => {
      res.setHeader(
        "Cache-Control",
        "no-store, no-cache, must-revalidate, private"
      );
      res.setHeader("Pragma", "no-cache");
      res.setHeader("Expires", "0");
      next();
    }
  );

  // Authenticate before reading the larger MCP body.
  const node = toNodeHandler(handler);
  app.all(
    "/mcp",
    requireBearerAuth({
      verifier: provider,
      resourceMetadataUrl: `${issuerUrl}/.well-known/oauth-protected-resource`,
    }),
    express.json({ limit: MCP_BODY_LIMIT }),
    async (req, res) => {
      await node(req, res, req.body);
    }
  );

  app.use(express.json());
  app.use(
    mcpAuthRouter({
      provider,
      issuerUrl: new URL(issuerUrl),
      scopesSupported: ["read:user"],
      resourceName: "Quire MCP Server",
    })
  );

  app.get("/oauth/callback", async (req, res) => {
    const { code, state, error, error_description } = req.query;

    if (error) {
      const name = typeof error === "string" ? error : "Unknown error";
      console.error(`[quire-mcp] Quire OAuth error: ${name}`);
      const detail =
        typeof error_description === "string" ? error_description : name;
      res.status(400).send(errorPage("Authorization Failed", detail));
      return;
    }
    if (typeof code !== "string" || typeof state !== "string") {
      res
        .status(400)
        .send(errorPage("Invalid Request", "Missing code or state parameter."));
      return;
    }

    const result = await handleQuireOAuthCallback(
      config,
      getServerTokenStore(),
      code,
      state
    );
    if ("error" in result) {
      res
        .status(400)
        .send(errorPage("Authorization Failed", result.errorDescription));
      return;
    }
    res.redirect(result.redirectUrl);
  });

  app.use(
    (
      error: Error & { status?: number },
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      console.error("[quire-mcp] Request failed:", error.message);
      if (res.headersSent) return;
      // Body parser errors carry a 4xx status.
      const status =
        error.status !== undefined && error.status < 500 ? error.status : 500;
      res.status(status).json({
        jsonrpc: "2.0",
        error: {
          code: status === 500 ? -32603 : -32600,
          message: status === 500 ? "Internal server error" : "Bad request",
        },
        id: null,
      });
    }
  );

  return app;
}

export async function startHttpServer(
  config: HttpServerConfig,
  filter: ToolFilter
): Promise<Server> {
  const { host, port, issuerUrl } = config;
  const handler = createHandler(filter);
  const app = createApp(config, handler);

  const server = await new Promise<Server>((resolve, reject) => {
    const listening = app.listen(port, host, (error) => {
      if (error) reject(error);
      else resolve(listening);
    });
  });
  const cleanup = setInterval(() => {
    getServerTokenStore().cleanup();
  }, TOKEN_CLEANUP_INTERVAL_MS);
  cleanup.unref();

  console.error(`[quire-mcp] HTTP server listening on ${host}:${port}`);
  console.error(`[quire-mcp] MCP endpoint: ${issuerUrl}/mcp`);

  const shutdown = (signal: NodeJS.Signals): void => {
    console.error(`[quire-mcp] Received ${signal}, shutting down`);
    server.close();
    void handler.close();
    // Force the exit if connections do not drain.
    setTimeout(() => {
      process.exit(0);
    }, SHUTDOWN_GRACE_MS).unref();
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
  server.once("close", () => {
    clearInterval(cleanup);
    process.off("SIGINT", shutdown);
    process.off("SIGTERM", shutdown);
  });

  return server;
}
