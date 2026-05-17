/**
 * Sheets tool definitions with account-aware access.
 */

import type { ResolvedWorkspaceConfig } from "../../config/schema.js";
import { getAccountConfig } from "../../config/schema.js";
import { createAuthService } from "../../auth/google-auth.js";
import { createSheetsClient } from "./client.js";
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

async function getSheetsClient(config: ResolvedWorkspaceConfig, accountId: string) {
  const account = getAccountConfig(config, accountId);
  const auth = createAuthService(account);
  const oauth = await auth.createAuthenticatedClient();
  return createSheetsClient(oauth);
}

const accountField = {
  account: { type: "string", description: "Configured Google account id." },
};

export function buildSheetsTools(config: ResolvedWorkspaceConfig): ToolDefinition[] {
  return [
    {
      name: "google_sheets_read",
      label: "Read Google Sheet",
      description: "Read a range from a Google Sheet on a configured account.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["account", "spreadsheetId", "range"],
        properties: {
          ...accountField,
          spreadsheetId: { type: "string" },
          range: { type: "string" },
        },
      },
      execute: async (_id, params) => {
        try {
          const client = await getSheetsClient(config, params.account as string);
          const values = await client.readRange(params.spreadsheetId as string, params.range as string);
          return textResult(JSON.stringify(values, null, 2));
        } catch (error) {
          return errorResult(normalizeGoogleError(error, "Sheets", "read range"));
        }
      },
    },
    {
      name: "google_sheets_write",
      label: "Write Google Sheet",
      description: "Write values to a Google Sheet on a configured account.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["account", "spreadsheetId", "range", "values"],
        properties: {
          ...accountField,
          spreadsheetId: { type: "string" },
          range: { type: "string" },
          values: {
            type: "array",
            items: { type: "array", items: { type: "string" } },
          },
        },
      },
      execute: async (_id, params) => {
        const account = getAccountConfig(config, params.account as string);
        if (account.services.sheets.readOnly) return errorResult(new ReadOnlyModeError("sheets", "write values"));
        try {
          const client = await getSheetsClient(config, params.account as string);
          const updated = await client.writeRange(
            params.spreadsheetId as string,
            params.range as string,
            params.values as string[][],
          );
          return textResult(`Write successful. Updated range: ${updated.updatedRange ?? params.range as string}`);
        } catch (error) {
          return errorResult(normalizeGoogleError(error, "Sheets", "write range"));
        }
      },
    },
  ];
}
