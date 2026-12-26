import * as z from "zod/v4";
import {
  api,
  colorSchema,
  done,
  enc,
  list,
  oidSchema,
  out,
  pick,
  projectRef,
  projectShape,
  query,
  returnShape,
  tool,
} from "./define.js";

const tagOid = oidSchema.describe("Tag OID.");
const global = z
  .boolean()
  .optional()
  .describe("Available in every project of the organization.");

export const tagTools = [
  tool({
    name: "quire.listTags",
    title: "List tags",
    description: "List a project's tags.",
    kind: "read",
    input: projectShape,
    output: list(out.tag),
    run: (args, client) => api(client, "GET", `/tag/list/${projectRef(args)}`),
  }),
  tool({
    name: "quire.getTag",
    title: "Get tag",
    description: "Get one tag.",
    kind: "read",
    input: { oid: tagOid },
    output: out.tag,
    run: (args, client) => api(client, "GET", `/tag/${enc(args.oid)}`),
  }),
  tool({
    name: "quire.createTag",
    title: "Create tag",
    description: "Create a tag in a project.",
    kind: "create",
    input: {
      ...projectShape,
      name: z.string().min(1).describe("Tag name."),
      color: colorSchema.optional(),
      global,
      ...returnShape,
    },
    output: out.tag,
    run: (args, client) =>
      api(client, "POST", `/tag/${projectRef(args)}`, {
        ...query(args, ["return"]),
        json: pick(args, ["name", "color", "global"]),
      }),
  }),
  tool({
    name: "quire.updateTag",
    title: "Update tag",
    description: "Rename or recolor a tag, or change whether it is global.",
    kind: "update",
    input: {
      oid: tagOid,
      name: z.string().min(1).optional().describe("New name."),
      color: colorSchema.optional(),
      global,
      project: oidSchema
        .optional()
        .describe("Project OID; required when `global` is false."),
      ...returnShape,
    },
    output: out.tag,
    run: (args, client) =>
      api(client, "PUT", `/tag/${enc(args.oid)}`, {
        ...query(args, ["return"]),
        json: pick(args, ["name", "color", "global", "project"]),
      }),
  }),
  tool({
    name: "quire.deleteTag",
    title: "Delete tag",
    description: "Delete a tag and remove it from all tasks.",
    kind: "delete",
    input: { oid: tagOid },
    output: done,
    run: (args, client) => api(client, "DELETE", `/tag/${enc(args.oid)}`),
  }),
];
