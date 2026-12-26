/**
 * The shape of a tool, and the schemas and path helpers the tool files share.
 */

import * as z from "zod/v4";
import type { ContentBlock } from "@modelcontextprotocol/server";
import type { QuireClient, QuireRequest } from "../quire/client.js";

/** A problem with the arguments that the caller can fix. */
export class ToolInputError extends Error {}

/**
 * What a tool does, which decides its annotations.
 * `add` changes something but is safe to repeat and destroys nothing.
 */
export type ToolKind = "read" | "create" | "add" | "update" | "delete";

/** Returned by tools that need their own content blocks. */
export class ToolContent {
  constructor(
    readonly structured: Record<string, unknown>,
    readonly content: ContentBlock[]
  ) {}
}

export interface Tool {
  name: string;
  title: string;
  description: string;
  kind: ToolKind;
  input: z.ZodObject;
  output: z.ZodObject;
  run: (args: never, client: QuireClient) => Promise<unknown>;
}

export function tool<S extends z.ZodRawShape>(spec: {
  name: string;
  title: string;
  description: string;
  kind: ToolKind;
  input: S;
  output: z.ZodObject;
  run: (
    args: z.output<z.ZodObject<S>>,
    client: QuireClient
  ) => Promise<unknown>;
}): Tool {
  return { ...spec, input: z.strictObject(spec.input) };
}

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

export async function api(
  client: QuireClient,
  method: QuireRequest["method"],
  path: string,
  extra: Omit<QuireRequest, "method" | "path"> = {}
): Promise<unknown> {
  return (await client.send({ method, path, ...extra })).data;
}

/** Encode one path segment. */
export function enc(value: string | number): string {
  const text = String(value);
  // URL parsing would resolve these and change which resource is addressed.
  if (text === "" || text === "." || text === "..") {
    throw new ToolInputError(`"${text}" is not a valid identifier.`);
  }
  return encodeURIComponent(text);
}

type Query = NonNullable<QuireRequest["query"]>;

/** The named arguments that were given, for a query string or JSON body. */
export function pick(
  args: object,
  keys: readonly string[]
): Record<string, never> {
  const source = args as Record<string, unknown>;
  const result: Record<string, unknown> = {};
  for (const key of keys) {
    if (source[key] !== undefined) result[key] = source[key];
  }
  return result as Record<string, never>;
}

export const query = (
  args: object,
  keys: readonly string[]
): { query: Query } => ({ query: pick(args, keys) });

type OptionalString = z.ZodOptional<z.ZodString>;

// ---------------------------------------------------------------------------
// References to records, by OID or by readable ID
// ---------------------------------------------------------------------------

export const oidSchema = z.string().min(1);

/** A record that has a globally unique OID and a readable ID. */
export const entityShape = (
  noun: string
): Record<"oid" | "id", OptionalString> => ({
  oid: oidSchema.optional().describe(`${noun} OID. Give this or \`id\`.`),
  id: z
    .string()
    .min(1)
    .optional()
    .describe(`${noun} ID (the name in its URL). Give this or \`oid\`.`),
});

function oneOf(
  byOid: string | undefined,
  byId: string | undefined,
  message: string
): string {
  if ((byOid === undefined) === (byId === undefined)) {
    throw new ToolInputError(message);
  }
  return byOid ?? String(byId);
}

export function entityRef(args: {
  oid?: string | undefined;
  id?: string | undefined;
}): string {
  return oneOf(
    args.oid && enc(args.oid),
    args.id && `id/${enc(args.id)}`,
    "Give exactly one of `oid` or `id`."
  );
}

export const projectShape = {
  projectOid: oidSchema
    .optional()
    .describe("Project OID. Give this or `projectId`."),
  projectId: z
    .string()
    .min(1)
    .optional()
    .describe(
      'Project ID (the name in its URL), or "-" for My Tasks. Give this or `projectOid`.'
    ),
};

