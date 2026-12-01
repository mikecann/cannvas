import assert from "node:assert/strict";
import test from "node:test";
import ical from "node-ical";
import { calendarInstant } from "../convex/lib/calendarTimes.ts";
import { eventOccursOn } from "../src/lib/calendar.ts";

// Convex runs the calendar action in UTC, not Perth.
process.env.TZ = "UTC";

const feed = (dates) => `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:test-event
SUMMARY:Test
${dates}
END:VEVENT
END:VCALENDAR`;

// What the action sends for each instance of the feed's one event in a Perth range.
function sent(ics, from, to) {
  const event = Object.values(ical.sync.parseICS(ics)).find((component) => component?.type === "VEVENT");
  return ical.expandRecurringEvent(event, { from: new Date(from), to: new Date(to), includeOverrides: true, excludeExdates: true, expandOngoing: true })
    .map((instance) => ({
      allDay: instance.isFullDay,
      start: calendarInstant(instance.start, instance.isFullDay).toISOString(),
      end: calendarInstant(instance.end, instance.isFullDay).toISOString(),
    }));
}

test("an all-day event shows on its own day only, not the next one too", () => {
  const [event] = sent(feed("DTSTART;VALUE=DATE:20261201\nDTEND;VALUE=DATE:20261202"), "2026-11-30T00:00:00+08:00", "2026-12-04T00:00:00+08:00");
  assert.equal(event.allDay, true);
  assert.equal(eventOccursOn(event, "2026-11-30"), false);
  assert.equal(eventOccursOn(event, "2026-12-01"), true);
  assert.equal(eventOccursOn(event, "2026-12-02"), false, "a 1 December all-day event also showed on 2 December");
});

test("a two-day all-day event shows on both days and no more", () => {
  const [event] = sent(feed("DTSTART;VALUE=DATE:20261205\nDTEND;VALUE=DATE:20261207"), "2026-12-01T00:00:00+08:00", "2026-12-10T00:00:00+08:00");
  assert.deepEqual(["2026-12-04", "2026-12-05", "2026-12-06", "2026-12-07"].map((day) => eventOccursOn(event, day)), [false, true, true, false]);
});

test("a weekly all-day event lands on each of its own days", () => {
  const events = sent(feed("DTSTART;VALUE=DATE:20261201\nDTEND;VALUE=DATE:20261202\nRRULE:FREQ=WEEKLY;COUNT=3"), "2026-11-30T00:00:00+08:00", "2026-12-31T00:00:00+08:00");
  assert.equal(events.length, 3);
  for (const [event, day, next] of [[events[0], "2026-12-01", "2026-12-02"], [events[1], "2026-12-08", "2026-12-09"], [events[2], "2026-12-15", "2026-12-16"]]) {
    assert.equal(eventOccursOn(event, day), true, `missing on ${day}`);
    assert.equal(eventOccursOn(event, next), false, `also showed on ${next}`);
  }
});

test("a timed event keeps its real time", () => {
  const [event] = sent(feed("DTSTART:20261201T013000Z\nDTEND:20261201T023000Z"), "2026-11-30T00:00:00+08:00", "2026-12-04T00:00:00+08:00");
  assert.deepEqual(event, { allDay: false, start: "2026-12-01T01:30:00.000Z", end: "2026-12-01T02:30:00.000Z" });
});
