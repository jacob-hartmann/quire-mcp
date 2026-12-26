/** The local (stdio) sign-in: token precedence, storage and the OAuth loop. */

import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from "vitest";
import { createClientFromAuth, getQuireAccessToken } from "./auth.js";
import { isTokenExpired, loadOAuthConfigFromEnv } from "./oauth.js";
import {
  clearTokens,
  getTokenStorePath,
  loadTokens,
  saveTokens,
} from "./token-store.js";

const realFetch = globalThis.fetch;
let directory: string;
let logs: string[];
let vendor: Mock<(url: string, init?: RequestInit) => Promise<Response>>;

const tokenResponse = (body: object, status = 200): Response =>
  new Response(JSON.stringify(body), { status });

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const server = createServer();
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => {
        resolve(port);
      });
    });
  });
}

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "quire-auth-"));
  vi.stubEnv("QUIRE_TOKEN_STORE_PATH", join(directory, "sub", "tokens.json"));
  vi.stubEnv("QUIRE_ACCESS_TOKEN", "");
  vi.stubEnv("QUIRE_OAUTH_CLIENT_ID", "client");
  vi.stubEnv("QUIRE_OAUTH_CLIENT_SECRET", "secret");
  logs = [];
  vi.spyOn(console, "error").mockImplementation((...args) => {
    logs.push(args.join(" "));
  });
  vendor = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
  vi.stubGlobal("fetch", (url: string | URL, init?: RequestInit) =>
    String(url).startsWith("https://quire.io")
      ? vendor(String(url), init)
      : realFetch(url, init)
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  rmSync(directory, { recursive: true, force: true });
});

describe("token store", () => {
  it("round-trips tokens in a private file", () => {
    expect(loadTokens()).toBeUndefined();
    saveTokens({ accessToken: "a", refreshToken: "r" });
    expect(loadTokens()).toMatchObject({ accessToken: "a" });
    if (process.platform !== "win32") {
      expect(statSync(getTokenStorePath()).mode & 0o777).toBe(0o600);
    }
    clearTokens();
    expect(loadTokens()?.accessToken).toBeFalsy();
  });

  it("ignores a corrupt file and has a platform default path", () => {
    saveTokens({ accessToken: "a" });
    writeFileSync(getTokenStorePath(), "not json");
    expect(loadTokens()).toBeUndefined();
    vi.stubEnv("QUIRE_TOKEN_STORE_PATH", undefined);
    expect(getTokenStorePath()).toContain("quire-mcp");
  });
});

describe("token store failures", () => {
  it("rejects the wrong shape and reports a path it cannot write", () => {
    vi.stubEnv("QUIRE_TOKEN_STORE_PATH", join(directory, "tokens.json"));
    saveTokens({ accessToken: "a" });
    writeFileSync(getTokenStorePath(), "[]");
    expect(loadTokens()).toBeUndefined();

    // A directory cannot be written as a file.
    vi.stubEnv("QUIRE_TOKEN_STORE_PATH", directory);
    expect(loadTokens()).toBeUndefined();
    expect(() => {
      saveTokens({ accessToken: "a" });
    }).toThrow();
    clearTokens();
    expect(logs.join("\n")).toContain("Failed to clear");
  });
});

describe("local sign-in", () => {
  it("prefers QUIRE_ACCESS_TOKEN", async () => {
    vi.stubEnv("QUIRE_ACCESS_TOKEN", "from-env");
    await expect(getQuireAccessToken()).resolves.toEqual({
      accessToken: "from-env",
      source: "env",
    });
    await expect(createClientFromAuth()).resolves.toBeDefined();
    expect(vendor).not.toHaveBeenCalled();
  });

  it("explains what to set when nothing is configured", async () => {
    vi.stubEnv("QUIRE_OAUTH_CLIENT_ID", "");
    expect(loadOAuthConfigFromEnv()).toBeUndefined();
    await expect(getQuireAccessToken()).rejects.toThrow("QUIRE_ACCESS_TOKEN");
    await expect(createClientFromAuth()).rejects.toThrow("QUIRE_ACCESS_TOKEN");
  });

  it("uses a cached token that still works", async () => {
    saveTokens({ accessToken: "cached" });
    vendor.mockResolvedValue(tokenResponse({}));
    await expect(getQuireAccessToken()).resolves.toMatchObject({
      source: "cache",
    });
  });

  it("refreshes an expired token", async () => {
    saveTokens({
      accessToken: "old",
      refreshToken: "r",
      expiresAt: new Date(0).toISOString(),
    });
    vendor.mockResolvedValue(
      tokenResponse({ access_token: "new", expires_in: 3600 })
    );
    await expect(getQuireAccessToken()).resolves.toEqual({
      accessToken: "new",
      source: "refresh",
    });
    expect(isTokenExpired(loadTokens()?.expiresAt)).toBe(false);
  });

  async function interactive(
    callback: (authorize: URL, redirect: string) => string
  ): Promise<{ page: string; result: Promise<unknown>; link: URL }> {
    const redirect = `http://127.0.0.1:${await freePort()}/callback`;
    vi.stubEnv("QUIRE_OAUTH_REDIRECT_URI", redirect);
    const result = getQuireAccessToken();
    result.catch(() => undefined);
    const link = await vi.waitFor(() => {
      const found = /https:\/\/quire\.io\/oauth\?\S+/.exec(logs.join("\n"));
      expect(found).toBeTruthy();
      return new URL(found?.[0] ?? "");
    });
    const page = await (await realFetch(callback(link, redirect))).text();
    return { page, result, link };
  }

  it("signs in through the browser when the refresh fails", async () => {
    saveTokens({
      accessToken: "old",
      refreshToken: "r",
      expiresAt: new Date(0).toISOString(),
    });
    vendor
      .mockResolvedValueOnce(tokenResponse({ error: "invalid_grant" }, 400))
      .mockResolvedValueOnce(
        tokenResponse({ access_token: "fresh", refresh_token: "r2" })
      );
    const { page, result } = await interactive(
      (link, redirect) =>
        `${redirect}?code=c&state=${link.searchParams.get("state")}`
    );
    expect(page).toContain("Authorization Successful");
    await expect(result).resolves.toMatchObject({ source: "interactive" });
    expect(loadTokens()?.refreshToken).toBe("r2");
  });

  it.each([
    ["a wrong state", "?code=c&state=forged", "Invalid State"],
    ["a missing code", "?state=STATE", "Missing Code"],
    ["a refusal", "?error=access_denied&error_description=<b>", "&lt;b&gt;"],
  ])("rejects %s", async (_label, search, shown) => {
    const { page, result } = await interactive(
      (link, redirect) =>
        redirect + search.replace("STATE", link.searchParams.get("state") ?? "")
    );
    expect(page).toContain(shown);
    await expect(result).rejects.toThrow();
    expect(vendor).not.toHaveBeenCalled();
  });

  it("answers other paths while it waits, and reports a failed exchange", async () => {
    const { page, result, link } = await interactive((_link, redirect) =>
      redirect.replace("/callback", "/favicon.ico")
    );
    expect(page).toContain("Waiting");
    vendor.mockResolvedValue(tokenResponse({}, 500));
    await realFetch(
      `${link.searchParams.get("redirect_uri")}?code=c&state=${link.searchParams.get("state")}`
    );
    await expect(result).rejects.toThrow();
  });
});
