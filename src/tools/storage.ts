/** Small per-user key/value storage that Quire keeps for this app. */

import * as z from "zod/v4";
import { api, done, enc, list, tool } from "./define.js";

const name = z.string().min(1).describe('Key. Not "id" or "list".');
const entry = z.looseObject({ name: z.string() });

export const storageTools = [
  tool({
    name: "quire.getStorageValue",
    title: "Get stored value",
    description: "Read a value this app stored in Quire for the current user.",
    kind: "read",
    input: { name },
    output: z.looseObject({ name: z.string(), value: z.unknown().optional() }),
    run: async (args, client) => ({
      name: args.name,
      value: await api(client, "GET", `/storage/${enc(args.name)}`),
    }),
  }),
  tool({
    name: "quire.listStorageEntries",
    title: "List stored values",
    description:
      "List stored entries, optionally by key prefix. At most 20 are returned; narrow the prefix to see more.",
    kind: "read",
    input: {
      prefix: z.string().min(1).optional().describe("Key prefix."),
    },
    output: list(entry),
    run: async (args, client) => {
      const suffix = args.prefix === undefined ? "" : `/${enc(args.prefix)}`;
      const data = await api(client, "GET", `/storage/list${suffix}`);
      return Object.entries((data ?? {}) as Record<string, unknown>).map(
        ([key, value]) => ({ name: key, value })
      );
    },
  }),
  tool({
    name: "quire.putStorageValue",
    title: "Store value",
    description:
      "Store a JSON value of at most 4 KB under a key, replacing any current one. null deletes it.",
    kind: "update",
    input: { name, value: z.json().describe("Any JSON value.") },
    output: done,
    run: (args, client) =>
      api(client, "PUT", `/storage/${enc(args.name)}`, { json: args.value }),
  }),
  tool({
    name: "quire.deleteStorageValue",
    title: "Delete stored value",
    description: "Delete a stored value.",
    kind: "delete",
    input: { name },
    output: done,
    run: (args, client) => api(client, "DELETE", `/storage/${enc(args.name)}`),
  }),
];
