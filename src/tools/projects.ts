import * as z from "zod/v4";
import {
  api,
  dateSchema,
  done,
  enc,
  entityRef,
  entityShape,
  list,
  out,
  pick,
  query,
  returnShape,
  tool,
  usersSchema,
} from "./define.js";
import { fieldTools } from "./field-ops.js";
import { followerShape } from "./organizations.js";

const projectShapeById = entityShape("Project");

const categoryShape = {
  claimers: usersSchema
    .nullable()
    .optional()
    .describe("Users who may request approval. null: anyone. []: admins only."),
  approvers: usersSchema
    .nullable()
    .optional()
    .describe("Users who may respond. null: anyone. []: admins only."),
  name: z.string().optional().describe("Display name."),
};

const categoryId = z.string().min(1).describe("Approval category ID.");

export const projectTools = [
  tool({
    name: "quire.listProjects",
    title: "List projects",
    description:
      "List the projects this app can access, in one organization or all of them.",
    kind: "read",
    input: {
      organizationOid: z
        .string()
        .min(1)
        .optional()
        .describe("Only this organization's projects."),
      organizationId: z
        .string()
        .min(1)
        .optional()
        .describe("Same, by organization ID."),
      archived: z.boolean().optional().describe("Include archived projects."),
      "add-task": z
        .boolean()
        .optional()
        .describe("Only projects you can add tasks to."),
    },
    output: list(out.project),
    run: (args, client) => {
      const { organizationOid: oid, organizationId: id } = args;
      const scope =
        oid === undefined && id === undefined
          ? ""
          : `/${entityRef({ oid, id })}`;
      return api(
        client,
        "GET",
        `/project/list${scope}`,
        query(args, ["archived", "add-task"])
      );
    },
  }),
  tool({
    name: "quire.getProject",
    title: "Get project",
    description:
      "Get one project, including its custom field and approval category definitions.",
    kind: "read",
    input: projectShapeById,
    output: out.project,
    run: (args, client) => api(client, "GET", `/project/${entityRef(args)}`),
  }),
  tool({
    name: "quire.updateProject",
    title: "Update project",
    description:
      "Change a project's settings. Given fields overwrite the current values; public=true publishes the project.",
    kind: "update",
    input: {
      ...projectShapeById,
      name: z.string().min(1).optional().describe("New name."),
      description: z.string().optional().describe("New description, Markdown."),
      public: z.boolean().optional().describe("Visible to anyone."),
      archived: z.boolean().optional().describe("Archive or restore."),
      start: dateSchema
        .nullable()
        .optional()
        .describe("Start date; null clears."),
      due: dateSchema.nullable().optional().describe("Due date; null clears."),
      ...followerShape,
      ...returnShape,
    },
    output: out.project,
    run: (args, client) =>
      api(client, "PUT", `/project/${entityRef(args)}`, {
        ...query(args, ["return"]),
        json: pick(args, [
          "name",
          "description",
          "public",
          "archived",
          "start",
          "due",
          "followers",
          "addFollowers",
          "removeFollowers",
        ]),
      }),
  }),
  tool({
    name: "quire.exportProject",
    title: "Export project",
    description:
      "Export a project's tasks as JSON or CSV. It can be large and costs extra rate limit; CSV needs a paid plan.",
    kind: "read",
    input: {
      ...projectShapeById,
      format: z
        .enum(["json", "csv"])
        .default("json")
        .describe("Export format."),
      status: z
        .enum(["active", "completed", "all"])
        .optional()
        .describe("Which tasks. Default: all."),
      merge: z
        .boolean()
        .optional()
        .describe("CSV only: merge repeated columns."),
      comments: z
        .boolean()
        .optional()
        .describe("CSV only: include task comments."),
    },
    output: z.looseObject({
      oid: z.string().nullish(),
      name: z.string().nullish(),
      tasks: z.array(z.unknown()).nullish(),
      csv: z.string().optional(),
    }),
    run: async (args, client) => {
      const ref = entityRef(args);
      if (args.format === "json") {
        return api(
          client,
          "GET",
          `/project/export-json/${ref}`,
          query(args, ["status"])
        );
      }
      const csv = await api(client, "GET", `/project/export-csv/${ref}`, {
        ...query(args, ["status", "merge", "comments"]),
        response: "text",
      });
      return { csv: typeof csv === "string" ? csv : "" };
    },
  }),
  ...fieldTools({
    noun: "Project",
    shape: projectShapeById,
    ref: entityRef,
  }),
  tool({
    name: "quire.addApprovalCategory",
    title: "Add approval category",
    description: "Add an approval category to a project.",
    kind: "create",
    input: {
      ...projectShapeById,
      catId: categoryId,
      ...categoryShape,
      name: z.string().min(1).describe("Display name."),
      ...returnShape,
    },
    output: out.approvalCategory,
    run: (args, client) =>
      api(client, "POST", `/project/add-appv-cat/${entityRef(args)}`, {
        ...query(args, ["return"]),
        json: {
          id: args.catId,
          ...pick(args, ["name", "claimers", "approvers"]),
        },
      }),
  }),
  tool({
    name: "quire.updateApprovalCategory",
    title: "Update approval category",
    description:
      "Change an approval category's name or who may request and approve.",
    kind: "update",
    input: {
      ...projectShapeById,
      catId: categoryId,
      ...categoryShape,
      ...returnShape,
    },
    output: out.approvalCategory,
    run: (args, client) =>
      api(
        client,
        "PUT",
        `/project/update-appv-cat/${entityRef(args)}/${enc(args.catId)}`,
        {
          ...query(args, ["return"]),
          json: pick(args, ["name", "claimers", "approvers"]),
        }
      ),
  }),
  tool({
    name: "quire.removeApprovalCategory",
    title: "Remove approval category",
    description: "Delete an approval category from a project.",
    kind: "delete",
    input: { ...projectShapeById, catId: categoryId },
    output: done,
    run: (args, client) =>
      api(
        client,
        "DELETE",
        `/project/remove-appv-cat/${entityRef(args)}/${enc(args.catId)}`
      ),
  }),
];
