/**
 * Prompts for multi-step jobs.
 */

import type { McpServer, GetPromptResult } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { projectIdArgument, type Completer } from "./resources.js";

const message = (text: string): GetPromptResult => ({
  messages: [
    { role: "user" as const, content: { type: "text" as const, text } },
  ],
});

export function registerPrompts(server: McpServer, complete: Completer): void {
  const projectId = projectIdArgument(complete);

  server.registerPrompt(
    "quire.create-project-plan",
    {
      title: "Plan a project",
      description: "Turn a goal into a task hierarchy in a project.",
      argsSchema: z.object({
        projectId,
        goal: z.string().min(1).describe("What the plan should achieve."),
      }),
    },
    ({ projectId, goal }) =>
      message(`Plan this goal in Quire project "${projectId}": ${goal}

1. Call quire.listTasks to see what already exists, and quire.listTags and quire.listProjectMembers for tags and people.
2. Propose 5 to 15 top-level tasks with subtasks, names that start with a verb, and priorities (-1 low to 2 urgent). Wait for my approval.
3. Create them with one quire.bulkAddTasks call, nesting subtasks under \`tasks\`. Run it with "dry-run": true first.`)
  );

  server.registerPrompt(
    "quire.daily-standup",
    {
      title: "Daily standup",
      description: "Summarize finished work, today's priorities and blockers.",
      argsSchema: z.object({
        projectId,
        userId: z
          .string()
          .optional()
          .describe("Limit to tasks assigned to this user."),
      }),
    },
    ({ projectId, userId }) =>
      message(`Write a daily standup for Quire project "${projectId}"${userId ? `, limited to user "${userId}"` : ""}.

1. Call quire.searchTasks with toggled set to "yesterday" for finished work.
2. Call quire.searchTasks with status "active" for open work.
3. Read recent context with quire.listTaskComments where a task looks stuck.
Report three sections: done, today's priorities (urgent and overdue first), blockers.`)
  );

  server.registerPrompt(
    "quire.sprint-planning",
    {
      title: "Plan a sprint",
      description: "Choose and schedule backlog tasks for a sprint.",
      argsSchema: z.object({
        projectId,
        sprintDays: z
          .string()
          .regex(/^[1-9]\d{0,2}$/)
          .describe("Sprint length in days."),
      }),
    },
    ({ projectId, sprintDays }) =>
      message(`Plan a ${sprintDays}-day sprint for Quire project "${projectId}".

1. Call quire.searchTasks with status "active" for the backlog and quire.listProjectMembers for capacity.
2. Propose the tasks to include, by priority, due date and dependencies, balanced across people. Wait for my approval.
3. Apply due dates and assignees with quire.bulkUpdateTasks.`)
  );

  server.registerPrompt(
    "quire.task-breakdown",
    {
      title: "Break down a task",
      description: "Split one task into small subtasks.",
      argsSchema: z.object({
        taskOid: z.string().min(1).describe("OID of the task to split."),
      }),
    },
    ({ taskOid }) =>
      message(`Break Quire task "${taskOid}" into subtasks.

1. Read it with quire.getTask, its comments with quire.listTaskComments and existing subtasks with quire.listTasks (taskOid).
2. Propose 3 to 7 subtasks that can each be finished in a few hours. Wait for my approval.
3. Create each with quire.createTask, passing taskOid "${taskOid}".`)
  );

  server.registerPrompt(
    "quire.weekly-summary",
    {
      title: "Weekly summary",
      description: "Report the last seven days of a project.",
      argsSchema: z.object({ projectId }),
    },
    ({ projectId }) =>
      message(`Write a weekly report for Quire project "${projectId}".

1. Call quire.getProject for the overview.
2. Call quire.searchTasks with toggled "ge:" seven days ago for completed work, and with status "active" for open and overdue work.
3. Check quire.listTaskComments on the important ones.
Report: summary, completed, in progress, overdue, next week, risks.`)
  );
}
