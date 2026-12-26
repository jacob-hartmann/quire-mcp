/**
 * Every operation in the manifest, called through a real MCP client, must reach
 * the documented method and path with the documented parameters.
 */

import { describe, expect, it, beforeAll } from "vitest";
import type { Client } from "@modelcontextprotocol/client";
import {
  API_OPERATIONS,
  API_SHORTCUTS,
  type ApiOperation,
} from "./api-coverage.js";
import {
  connect,
  fixtures,
  json,
  noContent,
  type Recorded,
} from "./test-support.js";

interface Schema {
  type?: string | string[];
  enum?: unknown[];
  const?: unknown;
  anyOf?: Schema[];
  items?: Schema;
  properties?: Record<string, Schema>;
  required?: string[];
  minimum?: number;
}

/** Inputs whose text must match a format. */
const BY_NAME: Record<string, unknown> = {
  color: "13",
  iconColor: "13",
  due: "2026-01-02",
  start: "2026-01-02",
  newStart: "2026-01-02",
  at: "09:00",
  url: "https://quire.io/att/Ta/oid/key/My%20File.txt",
};

function sample(schema: Schema, name = ""): unknown {
  if (name in BY_NAME && schema.type !== "array") return BY_NAME[name];
  if (schema.const !== undefined) return schema.const;
  if (schema.enum) return schema.enum[0];
  if (schema.anyOf) {
    return sample(schema.anyOf.find((s) => s.type !== "null") ?? {}, name);
  }
  switch (schema.type) {
    case "string":
      return "x";
    case "integer":
    case "number":
      return Math.max(schema.minimum ?? 1, 1);
    case "boolean":
      return true;
    case "array":
      return [sample(schema.items ?? {})];
    case "object":
      return Object.fromEntries(
        (schema.required ?? []).map((key) => [
          key,
          sample(schema.properties?.[key] ?? {}, key),
        ])
      );
    default:
      return "x";
  }
}

/** Vendor field name to tool input name, where they differ. */
const RENAMED: Record<string, Record<string, string>> = {
  addApprovalCategory: { id: "catId" },
  updateChat: { id: "newId" },
  updateDocument: { id: "newId" },
  updateSublist: { id: "newId" },
  updateDashboard: { id: "newId" },
  updateInsight: { id: "newId" },
  updateStatus: { value: "newValue" },
};
const updateTimelogBody: Record<string, string> = {
  start: "newStart",
  end: "newEnd",
  user: "newUser",
};

/** Path placeholder to tool input name, where they differ. */
function inputFor(tool: string, placeholder: string): string {
  if (placeholder === "oid") {
    if (tool === "createTask" || tool === "listTasks") return "taskOid";
    if (tool === "bulkAddTasks") return "anchorOid";
    if (tool === "listProjectMembers") return "projectOid";
    if (/^(move|transfer|bulk)/.test(tool) && tool.startsWith("bulk")) {
      return "projectOid";
    }
  }
  const renamed: Record<string, string> = {
    organizationOid:
      tool === "searchOrganizationTasks" ? "oid" : "organizationOid",
    organizationId:
      tool === "searchOrganizationTasks" ? "id" : "organizationId",
    folderOid: "oid",
    folderId: "id",
    sourceProjectOid: "projectOid",
    sourceProjectId: "projectId",
    docId: "id",
    sublistId: "id",
    dashboardId: "id",
    insightId: "id",
  };
  if (placeholder === "chatId" && !tool.endsWith("ChatComments")) {
    return tool === "addChatComment" ? "chatId" : "id";
  }
  if (placeholder === "id" && tool === "listProjectMembers") return "projectId";
  if (placeholder === "taskId" && tool === "bulkAddTasks") return "anchorId";
  return renamed[placeholder] ?? placeholder;
}

/** Value used for each path placeholder, chosen to need URL encoding. */
function pathValue(placeholder: string): unknown {
  const values: Record<string, unknown> = {
    taskId: 42,
    value: 7,
    ownerType: "project",
    emojis: ["+1", "tada"],
    catId: "legal review",
  };
  return values[placeholder] ?? `${placeholder} #1`;
}

const ATTACHMENT: Partial<Record<string, string>> = {
  type: "Ta",
  ownerOid: "oid",
  key: "key",
};

function respond(request: Recorded): Response {
  const { method, path } = request;
  if (path.startsWith("/att/")) {
    return new Response("abc", { headers: { "content-type": "text/plain" } });
  }
  if (method === "DELETE") {
    return path.includes("timelog") ? json([fixtures.timelog]) : noContent();
  }
  if (path.startsWith("/storage")) {
    if (method === "PUT") return noContent();
    return json({ theme: "dark" });
  }
  if (path.includes("export-csv")) return new Response("a,b\n1,2\n");
  if (path.startsWith("/insight/run")) return json([["Assignee"], ["John"]]);
  const root = path.split("/")[1];
  const action = path.split("/")[2] ?? "";
  const shape =
    action === "add-timelog" || action === "update-timelog"
      ? fixtures.timelog
      : action === "attach"
        ? fixtures.attachment
        : action.endsWith("-field")
          ? fixtures.field
          : root === "task"
            ? fixtures.task
            : root === "comment"
              ? fixtures.comment
              : root === "user"
                ? fixtures.user
                : root === "status"
                  ? fixtures.status
                  : root === "tag"
                    ? fixtures.tag
                    : root === "rate-limit"
                      ? fixtures.rateLimit
                      : fixtures.record;
  const isList =
    /\/(list|search|search-folder|search-organization)(\/|$)/.test(path) ||
    /timelog|bulk-/.test(action);
  return json(isList ? [shape, null] : shape);
}

