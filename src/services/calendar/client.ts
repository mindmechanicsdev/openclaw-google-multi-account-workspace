/**
 * Google Calendar API client wrapper.
 */

import { google } from "googleapis";
import type { OAuth2Client } from "google-auth-library";
import type { calendar_v3 } from "googleapis";

export interface CalendarEvent {
  id?: string;
  summary?: string;
  start?: string;
  end?: string;
  location?: string;
  description?: string;
  status?: string;
  attendees?: Array<{ email: string; responseStatus?: string; self?: boolean }>;
  htmlLink?: string;
  /** "busy" blocks time, "free" does not. Google omits the field when busy. */
  availability: "busy" | "free";
  eventType?: string;
  creatorEmail?: string;
  organizerEmail?: string;
  organizerSelf?: boolean;
  /** The account owner's own RSVP, when the event has attendees. */
  myResponse?: string;
  recurringEventId?: string;
  etag?: string;
  /** Stamped with this plugin's private marker when it was created. */
  createdByPlugin: boolean;
  /** Added by the networking-events scan, judging by its description. */
  networkingHold: boolean;
}

/** Private extended property stamped on every event this plugin creates. */
export const CREATED_BY_KEY = "createdBy";
export const CREATED_BY_VALUE = "openclaw-google-workspace-multi";

/**
 * Text the weekly networking-events scan puts in the description of the holds
 * it adds. The second entry covers holds added before the tag existed.
 */
export const NETWORKING_HOLD_MARKERS = [
  /\[networking-hold\]/i,
  /added by claude \([^)]*events scan\)/i,
];

/** Title used by the cross-calendar sync for the blocks it creates. */
export const BLOCK_TITLE = "Block";

/**
 * The plugin signs in as the account owner, so Google's creator field cannot
 * tell the agent's events from the owner's. Returns why an event is NOT an
 * agent-managed block, or undefined when it is one.
 */
export function unmanagedReason(event: CalendarEvent): string | undefined {
  if (!event.createdByPlugin && event.summary !== BLOCK_TITLE) {
    return `it was not created by this plugin and is not titled exactly "${BLOCK_TITLE}"`;
  }
  if (event.organizerSelf !== true) return "it is organized by someone else";
  if (event.attendees?.some((a) => !a.self)) return "it has other attendees";
  return undefined;
}

export interface CreateEventParams {
  summary: string;
  start: { dateTime?: string; date?: string; timeZone?: string };
  end?: { dateTime?: string; date?: string; timeZone?: string };
  location?: string;
  description?: string;
  attendees?: string[];
  availability?: "busy" | "free";
}

export interface UpdateEventParams {
  eventId: string;
  summary?: string;
  start?: { dateTime?: string; date?: string; timeZone?: string };
  end?: { dateTime?: string; date?: string; timeZone?: string };
  location?: string;
  description?: string;
  availability?: "busy" | "free";
  /** Fail instead of overwriting if the event changed since it was read. */
  etag?: string;
}

export interface CalendarClient {
  getEvent(calendarId: string, eventId: string): Promise<CalendarEvent>;
  listEvents(
    calendarId: string,
    timeMin: string,
    timeMax: string,
    maxResults: number,
  ): Promise<CalendarEvent[]>;
  createEvent(
    calendarId: string,
    params: CreateEventParams,
  ): Promise<CalendarEvent>;
  updateEvent(
    calendarId: string,
    params: UpdateEventParams,
  ): Promise<CalendarEvent>;
  deleteEvent(calendarId: string, eventId: string, etag?: string): Promise<void>;
  findNextMeeting(calendarId: string): Promise<CalendarEvent | null>;
}

function formatEventDateTime(
  dt: calendar_v3.Schema$EventDateTime | undefined,
): string | undefined {
  if (!dt) return undefined;
  return dt.dateTime ?? dt.date ?? undefined;
}

function ifMatch(etag: string | undefined) {
  return etag ? { headers: { "If-Match": etag } } : {};
}

