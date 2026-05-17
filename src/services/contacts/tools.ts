/**
 * Contacts tool definitions with account-aware access.
 */

import type { ResolvedWorkspaceConfig } from "../../config/schema.js";
import { getAccountConfig } from "../../config/schema.js";
import { createAuthService } from "../../auth/google-auth.js";
import { createContactsClient } from "./client.js";
import {
  textResult,
  errorResult,
  formatContactInfo,
  type ToolResult,
} from "../../shared/formatting.js";
import { normalizeGoogleError } from "../../shared/google-error.js";

interface ToolDefinition {
  name: string;
  label: string;
  description: string;
  parameters: Record<string, unknown>;
  execute: (_toolCallId: string, params: Record<string, unknown>) => Promise<ToolResult>;
}

async function getContactsClient(config: ResolvedWorkspaceConfig, accountId: string) {
  const account = getAccountConfig(config, accountId);
  const auth = createAuthService(account);
  const oauth = await auth.createAuthenticatedClient();
  return createContactsClient(oauth);
}

const accountField = {
  account: { type: "string", description: "Configured Google account id." },
};

export function buildContactsTools(config: ResolvedWorkspaceConfig): ToolDefinition[] {
  return [
    {
      name: "google_contacts_search",
      label: "Search Contacts",
      description: "Search Google Contacts by name, email, or phone number on a configured account.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["account", "query"],
        properties: {
          ...accountField,
          query: { type: "string", description: "Search query." },
          maxResults: { type: "integer", minimum: 1, maximum: 50, default: 10 },
        },
      },
      execute: async (_id, params) => {
        try {
          const account = getAccountConfig(config, params.account as string);
          const client = await getContactsClient(config, params.account as string);
          const contacts = await client.searchContacts(
            params.query as string,
            (params.maxResults as number) ?? account.services.contacts.maxSearchResults,
          );
          if (contacts.length === 0) return textResult("No contacts found matching your query.");
          return textResult(contacts.map((c, i) => `${i + 1}. ${formatContactInfo(c)}`).join("\n\n"));
        } catch (error) {
          return errorResult(normalizeGoogleError(error, "Contacts", "search contacts"));
        }
      },
    },
    {
      name: "google_contacts_get",
      label: "Get Contact",
      description: "Get a specific Google Contact by resource name on a configured account.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["account", "resourceName"],
        properties: {
          ...accountField,
          resourceName: { type: "string", description: "The contact resource name." },
        },
      },
      execute: async (_id, params) => {
        try {
          const client = await getContactsClient(config, params.account as string);
          const contact = await client.getContact(params.resourceName as string);
          return textResult(formatContactInfo(contact));
        } catch (error) {
          return errorResult(normalizeGoogleError(error, "Contacts", "get contact"));
        }
      },
    },
  ];
}
