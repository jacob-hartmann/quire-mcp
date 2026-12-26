/**
 * Tool groups, the QUIRE_TOOLSETS / QUIRE_READ_ONLY settings, and registration.
 */

import type { McpServer, CallToolResult } from "@modelcontextprotocol/server";
import type * as z from "zod/v4";
import { QuireApiError, type QuireClient } from "../quire/client.js";
import { ToolContent, type Tool, type ToolKind } from "./define.js";
import { accountTools } from "./account.js";
import { attachmentTools } from "./attachments.js";
import { commentTools } from "./comments.js";
import { notificationTools } from "./notifications.js";
import { organizationTools } from "./organizations.js";
import {
  chatTools,
  dashboardTools,
  documentTools,
  insightTools,
  sublistTools,
} from "./owned-records.js";
import { partnerTools } from "./partners.js";
import { projectTools } from "./projects.js";
import { reminderTools } from "./reminders.js";
import { statusTools } from "./statuses.js";
import { storageTools } from "./storage.js";
import { tagTools } from "./tags.js";
import { taskActionTools } from "./task-actions.js";
import { taskTools } from "./tasks.js";

/** Group name to tools. The order here is the order of tools/list. */
export const TOOLSETS: Record<string, readonly Tool[]> = {
  account: accountTools,
  organizations: organizationTools,
  projects: projectTools,
  tasks: taskTools,
  "task-actions": taskActionTools,
  comments: commentTools,
  attachments: attachmentTools,
  tags: tagTools,
  statuses: statusTools,
  partners: partnerTools,
  chats: chatTools,
  documents: documentTools,
  sublists: sublistTools,
  dashboards: dashboardTools,
  insights: insightTools,
  reminders: reminderTools,
  storage: storageTools,
  notifications: notificationTools,
};

export interface ToolFilter {
  groups: ReadonlySet<string>;
  readOnly: boolean;
}

export function parseToolFilter(env: NodeJS.ProcessEnv): ToolFilter {
  const valid = Object.keys(TOOLSETS);
  const names = (env["QUIRE_TOOLSETS"] ?? "")
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name !== "");
  const unknown = names.filter((name) => !valid.includes(name));
  if (unknown.length > 0) {
    throw new Error(
      `Unknown toolset in QUIRE_TOOLSETS: ${unknown.join(", ")}. Valid: ${valid.join(", ")}.`
    );
  }
  return {
    groups: new Set(names.length > 0 ? names : valid),
    readOnly: env["QUIRE_READ_ONLY"] === "true",
  };
}

const ANNOTATIONS: Record<ToolKind, [boolean, boolean, boolean]> = {
  // readOnly, destructive, idempotent
  read: [true, false, true],
  create: [false, false, false],
  add: [false, false, true],
  update: [false, true, true],
  delete: [false, true, true],
};

const HINTS: Partial<Record<QuireApiError["code"], string>> = {
  BAD_REQUEST: "Check the arguments against the tool's input schema.",
  UNAUTHORIZED: "The Quire token is invalid or expired. Sign in again.",
  PAYMENT_REQUIRED: "The organization's plan does not allow this.",
  FORBIDDEN: "Your Quire account or this app lacks access to that record.",
  NOT_FOUND: "Check the OID or ID, for example with a list tool.",
  CONFLICT: "A record with that value already exists.",
  RATE_LIMITED: "Wait before retrying; quire.getRateLimit shows the quota.",
};

/** What to do after an error that does not say whether a write happened. */
function writeAdvice(error: QuireApiError): string | undefined {
  const { code, status = 0 } = error;
  if (code === "BAD_RESPONSE" && status >= 200 && status < 300) {
    return "The request succeeded, so do not repeat it.";
  }
  if (["TIMEOUT", "NETWORK_ERROR", "SERVER_ERROR"].includes(code)) {
    return "The change may or may not have been applied. Check the current state before repeating.";
  }
  return undefined;
}

