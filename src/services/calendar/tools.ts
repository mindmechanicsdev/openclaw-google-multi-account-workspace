/**
 * Calendar tool definitions with account-aware access.
 */

import type { ResolvedWorkspaceConfig } from "../../config/schema.js";
import { getAccountConfig } from "../../config/schema.js";
import { createAuthService } from "../../auth/google-auth.js";
import { createCalendarClient, unmanagedReason } from "./client.js";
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

export function buildCalendarTools(
  config: ResolvedWorkspaceConfig,
  getClient: typeof getCalendarClient = getCalendarClient,
): ToolDefinition[] {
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
          maxResults: { type: "integer", minimum: 1, maximum: 250, default: 25 },
        },
      },
      execute: async (_id, params) => {
        try {
          const account = getAccountConfig(config, params.account as string);
          const client = await getClient(config, params.account as string);
          const calId = (params.calendarId as string) ?? account.services.calendar.defaultCalendarId;
          const days = (params.windowDays as number) ?? account.services.calendar.upcomingWindowDays;
          const maxResults = (params.maxResults as number) ?? 25;
          const now = new Date();
          const end = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
          const events = await client.listEvents(calId, now.toISOString(), end.toISOString(), maxResults);
          return textResult(`**Upcoming events for ${account.id} (next ${days} days):**\n\n${formatEventList(events)}${events.length >= maxResults ? `\n\nWarning: stopped at ${maxResults} events, so later ones may be missing. Raise maxResults or shorten windowDays.` : ""}`);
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
          availability: { type: "string", enum: ["busy", "free"] },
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
          const client = await getClient(config, params.account as string);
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
            availability: params.availability as "busy" | "free" | undefined,
          });
          return textResult(`**Event created successfully on ${account.id}!**\n\n${formatEventDetails(event)}`);
        } catch (error) {
          return errorResult(normalizeGoogleError(error, "Calendar", "create event"));
        }
      },
    },
    {
      name: "google_calendar_get_event",
      label: "Get Calendar Event",
      description: "Read one event in full, including busy/free, RSVP, organizer and creator.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["account", "eventId"],
        properties: {
          ...accountField,
          eventId: { type: "string", minLength: 1 },
          calendarId: { type: "string" },
        },
      },
      execute: async (_id, params) => {
        try {
          const account = getAccountConfig(config, params.account as string);
          const client = await getClient(config, params.account as string);
          const calId = (params.calendarId as string) ?? account.services.calendar.defaultCalendarId;
          return textResult(formatEventDetails(await client.getEvent(calId, params.eventId as string)));
        } catch (error) {
          return errorResult(normalizeGoogleError(error, "Calendar", "get event"));
        }
      },
    },
    {
      name: "google_calendar_update_event",
      label: "Update Calendar Event",
      description:
        "Update one event. Blocks the agent created can be changed freely. The only change allowed on any other event " +
        "is marking it busy. Shows a preview unless confirmed is true; set it only after the user approves.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["account", "eventId"],
        properties: {
          ...accountField,
          eventId: { type: "string", minLength: 1 },
          calendarId: { type: "string" },
          availability: { type: "string", enum: ["busy", "free"] },
          summary: { type: "string" },
          start: { type: "string" },
          end: { type: "string" },
          timeZone: { type: "string" },
          location: { type: "string" },
          description: { type: "string" },
          confirmed: { type: "boolean", default: false },
        },
      },
      execute: async (_id, params) => {
        try {
          const account = getAccountConfig(config, params.account as string);
          if (account.services.calendar.readOnly) {
            return errorResult(new ReadOnlyModeError("calendar", "update event"));
          }
          const contentKeys = ["summary", "start", "end", "location", "description"].filter((k) => params[k] !== undefined);
          if (contentKeys.length === 0 && params.availability === undefined) {
            return errorResult("Nothing to update.");
          }
          if ((params.start === undefined) !== (params.end === undefined)) {
            return errorResult("Provide start and end together.");
          }
          const client = await getClient(config, params.account as string);
          const calId = (params.calendarId as string) ?? account.services.calendar.defaultCalendarId;
          const event = await client.getEvent(calId, params.eventId as string);
          const reason = unmanagedReason(event);
          if (contentKeys.length > 0 && reason) {
            return errorResult(`Refused to change ${contentKeys.join(", ")} on "${event.summary ?? "(no title)"}": ${reason}. The only change allowed on this event is marking it busy.`);
          }
          if (params.availability === "free" && reason) {
            return errorResult(`Refused to mark "${event.summary ?? "(no title)"}" free: ${reason}.`);
          }
          if (params.confirmed !== true) {
            const changes = [...contentKeys, "availability"]
              .filter((k) => params[k] !== undefined)
              .map((k) => `${k} -> ${params[k] as string}`);
            return textResult(`**Ready to update on ${account.id}:**\n\n${formatEventDetails(event)}\n\nChanges:\n${changes.join("\n")}\n\nNot changed yet. Re-run with confirmed: true after the user approves.`);
          }
          const timeZone = (params.timeZone as string | undefined) ?? account.services.calendar.defaultTimeZone;
          const toTime = (value: unknown) =>
            value === undefined
              ? undefined
              : /^\d{4}-\d{2}-\d{2}$/.test(value as string)
                ? { date: value as string }
                : { dateTime: value as string, timeZone };
          const updated = await client.updateEvent(calId, {
            eventId: params.eventId as string,
            summary: params.summary as string | undefined,
            start: toTime(params.start),
            end: toTime(params.end),
            location: params.location as string | undefined,
            description: params.description as string | undefined,
            availability: params.availability as "busy" | "free" | undefined,
            etag: event.etag,
          });
          return textResult(`**Event updated on ${account.id}.**\n\n${formatEventDetails(updated)}`);
        } catch (error) {
          return errorResult(normalizeGoogleError(error, "Calendar", "update event"));
        }
      },
    },
    {
      name: "google_calendar_delete_event",
      label: "Delete Calendar Block",
      description:
        "Delete one block the agent created. Refuses any other event. Shows a preview unless confirmed is true; " +
        "set it only after the user approves deleting this event.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["account", "eventId"],
        properties: {
          ...accountField,
          eventId: { type: "string", minLength: 1 },
          calendarId: { type: "string" },
          confirmed: { type: "boolean", default: false },
        },
      },
      execute: async (_id, params) => {
        try {
          const account = getAccountConfig(config, params.account as string);
          if (account.services.calendar.readOnly) {
            return errorResult(new ReadOnlyModeError("calendar", "delete event"));
          }
          const client = await getClient(config, params.account as string);
          const calId = (params.calendarId as string) ?? account.services.calendar.defaultCalendarId;
          const event = await client.getEvent(calId, params.eventId as string);
          const reason = unmanagedReason(event);
          if (reason) {
            return errorResult(`Refused to delete "${event.summary ?? "(no title)"}": ${reason}. The user can delete it in Google Calendar.`);
          }
          if (params.confirmed !== true) {
            return textResult(`**Ready to delete on ${account.id}:**\n\n${formatEventDetails(event)}\n\nNot deleted yet. Re-run with confirmed: true after the user approves.`);
          }
          await client.deleteEvent(calId, params.eventId as string, event.etag);
          return textResult(`**Deleted on ${account.id}:** ${event.summary ?? "(no title)"} (${event.start ?? "?"} to ${event.end ?? "?"})`);
        } catch (error) {
          return errorResult(normalizeGoogleError(error, "Calendar", "delete event"));
        }
      },
    },
  ];
}
