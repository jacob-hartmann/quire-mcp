import * as z from "zod/v4";
import {
  api,
  CONTAINER_OWNERS,
  done,
  enc,
  limitShape,
  list,
  oidSchema,
  out,
  ownerShape,
  ownerRef,
  pick,
  query,
  returnShape,
  tool,
  ToolInputError,
  usersSchema,
} from "./define.js";
import { recurrenceSchema } from "./task-fields.js";

const owners = [...CONTAINER_OWNERS, "task"] as const;

const ownerInput = {
  ...ownerShape(owners),
  taskId: z
    .number()
    .int()
    .positive()
    .optional()
    .describe(
      "Task number, when `ownerType` is task and `ownerId` is its project ID."
    ),
};

function reminderOwner(args: {
  ownerType: string;
  ownerOid?: string | undefined;
  ownerId?: string | undefined;
  taskId?: number | undefined;
}): string {
  const byTaskId = args.ownerType === "task" && args.ownerId !== undefined;
  if (byTaskId !== (args.taskId !== undefined)) {
    throw new ToolInputError(
      "Use `taskId` only, and always, with ownerType task and `ownerId` (the project ID)."
    );
  }
  const base = ownerRef(args);
  return byTaskId ? `${base}/${enc(args.taskId ?? "")}` : base;
}

const reminderFields = {
  when: z
    .string()
    .optional()
    .describe(
      "When it fires, ISO 8601 UTC. Not allowed on a task with a start or due date."
    ),
  recurrence: recurrenceSchema
    .nullable()
    .optional()
    .describe("Repeat rule; null stops repeating."),
  leads: z
    .array(
      z.object({
        minutes: z.number().int().min(0).optional().describe("Minutes before."),
        days: z.number().int().min(0).optional().describe("Days before."),
        at: z
          .string()
          .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
          .optional()
          .describe("HH:mm, only with `days`."),
      })
    )
    .optional()
    .describe("Advance notices; each takes minutes or days."),
  name: z
    .string()
    .nullable()
    .optional()
    .describe("Message to show; null restores the default."),
};

const reminderOid = oidSchema.describe("Reminder OID.");

export const reminderTools = [
  tool({
    name: "quire.createReminder",
    title: "Create reminder",
    description:
      'Create a reminder on a project, organization, folder or task. ownerOid "-" with ownerType project makes a personal one.',
    kind: "create",
    input: {
      ...ownerInput,
      ...reminderFields,
      partner: oidSchema
        .optional()
        .describe("External team OID to share with."),
      members: usersSchema
        .optional()
        .describe("Who sees and is notified. Default: only you."),
      ...returnShape,
    },
    output: out.reminder,
    run: (args, client) =>
      api(client, "POST", `/reminder/${reminderOwner(args)}`, {
        ...query(args, ["return"]),
        json: pick(args, [
          "when",
          "recurrence",
          "leads",
          "name",
          "partner",
          "members",
        ]),
      }),
  }),
  tool({
    name: "quire.getReminder",
    title: "Get reminder",
    description: "Get one reminder.",
    kind: "read",
    input: { oid: reminderOid },
    output: out.reminder,
    run: (args, client) => api(client, "GET", `/reminder/${enc(args.oid)}`),
  }),
  tool({
    name: "quire.listReminders",
    title: "List reminders",
    description:
      "List the reminders of a project, organization, folder or task.",
    kind: "read",
    input: {
      ...ownerInput,
      ...limitShape,
      timing: z
        .enum(["standalone", "anchored"])
        .optional()
        .describe("Own time, or following a task's dates."),
      status: z
        .enum(["active", "all"])
        .optional()
        .describe("Include finished ones with `all`."),
    },
    output: list(out.reminder),
    run: (args, client) =>
      api(
        client,
        "GET",
        `/reminder/list/${reminderOwner(args)}`,
        query(args, ["limit", "cursor", "timing", "status"])
      ),
  }),
  tool({
    name: "quire.updateReminder",
    title: "Update reminder",
    description:
      "Change when a reminder fires, how it repeats, its advance notices or message.",
    kind: "update",
    input: { oid: reminderOid, ...reminderFields, ...returnShape },
    output: out.reminder,
    run: (args, client) =>
      api(client, "PUT", `/reminder/${enc(args.oid)}`, {
        ...query(args, ["return"]),
        json: pick(args, ["when", "recurrence", "leads", "name"]),
      }),
  }),
  tool({
    name: "quire.deleteReminder",
    title: "Delete reminder",
    description: "Delete a reminder.",
    kind: "delete",
    input: { oid: reminderOid },
    output: done,
    run: (args, client) => api(client, "DELETE", `/reminder/${enc(args.oid)}`),
  }),
];
