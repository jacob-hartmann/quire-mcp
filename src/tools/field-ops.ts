/** The five custom field operations, identical for projects and insights. */

import * as z from "zod/v4";
import {
  api,
  done,
  out,
  pick,
  query,
  returnShape,
  tool,
  type Tool,
} from "./define.js";
import { addFieldShape, SETTING_KEYS, updateFieldShape } from "./fields.js";

export function fieldTools(owner: {
  noun: "Project" | "Insight";
  shape: z.ZodRawShape;
  /** Path after `/{root}/{action}/`. */
  ref: (args: never) => string;
}): Tool[] {
  const root = owner.noun.toLowerCase();
  const what = `${owner.noun.toLowerCase()} custom field`;
  const path = (action: string, args: unknown): string =>
    `/${root}/${action}/${owner.ref(args as never)}`;
  return [
    tool({
      name: `quire.add${owner.noun}Field`,
      title: `Add ${what}`,
      description: `Add a custom field to a ${root}.`,
      kind: "create",
      input: { ...owner.shape, ...addFieldShape, ...returnShape },
      output: out.field,
      run: (args, client) =>
        api(client, "POST", path("add-field", args), {
          ...query(args, ["return"]),
          json: pick(args, ["name", "type", "options", ...SETTING_KEYS]),
        }),
    }),
    tool({
      name: `quire.update${owner.noun}Field`,
      title: `Update ${what}`,
      description: `Change the settings of a ${what}. The type cannot change, and \`options\` replaces all choices.`,
      kind: "update",
      input: { ...owner.shape, ...updateFieldShape, ...returnShape },
      output: out.field,
      run: (args, client) =>
        api(client, "PUT", path("update-field", args), {
          ...query(args, ["name", "return"]),
          json: pick(args, ["type", "options", ...SETTING_KEYS]),
        }),
    }),
    tool({
      name: `quire.rename${owner.noun}Field`,
      title: `Rename ${what}`,
      description: `Rename a ${what}. Existing values are kept.`,
      kind: "update",
      input: {
        ...owner.shape,
        name: z.string().min(1).describe("Current field name."),
        "new-name": z.string().min(1).describe("New field name."),
        ...returnShape,
      },
      output: out.field,
      run: (args, client) =>
        api(
          client,
          "PUT",
          path("rename-field", args),
          query(args, ["name", "new-name", "return"])
        ),
    }),
    tool({
      name: `quire.move${owner.noun}Field`,
      title: `Move ${what}`,
      description: `Change the position of a ${what}.`,
      kind: "update",
      input: {
        ...owner.shape,
        name: z.string().min(1).describe("Field to move."),
        before: z
          .string()
          .optional()
          .describe("Field to place it before. Omit to move it to the end."),
        ...returnShape,
      },
      output: out.field,
      run: (args, client) =>
        api(
          client,
          "PUT",
          path("move-field", args),
          query(args, ["name", "before", "return"])
        ),
    }),
    tool({
      name: `quire.remove${owner.noun}Field`,
      title: `Remove ${what}`,
      description: `Delete a ${what} and its values.`,
      kind: "delete",
      input: {
        ...owner.shape,
        name: z.string().min(1).describe("Field to remove."),
      },
      output: done,
      run: (args, client) =>
        api(
          client,
          "DELETE",
          path("remove-field", args),
          query(args, ["name"])
        ),
    }),
  ];
}