function failure(error: unknown, isWrite: boolean): CallToolResult {
  let text: string;
  if (error instanceof QuireApiError) {
    const wait =
      error.retryAfterSeconds === undefined
        ? ""
        : ` Retry after ${error.retryAfterSeconds} seconds.`;
    const advice =
      (isWrite ? writeAdvice(error) : undefined) ?? HINTS[error.code] ?? "";
    text = `Quire API error (${error.code}): ${error.message}\n${advice}${wait}`;
  } else {
    text = error instanceof Error ? error.message : String(error);
  }
  return { isError: true, content: [{ type: "text", text: text.trim() }] };
}

/** Give every successful response the object shape the output schema declares. */
function structure(tool: Tool, data: unknown): Record<string, unknown> {
  const isDone = "success" in tool.output.shape;
  const isList = !isDone && "items" in tool.output.shape;
  if (Array.isArray(data)) {
    const last = data.at(-1) as { cursor?: unknown } | null | undefined;
    return {
      items: data as unknown[],
      ...(typeof last?.cursor === "string" && { cursor: last.cursor }),
    };
  }
  if (data === undefined || data === null || data === "") {
    return isList ? { items: [] } : { success: true };
  }
  const object =
    typeof data === "object"
      ? (data as Record<string, unknown>)
      : { value: data };
  return isDone ? { ...object, success: true } : object;
}

/** Replace the value at `path` with null. The root cannot be replaced. */
function blank(target: unknown, path: readonly PropertyKey[]): void {
  const [key, ...rest] = path;
  if (key === undefined || typeof target !== "object" || target === null) {
    return;
  }
  const record = target as Record<PropertyKey, unknown>;
  if (rest.length === 0) record[key] = null;
  else blank(record[key], rest);
}

/**
 * Build the result of a request that succeeded. The SDK rejects structured
 * content that does not match the output schema, and a completed write that
 * looks failed gets repeated, so mismatching values become null. The text
 * keeps the response as Quire sent it.
 */
export function success(
  schema: z.ZodObject,
  data: Record<string, unknown>
): CallToolResult {
  const content: CallToolResult["content"] = [
    { type: "text", text: JSON.stringify(data) },
  ];
  const parsed = schema.safeParse(data);
  if (parsed.success) return { content, structuredContent: data };
  const fitted = structuredClone(data);
  for (const issue of parsed.error.issues) blank(fitted, issue.path);
  if (schema.safeParse(fitted).success) {
    return { content, structuredContent: fitted };
  }
  return {
    isError: true,
    content: [
      {
        type: "text",
        text: `The request succeeded, so do not repeat it. Quire's response has an unexpected shape:\n${JSON.stringify(data)}`,
      },
    ],
  };
}

export function registerTools(
  server: McpServer,
  filter: ToolFilter,
  getClient: () => Promise<QuireClient>
): void {
  for (const [group, tools] of Object.entries(TOOLSETS)) {
    if (!filter.groups.has(group)) continue;
    for (const tool of tools) {
      const [readOnly, destructive, idempotent] = ANNOTATIONS[tool.kind];
      if (filter.readOnly && !readOnly) continue;
      server.registerTool(
        tool.name,
        {
          title: tool.title,
          description: tool.description,
          inputSchema: tool.input,
          outputSchema: tool.output,
          annotations: {
            readOnlyHint: readOnly,
            destructiveHint: destructive,
            idempotentHint: idempotent,
            openWorldHint: true,
          },
        },
        async (args: unknown): Promise<CallToolResult> => {
          try {
            const data = await tool.run(args as never, await getClient());
            if (data instanceof ToolContent) {
              return {
                content: data.content,
                structuredContent: data.structured,
              };
            }
            return success(tool.output, structure(tool, data));
          } catch (error) {
            return failure(error, !readOnly);
          }
        }
      );
    }
  }
}
