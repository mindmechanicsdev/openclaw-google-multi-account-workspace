/**
 * Tasks tool definitions with account-aware access.
 */

import type { ResolvedWorkspaceConfig } from "../../config/schema.js";
import { getAccountConfig } from "../../config/schema.js";
import { createAuthService } from "../../auth/google-auth.js";
import { createTasksClient } from "./client.js";
import { textResult, errorResult, type ToolResult } from "../../shared/formatting.js";
import { normalizeGoogleError } from "../../shared/google-error.js";

interface ToolDefinition {
  name: string;
  label: string;
  description: string;
  parameters: Record<string, unknown>;
  execute: (_toolCallId: string, params: Record<string, unknown>) => Promise<ToolResult>;
}

async function getTasksClient(config: ResolvedWorkspaceConfig, accountId: string) {
  const account = getAccountConfig(config, accountId);
  const auth = createAuthService(account);
  const oauth = await auth.createAuthenticatedClient();
  return createTasksClient(oauth);
}

function formatTask(t: { id?: string; title?: string; notes?: string; due?: string; status?: string }): string {
  const check = t.status === "completed" ? "[x]" : "[ ]";
  const lines = [`${check} **${t.title ?? "(untitled)"}**`];
  if (t.due) lines.push(`  Due: ${t.due}`);
  if (t.notes) lines.push(`  Notes: ${t.notes}`);
  if (t.id) lines.push(`  ID: ${t.id}`);
  return lines.join("\n");
}

const accountField = {
  account: { type: "string", description: "Configured Google account id." },
};

export function buildTasksTools(config: ResolvedWorkspaceConfig): ToolDefinition[] {
  return [
    {
      name: "google_tasks_list",
      label: "List Tasks",
      description: "List tasks from Google Tasks on a configured account.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["account"],
        properties: {
          ...accountField,
          taskListId: { type: "string" },
          showCompleted: { type: "boolean", default: false },
        },
      },
      execute: async (_id, params) => {
        try {
          const client = await getTasksClient(config, params.account as string);
          let taskListId = params.taskListId as string | undefined;
          if (!taskListId) {
            const lists = await client.listTaskLists();
            taskListId = lists[0]?.id ?? "@default";
          }
          const tasks = await client.listTasks(taskListId, (params.showCompleted as boolean) ?? false);
          if (tasks.length === 0) return textResult("No tasks found.");
          return textResult(tasks.map((t, i) => `${i + 1}. ${formatTask(t)}`).join("\n\n"));
        } catch (error) {
          return errorResult(normalizeGoogleError(error, "Tasks", "list tasks"));
        }
      },
    },
    {
      name: "google_tasks_create",
      label: "Create Task",
      description: "Create a new task on a configured Google account.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["account", "title"],
        properties: {
          ...accountField,
          title: { type: "string" },
          notes: { type: "string" },
          due: { type: "string" },
          taskListId: { type: "string" },
        },
      },
      execute: async (_id, params) => {
        try {
          const client = await getTasksClient(config, params.account as string);
          let taskListId = params.taskListId as string | undefined;
          if (!taskListId) {
            const lists = await client.listTaskLists();
            taskListId = lists[0]?.id ?? "@default";
          }
          const task = await client.createTask(taskListId, {
            title: params.title as string,
            notes: params.notes as string | undefined,
            due: params.due as string | undefined,
          });
          return textResult(`**Task created!**\n\n${formatTask(task)}`);
        } catch (error) {
          return errorResult(normalizeGoogleError(error, "Tasks", "create task"));
        }
      },
    },
    {
      name: "google_tasks_complete",
      label: "Complete Task",
      description: "Mark a Google Task as completed on a configured account.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["account", "taskId"],
        properties: {
          ...accountField,
          taskId: { type: "string" },
          taskListId: { type: "string" },
        },
      },
      execute: async (_id, params) => {
        try {
          const client = await getTasksClient(config, params.account as string);
          let taskListId = params.taskListId as string | undefined;
          if (!taskListId) {
            const lists = await client.listTaskLists();
            taskListId = lists[0]?.id ?? "@default";
          }
          const task = await client.completeTask(taskListId, params.taskId as string);
          return textResult(`**Task completed!**\n\n${formatTask(task)}`);
        } catch (error) {
          return errorResult(normalizeGoogleError(error, "Tasks", "complete task"));
        }
      },
    },
  ];
}
