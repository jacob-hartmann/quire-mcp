import * as z from "zod/v4";
import {
  api,
  colorSchema,
  done,
  enc,
  list,
  out,
  pick,
  projectRef,
  projectShape,
  query,
  returnShape,
  tool,
} from "./define.js";

const value = z
  .number()
  .int()
  .min(0)
  .describe("Status value (progress); 100 or more means completed.");

const statusShape = { ...projectShape, value };

export const statusTools = [
  tool({
    name: "quire.listStatuses",
    title: "List statuses",
    description: "List a project's task statuses.",
    kind: "read",
    input: projectShape,
    output: list(out.status),
    run: (args, client) =>
      api(client, "GET", `/status/list/${projectRef(args)}`),
  }),
  tool({
    name: "quire.getStatus",
    title: "Get status",
    description: "Get one status by its value.",
    kind: "read",
    input: statusShape,
    output: out.status,
    run: (args, client) =>
      api(client, "GET", `/status/${projectRef(args)}/${enc(args.value)}`),
  }),
  tool({
    name: "quire.createStatus",
    title: "Create status",
    description: "Add a task status to a project.",
    kind: "create",
    input: {
      ...statusShape,
      name: z.string().min(1).describe("Status name."),
      color: colorSchema.optional(),
      ...returnShape,
    },
    output: out.status,
    run: (args, client) =>
      api(client, "POST", `/status/${projectRef(args)}`, {
        ...query(args, ["return"]),
        json: pick(args, ["name", "value", "color"]),
      }),
  }),
  tool({
    name: "quire.updateStatus",
    title: "Update status",
    description: "Rename, recolor or renumber a status.",
    kind: "update",
    input: {
      ...statusShape,
      name: z.string().min(1).optional().describe("New name."),
      color: colorSchema.optional(),
      newValue: value.optional().describe("New status value."),
      ...returnShape,
    },
    output: out.status,
    run: (args, client) =>
      api(client, "PUT", `/status/${projectRef(args)}/${enc(args.value)}`, {
        ...query(args, ["return"]),
        json: {
          ...pick(args, ["name", "color"]),
          ...(args.newValue !== undefined && { value: args.newValue }),
        },
      }),
  }),
  tool({
    name: "quire.deleteStatus",
    title: "Delete status",
    description: "Delete a status from a project.",
    kind: "delete",
    input: statusShape,
    output: done,
    run: (args, client) =>
      api(client, "DELETE", `/status/${projectRef(args)}/${enc(args.value)}`),
  }),
];
