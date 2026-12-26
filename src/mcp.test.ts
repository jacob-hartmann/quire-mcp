/** Protocol eras, filtering, results, resources, prompts and completions. */

import { Client, ProtocolError } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { describe, expect, it } from "vitest";
import * as z from "zod/v4";
import { createServer } from "./create-server.js";
import { connect, fixtures, json, noContent } from "./test-support.js";
import { parseToolFilter, success, TOOLSETS } from "./tools/toolsets.js";

const answer = (): Response => json(fixtures.record);
type Result = Awaited<ReturnType<Client["callTool"]>>;
const textOf = (result: Result): string =>
  result.content.map((c) => (c.type === "text" ? c.text : "")).join("");

describe("stdio", () => {
  it.each(["auto", "legacy"] as const)("serves a %s client", async (mode) => {
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const handle = serveStdio(
      () =>
        createServer({
          getClient: () => Promise.reject(new Error("unused")),
          filter: parseToolFilter({}),
        }),
      { transport: serverSide }
    );
    const client = new Client(
      { name: "test", version: "1" },
      { versionNegotiation: { mode } }
    );
    await client.connect(clientSide);
    expect(client.getProtocolEra()).toBe(mode === "auto" ? "modern" : "legacy");
    expect(client.getInstructions()).toContain("Quire");
    const { tools } = await client.listTools();
    expect(tools.length).toBeGreaterThan(100);
    await client.close();
    await handle.close();
  });
});

describe("tool list", () => {
  it("describes every tool and input, in a fixed order", async () => {
    const { client } = await connect(answer);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(
      Object.values(TOOLSETS)
        .flat()
        .map((t) => t.name)
    );
    for (const tool of tools) {
      expect(tool.name).toMatch(/^[a-zA-Z0-9_.-]{1,64}$/);
      expect(tool.title).toBeTruthy();
      expect(tool.outputSchema).toBeDefined();
      expect(Object.keys(tool.annotations ?? {})).toHaveLength(4);
      for (const [key, value] of Object.entries(
        tool.inputSchema.properties ?? {}
      )) {
        expect(value, `${tool.name}.${key}`).toHaveProperty("description");
      }
    }
  });

  it("filters by toolset and read-only", async () => {
    const { client } = await connect(answer, {
      QUIRE_TOOLSETS: "tags, statuses",
      QUIRE_READ_ONLY: "true",
    });
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual([
      "quire.listTags",
      "quire.getTag",
      "quire.listStatuses",
      "quire.getStatus",
    ]);
  });

  it("refuses an unknown toolset", () => {
    expect(() => parseToolFilter({ QUIRE_TOOLSETS: "nope" })).toThrow(
      /Unknown toolset.*tasks/
    );
  });
});

