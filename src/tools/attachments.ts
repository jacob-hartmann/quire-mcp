/** File uploads and downloads. */

import * as z from "zod/v4";
import {
  api,
  enc,
  oidSchema,
  out,
  taskOidShape,
  taskRef,
  tool,
  ToolContent,
  ToolInputError,
} from "./define.js";

/** Largest download returned inline. */
const MAX_DOWNLOAD_BYTES = 10 * 1024 * 1024;

const uploadShape = {
  filename: z
    .string()
    .min(1)
    .regex(/^[^/\\]+$/)
    .describe("File name with extension, without slashes."),
  content: z.string().describe("File content, as given by `encoding`."),
  encoding: z
    .enum(["utf8", "base64"])
    .default("utf8")
    .describe("Use base64 for binary files."),
};

function decode(content: string, encoding: "utf8" | "base64"): Uint8Array {
  if (encoding === "utf8") return Buffer.from(content, "utf8");
  const compact = content.replace(/\s/g, "");
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(compact) || compact.length % 4 === 1) {
    throw new ToolInputError("`content` is not valid base64.");
  }
  return Buffer.from(compact, "base64");
}

/** `/att/...` download path for a Quire attachment URL, and nothing else. */
function downloadPath(link: string): { path: string; name: string } {
  const url = URL.canParse(link) ? new URL(link) : undefined;
  const parts = url?.pathname.split("/") ?? [];
  const [, root, type, owner, key, name] = parts;
  if (
    url?.origin !== "https://quire.io" ||
    parts.length !== 6 ||
    root !== "att" ||
    !type ||
    !owner ||
    !key ||
    !name
  ) {
    throw new ToolInputError(
      "`url` must be an attachment URL of the form https://quire.io/att/..."
    );
  }
  // The segments are already percent-encoded, as Quire expects them.
  return { path: `/att/${type}/${owner}/${key}/${name}`, name };
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export const attachmentTools = [
  tool({
    name: "quire.uploadTaskAttachment",
    title: "Attach file to task",
    description:
      "Upload a file to a task, or into one of its File custom fields. Counts toward the organization's storage.",
    kind: "create",
    input: {
      ...taskOidShape,
      ...uploadShape,
      field: z
        .string()
        .optional()
        .describe("File custom field to upload into."),
    },
    output: out.attachment,
    run: (args, client) =>
      api(
        client,
        "POST",
        `/task/attach/${taskRef(args)}/${enc(args.filename)}`,
        {
          ...(args.field !== undefined && { query: { field: args.field } }),
          bytes: decode(args.content, args.encoding),
        }
      ),
  }),
  tool({
    name: "quire.uploadCommentAttachment",
    title: "Attach file to comment",
    description: "Upload a file to a comment.",
    kind: "create",
    input: {
      commentOid: oidSchema.describe("Comment OID."),
      ...uploadShape,
    },
    output: out.attachment,
    run: (args, client) =>
      api(
        client,
        "POST",
        `/comment/attach/${enc(args.commentOid)}/${enc(args.filename)}`,
        { bytes: decode(args.content, args.encoding) }
      ),
  }),
  tool({
    name: "quire.downloadAttachment",
    title: "Download attachment",
    description:
      "Download a file attached to a task, comment or project, using the URL from its attachment entry. Limit 10 MB.",
    kind: "read",
    input: {
      url: z.string().describe("Attachment URL, https://quire.io/att/..."),
    },
    output: z.looseObject({
      name: z.string(),
      mimeType: z.string(),
      size: z.number(),
    }),
    run: async (args, client) => {
      const target = downloadPath(args.url);
      const { data, contentType } = await client.send({
        method: "GET",
        path: target.path,
        response: "bytes",
      });
      const bytes = Buffer.from(data as Uint8Array);
      if (bytes.length > MAX_DOWNLOAD_BYTES) {
        throw new ToolInputError(
          `The file is ${bytes.length} bytes, over the 10 MB limit. Open ${args.url} in a browser instead.`
        );
      }
      const mimeType =
        /^\s*([^;]+?)\s*(;|$)/.exec(contentType)?.[1] ??
        "application/octet-stream";
      const meta = {
        name: safeDecode(target.name),
        mimeType,
        size: bytes.length,
      };
      const isText = /^text\/|^application\/(json|xml)$/.test(mimeType);
      return new ToolContent(meta, [
        { type: "text", text: JSON.stringify(meta) },
        {
          type: "resource",
          resource: isText
            ? { uri: args.url, mimeType, text: bytes.toString("utf8") }
            : { uri: args.url, mimeType, blob: bytes.toString("base64") },
        },
      ]);
    },
  }),
];
