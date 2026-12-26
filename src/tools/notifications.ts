import * as z from "zod/v4";
import { api, out, pick, tool, usersSchema } from "./define.js";

export const notificationTools = [
  tool({
    name: "quire.sendNotification",
    title: "Send notification",
    description:
      "Send a Quire notification to users, or to yourself if no recipients are given.",
    kind: "create",
    input: {
      message: z.string().min(1).describe("Message text."),
      recipients: usersSchema
        .optional()
        .describe("User OIDs, IDs or emails. Default: only you."),
      url: z.string().optional().describe("Link the message points to."),
    },
    output: out.record,
    run: (args, client) =>
      api(client, "POST", "/notification", {
        json: pick(args, ["message", "recipients", "url"]),
      }),
  }),
];
