/**
 * Chats, documents, sublists, dashboards and insights all hang off an owner and
 * support the same create, get, list, update, delete and restore operations.
 */

import * as z from "zod/v4";
import {
  api,
  colorSchema,
  CONTAINER_OWNERS,
  dateSchema,
  done,
  list,
  oidSchema,
  out,
  ownerRef,
  ownerShape,
  pick,
  query,
  recordRef,
  recordShape,
  returnShape,
  tool,
  usersSchema,
  type Tool,
} from "./define.js";
import { fieldTools } from "./field-ops.js";
import { followerShape } from "./organizations.js";

const ICONS = [
  "view-list",
  "view-kanban",
  "grid",
  "view-timeline",
  "calendar",
  "timer",
  "briefcase-o",
  "rocket-o",
  "bug-o",
  "user-o",
  "colleagues-o",
  "lightbulb-o",
  "leaf-o",
  "clapperboard",
  "sitemap-o",
  "list",
  "flash-on-o",
  "piggy-bank-o",
  "graduation-cap-o",
  "paper-plane-o",
  "globe-o",
  "music-o",
  "detail",
  "beach-o",
  "paper",
  "home-o",
  "building",
  "database-o",
  "microscope-o",
  "hamburger-o",
  "trophy-o",
  "thumbs-o-up",
  "thumbs-o-down",
  "smile-o",
  "frown-o",
  "meh-o",
  "bullseye",
  "incomplete",
  "filter-o",
  "comment",
  "view-insight",
  "view-dashboard",
  "square-dotted-o",
].map((icon) => `icon-${icon}`);

const appearance = {
  description: z.string().optional().describe("Description, Markdown."),
  iconColor: colorSchema.optional(),
  image: z
    .enum(ICONS as [string, ...string[]])
    .optional()
    .describe("Icon."),
};

const createShape = {
  name: z.string().min(1).describe("Name."),
  id: z
    .string()
    .min(1)
    .optional()
    .describe("Readable ID. Generated if omitted."),
  ...appearance,
  partner: oidSchema
    .optional()
    .describe("External team OID to share with (project owners only)."),
  private: z
    .boolean()
    .optional()
    .describe("Hide from guests and public visitors."),
  members: usersSchema
    .nullable()
    .optional()
    .describe(
      "Who can see it: omit or null for everyone, [] for admins only. Cannot change later."
    ),
};

const updateShape = {
  name: z.string().min(1).optional().describe("New name."),
  newId: z.string().min(1).optional().describe("New readable ID."),
  ...appearance,
  private: createShape.private,
  archived: z.boolean().optional().describe("Archive or restore."),
};

const followers = {
  followers: followerShape.followers,
};

const sublistCreate = {
  all: z
    .boolean()
    .optional()
    .describe("Include every task of the owner. Set only at creation."),
  includes: z
    .array(oidSchema)
    .optional()
    .describe("Task OIDs to include, with their subtasks."),
  due: dateSchema.optional().describe("Due date."),
  start: dateSchema.optional().describe("Start date."),
};

const sublistUpdate = {
  changes: z
    .array(
      z.object({
        task: oidSchema.describe("Task OID."),
        exclude: z.boolean().optional().describe("Remove instead of include."),
        single: z
          .boolean()
          .optional()
          .describe("Only this task, not its subtasks."),
      })
    )
    .optional()
    .describe("Tasks to include or exclude."),
  due: dateSchema.nullable().optional().describe("Due date; null clears."),
  start: dateSchema.nullable().optional().describe("Start date; null clears."),
};

