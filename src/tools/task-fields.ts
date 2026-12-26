/** The writable fields of a task, and how they become a request body. */

import * as z from "zod/v4";
import {
  dateSchema,
  oidSchema,
  ToolInputError,
  usersSchema,
} from "./define.js";

export const recurrenceSchema = z.object({
  freq: z.enum(["daily", "weekly", "monthly", "yearly"]).describe("Frequency."),
  interval: z.number().int().min(1).optional().describe("Every N periods."),
  until: z.string().optional().describe("End date, ISO 8601 UTC."),
  byweekday: z
    .union([
      z.array(z.number().int().min(0).max(6)),
      z.number().int().min(0).max(6),
    ])
    .optional()
    .describe("Weekdays, 0=Mon to 6=Sun. A single number with `byweekno`."),
  byweekno: z
    .union([z.number().int().min(1).max(6), z.literal("last")])
    .optional()
    .describe("Week of the month."),
  bydayno: z
    .union([z.number().int().min(1).max(31), z.literal("last")])
    .optional()
    .describe("Day of the month."),
  bymonth: z
    .number()
    .int()
    .min(1)
    .max(12)
    .optional()
    .describe("Month, yearly."),
  dupsubtasks: z
    .boolean()
    .optional()
    .describe("Duplicate subtasks on completion."),
  sincelatest: z
    .boolean()
    .optional()
    .describe("Daily: count from the last completion."),
});

const assignees = (what: string): z.ZodOptional<typeof usersSchema> =>
  usersSchema.optional().describe(what);
const taskRefs = z.array(z.union([z.string(), z.number().int()])).optional();
const tags = (what: string): z.ZodOptional<z.ZodArray<z.ZodString>> =>
  z.array(z.string().min(1)).optional().describe(what);

const sharedShape = {
  description: z.string().optional().describe("Description, Markdown."),
  tags: tags("Tags by OID or name."),
  due: dateSchema
    .nullable()
    .optional()
    .describe("Due date, yyyy-MM-dd or yyyy-MM-ddTHH:mmZ (UTC). null clears."),
  start: dateSchema
    .nullable()
    .optional()
    .describe("Start date, same format as `due`. null clears."),
  followers: assignees("Followers (user OIDs, IDs or emails)."),
  assignees: assignees(
    'Assignees (user OIDs, IDs, emails, "me" or "inherit").'
  ),
  partner: z.string().nullable().optional().describe("External team OID."),
  recurrence: recurrenceSchema
    .nullable()
    .optional()
    .describe("Repeat rule; null stops repeating."),
  peekaboo: z
    .union([z.boolean(), z.number().int().positive(), z.string()])
    .optional()
    .describe(
      "Hide until later: true, a number of days, epoch milliseconds, a date, or false to show."
    ),
  section: z.boolean().optional().describe("Make it a section heading."),
  milestone: z.boolean().optional().describe("Make it a milestone."),
  asUser: z
    .string()
    .optional()
    .describe("Record the change as made by this user (needs admin)."),
  successors: taskRefs.describe("Tasks that depend on this one (OID or #id)."),
  status: z
    .number()
    .int()
    .min(0)
    .optional()
    .describe("Status value; 100 or more means completed."),
  etc: z
    .number()
    .int()
    .min(0)
    .max(864_000_000)
    .nullable()
    .optional()
    .describe("Estimated time to complete, in seconds; null clears."),
  priority: z
    .number()
    .int()
    .min(-1)
    .max(2)
    .optional()
    .describe("-1 low, 0 medium, 1 high, 2 urgent."),
  sourceRef: z
    .record(z.string(), z.unknown())
    .optional()
    .describe("Object describing where the task came from, such as {url}."),
  customFields: z
    .record(z.string(), z.unknown())
    .optional()
    .describe("Custom field values keyed by field name."),
};

export const createFields = {
  name: z.string().min(1).describe("Task name."),
  ...sharedShape,
};

export const createTaskSchema: z.ZodObject = z.strictObject({
  ...createFields,
  get tasks() {
    return z.array(createTaskSchema).optional().describe("Subtasks.");
  },
});

export const updateFields = {
  ...sharedShape,
  name: z.string().min(1).optional().describe("New name."),
  addFollowers: assignees("Followers to add."),
  removeFollowers: assignees("Followers to remove."),
  addTags: tags("Tags to add."),
  removeTags: tags("Tags to remove."),
  addAssignees: assignees("Assignees to add."),
  removeAssignees: assignees("Assignees to remove."),
  addSuccessors: taskRefs.describe("Successor tasks to add."),
  removeSuccessors: taskRefs.describe("Successor tasks to remove."),
};

export const bulkUpdateSchema = z.strictObject({
  oid: oidSchema.optional().describe("Task OID. Give this or `id`."),
  id: z
    .union([z.number().int(), z.string()])
    .optional()
    .describe('Task number or "#42". Give this or `oid`.'),
  ...updateFields,
});

const KNOWN = new Set([
  "oid",
  "id",
  "tasks",
  ...Object.keys(createFields),
  ...Object.keys(updateFields),
]);

/**
 * Build a task body. Custom fields become top-level keys, which Quire requires,
 * but may not shadow a built-in field.
 */
export function taskBody(
  fields: Record<string, unknown>
): Record<string, unknown> {
  const { customFields = {}, tasks, ...rest } = fields;
  const custom = customFields as Record<string, unknown>;
  const clash = Object.keys(custom).find((key) => KNOWN.has(key));
  if (clash !== undefined) {
    throw new ToolInputError(
      `"${clash}" is a built-in task field; set it directly, not in \`customFields\`.`
    );
  }
  return {
    ...custom,
    ...rest,
    ...(tasks !== undefined && {
      tasks: (tasks as Record<string, unknown>[]).map(taskBody),
    }),
  };
}
