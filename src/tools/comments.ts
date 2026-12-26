import * as z from "zod/v4";
import {
  api,
  done,
  enc,
  list,
  oidSchema,
  out,
  pick,
  query,
  returnShape,
  taskOidShape,
  taskRef,
  tool,
  ToolInputError,
} from "./define.js";

const commentOid = oidSchema.describe("Comment OID.");

const chatShape = {
  chatOid: oidSchema
    .optional()
    .describe("Chat channel OID. Give this, or a project with `chatId`."),
  projectId: z
    .string()
    .min(1)
    .optional()
    .describe("Project ID of the channel; use with `chatId`."),
  chatId: z.string().min(1).optional().describe("Chat channel ID."),
};

function chatRef(args: {
  chatOid?: string | undefined;
  projectId?: string | undefined;
  chatId?: string | undefined;
}): string {
  if (args.chatOid !== undefined && args.chatId === undefined) {
    return enc(args.chatOid);
  }
  if (args.chatOid === undefined && args.projectId && args.chatId) {
    return `id/${enc(args.projectId)}/${enc(args.chatId)}`;
  }
  throw new ToolInputError(
    "Give either `chatOid`, or both `projectId` and `chatId`."
  );
}

const commentShape = {
  description: z.string().min(1).describe("Comment text, Markdown."),
  asUser: z.string().optional().describe("Post as this user (needs admin)."),
  pinned: z.boolean().optional().describe("Pin the comment."),
};

const emojis = z
  .array(z.string().min(1))
  .min(1)
  .max(20)
  .describe("Emoji or their names, such as +1, tada, heart_eyes.");

const emojiPath = (action: string, oid: string, names: string[]): string =>
  `/comment/${action}/${enc(oid)}/${names.map(enc).join(",")}`;

export const commentTools = [
  tool({
    name: "quire.listTaskComments",
    title: "List task comments",
    description: "List the comments on a task, oldest first.",
    kind: "read",
    input: taskOidShape,
    output: list(out.comment),
    run: (args, client) => api(client, "GET", `/comment/list/${taskRef(args)}`),
  }),
  tool({
    name: "quire.addTaskComment",
    title: "Comment on task",
    description: "Add a comment to a task. Followers may be notified.",
    kind: "create",
    input: { ...taskOidShape, ...commentShape, ...returnShape },
    output: out.comment,
    run: (args, client) =>
      api(client, "POST", `/comment/${taskRef(args)}`, {
        ...query(args, ["return"]),
        json: pick(args, ["description", "asUser", "pinned"]),
      }),
  }),
  tool({
    name: "quire.listChatComments",
    title: "List chat messages",
    description: "List the messages in a chat channel.",
    kind: "read",
    input: chatShape,
    output: list(out.comment),
    run: (args, client) =>
      api(client, "GET", `/comment/list/chat/${chatRef(args)}`),
  }),
  tool({
    name: "quire.addChatComment",
    title: "Post chat message",
    description: "Post a message to a chat channel. Members may be notified.",
    kind: "create",
    input: { ...chatShape, ...commentShape, ...returnShape },
    output: out.comment,
    run: (args, client) =>
      api(client, "POST", `/comment/chat/${chatRef(args)}`, {
        ...query(args, ["return"]),
        json: pick(args, ["description", "asUser", "pinned"]),
      }),
  }),
  tool({
    name: "quire.getComment",
    title: "Get comment",
    description: "Get one comment or chat message.",
    kind: "read",
    input: { commentOid },
    output: out.comment,
    run: (args, client) =>
      api(client, "GET", `/comment/${enc(args.commentOid)}`),
  }),
  tool({
    name: "quire.updateComment",
    title: "Edit comment",
    description:
      "Change a comment's text or pin it. New text replaces the old.",
    kind: "update",
    input: {
      commentOid,
      ...commentShape,
      description: commentShape.description.optional(),
      ...returnShape,
    },
    output: out.comment,
    run: (args, client) =>
      api(client, "PUT", `/comment/${enc(args.commentOid)}`, {
        ...query(args, ["return"]),
        json: pick(args, ["description", "asUser", "pinned"]),
      }),
  }),
  tool({
    name: "quire.deleteComment",
    title: "Delete comment",
    description: "Delete a comment. `quire.restoreComment` can undo it.",
    kind: "delete",
    input: { commentOid },
    output: done,
    run: (args, client) =>
      api(client, "DELETE", `/comment/${enc(args.commentOid)}`),
  }),
  tool({
    name: "quire.restoreComment",
    title: "Restore comment",
    description: "Restore a deleted comment.",
    kind: "add",
    input: { commentOid, ...returnShape },
    output: out.comment,
    run: (args, client) =>
      api(
        client,
        "PUT",
        `/comment/undo-remove/${enc(args.commentOid)}`,
        query(args, ["return"])
      ),
  }),
  tool({
    name: "quire.addCommentEmoji",
    title: "React to comment",
    description: "Add your emoji reactions to a comment.",
    kind: "add",
    input: { commentOid, emojis },
    output: out.comment,
    run: (args, client) =>
      api(client, "POST", emojiPath("add-emoji", args.commentOid, args.emojis)),
  }),
  tool({
    name: "quire.removeCommentEmoji",
    title: "Remove reaction",
    description: "Remove your emoji reactions from a comment.",
    kind: "delete",
    input: { commentOid, emojis },
    output: done,
    run: (args, client) =>
      api(
        client,
        "DELETE",
        emojiPath("remove-emoji", args.commentOid, args.emojis)
      ),
  }),
];
