/** Moving, bulk changes, approvals and time logs. */

import * as z from "zod/v4";
import {
  api,
  done,
  list,
  out,
  pick,
  projectRef,
  projectShape,
  query,
  returnShape,
  taskRef,
  taskShape,
  tool,
} from "./define.js";
import { bulkUpdateSchema, createTaskSchema, taskBody } from "./task-fields.js";

const position = z
  .enum(["parent", "before", "after"])
  .optional()
  .describe("Placement relative to the reference task. Default: parent.");

const dryRun = {
  "dry-run": z
    .boolean()
    .optional()
    .describe("Validate and preview without saving anything."),
};

const refs = z
  .array(z.union([z.string().min(1), z.number().int()]))
  .min(1)
  .max(300)
  .describe('Tasks as OIDs, numbers or "#42".');

const moveShape = {
  task: z
    .string()
    .min(1)
    .describe(
      'Reference task (OID, or number when addressing by ID), or "root".'
    ),
  position,
};

const transferShape = {
  project: z
    .string()
    .min(1)
    .describe(
      'Target project (OID, or ID when addressing by ID); "-" is My Tasks.'
    ),
  task: z
    .string()
    .optional()
    .describe('Reference task in the target project, or "root".'),
  position,
  invite: z
    .boolean()
    .optional()
    .describe("Invite assignees to the target project. Default: true."),
  tag: z.boolean().optional().describe("Copy missing tags. Default: true."),
  status: z
    .boolean()
    .optional()
    .describe("Copy missing statuses. Default: true."),
  "custom-field": z
    .boolean()
    .optional()
    .describe("Copy missing custom fields. Default: true."),
};

const transferKeys = [...Object.keys(transferShape), "return"];

const approvalShape = {
  state: z
    .enum(["request", "approve", "reject", "change"])
    .describe("Approval transition."),
  category: z
    .string()
    .optional()
    .describe("Approval category ID. Omit for the default."),
};

const timestamp = z.string().describe("ISO 8601 timestamp, UTC.");
const logUser = z.string().optional().describe("User the log is credited to.");
const logKey = {
  start: timestamp.describe("Start of the existing log."),
  end: timestamp.describe("End of the existing log."),
  user: logUser,
};

const bulk = list(out.task);

