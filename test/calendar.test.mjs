import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { toCalendarEvent, CREATED_BY_KEY, CREATED_BY_VALUE } from "../dist/services/calendar/client.js";
import { buildCalendarTools } from "../dist/services/calendar/tools.js";

const own = { email: "me@example.com", self: true };
const block = { id: "b", etag: '"1"', summary: "Block", organizer: own, creator: own, start: { dateTime: "2027-01-12T18:00:00-05:00" }, end: { dateTime: "2027-01-12T20:00:00-05:00" } };
const marker = { extendedProperties: { private: { [CREATED_BY_KEY]: CREATED_BY_VALUE } } };

function setup(raw, { readOnly = false } = {}) {
  const calls = [];
  const calendar = { enabled: true, readOnly, defaultCalendarId: "primary", defaultTimeZone: "America/New_York", upcomingWindowDays: 7 };
  const config = { accounts: { a: { id: "a", services: { calendar } } } };
  const client = {
    getEvent: async () => toCalendarEvent(raw),
    listEvents: async () => [toCalendarEvent(raw)],
    updateEvent: async (...args) => (calls.push(["update", ...args]), toCalendarEvent(raw)),
    deleteEvent: async (...args) => void calls.push(["delete", ...args]),
  };
  const tools = buildCalendarTools(config, async () => client);
  const run = async (name, params) =>
    (await tools.find((t) => t.name === `google_calendar_${name}`).execute("id", { account: "a", ...params })).content[0].text;
  return { calls, run, tools };
}

test("maps busy/free, RSVP and organizer", () => {
  const e = toCalendarEvent({ ...block, transparency: "transparent", attendees: [{ ...own, responseStatus: "tentative" }] });
  assert.equal(e.availability, "free");
  assert.equal(e.myResponse, "tentative");
  assert.equal(e.organizerSelf, true);
  assert.equal(toCalendarEvent(block).availability, "busy");
});

test("list shows the new fields and warns when it may be cut off", async () => {
  const text = await setup({ ...block, attendees: [{ ...own, responseStatus: "accepted" }] }).run("list_events", { maxResults: 1 });
  assert.match(text, /Availability: busy/);
  assert.match(text, /My RSVP: accepted/);
  assert.match(text, /Creator: me@example.com/);
  assert.match(text, /later ones may be missing/);
});

test("list flags networking holds by tag or by the older wording", async () => {
  for (const description of ["Free.\n[networking-hold]", "RSVP: x. Added by Claude (weekly events scan)"]) {
    const text = await setup({ ...block, summary: "Founders Soiree", description }).run("list_events", {});
    assert.match(text, /Networking hold: yes/);
  }
  assert.doesNotMatch(await setup({ ...block, description: "networking" }).run("list_events", {}), /Networking hold/);
});

test("delete previews first, then deletes with the etag it read", async () => {
  const { calls, run } = setup(block);
  assert.match(await run("delete_event", { eventId: "b" }), /Not deleted yet/);
  assert.match(await run("delete_event", { eventId: "b", confirmed: "true" }), /Not deleted yet/);
  assert.equal(calls.length, 0);
  assert.match(await run("delete_event", { eventId: "b", confirmed: true }), /Deleted on a/);
  assert.deepEqual(calls, [["delete", "primary", "b", '"1"']]);
});

const refused = {
  "real meeting": { ...block, summary: "Dinner" },
  "near-miss title": { ...block, summary: "block" },
  "someone else's Block": { ...block, organizer: { email: "x@example.com" } },
  "missing organizer": { ...block, organizer: undefined },
  "Block with guests": { ...block, attendees: [own, { email: "x@example.com" }] },
  "plugin-made meeting with guests": { ...block, ...marker, summary: "Call", attendees: [own, { email: "x@example.com" }] },
};
for (const [name, raw] of Object.entries(refused)) {
  test(`refuses to delete or rewrite: ${name}`, async () => {
    const { calls, run } = setup(raw);
    assert.match(await run("delete_event", { eventId: "b", confirmed: true }), /Refused to delete/);
    assert.match(await run("update_event", { eventId: "b", summary: "Block", confirmed: true }), /Refused to change/);
    assert.equal(calls.length, 0);
  });
}

test("marker makes a renamed plugin event deletable", async () => {
  const { calls, run } = setup({ ...block, ...marker, summary: "Hold" });
  await run("delete_event", { eventId: "b", confirmed: true });
  assert.equal(calls.length, 1);
});

test("a real event can be marked busy, after preview", async () => {
  const { calls, run } = setup(refused["real meeting"]);
  assert.match(await run("update_event", { eventId: "b", availability: "busy" }), /Not changed yet/);
  assert.equal(calls.length, 0);
  await run("update_event", { eventId: "b", availability: "busy", confirmed: true });
  assert.equal(calls[0][2].availability, "busy");
  assert.equal(calls[0][2].summary, undefined);
});

test("a real event cannot be marked free, but an agent block can", async () => {
  const real = setup(refused["real meeting"]);
  assert.match(await real.run("update_event", { eventId: "b", availability: "free", confirmed: true }), /Refused to mark/);
  assert.equal(real.calls.length, 0);
  const own = setup(block);
  await own.run("update_event", { eventId: "b", availability: "free", confirmed: true });
  assert.equal(own.calls.length, 1);
});

test("update rejects empty changes and a start without an end", async () => {
  const { calls, run } = setup(block);
  assert.match(await run("update_event", { eventId: "b", confirmed: true }), /Nothing to update/);
  assert.match(await run("update_event", { eventId: "b", start: "2027-01-12", confirmed: true }), /start and end together/);
  assert.equal(calls.length, 0);
});

test("read-only accounts cannot write", async () => {
  const { calls, run } = setup(block, { readOnly: true });
  for (const name of ["update_event", "delete_event"]) {
    assert.match(await run(name, { eventId: "b", availability: "free", confirmed: true }), /Error/);
  }
  assert.equal(calls.length, 0);
});

test("every calendar tool is declared in the manifest", () => {
  const declared = JSON.parse(readFileSync(new URL("../openclaw.plugin.json", import.meta.url))).contracts.tools;
  for (const t of setup(block).tools) assert.ok(declared.includes(t.name), t.name);
});
