/**
 * HTTP client for the Quire API (https://quire.io/dev/api/).
 */

import { FETCH_TIMEOUT_MS, QUIRE_API_BASE_URL } from "../constants.js";

export type QuireErrorCode =
  | "BAD_REQUEST"
  | "UNAUTHORIZED"
  | "PAYMENT_REQUIRED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  | "RATE_LIMITED"
  | "SERVER_ERROR"
  | "TIMEOUT"
  | "NETWORK_ERROR"
  | "BAD_RESPONSE"
  | "UNKNOWN";

export class QuireApiError extends Error {
  constructor(
    message: string,
    readonly code: QuireErrorCode,
    readonly status?: number,
    readonly retryAfterSeconds?: number
  ) {
    super(message);
    this.name = "QuireApiError";
  }
}

export interface QuireRequest {
  method: "GET" | "POST" | "PUT" | "DELETE";
  /** Path under the API base, already URL-encoded. See `path` in tools. */
  path: string;
  query?: Record<string, string | number | boolean | undefined>;
  /** JSON request body. */
  json?: unknown;
  /** Raw request body, used for file uploads. */
  bytes?: Uint8Array;
  /** How to read a successful response. Defaults to JSON. */
  response?: "json" | "text" | "bytes";
}

export interface QuireResponse {
  status: number;
  /** `undefined` when the response has no body. */
  data: unknown;
  contentType: string;
}

export interface QuireClientOptions {
  token: string;
  baseUrl?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
  maxRetries?: number;
  sleep?: (ms: number) => Promise<void>;
}

const RETRY_STATUSES = new Set([429, 502, 503, 504]);
const MAX_RETRY_WAIT_SECONDS = 30;

const STATUS_CODES: Record<number, QuireErrorCode> = {
  400: "BAD_REQUEST",
  401: "UNAUTHORIZED",
  402: "PAYMENT_REQUIRED",
  403: "FORBIDDEN",
  404: "NOT_FOUND",
  409: "CONFLICT",
  429: "RATE_LIMITED",
};

function parseRetryAfter(value: string | null): number | undefined {
  if (value === null) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds);
  const date = Date.parse(value);
  return Number.isNaN(date)
    ? undefined
    : Math.max(0, Math.ceil((date - Date.now()) / 1000));
}

async function errorFromResponse(response: Response): Promise<QuireApiError> {
  const text = await response.text().catch(() => "");
  let message = text.slice(0, 500);
  try {
    const body = JSON.parse(text) as { message?: unknown };
    if (typeof body.message === "string") message = body.message;
  } catch {
    // Not JSON; keep the raw text.
  }
  const { status } = response;
  return new QuireApiError(
    message || `Quire returned HTTP ${status}`,
    STATUS_CODES[status] ?? (status >= 500 ? "SERVER_ERROR" : "UNKNOWN"),
    status,
    parseRetryAfter(response.headers.get("retry-after"))
  );
}

export class QuireClient {
  private readonly token: string;
  private readonly baseUrl: string;
  private readonly fetchFn: typeof fetch;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(options: QuireClientOptions) {
    this.token = options.token;
    this.baseUrl = options.baseUrl ?? QUIRE_API_BASE_URL;
    this.fetchFn = options.fetch ?? ((...args) => fetch(...args));
    this.timeoutMs = options.timeoutMs ?? FETCH_TIMEOUT_MS;
    this.maxRetries = options.maxRetries ?? 2;
    this.sleep =
      options.sleep ?? ((ms) => new Promise((done) => setTimeout(done, ms)));
  }

  async send(request: QuireRequest): Promise<QuireResponse> {
    // Quire's POST operations create things, so only 429 (not processed) is safe to repeat.
    const idempotent = request.method !== "POST";

    for (let attempt = 0; ; attempt++) {
      try {
        return await this.sendOnce(request);
      } catch (error) {
        if (!(error instanceof QuireApiError)) throw error;
        const retryable =
          error.status === undefined
            ? idempotent &&
              (error.code === "NETWORK_ERROR" || error.code === "TIMEOUT")
            : RETRY_STATUSES.has(error.status) &&
              (idempotent || error.status === 429);
        const wait = error.retryAfterSeconds ?? 2 ** attempt;
        if (
          !retryable ||
          attempt >= this.maxRetries ||
          wait > MAX_RETRY_WAIT_SECONDS
        ) {
          throw error;
        }
        await this.sleep(wait * 1000);
      }
    }
  }

  private async sendOnce(request: QuireRequest): Promise<QuireResponse> {
    const url = new URL(this.baseUrl + request.path);
    for (const [key, value] of Object.entries(request.query ?? {})) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }

    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.token}`,
      Accept: "application/json",
    };
    const init: RequestInit = {
      method: request.method,
      headers,
      redirect: "manual",
      signal: AbortSignal.timeout(this.timeoutMs),
    };
    if (request.bytes !== undefined) {
      headers["Content-Type"] = "application/octet-stream";
      init.body = new Uint8Array(request.bytes);
    } else if (request.json !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(request.json);
    }

    try {
      let response = await this.fetchFn(url, init);

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        // Downloads may be served from a file host. Follow once, without credentials.
        if (request.response === "bytes" && location?.startsWith("https://")) {
          response = await this.fetchFn(location, {
            signal: AbortSignal.timeout(this.timeoutMs),
          });
        } else {
          throw new QuireApiError(
            "Quire answered with a redirect, which is not followed so the access token stays with Quire.",
            "BAD_RESPONSE",
            response.status
          );
        }
      }

      if (!response.ok) throw await errorFromResponse(response);
      return await readBody(response, request.response ?? "json");
    } catch (error) {
      if (error instanceof QuireApiError) throw error;
      if (error instanceof Error && error.name === "TimeoutError") {
        throw new QuireApiError(
          `Quire did not answer within ${this.timeoutMs} ms`,
          "TIMEOUT"
        );
      }
      throw new QuireApiError(
        `Could not reach Quire: ${error instanceof Error ? error.message : String(error)}`,
        "NETWORK_ERROR"
      );
    }
  }
}

async function readBody(
  response: Response,
  mode: "json" | "text" | "bytes"
): Promise<QuireResponse> {
  const { status } = response;
  const contentType = response.headers.get("content-type") ?? "";
  if (mode === "bytes") {
    const data = new Uint8Array(await response.arrayBuffer());
    return { status, contentType, data };
  }

  const text = await response.text();
  if (text === "") return { status, contentType, data: undefined };
  if (mode === "text") return { status, contentType, data: text };
  try {
    return { status, contentType, data: JSON.parse(text) as unknown };
  } catch {
    throw new QuireApiError(
      `Quire sent a response that is not JSON: ${text.slice(0, 500)}`,
      "BAD_RESPONSE",
      status
    );
  }
}
