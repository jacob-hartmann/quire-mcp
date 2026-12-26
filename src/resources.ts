/**
 * Read-only JSON resources for the records worth attaching as context.
 */

import {
  completable,
  ResourceNotFoundError,
  ResourceTemplate,
  type McpServer,
  type ReadResourceResult,
  type ResourceMetadata,
} from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { QuireApiError, type QuireClient } from "./quire/client.js";

type GetClient = () => Promise<QuireClient>;

const MAX_SUGGESTIONS = 20;
const COMPLETION_TTL_MS = 30_000;
const PRIVATE = { ttlMs: 0, cacheScope: "private" } as const;

/**
 * Completion of project and organization IDs. The cache lives with one server
 * instance, so suggestions are never shared between users.
 */
export function createCompleter(getClient: GetClient) {
  const cache = new Map<
    string,
    { at: number; items: { id?: unknown; name?: unknown }[] }
  >();

  return (kind: "project" | "organization") =>
    async (value: string): Promise<string[]> => {
      try {
        let entry = cache.get(kind);
        if (!entry || Date.now() - entry.at >= COMPLETION_TTL_MS) {
          const client = await getClient();
          const { data } = await client.send({
            method: "GET",
            path: `/${kind}/list`,
          });
          entry = { at: Date.now(), items: data as [] };
          cache.set(kind, entry);
        }
        const needle = value.toLowerCase();
        return entry.items
          .filter((item) =>
            `${String(item.id)}\n${String(item.name)}`
              .toLowerCase()
              .includes(needle)
          )
          .map((item) => String(item.id))
          .slice(0, MAX_SUGGESTIONS);
      } catch {
        return [];
      }
    };
}

export type Completer = ReturnType<typeof createCompleter>;

/** A completable prompt argument for a project ID. */
export function projectIdArgument(
  complete: Completer
): ReturnType<typeof completable<z.ZodString>> {
  return completable(
    z.string().min(1).describe("Project ID (the name in its URL)."),
    complete("project")
  );
}

export function registerResources(
  server: McpServer,
  getClient: GetClient,
  complete: Completer
): void {
  /**
   * Read the first path that exists. Template values may be a readable ID or an
   * OID, and the two cannot be told apart reliably.
   */
  async function read(uri: URL, paths: string[]): Promise<ReadResourceResult> {
    const client = await getClient();
    for (const path of paths) {
      try {
        const { data } = await client.send({ method: "GET", path });
        return {
          contents: [
            {
              uri: uri.href,
              mimeType: "application/json",
              text: JSON.stringify(data ?? null),
            },
          ],
        };
      } catch (error) {
        if (!(error instanceof QuireApiError) || error.code !== "NOT_FOUND") {
          throw error;
        }
      }
    }
    throw new ResourceNotFoundError(uri.href);
  }

  const metadata = (
    title: string,
    description: string
  ): ResourceMetadata & { cacheHint: typeof PRIVATE } => ({
    title,
    description,
    mimeType: "application/json",
    cacheHint: PRIVATE,
  });

  const fixed = [
    ["me", "quire://user/me", "My profile", "/user/id/me"],
    [
      "organizations",
      "quire://organizations",
      "Organizations",
      "/organization/list",
    ],
    ["projects", "quire://projects", "Projects", "/project/list"],
  ] as const;
  for (const [name, uri, title, path] of fixed) {
    server.registerResource(
      name,
      uri,
      metadata(title, `${title} from Quire.`),
      (requested) => read(requested, [path])
    );
  }

  const byIdOrOid = (value: string, root: string, action = ""): string[] => {
    const prefix = action === "" ? `/${root}` : `/${root}/${action}`;
    const encoded = encodeURIComponent(value);
    return [`${prefix}/id/${encoded}`, `${prefix}/${encoded}`];
  };

  const templated: {
    name: string;
    template: string;
    title: string;
    complete?: "project" | "organization";
    paths: (value: string) => string[];
  }[] = [
    {
      name: "organization",
      template: "quire://organization/{id}",
      title: "Organization",
      complete: "organization",
      paths: (v) => byIdOrOid(v, "organization"),
    },
    {
      name: "project",
      template: "quire://project/{id}",
      title: "Project",
      complete: "project",
      paths: (v) => byIdOrOid(v, "project"),
    },
    ...(["task", "tag", "status"] as const).map((kind) => {
      const plural = kind === "status" ? "statuses" : `${kind}s`;
      return {
        name: `project-${plural}`,
        template: `quire://project/{projectId}/${plural}`,
        title: `Project ${plural}`,
        complete: "project" as const,
        paths: (v: string) => byIdOrOid(v, kind, "list"),
      };
    }),
    {
      name: "task",
      template: "quire://task/{oid}",
      title: "Task",
      paths: (v) => [`/task/${encodeURIComponent(v)}`],
    },
    {
      name: "document",
      template: "quire://document/{oid}",
      title: "Document",
      paths: (v) => [`/doc/${encodeURIComponent(v)}`],
    },
    {
      name: "user",
      template: "quire://user/{id}",
      title: "User",
      paths: (v) => byIdOrOid(v, "user"),
    },
  ];

  for (const spec of templated) {
    const variable = /\{(\w+)\}/.exec(spec.template)?.[1] ?? "id";
    server.registerResource(
      spec.name,
      new ResourceTemplate(spec.template, {
        list: undefined,
        ...(spec.complete && {
          complete: { [variable]: complete(spec.complete) },
        }),
      }),
      metadata(spec.title, `${spec.title} by ${variable}.`),
      (uri, variables) => {
        const value = decodeURIComponent(String(variables[variable]));
        if (value === "." || value === "..") {
          throw new ResourceNotFoundError(uri.href);
        }
        return read(uri, spec.paths(value));
      }
    );
  }
}
