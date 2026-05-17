/**
 * Drive tool definitions with account-aware access.
 */

import type { ResolvedWorkspaceConfig } from "../../config/schema.js";
import { getAccountConfig } from "../../config/schema.js";
import { createAuthService } from "../../auth/google-auth.js";
import { createDriveClient } from "./client.js";
import { textResult, errorResult, type ToolResult } from "../../shared/formatting.js";
import { ReadOnlyModeError } from "../../shared/errors.js";
import { normalizeGoogleError } from "../../shared/google-error.js";

interface ToolDefinition {
  name: string;
  label: string;
  description: string;
  parameters: Record<string, unknown>;
  execute: (_toolCallId: string, params: Record<string, unknown>) => Promise<ToolResult>;
}

async function getDriveClient(config: ResolvedWorkspaceConfig, accountId: string) {
  const account = getAccountConfig(config, accountId);
  const auth = createAuthService(account);
  const oauth = await auth.createAuthenticatedClient();
  return createDriveClient(oauth);
}

function formatFile(file: { id?: string; name?: string; mimeType?: string; modifiedTime?: string; webViewLink?: string }): string {
  const lines = [`**${file.name ?? "(unnamed)"}**`];
  if (file.mimeType) lines.push(`Type: ${file.mimeType}`);
  if (file.modifiedTime) lines.push(`Modified: ${file.modifiedTime}`);
  if (file.id) lines.push(`ID: ${file.id}`);
  if (file.webViewLink) lines.push(`Link: ${file.webViewLink}`);
  return lines.join("\n");
}

const accountField = {
  account: { type: "string", description: "Configured Google account id." },
};

export function buildDriveTools(config: ResolvedWorkspaceConfig): ToolDefinition[] {
  return [
    {
      name: "google_drive_list_files",
      label: "List Drive Files",
      description: "List files in Google Drive for a configured account.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["account"],
        properties: {
          ...accountField,
          folderId: { type: "string" },
          query: { type: "string" },
          maxResults: { type: "integer", minimum: 1, maximum: 100, default: 20 },
        },
      },
      execute: async (_id, params) => {
        try {
          const account = getAccountConfig(config, params.account as string);
          const client = await getDriveClient(config, params.account as string);
          const files = await client.listFiles({
            folderId: params.folderId as string | undefined,
            query: params.query as string | undefined,
            maxResults: (params.maxResults as number) ?? account.services.drive.maxSearchResults,
          });
          if (files.length === 0) return textResult("No files found.");
          return textResult(files.map((f, i) => `${i + 1}. ${formatFile(f)}`).join("\n\n"));
        } catch (error) {
          return errorResult(normalizeGoogleError(error, "Drive", "list files"));
        }
      },
    },
    {
      name: "google_drive_read_file",
      label: "Read Drive File",
      description: "Read file content or metadata from Google Drive on a configured account.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["account", "fileId"],
        properties: {
          ...accountField,
          fileId: { type: "string" },
          exportMimeType: { type: "string" },
        },
      },
      execute: async (_id, params) => {
        try {
          const client = await getDriveClient(config, params.account as string);
          const result = await client.readFileContent(params.fileId as string, params.exportMimeType as string | undefined);
          return textResult(typeof result === "string" ? result : JSON.stringify(result, null, 2));
        } catch (error) {
          return errorResult(normalizeGoogleError(error, "Drive", "read file"));
        }
      },
    },
    {
      name: "google_drive_search",
      label: "Search Drive",
      description: "Search Google Drive on a configured account.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["account", "query"],
        properties: {
          ...accountField,
          query: { type: "string" },
          maxResults: { type: "integer", minimum: 1, maximum: 100, default: 20 },
        },
      },
      execute: async (_id, params) => {
        try {
          const account = getAccountConfig(config, params.account as string);
          const client = await getDriveClient(config, params.account as string);
          const files = await client.searchFiles(
            params.query as string,
            (params.maxResults as number) ?? account.services.drive.maxSearchResults,
          );
          if (files.length === 0) return textResult("No files found.");
          return textResult(files.map((f, i) => `${i + 1}. ${formatFile(f)}`).join("\n\n"));
        } catch (error) {
          return errorResult(normalizeGoogleError(error, "Drive", "search files"));
        }
      },
    },
    {
      name: "google_drive_create_file",
      label: "Create Drive File",
      description: "Create a text file in Google Drive for a configured account.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["account", "name", "content"],
        properties: {
          ...accountField,
          name: { type: "string" },
          content: { type: "string" },
          mimeType: { type: "string" },
          parentFolderId: { type: "string" },
        },
      },
      execute: async (_id, params) => {
        const account = getAccountConfig(config, params.account as string);
        if (account.services.drive.readOnly) return errorResult(new ReadOnlyModeError("drive", "create file"));
        try {
          const client = await getDriveClient(config, params.account as string);
          const file = await client.createFile({
            name: params.name as string,
            content: params.content as string,
            mimeType: params.mimeType as string | undefined,
            parentFolderId: params.parentFolderId as string | undefined,
          });
          return textResult(`**File created!**\n\n${formatFile(file)}`);
        } catch (error) {
          return errorResult(normalizeGoogleError(error, "Drive", "create file"));
        }
      },
    },
  ];
}
