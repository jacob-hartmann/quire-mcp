import * as z from "zod/v4";
import {
  api,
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

export const followerShape = {
  followers: usersSchema
    .optional()
    .describe("Replaces all followers (user OIDs, IDs or emails)."),
  addFollowers: usersSchema.optional().describe("Followers to add."),
  removeFollowers: usersSchema.optional().describe("Followers to remove."),
};

export const organizationTools = [
  tool({
    name: "quire.listOrganizations",
    title: "List organizations",
    description: "List the organizations this app is allowed to access.",
    kind: "read",
    input: {},
    output: list(out.organization),
    run: (_args, client) => api(client, "GET", "/organization/list"),
  }),
  tool({
    name: "quire.getOrganization",
    title: "Get organization",
    description: "Get one organization, including its plan.",
    kind: "read",
    input: entityShape("Organization"),
    output: out.organization,
    run: (args, client) =>
      api(client, "GET", `/organization/${entityRef(args)}`),
  }),
  tool({
    name: "quire.updateOrganization",
    title: "Update organization",
    description:
      "Change an organization's name, description or followers. Given fields overwrite the current values.",
    kind: "update",
    input: {
      ...entityShape("Organization"),
      name: z.string().min(1).optional().describe("New name."),
      description: z.string().optional().describe("New description, Markdown."),
      ...followerShape,
      ...returnShape,
    },
    output: out.organization,
    run: (args, client) =>
      api(client, "PUT", `/organization/${entityRef(args)}`, {
        ...query(args, ["return"]),
        json: pick(args, [
          "name",
          "description",
          "followers",
          "addFollowers",
          "removeFollowers",
        ]),
      }),
  }),
];
