/**
 * Gmail tool definitions with account-aware compose-safe workflow.
 */

import type { ResolvedWorkspaceConfig } from "../../config/schema.js";
import { getAccountConfig } from "../../config/schema.js";
import { createAuthService } from "../../auth/google-auth.js";
import { createGmailClient } from "./client.js";
import {
  textResult,
  errorResult,
  formatEmailSummary,
  formatEmailList,
  type ToolResult,
} from "../../shared/formatting.js";
import { ReadOnlyModeError } from "../../shared/errors.js";
import { normalizeGoogleError } from "../../shared/google-error.js";

interface ToolDefinition {
  name: string;
  label: string;
  description: string;
  parameters: Record<string, unknown>;
  execute: (_toolCallId: string, params: Record<string, unknown>) => Promise<ToolResult>;
}

async function getGmailClient(config: ResolvedWorkspaceConfig, accountId: string) {
  const account = getAccountConfig(config, accountId);
  const auth = createAuthService(account);
  const oauth = await auth.createAuthenticatedClient();
  return createGmailClient(oauth);
}

const accountField = {
  account: {
    type: "string",
    description: "Configured Google account id.",
  },
};

export function buildGmailTools(config: ResolvedWorkspaceConfig): ToolDefinition[] {
  return [
    {
      name: "google_gmail_search",
      label: "Search Gmail",
      description: "Search Gmail messages on a specific configured account using Gmail search syntax.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["account", "query"],
        properties: {
          ...accountField,
          query: { type: "string", description: "Gmail search query." },
          maxResults: { type: "integer", minimum: 1, maximum: 100, default: 20 },
        },
      },
      execute: async (_id, params) => {
        try {
          const accountId = params.account as string;
          const account = getAccountConfig(config, accountId);
          const client = await getGmailClient(config, accountId);
          const messages = await client.searchMessages(
            params.query as string,
            (params.maxResults as number) ?? account.services.gmail.maxSearchResults,
          );
          return textResult(formatEmailList(messages));
        } catch (error) {
          return errorResult(normalizeGoogleError(error, "Gmail", "search messages"));
        }
      },
    },
    {
      name: "google_gmail_read",
      label: "Read Gmail Message",
      description: "Read a Gmail message on a specific configured account.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["account", "messageId"],
        properties: {
          ...accountField,
          messageId: { type: "string", description: "The Gmail message ID to read." },
        },
      },
      execute: async (_id, params) => {
        try {
          const client = await getGmailClient(config, params.account as string);
          const message = await client.getMessage(params.messageId as string);
          return textResult(formatEmailSummary(message));
        } catch (error) {
          return errorResult(normalizeGoogleError(error, "Gmail", "read message"));
        }
      },
    },
    {
      name: "google_gmail_list_unread",
      label: "List Unread Gmail",
      description: "List unread Gmail messages on a specific configured account.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["account"],
        properties: {
          ...accountField,
          maxResults: { type: "integer", minimum: 1, maximum: 100, default: 20 },
        },
      },
      execute: async (_id, params) => {
        try {
          const accountId = params.account as string;
          const account = getAccountConfig(config, accountId);
          const client = await getGmailClient(config, accountId);
          const messages = await client.listUnread((params.maxResults as number) ?? account.services.gmail.maxSearchResults);
          return textResult(formatEmailList(messages));
        } catch (error) {
          return errorResult(normalizeGoogleError(error, "Gmail", "list unread messages"));
        }
      },
    },
    {
      name: "google_gmail_compose",
      label: "Compose Gmail Draft",
      description: "Prepare a review-first outgoing email for a configured account. Creates a Gmail draft only when confirmed and mode allows compose/send.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["account", "to", "subject", "body"],
        properties: {
          ...accountField,
          to: { type: "string", description: "Recipient email address." },
          subject: { type: "string", description: "Email subject line." },
          body: { type: "string", description: "Email body text." },
          cc: { type: "string", description: "CC recipients (comma-separated)." },
          bcc: { type: "string", description: "BCC recipients (comma-separated)." },
          confirmed: { type: "boolean", default: false, description: "Set true after reviewing the composed email." },
        },
      },
      execute: async (_id, params) => {
        const account = getAccountConfig(config, params.account as string);
        const mode = account.services.gmail.mode;
        if (mode === "read") {
          return errorResult(new ReadOnlyModeError("gmail", "compose draft"));
        }

        const preview = [
          `**Ready to compose email from ${account.id}:**`,
          `To: ${params.to as string}`,
          `Subject: ${params.subject as string}`,
          params.cc ? `Cc: ${params.cc as string}` : undefined,
          params.bcc ? `Bcc: ${params.bcc as string}` : undefined,
          "",
          params.body as string,
        ].filter(Boolean).join("\n");

        if (!(params.confirmed as boolean | undefined)) {
          return textResult(`${preview}\n\nReview this draft. Re-run with confirmed: true to create it in Gmail.`);
        }

        try {
          const client = await getGmailClient(config, params.account as string);
          const result = await client.createDraft({
            to: params.to as string,
            subject: params.subject as string,
            body: params.body as string,
            cc: params.cc as string | undefined,
            bcc: params.bcc as string | undefined,
          });
          return textResult(`${preview}\n\nDraft created successfully.\nDraft ID: ${result.id}\nMessage ID: ${result.messageId}`);
        } catch (error) {
          return errorResult(normalizeGoogleError(error, "Gmail", "create draft"));
        }
      },
    },
  ];
}