describe("tool results", () => {
  it("never reports a completed request as failed", () => {
    const schema = z.looseObject({
      name: z.string().nullish(),
      items: z.array(z.looseObject({ n: z.number().nullish() })).optional(),
      need: z.string().optional(),
    });
    const data = { name: 7, items: [{ n: "x", keep: 1 }] };
    const fitted = success(schema, data);
    expect(fitted.isError).toBeUndefined();
    expect(fitted.structuredContent).toEqual({
      name: null,
      items: [{ n: null, keep: 1 }],
    });
    expect(fitted.content).toEqual([
      { type: "text", text: JSON.stringify(data) },
    ]);

    const hopeless = success(schema, { need: 7 });
    expect(hopeless.isError).toBe(true);
    expect(JSON.stringify(hopeless.content)).toContain("do not repeat it");
  });

  it("puts the list cursor beside the items and keeps custom fields", async () => {
    const { client } = await connect(() => json([fixtures.task]));
    const result = await client.callTool({
      name: "quire.listTasks",
      arguments: { projectId: "p", limit: 1 },
    });
    expect(result.structuredContent).toMatchObject({
      cursor: "next-page",
      items: [{ "Story Points": 5, parent: null, timelogs: [{}] }],
    });
    expect(JSON.parse(textOf(result))).toEqual(result.structuredContent);
  });

  it("reports an empty response as success or an empty list", async () => {
    const { client } = await connect(noContent);
    const deleted = await client.callTool({
      name: "quire.deleteTask",
      arguments: { oid: "a" },
    });
    expect(deleted.structuredContent).toEqual({ success: true });
    const listed = await client.callTool({
      name: "quire.removeTimelog",
      arguments: { oid: "a", start: "2026-01-02", end: "2026-01-03" },
    });
    expect(listed.structuredContent).toEqual({ items: [] });
  });

  it("wraps a bare value", async () => {
    const { client } = await connect(() => json("ok"));
    const result = await client.callTool({
      name: "quire.getProject",
      arguments: { id: "p" },
    });
    expect(result.structuredContent).toEqual({ value: "ok" });
  });

  it("explains vendor errors", async () => {
    const { client } = await connect(
      () =>
        new Response('{"message":"Too many"}', {
          status: 429,
          headers: { "retry-after": "60" },
        })
    );
    const result = await client.callTool({
      name: "quire.whoami",
      arguments: {},
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/RATE_LIMITED.*Too many[\s\S]*60 seconds/);
  });

  it.each([
    [200, "<html>", "succeeded, so do not repeat"],
    [502, "bad gateway", "Check the current state before repeating"],
  ])("advises after a write answered with %i", async (status, body, advice) => {
    const { client } = await connect(() => new Response(body, { status }));
    const result = await client.callTool({
      name: "quire.createTag",
      arguments: { projectId: "p", name: "n" },
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain(advice);
    expect(textOf(result)).toContain(body);
  });

  it("shows a list of an unexpected shape instead of an empty one", async () => {
    const { client } = await connect(() => json({ odd: "shape" }));
    const result = await client.callTool({
      name: "quire.listUsers",
      arguments: {},
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("shape");
  });

  it.each([
    ["getTask", {}],
    ["getTask", { oid: "a", projectId: "p", taskId: 1 }],
    ["getTask", { projectId: "p" }],
    ["getProject", {}],
    ["getProject", { oid: "a", id: "b" }],
    ["listTags", { projectId: ".." }],
    ["listTasks", { taskOid: "a", projectId: "p" }],
    ["createTask", { projectOid: "a", taskId: 1, name: "n" }],
    ["createTask", { projectId: "p", name: "n", customFields: { due: "x" } }],
    ["searchTasks", { projectId: "p", customFields: { text: "x" } }],
    ["searchFolderTasks", { text: "x" }],
    ["listDocuments", {}],
    ["getDocument", { ownerId: "p" }],
    ["listChatComments", { chatId: "c" }],
    ["createReminder", { ownerOid: "a", taskId: 1 }],
    ["downloadAttachment", { url: "https://example.com/att/a/b/c/d" }],
    ["downloadAttachment", { url: "nonsense" }],
    [
      "uploadCommentAttachment",
      { commentOid: "c", filename: "a", content: "%%", encoding: "base64" },
    ],
  ])("rejects %s with %j before calling Quire", async (tool, args) => {
    const { client, requests } = await connect(answer);
    const result = await client.callTool({
      name: `quire.${tool}`,
      arguments: args,
    });
    expect(result.isError).toBe(true);
    expect(requests).toHaveLength(0);
  });

  it("sends custom fields as task keys, including in subtasks", async () => {
    const { client, requests } = await connect(() => json(fixtures.task));
    await client.callTool({
      name: "quire.createTask",
      arguments: {
        projectId: "-",
        name: "n",
        customFields: { "Story Points": 3 },
        tasks: [{ name: "s", customFields: { Size: "L" } }],
      },
    });
    expect(requests[0]?.body).toEqual({
      name: "n",
      "Story Points": 3,
      tasks: [{ name: "s", Size: "L" }],
    });
  });

  it("decodes base64 uploads", async () => {
    const { client, requests } = await connect(() => json(fixtures.attachment));
    await client.callTool({
      name: "quire.uploadTaskAttachment",
      arguments: {
        taskOid: "t",
        filename: "My File.bin",
        content: Buffer.from([0, 255, 7]).toString("base64"),
        encoding: "base64",
      },
    });
    expect(requests[0]?.path).toBe("/task/attach/t/My%20File.bin");
    expect([...(requests[0]?.body as Uint8Array)]).toEqual([0, 255, 7]);
  });

  it("returns a binary download as a resource, and limits its size", async () => {
    let size = 3;
    const { client } = await connect(
      () =>
        new Response(new Uint8Array(size), {
          headers: { "content-type": "image/png" },
        })
    );
    const call = (): Promise<Result> =>
      client.callTool({
        name: "quire.downloadAttachment",
        arguments: { url: "https://quire.io/att/Ta/a/b/100%.png" },
      });
    const result = await call();
    expect(result.structuredContent).toEqual({
      name: "100%.png",
      mimeType: "image/png",
      size: 3,
    });
    expect(result.content[1]).toMatchObject({ resource: { blob: "AAAA" } });
    size = 11 * 1024 * 1024;
    expect((await call()).isError).toBe(true);
  });

  it("maps renamed inputs to vendor fields", async () => {
    const { client, requests } = await connect(() => json(fixtures.status));
    await client.callTool({
      name: "quire.updateStatus",
      arguments: { projectId: "p", value: 5, newValue: 6 },
    });
    expect(requests[0]?.body).toEqual({ value: 6 });
  });
});

describe("resources", () => {
  const reply = (request: { path: string }): Response => {
    if (request.path.includes("missing")) return json({}, 404);
    if (request.path === "/project/id/AbC.d") return json({}, 404);
    if (request.path.endsWith("/list")) {
      return json([
        { id: "alpha", name: "Alpha" },
        { id: "beta", name: "Beta" },
      ]);
    }
    return json(fixtures.record);
  };

  it("reads every static resource and template", async () => {
    const { client, requests } = await connect(reply);
    const { resources } = await client.listResources();
    const { resourceTemplates } = await client.listResourceTemplates();
    const uris = [
      ...resources.map((r) => r.uri),
      ...resourceTemplates.map((t) =>
        t.uriTemplate.replace(/\{\w+\}/, "value")
      ),
    ];
    expect(uris).toHaveLength(11);
    for (const uri of uris) {
      const { contents } = await client.readResource({ uri });
      expect(contents[0]?.mimeType).toBe("application/json");
    }
    expect(requests.map((r) => r.path)).toContain("/task/list/id/value");
  });

  it("falls back from ID to OID", async () => {
    const { client, requests } = await connect(reply);
    await client.readResource({ uri: "quire://project/AbC.d" });
    expect(requests.map((r) => r.path)).toEqual([
      "/project/id/AbC.d",
      "/project/AbC.d",
    ]);
  });

  it("reports an unknown record as resource not found", async () => {
    const { client } = await connect(reply);
    const error = await client
      .readResource({ uri: "quire://task/missing" })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProtocolError);
    expect((error as ProtocolError).code).toBe(-32602);
    await expect(
      client.readResource({ uri: "quire://project/%2E%2E" })
    ).rejects.toThrow();
  });

  it("completes IDs, and gives nothing when that fails", async () => {
    const { client, requests } = await connect(reply);
    const complete = (value: string): ReturnType<Client["complete"]> =>
      client.complete({
        ref: { type: "ref/resource", uri: "quire://project/{id}" },
        argument: { name: "id", value },
      });
    expect((await complete("al")).completion.values).toEqual(["alpha"]);
    expect((await complete("BET")).completion.values).toEqual(["beta"]);
    expect(requests).toHaveLength(1);

    const failing = await connect(() => json({}, 500));
    const result = await failing.client.complete({
      ref: { type: "ref/prompt", name: "quire.weekly-summary" },
      argument: { name: "projectId", value: "" },
    });
    expect(result.completion.values).toEqual([]);
  });
});

describe("prompts", () => {
  it("only name tools that exist", async () => {
    const { client } = await connect(answer);
    const names = new Set((await client.listTools()).tools.map((t) => t.name));
    const { prompts } = await client.listPrompts();
    expect(prompts.length).toBeGreaterThanOrEqual(3);
    for (const prompt of prompts) {
      const all = prompt.arguments ?? [];
      // Once with every argument, once with only the required ones.
      for (const given of [all, all.filter((a) => a.required)]) {
        const { messages } = await client.getPrompt({
          name: prompt.name,
          arguments: Object.fromEntries(given.map((a) => [a.name, "2"])),
        });
        const content = messages[0]?.content;
        const text = content?.type === "text" ? content.text : "";
        const used = text.match(/quire\.\w+/g) ?? [];
        expect(used.length).toBeGreaterThan(0);
        expect(used.filter((name) => !names.has(name))).toEqual([]);
      }
    }
  });
});
