/** Custom field definitions, shared by projects and insights. */

import * as z from "zod/v4";
import { colorSchema, usersSchema } from "./define.js";

const FIELD_TYPES = [
  "text",
  "number",
  "money",
  "date",
  "duration",
  "select",
  "checkbox",
  "user",
  "task",
  "hyperlink",
  "email",
  "formula",
  "file",
  "lookup",
] as const;

const optionColor = colorSchema.optional();

const condition = z.object({
  color: colorSchema,
  when: z
    .enum([
      "past",
      "yesterday",
      "today",
      "tomorrow",
      "upcoming",
      "last7d",
      "next7d",
      "lastWeek",
      "thisWeek",
      "nextWeek",
    ])
    .optional()
    .describe("Date condition."),
  op: z
    .enum([">=", ">", "<=", "<", "=", "!=", "between", "notBetween"])
    .optional()
    .describe("Comparison."),
  first: z.unknown().optional().describe("Value to compare with."),
  second: z
    .unknown()
    .optional()
    .describe("Upper value for between/notBetween."),
});

const settings = {
  percent: z.boolean().optional().describe("Show a number as a percentage."),
  currency: z
    .string()
    .optional()
    .describe("Currency code for money fields, such as USD."),
  private: z
    .boolean()
    .optional()
    .describe("Visible only to permitted members."),
  lookup: z
    .record(z.string(), z.number())
    .optional()
    .describe("For lookup fields: object mapping owner OID to a number."),
  multiple: z.boolean().optional().describe("Allow several values."),
  hidden: z.boolean().optional().describe("Hide the field."),
  clearOnDup: z
    .boolean()
    .optional()
    .describe("Clear the value when a task is duplicated."),
  viewMembers: usersSchema.optional().describe("Users who may view it."),
  editMembers: usersSchema.optional().describe("Users who may edit it."),
  locked: z.boolean().optional().describe("Only admins may change the field."),
  withTime: z.boolean().optional().describe("Date fields include a time."),
  ndecimal: z
    .number()
    .int()
    .min(-1)
    .max(3)
    .optional()
    .describe("Decimal places; -1 for automatic."),
  durationFormat: z
    .enum([
      "hh:mm:ss",
      "hh:mm",
      "1h1m",
      "1h",
      "1d1h",
      "dd:hh:mm:ss",
      "dd:hh:mm",
      "dd:hh",
    ])
    .optional()
    .describe("How durations are shown."),
  formula: z.string().max(5120).optional().describe("Formula expression."),
  resultType: z
    .enum(["text", "number", "money", "date", "duration", "checkbox"])
    .optional()
    .describe("Result type of a formula."),
  lookupType: z
    .enum(["User", "Task", "Project", "Organization"])
    .optional()
    .describe("What a lookup field points at."),
  conditionFormat: z
    .array(condition)
    .optional()
    .describe("Conditional colors."),
};

export const SETTING_KEYS = Object.keys(settings);

export const addFieldShape = {
  name: z.string().min(1).describe("Field name."),
  type: z
    .enum(FIELD_TYPES)
    .describe(
      "Field type. Projects have no lookup; insights take only formula or lookup."
    ),
  options: z
    .array(z.object({ name: z.string().min(1), color: optionColor }))
    .optional()
    .describe("Choices for a select field."),
  ...settings,
};

export const updateFieldShape = {
  name: z.string().min(1).describe("Name of the field to change."),
  type: z
    .enum(FIELD_TYPES)
    .optional()
    .describe("Only to check the stored type; it cannot change."),
  options: z
    .array(
      z.object({
        name: z.string().min(1),
        color: optionColor,
        from: z.string().optional().describe("Current name, to rename it."),
      })
    )
    .optional()
    .describe("Replacement choices for a select field."),
  ...settings,
};