function recordTools(spec: {
  noun: "Chat" | "Document" | "Sublist" | "Dashboard" | "Insight";
  path: "chat" | "doc" | "sublist" | "dashboard" | "insight";
  what: string;
  owners: readonly [string, ...string[]];
  create?: z.ZodRawShape;
  update?: z.ZodRawShape;
}): Tool[] {
  const { noun, path, what, owners } = spec;
  const create = { ...createShape, ...spec.create };
  const update = { ...updateShape, ...spec.update };
  const createKeys = Object.keys(create);
  const updateKeys = Object.keys(update).filter((key) => key !== "newId");
  const record = recordShape(noun, owners);

  return [
    tool({
      name: `quire.create${noun}`,
      title: `Create ${what}`,
      description: `Create a ${what} under a ${owners.join(", ")}.`,
      kind: "create",
      input: { ...ownerShape(owners), ...create, ...returnShape },
      output: out.record,
      run: (args, client) =>
        api(client, "POST", `/${path}/${ownerRef(args)}`, {
          ...query(args, ["return"]),
          json: pick(args, createKeys),
        }),
    }),
    tool({
      name: `quire.get${noun}`,
      title: `Get ${what}`,
      description: `Get one ${what}.`,
      kind: "read",
      input: record,
      output: out.record,
      run: (args, client) => api(client, "GET", `/${path}/${recordRef(args)}`),
    }),
    tool({
      name: `quire.list${noun}s`,
      title: `List ${what}s`,
      description: `List the ${what}s of a ${owners.join(", ")}.`,
      kind: "read",
      input: ownerShape(owners),
      output: list(out.record),
      run: (args, client) =>
        api(client, "GET", `/${path}/list/${ownerRef(args)}`),
    }),
    tool({
      name: `quire.update${noun}`,
      title: `Update ${what}`,
      description: `Change a ${what}. Given fields overwrite the current values.`,
      kind: "update",
      input: { ...record, ...update, ...returnShape },
      output: out.record,
      run: (args, client) => {
        const { newId } = args as { newId?: string };
        return api(client, "PUT", `/${path}/${recordRef(args)}`, {
          ...query(args, ["return"]),
          json: {
            ...pick(args, updateKeys),
            ...(newId !== undefined && { id: newId }),
          },
        });
      },
    }),
    tool({
      name: `quire.delete${noun}`,
      title: `Delete ${what}`,
      description: `Delete a ${what}. \`quire.restore${noun}\` can undo it.`,
      kind: "delete",
      input: record,
      output: done,
      run: (args, client) =>
        api(client, "DELETE", `/${path}/${recordRef(args)}`),
    }),
    tool({
      name: `quire.restore${noun}`,
      title: `Restore ${what}`,
      description: `Restore a deleted ${what}.`,
      kind: "add",
      input: { ...record, ...returnShape },
      output: out.record,
      run: (args, client) =>
        api(
          client,
          "PUT",
          `/${path}/undo-remove/${recordRef(args)}`,
          query(args, ["return"])
        ),
    }),
  ];
}

export const chatTools = recordTools({
  noun: "Chat",
  path: "chat",
  what: "chat channel",
  owners: ["project"],
  create: followers,
  update: followerShape,
});

export const documentTools = recordTools({
  noun: "Document",
  path: "doc",
  what: "document",
  owners: CONTAINER_OWNERS,
  create: followers,
  update: followerShape,
});

export const sublistTools = recordTools({
  noun: "Sublist",
  path: "sublist",
  what: "sublist",
  owners: CONTAINER_OWNERS,
  create: sublistCreate,
  update: sublistUpdate,
});

export const dashboardTools = recordTools({
  noun: "Dashboard",
  path: "dashboard",
  what: "dashboard",
  owners: CONTAINER_OWNERS,
});

const insightRecord = recordShape("Insight", CONTAINER_OWNERS);

export const insightTools = [
  ...recordTools({
    noun: "Insight",
    path: "insight",
    what: "insight",
    owners: CONTAINER_OWNERS,
  }),
  tool({
    name: "quire.runInsight",
    title: "Run insight",
    description:
      "Compute an insight and return its rows; the first row holds the column headers. Large ones cost extra rate limit.",
    kind: "read",
    input: {
      ...insightRecord,
      "group-by": z
        .enum(["member", "section"])
        .optional()
        .describe("Row grouping."),
      status: z
        .enum(["active", "completed", "all"])
        .optional()
        .describe("Which tasks."),
    },
    output: list(z.array(z.unknown())),
    run: (args, client) =>
      api(
        client,
        "GET",
        `/insight/run/${recordRef(args)}`,
        query(args, ["group-by", "status"])
      ),
  }),
  ...fieldTools({ noun: "Insight", shape: insightRecord, ref: recordRef }),
];
