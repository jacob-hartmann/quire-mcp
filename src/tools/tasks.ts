import * as z from "zod/v4";
import {
  api,
  done,
  entityRef,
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
  type Tool,
  ToolInputError,
  limitShape,
} from "./define.js";
import {
  createFields,
  createTaskSchema,
  taskBody,
  updateFields,
} from "./task-fields.js";

const createKeys = [...Object.keys(createFields), "tasks", "customFields"];
const updateKeys = [...Object.keys(updateFields), "customFields"];

const newTaskShape = {
  ...createFields,
  tasks: z.array(createTaskSchema).optional().describe("Subtasks to create."),
  ...returnShape,
};

const statusFilter = z
  .union([z.enum(["active", "completed"]), z.number().int().min(0).max(100)])
  .optional()
  .describe("A status value, or active/completed.");

const filter = (what: string): z.ZodOptional<z.ZodString> =>
  z.string().optional().describe(what);
const people = (what: string): z.ZodOptional<z.ZodString> =>
  filter(`${what}: user OID, ID or email. Comma=AND, |=OR, !=NOT.`);
const dates = (what: string): z.ZodOptional<z.ZodString> =>
  filter(
    `${what}: keyword (today, thisWeek), ge:/gt:/le:/lt: date, between:a,b or isNull.`
  );

/** Filters shared by project, folder and organization search. */
const searchShape = {
  text: filter("Text in the name or description."),
  name: filter("Text in the name."),
  description: filter("Text in the description."),
  status: z
    .union([z.enum(["active", "completed"]), z.number().int().min(0)])
    .optional()
    .describe("A status value, or active/completed."),
  scheduled: z.boolean().optional().describe("Has a start or due date."),
  mine: z.boolean().optional().describe("Only tasks assigned to you."),
  assignee: people("Assigned to"),
  assignor: people("Assigned by"),
  follower: people("Followed by"),
  tag: filter("Tag OID or name. Comma=AND, |=OR, !=NOT."),
  modified: dates("Modified date"),
  commented: dates("Comment date"),
  "source-ref": filter("Match on the task's sourceRef."),
  created: dates("Created date"),
  edited: dates("Edited date"),
  archived: z.boolean().optional().describe("Include only archived tasks."),
  unarchived: z.boolean().optional().describe("Include only unarchived tasks."),
  toggled: dates("Completion date"),
  start: dates("Start date"),
  due: dates("Due date"),
  priority: filter("Priority: -1 to 2, comma for several."),
  type: z
    .enum(["normal", "task", "section", "milestone"])
    .optional()
    .describe("Kind of task."),
  "created-by": people("Created by"),
  recurring: z.boolean().optional().describe("Only recurring tasks."),
  ...limitShape,
  limit: z
    .union([z.number().int().min(1), z.literal("no")])
    .optional()
    .describe('Maximum results (default 30), or "no" for all.'),
  customFields: z
    .record(z.string(), z.string())
    .optional()
    .describe("Filter by custom field: field name to search value."),
};

const searchKeys = Object.keys(searchShape).filter((k) => k !== "customFields");

function searchQuery(
  args: Record<string, unknown>,
  extra: string[] = []
): { query: Record<string, string> } {
  const custom = (args["customFields"] ?? {}) as Record<string, string>;
  const known = [...searchKeys, ...extra];
  const clash = Object.keys(custom).find((key) => known.includes(key));
  if (clash !== undefined) {
    throw new ToolInputError(
      `"${clash}" is a built-in search filter; set it directly.`
    );
  }
  return { query: { ...custom, ...pick(args, known) } };
}

const containerSearch = (
  noun: "Folder" | "Organization",
  segment: "search-folder" | "search-organization"
): Tool =>
  tool({
    name: `quire.search${noun}Tasks`,
    title: `Search ${noun.toLowerCase()} tasks`,
    description: `Search tasks across every project in one ${noun.toLowerCase()}. Give at least one filter.`,
    kind: "read",
    input: {
      oid: z
        .string()
        .min(1)
        .optional()
        .describe(`${noun} OID. Give this or \`id\`.`),
      id: z.string().min(1).optional().describe(`${noun} ID.`),
      ...searchShape,
    },
    output: list(out.task),
    run: (args, client) => {
      return api(
        client,
        "GET",
        `/task/${segment}/${entityRef(args)}`,
        searchQuery(args)
      );
    },
  });

