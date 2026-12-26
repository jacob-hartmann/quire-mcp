import { api, entityRef, entityShape, list, out, tool } from "./define.js";
import { projectRef, projectShape } from "./define.js";
import * as z from "zod/v4";

export const accountTools = [
  tool({
    name: "quire.whoami",
    title: "Who am I",
    description:
      "Get the profile of the signed-in Quire user. Use it to check authentication or find your own OID.",
    kind: "read",
    input: {},
    output: out.user,
    run: (_args, client) => api(client, "GET", "/user/id/me"),
  }),
  tool({
    name: "quire.listUsers",
    title: "List users",
    description:
      "List the users who share a project or organization with you, including yourself.",
    kind: "read",
    input: {},
    output: list(out.user),
    run: (_args, client) => api(client, "GET", "/user/list"),
  }),
  tool({
    name: "quire.getUser",
    title: "Get user",
    description: 'Get one user by OID, or by ID, email address or "me".',
    kind: "read",
    input: entityShape("User"),
    output: out.user,
    run: (args, client) => api(client, "GET", `/user/${entityRef(args)}`),
  }),
  tool({
    name: "quire.listProjectMembers",
    title: "List project members",
    description: "List the members of a project.",
    kind: "read",
    input: projectShape,
    output: list(out.user),
    run: (args, client) =>
      api(client, "GET", `/user/list/project/${projectRef(args)}`),
  }),
  tool({
    name: "quire.getRateLimit",
    title: "Get rate limit",
    description:
      "Get how much of an organization's hourly and per-minute API quota is left. Check it before large bulk work.",
    kind: "read",
    input: {
      oid: z
        .string()
        .min(1)
        .optional()
        .describe("Organization OID. Give this or `id`."),
      id: entityShape("Organization").id,
    },
    output: out.rateLimit,
    run: (args, client) => api(client, "GET", `/rate-limit/${entityRef(args)}`),
  }),
];