export function projectRef(args: {
  projectOid?: string | undefined;
  projectId?: string | undefined;
}): string {
  return oneOf(
    args.projectOid && enc(args.projectOid),
    args.projectId && `id/${enc(args.projectId)}`,
    "Give exactly one of `projectOid` or `projectId`."
  );
}

const taskIdSchema = z
  .number()
  .int()
  .positive()
  .optional()
  .describe("Task number within the project (the 42 in #42).");

const byTaskId = z
  .string()
  .min(1)
  .optional()
  .describe(
    'Project ID, or "-" for My Tasks. Used with `taskId` instead of the task OID.'
  );

/** A task, addressed as `oid` or as `projectId` + `taskId`. */
export const taskShape = {
  oid: oidSchema
    .optional()
    .describe("Task OID. Give this, or `projectId` with `taskId`."),
  projectId: byTaskId,
  taskId: taskIdSchema,
};

/** The same, for tools where `oid` would name something else. */
export const taskOidShape = {
  taskOid: oidSchema
    .optional()
    .describe("Task OID. Give this, or `projectId` with `taskId`."),
  projectId: byTaskId,
  taskId: taskIdSchema,
};

export function taskRef(args: {
  oid?: string | undefined;
  taskOid?: string | undefined;
  projectId?: string | undefined;
  taskId?: number | undefined;
}): string {
  const oid = args.oid ?? args.taskOid;
  const byId = args.projectId !== undefined || args.taskId !== undefined;
  if (
    (oid !== undefined) === byId ||
    (byId && (args.projectId === undefined || args.taskId === undefined))
  ) {
    throw new ToolInputError(
      "Give either the task OID, or both `projectId` and `taskId`."
    );
  }
  return oid === undefined
    ? `id/${enc(args.projectId ?? "")}/${enc(args.taskId ?? "")}`
    : enc(oid);
}

// ---------------------------------------------------------------------------
// Owners of chats, documents, sublists, dashboards, insights and reminders
// ---------------------------------------------------------------------------

export type OwnerType =
  "project" | "organization" | "folder" | "smart-folder" | "task";

export const CONTAINER_OWNERS = [
  "project",
  "organization",
  "folder",
  "smart-folder",
] as const;

type OwnerTypeSchema<T extends readonly [string, ...string[]]> = z.ZodDefault<
  z.ZodEnum<z.core.util.ToEnum<T[number]>>
>;

export const ownerTypeSchema = <T extends readonly [string, ...string[]]>(
  types: T
): OwnerTypeSchema<T> =>
  z
    .enum(types)
    .default("project" as never)
    .describe("Kind of record that owns it.");

export const ownerShape = <T extends readonly [string, ...string[]]>(
  types: T
): {
  ownerType: OwnerTypeSchema<T>;
  ownerOid: OptionalString;
  ownerId: OptionalString;
} => ({
  ownerType: ownerTypeSchema(types),
  ownerOid: oidSchema.optional().describe("Owner OID. Give this or `ownerId`."),
  ownerId: z
    .string()
    .min(1)
    .optional()
    .describe("Owner ID (the name in its URL). Give this or `ownerOid`."),
});

export function ownerRef(args: {
  ownerType: string;
  ownerOid?: string | undefined;
  ownerId?: string | undefined;
}): string {
  return oneOf(
    args.ownerOid && `${args.ownerType}/${enc(args.ownerOid)}`,
    args.ownerId && `id/${args.ownerType}/${enc(args.ownerId)}`,
    "Give exactly one of `ownerOid` or `ownerId`."
  );
}

/** A record addressed by OID, or by its ID under an owner. */
export const recordShape = <T extends readonly [string, ...string[]]>(
  noun: string,
  types: T
): {
  oid: OptionalString;
  ownerType: OwnerTypeSchema<T>;
  ownerId: OptionalString;
  id: OptionalString;
} => ({
  oid: oidSchema
    .optional()
    .describe(`${noun} OID. Give this, or \`ownerId\` with \`id\`.`),
  ownerType: ownerTypeSchema(types),
  ownerId: z
    .string()
    .min(1)
    .optional()
    .describe("Owner ID. Used with `id` instead of `oid`."),
  id: z.string().min(1).optional().describe(`${noun} ID within its owner.`),
});