export function toCalendarEvent(event: calendar_v3.Schema$Event): CalendarEvent {
  return {
    id: event.id ?? undefined,
    summary: event.summary ?? undefined,
    start: formatEventDateTime(event.start),
    end: formatEventDateTime(event.end),
    location: event.location ?? undefined,
    description: event.description ?? undefined,
    status: event.status ?? undefined,
    attendees: event.attendees?.map((a) => ({
      email: a.email!,
      responseStatus: a.responseStatus ?? undefined,
      self: a.self ?? undefined,
    })),
    htmlLink: event.htmlLink ?? undefined,
    availability: event.transparency === "transparent" ? "free" : "busy",
    eventType: event.eventType ?? undefined,
    creatorEmail: event.creator?.email ?? undefined,
    organizerEmail: event.organizer?.email ?? undefined,
    organizerSelf: event.organizer?.self ?? undefined,
    myResponse: event.attendees?.find((a) => a.self)?.responseStatus ?? undefined,
    recurringEventId: event.recurringEventId ?? undefined,
    etag: event.etag ?? undefined,
    createdByPlugin: event.extendedProperties?.private?.[CREATED_BY_KEY] === CREATED_BY_VALUE,
    networkingHold: NETWORKING_HOLD_MARKERS.some((m) => m.test(event.description ?? "")),
  };
}

export function createCalendarClient(auth: OAuth2Client): CalendarClient {
  const calendar = google.calendar({ version: "v3", auth });

  return {
    async getEvent(calendarId, eventId) {
      const res = await calendar.events.get({ calendarId, eventId });
      return toCalendarEvent(res.data);
    },

    async listEvents(calendarId, timeMin, timeMax, maxResults) {
      const res = await calendar.events.list({
        calendarId,
        timeMin,
        timeMax,
        maxResults,
        singleEvents: true,
        orderBy: "startTime",
      });
      return (res.data.items ?? []).map(toCalendarEvent);
    },

    async createEvent(calendarId, params) {
      const requestBody: calendar_v3.Schema$Event = {
        summary: params.summary,
        location: params.location,
        description: params.description,
        start: params.start,
        end: params.end ?? params.start,
        extendedProperties: { private: { [CREATED_BY_KEY]: CREATED_BY_VALUE } },
      };
      if (params.availability !== undefined) {
        requestBody.transparency = params.availability === "free" ? "transparent" : "opaque";
      }

      if (params.attendees && params.attendees.length > 0) {
        requestBody.attendees = params.attendees.map((email) => ({ email }));
      }

      const res = await calendar.events.insert({
        calendarId,
        requestBody,
      });
      return toCalendarEvent(res.data);
    },

    async updateEvent(calendarId, params) {
      const requestBody: calendar_v3.Schema$Event = {};
      if (params.summary !== undefined) requestBody.summary = params.summary;
      if (params.location !== undefined) requestBody.location = params.location;
      if (params.description !== undefined) requestBody.description = params.description;
      if (params.start !== undefined) requestBody.start = params.start;
      if (params.end !== undefined) requestBody.end = params.end;
      if (params.availability !== undefined) {
        requestBody.transparency = params.availability === "free" ? "transparent" : "opaque";
      }

      const res = await calendar.events.patch(
        { calendarId, eventId: params.eventId, sendUpdates: "none", requestBody },
        ifMatch(params.etag),
      );
      return toCalendarEvent(res.data);
    },

    async deleteEvent(calendarId, eventId, etag) {
      await calendar.events.delete({ calendarId, eventId, sendUpdates: "none" }, ifMatch(etag));
    },

    async findNextMeeting(calendarId) {
      const now = new Date().toISOString();
      const endOfDay = new Date();
      endOfDay.setHours(23, 59, 59, 999);

      const res = await calendar.events.list({
        calendarId,
        timeMin: now,
        timeMax: endOfDay.toISOString(),
        maxResults: 1,
        singleEvents: true,
        orderBy: "startTime",
      });

      const items = res.data.items ?? [];
      if (items.length === 0) return null;
      return toCalendarEvent(items[0]);
    },
  };
}
