/** Test helpers: a fake Quire and an MCP client connected in process. */

import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { createServer } from "./create-server.js";
import { QuireClient } from "./quire/client.js";
import { parseToolFilter } from "./tools/toolsets.js";

export interface Recorded {
  method: string;
  path: string;
  query: Record<string, string>;
  body: unknown;
  headers: Headers;
}

export type Reply = (request: Recorded) => Response;

export const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

export const noContent = (): Response => new Response(null, { status: 204 });

/** A fetch that records requests and answers them with `reply`. */
export function fakeQuire(reply: Reply): {
  requests: Recorded[];
  fetchFn: typeof fetch;
} {
  const requests: Recorded[] = [];
  const fetchFn = ((input: URL | string, init: RequestInit = {}) => {
    const url = new URL(input);
    const headers = new Headers(init.headers);
    let body: unknown = init.body ?? undefined;
    if (typeof body === "string") body = JSON.parse(body);
    const request: Recorded = {
      method: init.method ?? "GET",
      path: url.pathname.replace(/^\/api/, ""),
      query: Object.fromEntries(url.searchParams),
      body,
      headers,
    };
    requests.push(request);
    return Promise.resolve(reply(request));
  }) as typeof fetch;
  return { requests, fetchFn };
}

export async function connect(
  reply: Reply,
  env: NodeJS.ProcessEnv = {}
): Promise<{ client: Client; requests: Recorded[] }> {
  const { requests, fetchFn } = fakeQuire(reply);
  const quire = new QuireClient({
    token: "test-token",
    fetch: fetchFn,
    maxRetries: 0,
  });
  const server = createServer({
    getClient: () => Promise.resolve(quire),
    filter: parseToolFilter(env),
  });
  const client = new Client({ name: "test", version: "1.0.0" });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  await client.connect(clientSide);
  return { client, requests };
}

// ---------------------------------------------------------------------------
// Response bodies, following the examples in https://quire.io/dev/api/
// ---------------------------------------------------------------------------

const user = {
  oid: "Dyh2YkFcu9uLgLFIeN1kB4Ld",
  id: "my_id",
  name: "John Smith",
  nameText: "John Smith",
  url: "https://quire.io/u/my_id",
  email: "john@example.com",
};

export const fixtures = {
  record: {
    oid: "iDsPd.QP_qM.hN.Trymukn8b",
    id: "Highlight101",
    name: "Highlight 101",
    nameText: "Highlight 101",
    url: "https://quire.io/w/my_project?doc=Highlight101",
    createdBy: user,
  },
  task: {
    oid: "iuRRiKoyrxdBFhFTTo",
    id: 42,
    name: "Design logo",
    status: { value: 0, name: "To-Do", color: "37" },
    priority: { value: 1, name: "High" },
    parent: null,
    // Tags carry names and OIDs, never numeric ids.
    tags: [{ color: "35", name: "Foo", oid: "Dyh2YkFcu9uLgLFIeN1kB4Ld" }],
    assignees: [user],
    due: "2026-05-10T00:00:00.000Z",
    successors: "[#135, #26]",
    recurrence: { freq: "weekly", byweekday: [0] },
    timelogs: [{ start: "2023-02-20T00:00:00.000Z", user }],
    attachments: [{ type: 2, url: "https://quire.io/att/Ta/a/b/c.txt" }],
    "Story Points": 5,
    cursor: "next-page",
  },
  comment: {
    oid: "iDsPd.QP_qM.hN.Trymukn8b",
    description: "It is *cool*!",
    createdBy: user,
    attachments: [{ type: 2, url: "https://quire.io/att/Co/a/b/c.png" }],
  },
  status: { value: 0, name: "To-Do", color: "37" },
  tag: { oid: "Dyh2YkFcu9uLgLFIeN1kB4Ld", name: "Foo", color: "35" },
  field: { name: "Priority", type: "select", options: [{ name: "High" }] },
  attachment: { url: "https://quire.io/att/Ta/a/b/c.txt", length: 3 },
  timelog: {
    start: "2023-02-20T00:00:00.000Z",
    end: "2023-02-20T00:05:35.000Z",
    billable: true,
    user,
  },
  user,
  rateLimit: {
    organization: "YxjapXXRCOYxoaiCT4tT3OQm",
    plan: "Enterprise",
    hour: { limit: 1250, remaining: 1208, used: 42, reset: 1774863600 },
    minute: { limit: 150, remaining: 149 },
  },
};