/** `/task/{oid}` or, to create at the root, a project. */
function createPath(args: {
  projectOid?: string | undefined;
  projectId?: string | undefined;
  taskOid?: string | undefined;
  taskId?: number | undefined;
}): string {
  if (args.taskOid !== undefined) {
    if (args.projectOid !== undefined || args.projectId !== undefined) {
      throw new ToolInputError("Give `taskOid` alone, without a project.");
    }
    return taskRef({ taskOid: args.taskOid });
  }
  if (args.taskId !== undefined) {
    if (args.projectOid !== undefined) {
      throw new ToolInputError("Use `projectId` together with `taskId`.");
    }
    return taskRef(args);
  }
  return projectRef(args);
}

const sibling = (position: "before" | "after"): Tool =>
  tool({
    name: `quire.createTask${position === "before" ? "Before" : "After"}`,
    title: `Create task ${position}`,
    description: `Create a task as the sibling just ${position} an existing task.`,
    kind: "create",
    input: { ...taskShape, ...newTaskShape },
    output: out.task,
    run: (args, client) =>
      api(client, "POST", `/task/${taskRef(args)}`, {
        query: { position, ...pick(args, ["return"]) },
        json: taskBody(pick(args, createKeys)),
      }),
  });

export const taskTools = [
  tool({
    name: "quire.listTasks",
    title: "List tasks",
    description:
      "List a project's root tasks, or a task's subtasks. Use search to find tasks at any depth.",
    kind: "read",
    input: {
      ...projectShape,
      taskOid: z
        .string()
        .min(1)
        .optional()
        .describe("Parent task OID, to list its subtasks."),
      taskId: z
        .number()
        .int()
        .positive()
        .optional()
        .describe("Parent task number; use with `projectId`."),
      status: statusFilter,
      depth: z
        .union([z.number().int().min(1), z.literal("full")])
        .optional()
        .describe("Levels of subtasks to include (under a parent task only)."),
      ...limitShape,
      ...returnShape,
    },
    output: list(out.task),
    run: (args, client) =>
      api(
        client,
        "GET",
        `/task/list/${createPath(args)}`,
        query(args, ["status", "depth", "limit", "cursor", "return"])
      ),
  }),
  tool({
    name: "quire.getTask",
    title: "Get task",
    description:
      "Get one task with its description, dates, assignees, custom fields, time logs and attachments.",
    kind: "read",
    input: taskShape,
    output: out.task,
    run: (args, client) => api(client, "GET", `/task/${taskRef(args)}`),
  }),
  tool({
    name: "quire.createTask",
    title: "Create task",
    description:
      "Create a task at the root of a project, or as a subtask of `taskOid` (or `projectId` with `taskId`).",
    kind: "create",
    input: {
      ...projectShape,
      taskOid: z.string().min(1).optional().describe("Parent task OID."),
      taskId: z
        .number()
        .int()
        .positive()
        .optional()
        .describe("Parent task number; use with `projectId`."),
      ...newTaskShape,
    },
    output: out.task,
    run: (args, client) =>
      api(client, "POST", `/task/${createPath(args)}`, {
        ...query(args, ["return"]),
        json: taskBody(pick(args, createKeys)),
      }),
  }),
  sibling("after"),
  sibling("before"),
  tool({
    name: "quire.updateTask",
    title: "Update task",
    description:
      "Change a task. Given fields overwrite current values; use the add/remove fields to change lists in place.",
    kind: "update",
    input: { ...taskShape, ...updateFields, ...returnShape },
    output: out.task,
    run: (args, client) =>
      api(client, "PUT", `/task/${taskRef(args)}`, {
        ...query(args, ["return"]),
        json: taskBody(pick(args, updateKeys)),
      }),
  }),
  tool({
    name: "quire.deleteTask",
    title: "Delete task",
    description:
      "Delete a task and its subtasks. `quire.restoreTask` can bring them back for a limited time.",
    kind: "delete",
    input: taskShape,
    output: done,
    run: (args, client) => api(client, "DELETE", `/task/${taskRef(args)}`),
  }),
  tool({
    name: "quire.restoreTask",
    title: "Restore task",
    description: "Restore a deleted task.",
    kind: "add",
    input: { ...taskShape, ...returnShape },
    output: out.task,
    run: (args, client) =>
      api(
        client,
        "PUT",
        `/task/undo-remove/${taskRef(args)}`,
        query(args, ["return"])
      ),
  }),
  tool({
    name: "quire.searchTasks",
    title: "Search project tasks",
    description:
      "Search all tasks and subtasks of one project. Give at least one filter.",
    kind: "read",
    input: {
      ...projectShape,
      sublist: filter("Only tasks in this sublist (OID)."),
      ...searchShape,
    },
    output: list(out.task),
    run: (args, client) =>
      api(
        client,
        "GET",
        `/task/search/${projectRef(args)}`,
        searchQuery(args, ["sublist"])
      ),
  }),
  containerSearch("Folder", "search-folder"),
  containerSearch("Organization", "search-organization"),
];