export function recordRef(args: {
  oid?: string | undefined;
  ownerType: string;
  ownerId?: string | undefined;
  id?: string | undefined;
}): string {
  const byId = args.ownerId !== undefined || args.id !== undefined;
  if (
    (args.oid !== undefined) === byId ||
    (byId && (args.ownerId === undefined || args.id === undefined))
  ) {
    throw new ToolInputError("Give either `oid`, or both `ownerId` and `id`.");
  }
  return args.oid === undefined
    ? `id/${args.ownerType}/${enc(args.ownerId ?? "")}/${enc(args.id ?? "")}`
    : enc(args.oid);
}

// ---------------------------------------------------------------------------
// Common inputs
// ---------------------------------------------------------------------------

export const returnShape = {
  return: z
    .enum(["full", "compact"])
    .optional()
    .describe("`compact` returns only identifiers. Default: full."),
};

export const colorSchema = z
  .string()
  .regex(/^[0-5][0-7]$/)
  .describe(
    "Quire palette index: two digits, row 0-5 then column 0-7. Not a hex color."
  );

export const dateSchema = z
  .string()
  .regex(
    /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/
  );

export const usersSchema = z.array(z.string().min(1));

export const limitShape = {
  limit: z
    .union([z.number().int().min(1).max(1000), z.literal("no")])
    .optional()
    .describe('Page size, or "no" for everything.'),
  cursor: z
    .string()
    .optional()
    .describe("The `cursor` from the previous page's result."),
};

// ---------------------------------------------------------------------------
// Outputs
// ---------------------------------------------------------------------------

const text = z.string().nullish();
const num = z.number().nullish();
const flag = z.boolean().nullish();
const named = z.looseObject({
  oid: text,
  id: z.unknown().optional(),
  name: text,
});
const people = z
  .array(z.looseObject({ oid: text, name: text }).nullable())
  .nullish();

const identity = { oid: text, id: z.union([z.string(), z.number()]).nullish() };

const info = {
  ...identity,
  name: text,
  nameText: text,
  description: text,
  url: text,
};

export const out = {
  record: z.looseObject({ ...info, cursor: text }),
  task: z.looseObject({
    ...info,
    status: z.looseObject({ value: num, name: text }).nullish(),
    priority: z.looseObject({ value: num, name: text }).nullish(),
    start: text,
    due: text,
    assignees: people,
    tags: z.array(named.nullable()).nullish(),
    parent: named.nullish(),
    project: named.nullish(),
    childCount: num,
    cursor: text,
  }),
  user: z.looseObject({ ...info, email: text }),
  organization: z.looseObject({ ...info, followers: people }),
  project: z.looseObject({
    ...info,
    archived: flag,
    public: flag,
    start: text,
    due: text,
  }),
  comment: z.looseObject({
    ...identity,
    description: text,
    createdAt: text,
    pinned: flag,
    createdBy: named.nullish(),
    cursor: text,
  }),
  tag: z.looseObject({ ...identity, name: text, color: text, global: flag }),
  status: z.looseObject({ value: num, name: text, color: text }),
  field: z.looseObject({ name: text, type: text }),
  approvalCategory: z.looseObject({ id: text, name: text }),
  approval: z.looseObject({ state: text, category: text }),
  attachment: z.looseObject({ name: text, url: text, length: num }),
  timelog: z.looseObject({ start: text, end: text, billable: flag }),
  reminder: z.looseObject({ oid: text, when: text, name: text }),
  rateLimit: z.looseObject({
    organization: text,
    plan: text,
    hour: z.looseObject({ limit: num, remaining: num }).nullish(),
    minute: z.looseObject({ limit: num, remaining: num }).nullish(),
  }),
};

/** A list result: the vendor's array under `items`, with its cursor beside it. */
export function list(item: z.ZodType): z.ZodObject {
  return z.looseObject({
    items: z.array(item.nullable()),
    cursor: z.string().nullish(),
  });
}

export const done = z.looseObject({ success: z.boolean() });
