# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [2.0.0] - 2026-12-26

Covers the whole Quire API and moves to MCP 2026-07-28. 2025-era clients still work.

### Breaking changes

| Old                                                                                  | New                                                                                                 |
| ------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| Where `id` or `projectId` took an ID or an OID                                       | `id` / `projectId` take the ID only. Pass an OID as `oid` / `projectOid`.                           |
| `createTask` `projectId` (project or parent task)                                    | `projectId` or `projectOid` for a root task; `taskOid`, or `projectId` with `taskId`, for a subtask |
| `createTaskAfter` / `createTaskBefore` `taskOid`                                     | `oid`, or `projectId` with `taskId`                                                                 |
| `listTasks` `parentTaskOid`                                                          | `taskOid`, or `projectId` with `taskId`                                                             |
| Task `tags` as numbers                                                               | Tag OIDs or names                                                                                   |
| `searchTasks` `keyword`, `assigneeId`, `tagId` (also folder and organization search) | `text`, `assignee`, `tag`                                                                           |
| `searchFolderTasks` `folderId`                                                       | `id` or `oid`                                                                                       |
| `searchOrganizationTasks` `organizationId`                                           | `id` or `oid`                                                                                       |
| `listProjects` `addTask`                                                             | `add-task`                                                                                          |
| `updateComment` / `deleteComment` `oid`                                              | `commentOid`                                                                                        |
| `getChat`, `updateChat`, `deleteChat` `chatId`                                       | `id`                                                                                                |
| `getDocument`, `updateDocument`, `deleteDocument` `documentId`                       | `id`                                                                                                |
| `getSublist`, `updateSublist`, `deleteSublist` `sublistId`                           | `id`                                                                                                |
| New ID on `updateChat`, `updateDocument`, `updateSublist` (`id`)                     | `newId`                                                                                             |
| `createChat` / `createDocument` `start`, `due`                                       | Removed; Quire does not document them                                                               |
| `uploadTaskAttachment` / `uploadCommentAttachment` `mimeType`                        | Removed. Set `encoding: "base64"` for binary files.                                                 |
| Unknown tool arguments were ignored                                                  | They are rejected                                                                                   |
| Text results                                                                         | `structuredContent` matching an `outputSchema`; arrays are under `items`                            |
| HTTP sessions and `Mcp-Session-Id`                                                   | Stateless `/mcp`; every request carries the bearer token                                            |
| HTTP mode cached Quire tokens on disk                                                | Tokens stay in memory; users sign in again after a restart                                          |

### Added

- Tools for every documented Quire operation, including task moves, transfers and bulk operations, approvals, timelogs, custom fields, approval categories, dashboards, insights, reminders, attachments download and comment reactions.
- `QUIRE_TOOLSETS` and `QUIRE_READ_ONLY`.
- MCP 2026-07-28, tool titles, all four annotations and output schemas.
- Resources for one organization, task, document and user, and ID completion.
- Custom task fields through `customFields`.

### Changed

- Replaced `@modelcontextprotocol/sdk` with the SDK v2 packages.
- `cross-env` is now a development dependency.

### Fixed

- Empty 204 responses are treated as success.
- Tasks with no parent, or with tags that have no numeric ID, no longer fail.
- Custom fields, timelogs, recurrence, attachments and cursors are no longer stripped from results.
- Storage and export results have the shapes Quire documents.
- Base64 uploads are decoded before sending.
- Chat and comment paths match the documentation.
- The deprecated task before and after routes are replaced.

### Security

- HTTP mode no longer writes users' Quire tokens to the local token file, which also stops one user's completions from using another user's account.
- A client can revoke only its own tokens.
- Requests that carry tokens do not follow redirects.
- Path parameters reject `.`, `..` and empty values.
- Authorization responses include `iss` (RFC 9207).

## [1.1.0] - 2026-12-26

Dependency release. Tools, resources and prompts are unchanged.

### Changed

- Updated runtime dependencies: `@modelcontextprotocol/sdk` 1.32.3, `express-rate-limit` 8.7.6, `helmet` 9.0.0 and `dotenv` 18.0.10.
- Updated development tooling, including TypeScript 6, Vitest 5 and ESLint 10.17, and the pinned GitHub Actions.

### Security

- Refreshed the lockfile to resolve a critical and two high advisories in `cross-spawn` (GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh, GHSA-w3gc-668g-rf8f) and a low advisory in `hono` (GHSA-fchq-xxfc-3c5m). `pnpm audit` reports no known vulnerabilities.

## [1.0.5] - 2026-11-26

Dependency and CI maintenance release. No changes to the MCP tool, resource, or prompt surface: the `initialize`, `tools/list`, `resources/list`, `resources/templates/list` and `prompts/list` responses are identical to 1.0.4.

### Changed

- Bump `@modelcontextprotocol/sdk` from `1.27.1` to `1.32.2` and `zod` from `4.3.6` to `4.6.7`.
- Update `express`, `express-rate-limit`, `helmet` and `dotenv` to their latest releases within the current major versions.
- Update development tooling: eslint, typescript-eslint, vitest, prettier, tsx and tsup (now `9.0.0`).
- Use `express-rate-limit`'s `limit` option instead of the deprecated `max` alias (same behaviour).
- Bump the pinned GitHub Actions used in CI and release workflows.

### Security

- Refresh transitive dependencies to patched versions, including `hono`, `@hono/node-server`, `fast-uri`, `qs` and `path-to-regexp`. `pnpm audit --prod` now reports no known vulnerabilities.

## [1.0.1] - 2026-02-07

### Added

### Changed

- Bump `@modelcontextprotocol/sdk` from `1.25.3` to `1.26.0`.

### Fixed

### Security

## [1.0.0] - 2026-02-04

### Added

- Initial stable release of the Quire MCP server.
- **60+ MCP tools** for Quire operations across organizations, projects, tasks, tags, comments, users, statuses, partners, documents, sublists, chat, storage, notifications, and attachments.
- MCP resource `quire://user/me` for accessing the current user profile.
- HTTP (Streamable HTTP) transport with OAuth support for Cursor/clients.
- Interactive OAuth for stdio mode with local callback server, plus cached token refresh.
- Prompts for common project management workflows.

### Changed

- Quire API client now performs runtime response validation using Zod schemas.
- CI and release pipeline improvements (dependency auditing, SBOM generation, trusted publishing).

### Fixed

- Release pipeline and packaging fixes from the RC cycle (e.g., CLI/bin metadata normalization, HTTP session handling responses, and documentation corrections).

### Security

- Hardened HTTP server defaults (restrictive security headers/CSP, safer CORS behavior for OAuth vs MCP endpoints).
