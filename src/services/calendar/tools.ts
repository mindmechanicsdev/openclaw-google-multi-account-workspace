/**
 * Calendar tool definitions with account-aware access.
 */

import type { ResolvedWorkspaceConfig } from "../../config/schema.js";
import { getAccountConfig } from "../../config/schema.js";
import { createAuthService } from "../../auth/google-auth.js";
import { createCalendarClient } from "./client.js";
import {
  textResult,
  errorResult,
  formatEventDetails,
  formatEventList,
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

async function getCalendarClient(config: ResolvedWorkspaceConfig, accountId: string) {
  const account = getAccountConfig(config, accountId);
  const auth = createAuthService(account);
  const oauth = await auth.createAuthenticatedClient();
  return createCalendarClient(oauth);
}

const accountField = {
  account: {
    type: "string",
    description: "Configured Google account id.",
  },
};

export function buildCalendarTools(config: ResolvedWorkspaceConfig): ToolDefinition[] {
  return [
    {
      name: "google_calendar_list_events",
      label: "List Calendar Events",
      description: "List upcoming Google Calendar events for a specific configured account.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["account"],
        properties: {
          ...accountField,
          calendarId: { type: "string" },
          windowDays: { type: "integer", minimum: 1, maximum: 90 },
          maxResults: { type: "integer", minimum: 1, maximum: 100, default: 25 },
        },
      },
      execute: async (_id, params) => {
        try {
          const account = getAccountConfig(config, params.account as string);
          const client = await getCalendarClient(config, params.account as string);
          const calId = (params.calendarId as string) ?? account.services.calendar.defaultCalendarId;
          const days = (params.windowDays as number) ?? account.services.calendar.upcomingWindowDays;
          const maxResults = (params.maxResults as number) ?? 25;
          const now = new Date();
          const end = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
          const events = await client.listEvents(calId, now.toISOString(), end.toISOString(), maxResults);
          return textResult(`**Upcoming events for ${account.id} (next ${days} days):**\n\n${formatEventList(events)}`);
        } catch (error) {
          return errorResult(normalizeGoogleError(error, "Calendar", "list events"));
        }
      },
    },
    {
      name: "google_calendar_create_event",
      label: "Create Calendar Event",
      description: "Create a new Google Calendar event for a configured account. Requires confirmation.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["account", "summary", "start"],
        properties: {
          ...accountField,
          summary: { type: "string" },
          start: { type: "string" },
          end: { type: "string" },
          timeZone: { type: "string" },
          location: { type: "string" },
          description: { type: "string" },
          attendees: { type: "array", items: { type: "string" } },
          confirmed: { type: "boolean", default: false },
        },
      },
      execute: async (_id, params) => {
        const account = getAccountConfig(config, params.account as string);
        if (account.services.calendar.readOnly) {
          return errorResult(new ReadOnlyModeError("calendar", "create event"));
        }
        if (!(params.confirmed as boolean | undefined)) {
          return textResult([
            `**Ready to create event on ${account.id}:**`,
            `Title: ${params.summary as string}`,
            `Start: ${params.start as string}`,
            params.end ? `End: ${params.end as string}` : undefined,
            params.location ? `Location: ${params.location as string}` : undefined,
            params.description ? `Description: ${params.description as string}` : undefined,
            params.attendees ? `Attendees: ${(params.attendees as string[]).join(", ")}` : undefined,
            "",
            "Re-run with confirmed: true to create it.",
          ].filter(Boolean).join("\n"));
        }
        try {
          const client = await getCalendarClient(config, params.account as string);
          const isAllDay = /^\d{4}-\d{2}-\d{2}$/.test(params.start as string);
          const timeZone = (params.timeZone as string | undefined) ?? account.services.calendar.defaultTimeZone;
          const start = isAllDay ? { date: params.start as string } : { dateTime: params.start as string, timeZone };
          const end = params.end
            ? isAllDay
              ? { date: params.end as string }
              : { dateTime: params.end as string, timeZone }
            : undefined;
          const event = await client.createEvent(account.services.calendar.defaultCalendarId, {
            summary: params.summary as string,
            start,
            end,
            location: params.location as string | undefined,
            description: params.description as string | undefined,
            attendees: params.attendees as string[] | undefined,
          });
          return textResult(`**Event created successfully on ${account.id}!**\n\n${formatEventDetails(event)}`);
        } catch (error) {
          return errorResult(normalizeGoogleError(error, "Calendar", "create event"));
        }
      },
    },
  ];
}
