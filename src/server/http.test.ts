/**
 * The HTTP transport end to end: OAuth proxy, bearer auth, both protocol eras
 * and the hardening around them. Only Quire itself is faked.
 */

import { createHash, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { request as httpRequest, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { parseToolFilter } from "../tools/toolsets.js";
import { getHttpServerConfig } from "./config.js";
import { startHttpServer } from "./http-server.js";

const realFetch = globalThis.fetch;
const store = join(tmpdir(), `quire-http-${process.pid}`, "tokens.json");
const clientRedirect = "http://localhost:9999/cb";
const vendorCalls: { url: string; auth: string | null }[] = [];
let server: Server;
let base: string;

async function fakeFetch(
  input: string | URL | Request,
  init?: RequestInit
): Promise<Response> {
  const url = input instanceof Request ? input.url : String(input);
  if (new URL(url).origin !== "https://quire.io") return realFetch(input, init);
  vendorCalls.push({
    url,
    auth: new Headers(init?.headers).get("authorization"),
  });
  if (url.endsWith("/oauth/token")) {
    const params = new URLSearchParams(init?.body as URLSearchParams);
    if (params.get("code") === "bad") {
      return new Response("no", { status: 400 });
    }
    if (params.get("grant_type") === "refresh_token") {
      // Quire keeps the refresh token and sends none back.
      return Response.json({ access_token: "quire-access-2" });
    }
    return Response.json({
      access_token: "quire-access",
      refresh_token: "quire-refresh",
    });
  }
  return Response.json({ oid: "u1", id: "me", name: "Me" });
}

beforeAll(async () => {
  vi.stubGlobal("fetch", fakeFetch);
  vi.stubEnv("QUIRE_TOKEN_STORE_PATH", store);
  vi.stubEnv("QUIRE_ACCESS_TOKEN", "operator-token");
  vi.stubEnv("QUIRE_OAUTH_CLIENT_ID", "quire-client");
  vi.stubEnv("QUIRE_OAUTH_CLIENT_SECRET", "quire-secret");
  vi.stubEnv("MCP_SERVER_PORT", "0");
  vi.stubEnv("MCP_ISSUER_URL", "http://localhost:3001");
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  const config = getHttpServerConfig();
  if (!config) throw new Error("no config");
  server = await startHttpServer(config, parseToolFilter({}));
  const { port } = server.address() as { port: number };
  base = `http://127.0.0.1:${port}`;
});

afterAll(() => {
  server.close();
  server.closeAllConnections();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const form = (
  path: string,
  fields: Record<string, string>
): Promise<Response> =>
  realFetch(base + path, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields),
  });

interface Tokens {
  access_token: string;
  refresh_token: string;
}

async function register(): Promise<string> {
  const response = await realFetch(`${base}/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      redirect_uris: [clientRedirect],
      token_endpoint_auth_method: "none",
    }),
  });
  return ((await response.json()) as { client_id: string }).client_id;
}

async function authorize(
  clientId: string,
  extra = {}
): Promise<{ response: Response; verifier: string }> {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const params = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: clientRedirect,
    code_challenge: challenge,
    code_challenge_method: "S256",
    ...extra,
  });
  const response = await realFetch(`${base}/authorize?${params.toString()}`, {
    redirect: "manual",
  });
  return { response, verifier };
}

async function signIn(
  extra: Record<string, string> = { state: "client-s" }
): Promise<{
  clientId: string;
  verifier: string;
  upstream: URL;
  back: URL;
  code: string;
}> {
  const clientId = await register();
  const { response, verifier } = await authorize(clientId, extra);
  const upstream = new URL(response.headers.get("location") ?? "");
  const callback = await realFetch(
    `${base}/oauth/callback?code=good&state=${upstream.searchParams.get("state")}`,
    { redirect: "manual" }
  );
  const back = new URL(callback.headers.get("location") ?? "");
  const code = back.searchParams.get("code") ?? "";
  return { clientId, verifier, upstream, back, code };
}

const exchange = (
  clientId: string,
  code: string,
  verifier: string
): Promise<Response> =>
  form("/token", {
    grant_type: "authorization_code",
    client_id: clientId,
    code,
    code_verifier: verifier,
    redirect_uri: clientRedirect,
  });

describe("OAuth proxy", () => {
  it("advertises itself, including RFC 9207 issuer support", async () => {
    const metadata = (await (
      await realFetch(`${base}/.well-known/oauth-authorization-server`)
    ).json()) as Record<string, unknown>;
    expect(metadata).toMatchObject({
      issuer: "http://localhost:3001/",
      code_challenge_methods_supported: ["S256"],
      authorization_response_iss_parameter_supported: true,
    });
  });

  it("signs a user in with PKCE, state and iss, then refreshes", async () => {
    const { clientId, verifier, upstream, back, code } = await signIn();
    expect(upstream.origin + upstream.pathname).toBe("https://quire.io/oauth");
    expect(upstream.searchParams.get("state")).not.toBe("client-s");
    expect(back.searchParams.get("state")).toBe("client-s");
    expect(back.searchParams.get("iss")).toBe("http://localhost:3001/");

    const tokens = (await (
      await exchange(clientId, code, verifier)
    ).json()) as Tokens;
    expect(tokens.access_token).not.toBe("quire-access");
    // A code works once.
    expect((await exchange(clientId, code, verifier)).status).toBe(400);

    const refresh = (token: string, id = clientId): Promise<Response> =>
      form("/token", {
        grant_type: "refresh_token",
        client_id: id,
        refresh_token: token,
      });
    const other = await register();
    expect((await refresh(tokens.refresh_token, other)).status).toBe(400);
    const second = (await (
      await refresh(tokens.refresh_token)
    ).json()) as Tokens;
    expect((await refresh(tokens.refresh_token)).status).toBe(400);
    // Quire sent no new refresh token; refreshing still works a second time.
    const third = (await (
      await refresh(second.refresh_token)
    ).json()) as Tokens;
    expect(third.refresh_token).toBeDefined();

    const revoke = (id: string, token: string): Promise<Response> =>
      form("/revoke", { client_id: id, token });
    const use = async (): Promise<number> =>
      (
        await realFetch(`${base}/mcp`, {
          method: "POST",
          headers: { authorization: `Bearer ${third.access_token}` },
        })
      ).status;
    // Another client cannot revoke this client's tokens.
    expect((await revoke(other, third.access_token)).status).toBe(200);
    expect(await use()).not.toBe(401);
    await revoke(other, third.refresh_token);
    expect((await revoke(clientId, third.access_token)).status).toBe(200);
    expect(await use()).toBe(401);
    expect((await refresh(third.refresh_token)).status).toBe(200);
    // Nothing about HTTP users is written to disk.
    expect(existsSync(store)).toBe(false);
  });

  it("rejects a wrong verifier, client or redirect", async () => {
    const first = await signIn({});
    expect(
      (await exchange(first.clientId, first.code, "wrong".repeat(10))).status
    ).toBe(400);

    const second = await signIn();
    const other = await register();
    expect((await exchange(other, second.code, second.verifier)).status).toBe(
      400
    );

    const third = await signIn();
    const mismatch = await form("/token", {
      grant_type: "authorization_code",
      client_id: third.clientId,
      code: third.code,
      code_verifier: third.verifier,
      redirect_uri: "http://localhost:9999/other",
    });
    expect(mismatch.status).toBe(400);

    const clientId = await register();
    const { response } = await authorize(clientId, {
      redirect_uri: "https://evil.example/cb",
    });
    expect(response.status).toBe(400);
    expect(response.headers.get("location")).toBeNull();
  });

  it.each([
    ["?error=denied&error_description=<script>", "&lt;script&gt;"],
    ["?error=denied", "denied"],
    ["?code=x", "Missing code or state"],
    ["?code=x&state=forged", "Invalid or expired state"],
  ])("shows an error page for %s", async (search, shown) => {
    const response = await realFetch(`${base}/oauth/callback${search}`);
    expect(response.status).toBe(400);
    expect(await response.text()).toContain(shown);
  });

  it("reports a failed upstream exchange", async () => {
    const { response } = await authorize(await register());
    const upstream = new URL(response.headers.get("location") ?? "");
    const callback = await realFetch(
      `${base}/oauth/callback?code=bad&state=${upstream.searchParams.get("state")}`
    );
    expect(callback.status).toBe(400);
    expect(await callback.text()).toContain("Failed to exchange");
  });
});

describe("/mcp", () => {
  const token = async (): Promise<string> => {
    const { clientId, verifier, code } = await signIn();
    const response = await exchange(clientId, code, verifier);
    return ((await response.json()) as Tokens).access_token;
  };

  it.each(["auto", "legacy"] as const)(
    "serves a %s client with the caller's Quire token",
    async (mode) => {
      const transport = new StreamableHTTPClientTransport(
        new URL(`${base}/mcp`),
        {
          requestInit: {
            headers: { Authorization: `Bearer ${await token()}` },
          },
        }
      );
      const client = new Client(
        { name: "test", version: "1" },
        { versionNegotiation: { mode } }
      );
      await client.connect(transport);
      expect(client.getProtocolEra()).toBe(
        mode === "auto" ? "modern" : "legacy"
      );
      expect((await client.listTools()).tools.length).toBeGreaterThan(100);
      vendorCalls.length = 0;
      const result = await client.callTool({
        name: "quire.whoami",
        arguments: {},
      });
      expect(result.structuredContent).toMatchObject({ oid: "u1" });
      expect(vendorCalls[0]?.auth).toBe("Bearer quire-access");
      await client.close();
    }
  );

  it("requires a valid bearer token", async () => {
    for (const headers of [{}, { authorization: "Bearer nope" }]) {
      const response = await realFetch(`${base}/mcp`, {
        method: "POST",
        headers,
      });
      expect(response.status).toBe(401);
      expect(response.headers.get("www-authenticate")).toContain(
        "resource_metadata"
      );
      expect(response.headers.get("cache-control")).toContain("no-store");
      expect(response.headers.get("content-security-policy")).toContain(
        "script-src 'none'"
      );
    }
  });

  it("rejects a malformed body", async () => {
    const response = await realFetch(`${base}/mcp`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${await token()}`,
        "content-type": "application/json",
      },
      body: "{",
    });
    expect(response.status).toBe(400);
  });

  it("blocks cross-origin calls but allows them on OAuth endpoints", async () => {
    const headers = { origin: "https://app.example" };
    const mcp = await realFetch(`${base}/mcp`, { method: "POST", headers });
    expect(mcp.status).toBe(403);
    const preflight = await realFetch(`${base}/token`, {
      method: "OPTIONS",
      headers,
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-origin")).toBe(
      "https://app.example"
    );
  });

  it("rejects a foreign Host header", async () => {
    const status = await new Promise<number | undefined>((resolve) => {
      httpRequest(
        `${base}/mcp`,
        { method: "POST", headers: { host: "evil.example" } },
        (response) => {
          response.resume();
          resolve(response.statusCode);
        }
      ).end();
    });
    expect(status).toBe(403);
  });
});

