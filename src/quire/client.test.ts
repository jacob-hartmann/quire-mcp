import { describe, expect, it, vi, type Mock } from "vitest";
import {
  QuireApiError,
  QuireClient,
  type QuireClientOptions,
  type QuireRequest,
} from "./client.js";

const json = (body: unknown, status = 200, headers = {}): Response =>
  new Response(JSON.stringify(body), { status, headers });

function make(
  responses: (Response | Error)[],
  options: Partial<QuireClientOptions> = {}
): {
  client: QuireClient;
  fetchFn: Mock<(url: unknown, init?: RequestInit) => Promise<Response>>;
  sleep: Mock<(ms: number) => Promise<void>>;
} {
  const fetchFn = vi.fn((_url: unknown, _init?: RequestInit) => {
    const next = responses.shift() ?? new Error("no more responses");
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  });
  const sleep = vi.fn((_ms: number) => Promise.resolve());
  const client = new QuireClient({
    token: "secret-token",
    fetch: fetchFn,
    sleep,
    ...options,
  });
  return { client, fetchFn, sleep };
}

const get: QuireRequest = { method: "GET", path: "/project/list" };
const post: QuireRequest = { method: "POST", path: "/task/x", json: { a: 1 } };

const failure = async (promise: Promise<unknown>): Promise<QuireApiError> => {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e
  );
  expect(error).toBeInstanceOf(QuireApiError);
  return error as QuireApiError;
};

describe("QuireClient", () => {
  it("sends credentials, query and JSON, and refuses to follow redirects", async () => {
    const { client, fetchFn } = make([json({ ok: true })]);
    const result = await client.send({
      ...post,
      query: { return: "compact", skipped: undefined, flag: false },
    });
    expect(result.data).toEqual({ ok: true });
    const [url, init] = fetchFn.mock.calls[0] ?? [];
    expect(String(url)).toBe(
      "https://quire.io/api/task/x?return=compact&flag=false"
    );
    expect(init?.redirect).toBe("manual");
    expect(init?.body).toBe('{"a":1}');
    expect(init?.headers).toMatchObject({
      Authorization: "Bearer secret-token",
      "Content-Type": "application/json",
    });
  });

  it("treats 204 and an empty body as success", async () => {
    const { client } = make([
      new Response(null, { status: 204 }),
      new Response(""),
    ]);
    expect((await client.send(get)).data).toBeUndefined();
    expect((await client.send(get)).data).toBeUndefined();
  });

  it("returns text and bytes, and rejects invalid JSON", async () => {
    const { client } = make([
      new Response("a,b"),
      new Response("abc"),
      new Response("<html>"),
    ]);
    expect((await client.send({ ...get, response: "text" })).data).toBe("a,b");
    expect((await client.send({ ...get, response: "bytes" })).data).toEqual(
      new TextEncoder().encode("abc")
    );
    expect((await failure(client.send(get))).code).toBe("BAD_RESPONSE");
  });

  it.each([
    [400, "BAD_REQUEST"],
    [401, "UNAUTHORIZED"],
    [402, "PAYMENT_REQUIRED"],
    [403, "FORBIDDEN"],
    [404, "NOT_FOUND"],
    [409, "CONFLICT"],
    [418, "UNKNOWN"],
    [500, "SERVER_ERROR"],
  ])("maps HTTP %i to %s with the vendor message", async (status, code) => {
    const { client } = make([json({ code: status, message: "Nope" }, status)]);
    const error = await failure(client.send(get));
    expect(error).toMatchObject({ code, status, message: "Nope" });
  });

  it("keeps a non-JSON error body and never includes the token", async () => {
    const { client } = make([new Response("upstream down", { status: 500 })]);
    const error = await failure(client.send(get));
    expect(error.message).toBe("upstream down");
    expect(JSON.stringify(error)).not.toContain("secret-token");
  });

  it("retries idempotent requests and honours Retry-After", async () => {
    const { client, sleep } = make([
      json({}, 429, { "retry-after": "3" }),
      json({}, 503),
      json([1]),
    ]);
    expect((await client.send(get)).data).toEqual([1]);
    expect(sleep.mock.calls).toEqual([[3000], [2000]]);
  });

  it("repeats a POST only after 429", async () => {
    const limited = make([
      json({}, 429, { "retry-after": new Date().toUTCString() }),
      json({ oid: "a" }),
    ]);
    expect((await limited.client.send(post)).data).toEqual({ oid: "a" });

    const unavailable = make([json({}, 503)]);
    await failure(unavailable.client.send(post));
    expect(unavailable.fetchFn).toHaveBeenCalledTimes(1);

    const offline = make([new TypeError("fetch failed")]);
    expect((await failure(offline.client.send(post))).code).toBe(
      "NETWORK_ERROR"
    );
    expect(offline.fetchFn).toHaveBeenCalledTimes(1);
  });

  it("gives up after the retry limit or when the wait is too long", async () => {
    const down = make([
      new TypeError("fetch failed"),
      new TypeError("fetch failed"),
      new TypeError("fetch failed"),
    ]);
    await failure(down.client.send(get));
    expect(down.fetchFn).toHaveBeenCalledTimes(3);

    const slow = make([json({}, 429, { "retry-after": "3600" })]);
    const error = await failure(slow.client.send(get));
    expect(error.retryAfterSeconds).toBe(3600);
    expect(slow.sleep).not.toHaveBeenCalled();
  });

  it("reports a timeout", async () => {
    const timeout = new Error("aborted");
    timeout.name = "TimeoutError";
    const { client } = make([timeout], { maxRetries: 0 });
    expect((await failure(client.send(get))).code).toBe("TIMEOUT");
  });

  it("does not send the token to a redirect target", async () => {
    const redirect = (location: string): Response =>
      new Response(null, { status: 302, headers: { location } });

    const refused = make([redirect("https://evil.example/")]);
    expect((await failure(refused.client.send(get))).code).toBe("BAD_RESPONSE");
    expect(refused.fetchFn).toHaveBeenCalledTimes(1);

    const download = make([
      redirect("https://files.example/a"),
      new Response("file"),
    ]);
    await download.client.send({ ...get, response: "bytes" });
    const [url, init] = download.fetchFn.mock.calls[1] ?? [];
    expect(String(url)).toBe("https://files.example/a");
    expect(init?.headers).toBeUndefined();

    const plain = make([redirect("http://files.example/a")]);
    await failure(plain.client.send({ ...get, response: "bytes" }));
  });

  it("uses the global fetch and a real timer by default", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(json({}, 503, { "retry-after": "0" }))
        .mockResolvedValueOnce(json({ ok: 1 }))
    );
    const client = new QuireClient({ token: "t" });
    expect((await client.send(get)).data).toEqual({ ok: 1 });
    vi.unstubAllGlobals();
  });
});