export const taskActionTools = [
  tool({
    name: "quire.moveTask",
    title: "Move task",
    description:
      "Move a task and its subtasks under, before or after another task in the same project.",
    kind: "update",
    input: { ...taskShape, ...moveShape, ...returnShape },
    output: out.task,
    run: (args, client) =>
      api(
        client,
        "PUT",
        `/task/move/${taskRef(args)}`,
        query(args, ["task", "position", "return"])
      ),
  }),
  tool({
    name: "quire.transferTask",
    title: "Transfer task",
    description:
      "Move a task and its subtasks to another project. The task usually gets a new number.",
    kind: "update",
    input: { ...taskShape, ...transferShape, ...returnShape },
    output: out.task,
    run: (args, client) =>
      api(
        client,
        "PUT",
        `/task/transfer/${taskRef(args)}`,
        query(args, transferKeys)
      ),
  }),
  tool({
    name: "quire.bulkAddTasks",
    title: "Bulk add tasks",
    description:
      "Create up to 300 tasks in one transaction. Each task costs one rate limit unit.",
    kind: "create",
    input: {
      ...projectShape,
      anchorOid: z
        .string()
        .min(1)
        .optional()
        .describe("Anchor task OID. Omit to add at the project root."),
      anchorId: z
        .number()
        .int()
        .positive()
        .optional()
        .describe("Anchor task number; use with `projectId`."),
      position,
      tasks: z.array(createTaskSchema).min(1).max(300).describe("Tasks."),
      ...dryRun,
      ...returnShape,
    },
    output: bulk,
    run: (args, client) => {
      const target =
        args.anchorOid !== undefined
          ? taskRef({ oid: args.anchorOid })
          : args.anchorId !== undefined
            ? taskRef({ projectId: args.projectId, taskId: args.anchorId })
            : projectRef(args);
      return api(client, "POST", `/task/bulk-add/${target}`, {
        ...query(args, ["position", "return", "dry-run"]),
        json: args.tasks.map(taskBody),
      });
    },
  }),
  tool({
    name: "quire.bulkUpdateTasks",
    title: "Bulk update tasks",
    description:
      "Update up to 300 tasks of one project in one transaction. Given fields overwrite current values.",
    kind: "update",
    input: {
      ...projectShape,
      items: z.array(bulkUpdateSchema).min(1).max(300).describe("Changes."),
      ...dryRun,
      ...returnShape,
    },
    output: bulk,
    run: (args, client) =>
      api(client, "PUT", `/task/bulk-update/${projectRef(args)}`, {
        ...query(args, ["return", "dry-run"]),
        json: args.items.map(taskBody),
      }),
  }),
  tool({
    name: "quire.bulkMoveTasks",
    title: "Bulk move tasks",
    description:
      "Move up to 300 tasks of one project to the same place, keeping their given order.",
    kind: "update",
    input: {
      ...projectShape,
      tasks: refs,
      ...moveShape,
      ...dryRun,
      ...returnShape,
    },
    output: bulk,
    run: (args, client) =>
      api(client, "PUT", `/task/bulk-move/${projectRef(args)}`, {
        ...query(args, ["task", "position", "return", "dry-run"]),
        json: args.tasks,
      }),
  }),
  tool({
    name: "quire.bulkTransferTasks",
    title: "Bulk transfer tasks",
    description:
      "Move up to 300 tasks from one project to another in one transaction.",
    kind: "update",
    input: {
      ...projectShape,
      tasks: refs,
      ...transferShape,
      ...dryRun,
      ...returnShape,
    },
    output: bulk,
    run: (args, client) =>
      api(client, "PUT", `/task/bulk-transfer/${projectRef(args)}`, {
        ...query(args, [...transferKeys, "dry-run"]),
        json: args.tasks,
      }),
  }),
  tool({
    name: "quire.bulkDeleteTasks",
    title: "Bulk delete tasks",
    description: "Delete up to 300 tasks and their subtasks from one project.",
    kind: "delete",
    input: { ...projectShape, tasks: refs, ...dryRun },
    output: z.looseObject({
      success: z.boolean().optional(),
      items: z.array(z.unknown()).optional(),
    }),
    run: (args, client) =>
      api(client, "DELETE", `/task/bulk-remove/${projectRef(args)}`, {
        ...query(args, ["dry-run"]),
        json: args.tasks,
      }),
  }),
  tool({
    name: "quire.approveTask",
    title: "Request or decide approval",
    description:
      "Request, approve, reject or ask for changes on a task's approval. It logs a comment and may notify people.",
    kind: "update",
    input: {
      ...taskShape,
      ...approvalShape,
      description: z
        .string()
        .optional()
        .describe("Comment to log (not for request)."),
      asUser: z.string().optional().describe("Act as this user (needs admin)."),
      pinned: z.boolean().optional().describe("Pin the comment."),
      ...returnShape,
    },
    output: out.approval,
    run: (args, client) => {
      const body = pick(args, ["description", "asUser", "pinned"]);
      return api(client, "POST", `/task/approve/${taskRef(args)}`, {
        ...query(args, ["state", "category", "return"]),
        ...(Object.keys(body).length > 0 && { json: body }),
      });
    },
  }),
  tool({
    name: "quire.bulkApproveTasks",
    title: "Bulk approval",
    description:
      "Apply one approval transition to up to 300 tasks of a project in one transaction.",
    kind: "update",
    input: {
      ...projectShape,
      tasks: refs,
      ...approvalShape,
      ...dryRun,
      ...returnShape,
    },
    output: bulk,
    run: (args, client) =>
      api(client, "POST", `/task/bulk-approve/${projectRef(args)}`, {
        ...query(args, ["state", "category", "return", "dry-run"]),
        json: args.tasks,
      }),
  }),
  tool({
    name: "quire.revokeApproval",
    title: "Revoke approval",
    description: "Remove the approval record from a task.",
    kind: "delete",
    input: taskShape,
    output: done,
    run: (args, client) =>
      api(client, "DELETE", `/task/revoke-approval/${taskRef(args)}`),
  }),
  tool({
    name: "quire.addTimelog",
    title: "Add time log",
    description:
      "Log time spent on a task. Returns all of the task's time logs.",
    kind: "create",
    input: {
      ...taskShape,
      start: timestamp,
      end: timestamp,
      billable: z.boolean().optional().describe("Default: true."),
      note: z.string().optional().describe("Note."),
      user: logUser,
    },
    output: list(out.timelog),
    run: (args, client) =>
      api(client, "POST", `/task/add-timelog/${taskRef(args)}`, {
        json: pick(args, ["start", "end", "billable", "note", "user"]),
      }),
  }),
  tool({
    name: "quire.updateTimelog",
    title: "Update time log",
    description:
      "Change a time log, identified by its current start, end and user. Returns all the task's time logs.",
    kind: "update",
    input: {
      ...taskShape,
      ...logKey,
      newStart: timestamp.optional().describe("New start."),
      newEnd: timestamp.optional().describe("New end."),
      newUser: z.string().optional().describe("New user."),
      billable: z.boolean().optional().describe("New billable flag."),
      note: z.string().optional().describe("New note."),
    },
    output: list(out.timelog),
    run: (args, client) =>
      api(client, "PUT", `/task/update-timelog/${taskRef(args)}`, {
        ...query(args, ["start", "end", "user"]),
        json: pick(
          {
            start: args.newStart,
            end: args.newEnd,
            user: args.newUser,
            billable: args.billable,
            note: args.note,
          },
          ["start", "end", "user", "billable", "note"]
        ),
      }),
  }),
  tool({
    name: "quire.removeTimelog",
    title: "Remove time log",
    description:
      "Delete a time log, identified by its start, end and user. Returns the remaining logs.",
    kind: "delete",
    input: { ...taskShape, ...logKey },
    output: list(out.timelog),
    run: (args, client) =>
      api(
        client,
        "DELETE",
        `/task/remove-timelog/${taskRef(args)}`,
        query(args, ["start", "end", "user"])
      ),
  }),
];
