/**
 * Account-aware auth tools.
 */

import { Type } from "@sinclair/typebox";
import type { ResolvedWorkspaceConfig } from "../config/schema.js";
import { getAccountConfig } from "../config/schema.js";
import { createAuthService } from "./google-auth.js";
import { textResult, errorResult, type ToolResult } from "../shared/formatting.js";
import { PluginConfigurationError } from "../shared/errors.js";

interface ToolDefinition {
  name: string;
  label: string;
  description: string;
  parameters: Record<string, unknown>;
  execute: (_toolCallId: string, params: Record<string, unknown>) => Promise<ToolResult>;
}

const accountSchema = Type.Object(
  {
    account: Type.String({ description: "Configured Google account id." }),
  },
  { additionalProperties: false },
);

const completeAuthSchema = Type.Object(
  {
    account: Type.String({ description: "Configured Google account id." }),
    authorizationCode: Type.String({
      description: "The authorization code from Google OAuth redirect.",
    }),
  },
  { additionalProperties: false },
);

const authStatusSchema = Type.Object(
  {
    account: Type.Optional(
      Type.String({ description: "Optional configured Google account id." }),
    ),
  },
  { additionalProperties: false },
);

function resolveAuth(config: ResolvedWorkspaceConfig, accountId: string) {
  return createAuthService(getAccountConfig(config, accountId));
}

export function buildAuthTools(config: ResolvedWorkspaceConfig): ToolDefinition[] {
  return [
    {
      name: "google_workspace_begin_auth",
      label: "Begin Google Workspace Auth",
      description: "Generate a Google OAuth authorization URL for a configured account.",
      parameters: accountSchema,
      execute: async (_id, params) => {
        try {
          const accountId = params.account as string;
          const auth = resolveAuth(config, accountId);
          const request = await auth.createAuthorizationUrl();
          return textResult(
            [
              `**Google Workspace Authorization (${accountId})**`,
              "",
              request.url,
              "",
              `**Enabled services:** ${request.enabledServices.join(", ")}`,
              `**Requested scopes:** ${request.scopes.length}`,
            ].join("\n"),
          );
        } catch (error) {
          if (error instanceof PluginConfigurationError) {
            return textResult(`Configuration error: ${error.message}`);
          }
          return errorResult(error);
        }
      },
    },
    {
      name: "google_workspace_complete_auth",
      label: "Complete Google Workspace Auth",
      description:
        "Exchange a Google OAuth authorization code for tokens on a configured account.",
      parameters: completeAuthSchema,
      execute: async (_id, params) => {
        try {
          const accountId = params.account as string;
          const code = params.authorizationCode as string;
          await resolveAuth(config, accountId).exchangeCodeForToken(code.trim());
          return textResult(`**Authorization successful for ${accountId}.**`);
        } catch (error) {
          return errorResult(error);
        }
      },
    },
    {
      name: "google_workspace_auth_status",
      label: "Google Workspace Auth Status",
      description:
        "Check authorization status for one account, or all configured accounts when account is omitted.",
      parameters: authStatusSchema,
      execute: async (_id, params) => {
        try {
          const requested = params.account as string | undefined;
          const accountIds = requested ? [requested] : Object.keys(config.accounts);
          const blocks: string[] = [];

          for (const accountId of accountIds) {
            const account = getAccountConfig(config, accountId);
            const auth = createAuthService(account);
            const hasToken = await auth.hasStoredToken();
            const gaps = hasToken ? await auth.checkScopeGaps() : null;

            blocks.push(`**${accountId}**`);
            blocks.push(`Token stored: ${hasToken ? "Yes" : "No"}`);
            blocks.push(`Enabled services: ${auth.getEnabledServices().join(", ") || "none"}`);
            if (gaps) {
              blocks.push(
                `Missing scopes: ${gaps.missing.length === 0 ? "none" : gaps.missing.join(", ")}`,
              );
            }

            blocks.push("");
          }

          return textResult(blocks.join("\n"));
        } catch (error) {
          return errorResult(error);
        }
      },
    },
  ];
}