describe("limits and configuration", () => {
  it("rate limits repeated calls", async () => {
    let status = 0;
    for (let i = 0; i < 120 && status !== 429; i++) {
      status = (await realFetch(`${base}/oauth/callback`)).status;
    }
    expect(status).toBe(429);
  });

  it("fails to start when the port is taken", async () => {
    const config = getHttpServerConfig();
    if (!config) throw new Error("no config");
    const { port } = server.address() as { port: number };
    await expect(
      startHttpServer({ ...config, port }, parseToolFilter({}))
    ).rejects.toThrow("EADDRINUSE");
  });

  it("requires credentials and HTTPS off loopback", () => {
    vi.stubEnv("MCP_ISSUER_URL", "http://mcp.example.com");
    expect(getHttpServerConfig()).toBeUndefined();
    vi.stubEnv("MCP_ISSUER_URL", "https://mcp.example.com");
    expect(getHttpServerConfig()?.quireRedirectUri).toBe(
      "https://mcp.example.com/oauth/callback"
    );
    vi.stubEnv("MCP_ISSUER_URL", undefined);
    expect(getHttpServerConfig()?.issuerUrl).toBe("http://localhost:0");
    vi.stubEnv("QUIRE_OAUTH_CLIENT_ID", "");
    expect(getHttpServerConfig()).toBeUndefined();
  });
});