let client: Client;
let requests: Recorded[];
const tools = new Map<string, Schema>();

beforeAll(async () => {
  ({ client, requests } = await connect(respond));
  for (const tool of (await client.listTools()).tools) {
    tools.set(tool.name, tool.inputSchema as Schema);
  }
});

async function check([
  method,
  template,
  name,
  fields,
]: ApiOperation): Promise<void> {
  const tool = name.replace("quire.", "");
  const schema = tools.get(name);
  expect(schema, `${name} is not registered`).toBeDefined();
  const properties = schema?.properties ?? {};

  const args: Record<string, unknown> = {};
  const taskReminder = template.includes("/id/task/{projectId}");
  if (taskReminder) args["ownerType"] = "task";
  if (tool === "bulkAddTasks") args["tasks"] = [{ name: "x" }];
  if (tool === "bulkUpdateTasks") args["items"] = [{ oid: "x" }];
  let path = template.replace(/\{(\w+)\}/g, (_match, placeholder: string) => {
    if (tool === "downloadAttachment") {
      return ATTACHMENT[placeholder] ?? "My%20File.txt";
    }
    const value =
      tool === "whoami" ? "me" : (pathValue(placeholder) as string | number);
    const input =
      taskReminder && placeholder === "projectId"
        ? "ownerId"
        : inputFor(tool, placeholder);
    if (input in properties) args[input] = value;
    return Array.isArray(value)
      ? value.map(encodeURIComponent).join(",")
      : encodeURIComponent(value);
  });
  // `me` is a user ID like any other.
  if (tool === "whoami") path = "/user/id/me";
  if (tool === "downloadAttachment") {
    args["url"] = "https://quire.io/att/Ta/oid/key/My%20File.txt";
  }
  if (tool === "exportProject") {
    args["format"] = template.includes("csv") ? "csv" : "json";
  }
  if (tool === "getStorageValue" || tool === "deleteStorageValue") {
    args["name"] = "name #1";
  }
  if (tool === "putStorageValue") {
    args["name"] = "name #1";
    args["value"] = { theme: "dark" };
  }

  // Every documented field the tool accepts must arrive at Quire.
  const expected: string[] = [];
  for (const field of fields) {
    const bare = field.replace("!", "");
    const input =
      (tool === "updateTimelog" && !["start", "end", "user"].includes(bare)
        ? bare
        : RENAMED[tool]?.[bare]) ?? bare;
    // createTaskBefore/After fix `position`; createTask leaves it at parent.
    if (bare === "position" && tool.startsWith("createTask")) continue;
    expect(properties, `${name} lacks input ${input}`).toHaveProperty([input]);
    if (field.endsWith("!") && tool !== "createTaskBefore") {
      expect(schema?.required, `${name} ${input}`).toContain(input);
    }
    args[input] ??= sample(properties[input] ?? {}, input);
    expected.push(bare);
    if (tool === "updateTimelog" && updateTimelogBody[bare]) {
      const renamed = updateTimelogBody[bare];
      args[renamed] ??= sample(properties[renamed] ?? {}, renamed);
    }
  }
  if (tool === "createTaskBefore" || tool === "createTaskAfter") {
    args["name"] = "x";
  }
  // Fill whatever else the schema insists on.
  for (const key of schema?.required ?? []) {
    args[key] ??= sample(properties[key] ?? {}, key);
  }

  requests.length = 0;
  const result = await client.callTool({ name, arguments: args });
  expect(result.isError ?? false, JSON.stringify(result.content)).toBe(false);
  expect(result.structuredContent).toBeDefined();
  expect(requests).toHaveLength(1);
  const request = requests[0]!;
  expect(`${request.method} ${request.path}`).toBe(`${method} ${path}`);

  const sent = new Set([
    ...Object.keys(request.query),
    ...(request.body &&
    typeof request.body === "object" &&
    !Array.isArray(request.body) &&
    !(request.body instanceof Uint8Array)
      ? Object.keys(request.body)
      : []),
  ]);
  for (const field of expected) {
    expect([...sent], `${name} dropped ${field}`).toContain(field);
  }
}

describe("API contract", () => {
  it.each(API_OPERATIONS)("%s %s -> %s", async (...row) => {
    await check(row);
  });

  it.each(API_SHORTCUTS)("shortcut %s %s -> %s", async (...row) => {
    await check(row);
  });

  it("has no tool outside the manifest", () => {
    const covered = new Set(
      [...API_OPERATIONS, ...API_SHORTCUTS].map((row) => row[2])
    );
    expect([...tools.keys()].filter((name) => !covered.has(name))).toEqual([]);
    expect(API_OPERATIONS).toHaveLength(211);
  });
});
