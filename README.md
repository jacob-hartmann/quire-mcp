# Quire MCP Server

[![CI](https://github.com/jacob-hartmann/quire-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/jacob-hartmann/quire-mcp/actions/workflows/ci.yml)
[![Coverage Status](https://coveralls.io/repos/github/jacob-hartmann/quire-mcp/badge.svg)](https://coveralls.io/github/jacob-hartmann/quire-mcp)
[![CodeQL](https://github.com/jacob-hartmann/quire-mcp/actions/workflows/codeql.yml/badge.svg)](https://github.com/jacob-hartmann/quire-mcp/actions/workflows/codeql.yml)
[![OpenSSF Scorecard](https://api.securityscorecards.dev/projects/github.com/jacob-hartmann/quire-mcp/badge)](https://securityscorecards.dev/viewer/?uri=github.com/jacob-hartmann/quire-mcp)
[![OpenSSF Best Practices](https://www.bestpractices.dev/projects/11880/badge)](https://www.bestpractices.dev/projects/11880)
[![npm version](https://img.shields.io/npm/v/quire-mcp)](https://www.npmjs.com/package/quire-mcp)
[![npm downloads](https://img.shields.io/npm/dm/quire-mcp)](https://www.npmjs.com/package/quire-mcp)
[![License](https://img.shields.io/github/license/jacob-hartmann/quire-mcp)](LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D22-339933?logo=node.js&logoColor=white)](https://nodejs.org/)

A [Model Context Protocol (MCP)](https://modelcontextprotocol.io/) server for the [Quire](https://quire.io/) project management platform.

This server allows AI assistants (like Claude) to interact with your Quire projects, tasks, and data securely.

## Quick Start

### Prerequisites

- Node.js v22 or higher
- A Quire account
- A Quire OAuth app (see [Create a Quire OAuth App](#step-1-create-a-quire-oauth-app))

### Step 1: Create a Quire OAuth App

1. Go to [Quire App Management](https://quire.io/apps/dev)
2. Click **Create new app**
3. Set **Redirect URL** to: `http://localhost:3000/callback`
4. Choose the permission scopes you need
5. Copy the **Development Client ID** and **Development Client Secret**

### Step 2: Configure Your MCP Client

Choose the setup that matches your MCP client:

#### Claude Desktop (Recommended)

Add to your `claude_desktop_config.json`:

**macOS:** `~/Library/Application Support/Claude/claude_desktop_config.json`
**Windows:** `%APPDATA%\Claude\claude_desktop_config.json`

```json
{
  "mcpServers": {
    "quire": {
      "command": "npx",
      "args": ["-y", "quire-mcp"],
      "env": {
        "QUIRE_OAUTH_CLIENT_ID": "your-client-id",
        "QUIRE_OAUTH_CLIENT_SECRET": "your-client-secret"
      }
    }
  }
}
```

#### Claude Code (CLI)

Add to your Claude Code MCP settings (`~/.claude/mcp.json` or project-level):

```json
{
  "mcpServers": {
    "quire": {
      "command": "npx",
      "args": ["-y", "quire-mcp"],
      "env": {
        "QUIRE_OAUTH_CLIENT_ID": "your-client-id",
        "QUIRE_OAUTH_CLIENT_SECRET": "your-client-secret"
      }
    }
  }
}
```

#### Cursor

In Cursor settings, add an MCP server:

```json
{
  "mcpServers": {
    "quire": {
      "command": "npx",
      "args": ["-y", "quire-mcp"],
      "env": {
        "QUIRE_OAUTH_CLIENT_ID": "your-client-id",
        "QUIRE_OAUTH_CLIENT_SECRET": "your-client-secret"
      }
    }
  }
}
```

### Step 3: First-Time Authorization

On first use, the server will:

1. Print an authorization URL to the console
2. Wait for you to open that URL in your browser
3. After you grant access, Quire redirects to localhost
4. The server captures the tokens and caches them

Subsequent uses will automatically refresh tokens as needed.

## Transport Modes

The server supports two transport modes: **stdio** (default) and **http**.

### STDIO Mode (Default)

STDIO mode is the simplest setup. The MCP client spawns the server process directly and communicates via JSON-RPC over stdin/stdout.

**How it works:**

1. MCP client spawns `npx quire-mcp` with environment variables
2. On first tool call, if no cached token exists, the server prints an OAuth URL to stderr
3. User opens URL in browser and authorizes
4. Quire redirects to `localhost:3000/callback` where the server captures the token
5. Token is cached to disk for future use

**Token cache locations:**

- Windows: `%APPDATA%\quire-mcp\tokens.json`
- macOS: `~/Library/Application Support/quire-mcp/tokens.json`
- Linux: `~/.config/quire-mcp/tokens.json`

### HTTP Mode

HTTP mode runs an HTTP server with OAuth 2.0 endpoints. Use this when you need:

- A long-running server process
- Multiple clients connecting to the same server
- Deployment to a remote host behind HTTPS (e.g., a cloud VM)

**Important:** In HTTP mode, the server must be running _before_ clients can connect. Environment variables are set on the **server process**, not in client configs.

#### Running HTTP Mode Locally

**Step 1:** Start the server:

```bash
# Using npx
QUIRE_OAUTH_CLIENT_ID=your-client-id \
QUIRE_OAUTH_CLIENT_SECRET=your-client-secret \
MCP_TRANSPORT=http \
npx quire-mcp

# Or using pnpm (for development)
pnpm dev:http
```

The server will output:

```
[quire-mcp] HTTP server listening on 127.0.0.1:3001
[quire-mcp] OAuth metadata: http://localhost:3001/.well-known/oauth-authorization-server
[quire-mcp] MCP endpoint: http://localhost:3001/mcp
```

**Step 2:** Configure your MCP client to connect:

```json
{
  "mcpServers": {
    "quire": {
      "type": "http",
      "url": "http://localhost:3001/mcp"
    }
  }
}
```

**Note:** No `env` section is needed in the client config for HTTP mode. The OAuth credentials are on the server.

**Step 3:** When the MCP client connects, it will:

1. Discover OAuth endpoints via `/.well-known/oauth-authorization-server`
2. Redirect you to authorize with Quire
3. Exchange tokens and call `/mcp` with the access token

The HTTP endpoint is stateless. It keeps no MCP sessions, and each user's Quire tokens stay in memory only, so users sign in again after a restart.

#### HTTP Mode Environment Variables

| Variable                    | Required | Default                                | Description                       |
| --------------------------- | -------- | -------------------------------------- | --------------------------------- |
| `MCP_TRANSPORT`             | Yes      | `stdio`                                | Set to `http` to enable HTTP mode |
| `QUIRE_OAUTH_CLIENT_ID`     | Yes      | -                                      | Quire OAuth Client ID             |
| `QUIRE_OAUTH_CLIENT_SECRET` | Yes      | -                                      | Quire OAuth Client Secret         |
| `MCP_SERVER_HOST`           | No       | `127.0.0.1`                            | Host to bind the HTTP server      |
| `MCP_SERVER_PORT`           | No       | `3001`                                 | Port for the HTTP server          |
| `MCP_ISSUER_URL`            | No       | `http://localhost:3001`                | Base URL for OAuth endpoints      |
| `QUIRE_OAUTH_REDIRECT_URI`  | No       | `http://localhost:3001/oauth/callback` | Quire OAuth callback URL          |

**Quire App Configuration for HTTP Mode:**
When using HTTP mode, update your Quire app's redirect URL to: `http://localhost:3001/oauth/callback`

### Manual Token Mode

If you have a pre-obtained access token (e.g., from Postman), you can skip OAuth entirely:

```json
{
  "mcpServers": {
    "quire": {
      "command": "npx",
      "args": ["-y", "quire-mcp"],
      "env": {
        "QUIRE_ACCESS_TOKEN": "your-access-token"
      }
    }
  }
}
```

**Note:** Manually-obtained tokens will eventually expire and won't auto-refresh without OAuth credentials.

## Configuration Reference

### All Environment Variables

| Variable                    | Required | Default                          | Description                              |
| --------------------------- | -------- | -------------------------------- | ---------------------------------------- |
| `QUIRE_OAUTH_CLIENT_ID`     | Yes\*    | -                                | Quire OAuth Client ID                    |
| `QUIRE_OAUTH_CLIENT_SECRET` | Yes\*    | -                                | Quire OAuth Client Secret                |
| `QUIRE_ACCESS_TOKEN`        | No       | -                                | Manual token override (skips OAuth flow) |
| `QUIRE_OAUTH_REDIRECT_URI`  | No       | `http://localhost:3000/callback` | OAuth callback URL (stdio mode)          |
| `QUIRE_TOKEN_STORE_PATH`    | No       | Platform default                 | Path to token cache file                 |
| `MCP_TRANSPORT`             | No       | `stdio`                          | Transport mode: `stdio` or `http`        |
| `MCP_SERVER_HOST`           | No       | `127.0.0.1`                      | HTTP server bind address                 |
| `MCP_SERVER_PORT`           | No       | `3001`                           | HTTP server port                         |
| `MCP_ISSUER_URL`            | No       | `http://localhost:3001`          | OAuth issuer URL (HTTP mode)             |
| `QUIRE_TOOLSETS`            | No       | all                              | Tool groups to register                  |
| `QUIRE_READ_ONLY`           | No       | `false`                          | Register only read-only tools            |

\*Required unless `QUIRE_ACCESS_TOKEN` is set.

## Features

### Tools

115 tools cover the 211 operations in the [Quire API](https://quire.io/dev/api/). Operations that differ only in addressing by OID or by ID share one tool.

Records are addressed by OID or by readable ID: give `oid` or `id`, `projectOid` or `projectId`, `ownerOid` or `ownerId`. A task is its OID, or `projectId` with `taskId` (the number in `#42`). Every tool returns structured content, and lists are returned as `{ "items": [...], "cursor": "..." }`.

#### `account`

| Tool                       | What it does         |
| -------------------------- | -------------------- |
| `quire.whoami`             | Who am I             |
| `quire.listUsers`          | List users           |
| `quire.getUser`            | Get user             |
| `quire.listProjectMembers` | List project members |
| `quire.getRateLimit`       | Get rate limit       |

#### `organizations`

| Tool                       | What it does        |
| -------------------------- | ------------------- |
| `quire.listOrganizations`  | List organizations  |
| `quire.getOrganization`    | Get organization    |
| `quire.updateOrganization` | Update organization |

#### `projects`

| Tool                           | What it does                |
| ------------------------------ | --------------------------- |
| `quire.listProjects`           | List projects               |
| `quire.getProject`             | Get project                 |
| `quire.updateProject`          | Update project              |
| `quire.exportProject`          | Export project              |
| `quire.addProjectField`        | Add project custom field    |
| `quire.updateProjectField`     | Update project custom field |
| `quire.renameProjectField`     | Rename project custom field |
| `quire.moveProjectField`       | Move project custom field   |
| `quire.removeProjectField`     | Remove project custom field |
| `quire.addApprovalCategory`    | Add approval category       |
| `quire.updateApprovalCategory` | Update approval category    |
| `quire.removeApprovalCategory` | Remove approval category    |

#### `tasks`

| Tool                            | What it does              |
| ------------------------------- | ------------------------- |
| `quire.listTasks`               | List tasks                |
| `quire.getTask`                 | Get task                  |
| `quire.createTask`              | Create task               |
| `quire.createTaskAfter`         | Create task after         |
| `quire.createTaskBefore`        | Create task before        |
| `quire.updateTask`              | Update task               |
| `quire.deleteTask`              | Delete task               |
| `quire.restoreTask`             | Restore task              |
| `quire.searchTasks`             | Search project tasks      |
| `quire.searchFolderTasks`       | Search folder tasks       |
| `quire.searchOrganizationTasks` | Search organization tasks |

#### `task-actions`

| Tool                      | What it does               |
| ------------------------- | -------------------------- |
| `quire.moveTask`          | Move task                  |
| `quire.transferTask`      | Transfer task              |
| `quire.bulkAddTasks`      | Bulk add tasks             |
| `quire.bulkUpdateTasks`   | Bulk update tasks          |
| `quire.bulkMoveTasks`     | Bulk move tasks            |
| `quire.bulkTransferTasks` | Bulk transfer tasks        |
| `quire.bulkDeleteTasks`   | Bulk delete tasks          |
| `quire.approveTask`       | Request or decide approval |
| `quire.bulkApproveTasks`  | Bulk approval              |
| `quire.revokeApproval`    | Revoke approval            |
| `quire.addTimelog`        | Add time log               |
| `quire.updateTimelog`     | Update time log            |
| `quire.removeTimelog`     | Remove time log            |

#### `comments`

| Tool                       | What it does       |
| -------------------------- | ------------------ |
| `quire.listTaskComments`   | List task comments |
| `quire.addTaskComment`     | Comment on task    |
| `quire.listChatComments`   | List chat messages |
| `quire.addChatComment`     | Post chat message  |
| `quire.getComment`         | Get comment        |
| `quire.updateComment`      | Edit comment       |
| `quire.deleteComment`      | Delete comment     |
| `quire.restoreComment`     | Restore comment    |
| `quire.addCommentEmoji`    | React to comment   |
| `quire.removeCommentEmoji` | Remove reaction    |

#### `attachments`

| Tool                            | What it does           |
| ------------------------------- | ---------------------- |
| `quire.uploadTaskAttachment`    | Attach file to task    |
| `quire.uploadCommentAttachment` | Attach file to comment |
| `quire.downloadAttachment`      | Download attachment    |

#### `tags`

| Tool              | What it does |
| ----------------- | ------------ |
| `quire.listTags`  | List tags    |
| `quire.getTag`    | Get tag      |
| `quire.createTag` | Create tag   |
| `quire.updateTag` | Update tag   |
| `quire.deleteTag` | Delete tag   |

#### `statuses`

| Tool                 | What it does  |
| -------------------- | ------------- |
| `quire.listStatuses` | List statuses |
| `quire.getStatus`    | Get status    |
| `quire.createStatus` | Create status |
| `quire.updateStatus` | Update status |
| `quire.deleteStatus` | Delete status |

#### `partners`

| Tool                 | What it does        |
| -------------------- | ------------------- |
| `quire.getPartner`   | Get external team   |
| `quire.listPartners` | List external teams |

#### `chats`

| Tool                | What it does         |
| ------------------- | -------------------- |
| `quire.createChat`  | Create chat channel  |
| `quire.getChat`     | Get chat channel     |
| `quire.listChats`   | List chat channels   |
| `quire.updateChat`  | Update chat channel  |
| `quire.deleteChat`  | Delete chat channel  |
| `quire.restoreChat` | Restore chat channel |

#### `documents`

| Tool                    | What it does     |
| ----------------------- | ---------------- |
| `quire.createDocument`  | Create document  |
| `quire.getDocument`     | Get document     |
| `quire.listDocuments`   | List documents   |
| `quire.updateDocument`  | Update document  |
| `quire.deleteDocument`  | Delete document  |
| `quire.restoreDocument` | Restore document |

#### `sublists`

| Tool                   | What it does    |
| ---------------------- | --------------- |
| `quire.createSublist`  | Create sublist  |
| `quire.getSublist`     | Get sublist     |
| `quire.listSublists`   | List sublists   |
| `quire.updateSublist`  | Update sublist  |
| `quire.deleteSublist`  | Delete sublist  |
| `quire.restoreSublist` | Restore sublist |

#### `dashboards`

| Tool                     | What it does      |
| ------------------------ | ----------------- |
| `quire.createDashboard`  | Create dashboard  |
| `quire.getDashboard`     | Get dashboard     |
| `quire.listDashboards`   | List dashboards   |
| `quire.updateDashboard`  | Update dashboard  |
| `quire.deleteDashboard`  | Delete dashboard  |
| `quire.restoreDashboard` | Restore dashboard |

#### `insights`

| Tool                       | What it does                |
| -------------------------- | --------------------------- |
| `quire.createInsight`      | Create insight              |
| `quire.getInsight`         | Get insight                 |
| `quire.listInsights`       | List insights               |
| `quire.updateInsight`      | Update insight              |
| `quire.deleteInsight`      | Delete insight              |
| `quire.restoreInsight`     | Restore insight             |
| `quire.runInsight`         | Run insight                 |
| `quire.addInsightField`    | Add insight custom field    |
| `quire.updateInsightField` | Update insight custom field |
| `quire.renameInsightField` | Rename insight custom field |
| `quire.moveInsightField`   | Move insight custom field   |
| `quire.removeInsightField` | Remove insight custom field |

#### `reminders`

| Tool                   | What it does    |
| ---------------------- | --------------- |
| `quire.createReminder` | Create reminder |
| `quire.getReminder`    | Get reminder    |
| `quire.listReminders`  | List reminders  |
| `quire.updateReminder` | Update reminder |
| `quire.deleteReminder` | Delete reminder |

#### `storage`

| Tool                       | What it does        |
| -------------------------- | ------------------- |
| `quire.getStorageValue`    | Get stored value    |
| `quire.listStorageEntries` | List stored values  |
| `quire.putStorageValue`    | Store value         |
| `quire.deleteStorageValue` | Delete stored value |

#### `notifications`

| Tool                     | What it does      |
| ------------------------ | ----------------- |
| `quire.sendNotification` | Send notification |

Quire limits some of these to paid plans, admins or specific app permissions. The tool returns Quire's message when that happens.

### Limiting the tools

| Variable          | Effect                                                                                                                       |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `QUIRE_TOOLSETS`  | Comma-separated groups from the headings above. Default: all. An unknown name stops the server with the list of valid names. |
| `QUIRE_READ_ONLY` | `true` registers only tools that change nothing.                                                                             |

```bash
QUIRE_TOOLSETS=tasks,comments QUIRE_READ_ONLY=true npx quire-mcp
```

In HTTP mode both settings apply to the whole server.

### Resources

All resources are read-only JSON.

| Resource URI                           | Contents                     |
| -------------------------------------- | ---------------------------- |
| `quire://user/me`                      | The signed-in user           |
| `quire://organizations`                | Organizations you can access |
| `quire://projects`                     | Projects you can access      |
| `quire://organization/{id}`            | One organization             |
| `quire://project/{id}`                 | One project                  |
| `quire://project/{projectId}/tasks`    | Root tasks of a project      |
| `quire://project/{projectId}/tags`     | Tags of a project            |
| `quire://project/{projectId}/statuses` | Statuses of a project        |
| `quire://task/{oid}`                   | One task                     |
| `quire://document/{oid}`               | One document                 |
| `quire://user/{id}`                    | One user                     |

Project and organization variables support completion.

### Prompts

| Prompt                      | What it does                            |
| --------------------------- | --------------------------------------- |
| `quire.create-project-plan` | Turn a goal into tasks                  |
| `quire.daily-standup`       | Summarize yesterday, today and blockers |
| `quire.sprint-planning`     | Plan a sprint from the backlog          |
| `quire.task-breakdown`      | Split a task into subtasks              |
| `quire.weekly-summary`      | Report the last seven days              |

### Protocol

The server implements MCP 2026-07-28 and still accepts clients that start with `initialize` (2025 versions), over both transports.

## Development

### Setup

```bash
# Clone the repo
git clone https://github.com/jacob-hartmann/quire-mcp.git
cd quire-mcp

# Use the Node.js version from .nvmrc
# (macOS/Linux nvm): nvm install && nvm use
# (Windows nvm-windows): nvm install 22 && nvm use 22
nvm install
nvm use

# Install dependencies
pnpm install

# Copy .env.example and configure
cp .env.example .env
# Edit .env with your OAuth credentials
```

### Running Locally

```bash
# Development mode (stdio, auto-reload)
pnpm dev

# Development mode (http, auto-reload)
pnpm dev:http

# Production build
pnpm build

# Production run
pnpm start        # stdio mode
pnpm start:http   # http mode
```

### Debugging

You can use the [MCP Inspector](https://github.com/modelcontextprotocol/inspector) to debug the server:

```bash
# Run from source
pnpm inspect

# Run from built output
pnpm inspect:dist
```

`pnpm inspect` loads `.env` automatically via `dotenv` (see `.env.example`).

If you see `Ignored build scripts: esbuild...`, run `pnpm approve-builds` and allow `esbuild`.
In CI we install dependencies with lifecycle scripts disabled (`pnpm install --ignore-scripts`) and then explicitly rebuild only `esbuild` for the production build job.

## Contributing

Contributions are welcome! Please see [CONTRIBUTING.md](./CONTRIBUTING.md) for guidelines on how to contribute to this project.

## Security

See [SECURITY.md](./SECURITY.md) for security policy and reporting vulnerabilities.

## Support

This is a community project provided "as is" with **no guaranteed support**. See [SUPPORT.md](./SUPPORT.md) for details.

## License

MIT © Jacob Hartmann
