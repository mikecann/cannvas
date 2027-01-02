import assert from "node:assert/strict";
import test from "node:test";
import { buildReticChartDays, describeSetDay, joinBackToBackRuns, listRunRows, sameSetDay, setDayMinutes, stepStartTime, switchDay, planDraft, planDraftChanged, planWhy, weatherKind, weekPageEnd, weekRangeLabel, computeChartMaxMinutes, dialBlocksWatering, editQueue, formatBarMinutes, formatRunMinutes, formatRunTime, getDayPart, getZoneColor, minutesLeftLabel, predictedSkip, reticOutlook, runMarks, sameSchedule, scheduleDraft, scheduleLabel, splitRunByPerthDay, startLabel, tapEdit, totalMinutes, zoneMinutesLeft } from "../src/lib/retic.ts";
import { dailyRain, rainAroundRun } from "../src/lib/reticRain.ts";

const now = Date.parse("2026-09-29T15:20:00+08:00");
/** Seven days at 8 pm, on with that many minutes for the front grass where given. */
const setWeek = (minutes) => Array.from({ length: 7 }, (_, day) => ({
  start: "20:00", on: day in minutes, zones: [{ entityId: "valve.retic_back_grass_right", minutes: 0 }, { entityId: "valve.retic_front_grass", minutes: minutes[day] ?? 0 }],
}));
const zone = (entityId, open) => ({ zone: 1, entityId, name: "Zone", state: open ? "open" : "closed", open });

test("counts down a Cannvas run from its end time, rounding up", () => {
  const status = { configured: true, run: { entityId: "valve.retic_front_grass", endsAt: "2026-09-29T15:26:30+08:00" }, controllerMinutesLeft: 15 };
  assert.equal(zoneMinutesLeft(status, zone("valve.retic_front_grass", true), now), 7);
});

test("never counts a finished run below zero", () => {
  const status = { configured: true, run: { entityId: "valve.retic_front_grass", endsAt: "2026-09-29T15:19:00+08:00" } };
  assert.equal(zoneMinutesLeft(status, zone("valve.retic_front_grass", true), now), 0);
});

test("falls back to the controller's countdown for runs started elsewhere", () => {
  const status = { configured: true, run: { entityId: "valve.retic_front_grass", endsAt: "2026-09-29T15:26:00+08:00" }, controllerMinutesLeft: 9 };
  assert.equal(zoneMinutesLeft(status, zone("valve.retic_back_grass_left", true), now), 9);
  assert.equal(zoneMinutesLeft({ configured: true }, zone("valve.retic_back_grass_left", true), now), null);
});

test("closed zones have no time left", () => {
  const status = { configured: true, run: { entityId: "valve.retic_front_grass", endsAt: "2026-09-29T15:26:00+08:00" } };
  assert.equal(zoneMinutesLeft(status, zone("valve.retic_front_grass", false), now), null);
});

test("labels time left", () => {
  assert.equal(minutesLeftLabel(null), "Watering now");
  assert.equal(minutesLeftLabel(1), "Less than a minute left");
  assert.equal(minutesLeftLabel(12), "12 min left");
});

test("only the RUN dial position allows watering", () => {
  assert.equal(dialBlocksWatering("Run"), false);
  assert.equal(dialBlocksWatering("Off"), true);
  assert.equal(dialBlocksWatering("Zone 3"), true);
  assert.equal(dialBlocksWatering(null), false);
});

test("describes the schedule days and start time", () => {
  const week = setWeek({ 6: 25, 2: 25, 4: 25 });
  assert.equal(scheduleLabel({ mode: "days", start: "06:00", week }), "Wednesday, Friday and Sunday");
  assert.equal(scheduleLabel({ mode: "days", start: null, week: setWeek({ 0: 10 }) }), "Monday");
  assert.equal(scheduleLabel({ mode: "days", start: null, week: setWeek({ 0: 1, 1: 1, 2: 1, 3: 1, 4: 1, 5: 1, 6: 1 }) }), "Every day");
  // On but with no minutes is still a day without water.
  assert.equal(scheduleLabel({ mode: "days", start: null, week: setWeek({ 0: 0 }) }), "No days switched on");
  assert.equal(scheduleLabel({ mode: "smart", start: "05:30" }), "When needed, at 5:30 am");
});

// Monday 9 Nov 2026, 7:49 am in Perth. The next run is Wednesday at 6 am.
const monday = Date.parse("2026-11-09T07:49:00+08:00");
const closed = (zone, name, entityId) => ({ zone, entityId, name, state: "closed", open: false });
const zones = [closed(1, "Back grass right", "valve.retic_back_grass_right"), closed(2, "Back grass left", "valve.retic_back_grass_left"), closed(5, "Front grass", "valve.retic_front_grass")];
const ready = (extra = {}) => ({
  configured: true,
  enabled: true,
  available: true,
  dial: "Run",
  rainDetected: false,
  zones,
  schedule: {
    nextRun: "2026-11-11T06:00:00+08:00", mode: "days", level: "normal", start: "06:00", week: setWeek({ 2: 25 }), skipPastMm: 3, skipForecastMm: 5, running: false,
    lastResult: null, rainLast24h: 0, rainNext12h: 0,
    zones: [{ entityId: "valve.retic_back_grass_right", minutes: 15 }, { entityId: "valve.retic_back_grass_left", minutes: 15 }, { entityId: "valve.retic_front_grass", minutes: 10 }],
  },
  ...extra,
});

test("says when it next waters, and that no rain is due", () => {
  assert.deepEqual(reticOutlook(ready(), { before: 0, after: 0.2 }, monday), { headline: "Next watering Wednesday, 6 am", detail: "No rain due", tone: "water" });
});

test("mentions light rain that won't stop it", () => {
  assert.equal(reticOutlook(ready(), { before: 2.1, after: 0.4 }, monday).detail, "2.5 mm of rain due, not enough to skip");
});

test("can't promise anything beyond the forecast", () => {
  assert.equal(reticOutlook(ready(), null, monday).detail, "Too far ahead to forecast rain");
});

test("predicts a skip from rain before or after the run, using the schedule's limits", () => {
  assert.deepEqual(reticOutlook(ready(), { before: 7.2, after: 0 }, monday), { headline: "Wednesday's watering will skip", detail: "7.2 mm of rain by then", tone: "skip" });
  assert.equal(predictedSkip(ready(), { before: 0, after: 5 }), "5.0 mm of rain forecast that morning");
  assert.equal(predictedSkip(ready(), { before: 2.9, after: 4.9 }), null);
  const evening = ready({ schedule: { ...ready().schedule, nextRun: "2026-11-11T20:00:00+08:00" } });
  assert.equal(predictedSkip(evening, { before: 0, after: 5 }), "5.0 mm of rain forecast that night");
});

test("calls a run morning or evening by its start time", () => {
  assert.equal(getDayPart("06:00"), "morning");
  assert.equal(getDayPart("08:00"), "morning");
  assert.equal(getDayPart("20:00"), "evening");
  assert.equal(getDayPart(null), "morning");
});

test("a wet rain sensor only skips if it's still wet at the start time", () => {
  assert.equal(predictedSkip(ready({ rainDetected: true }), { before: 0, after: 0 }), null);
  assert.deepEqual(reticOutlook(ready({ rainDetected: true }), { before: 0, after: 0 }, monday), { headline: "Next watering Wednesday, 6 am", detail: "Unless the rain sensor's still wet then", tone: "water" });
});

test("predicts a skip when Home Assistant has no rain data, as it fails closed", () => {
  const status = ready();
  status.schedule.rainLast24h = null;
  assert.equal(reticOutlook(status, { before: 0, after: 0 }, monday).detail, "Home Assistant has no rain data");
});

test("won't promise watering while a zone can't be read", () => {
  const status = ready({ zones: [...zones.slice(0, 2), { ...zones[2], state: null }] });
  assert.deepEqual(reticOutlook(status, { before: 0, after: 0 }, monday), { headline: "Won't water", detail: "Home Assistant can't read every zone", tone: "warn" });
});

test("tells a missing forecast apart from a run beyond it", () => {
  assert.equal(reticOutlook(ready(), null, monday, false).detail, "No rain forecast right now");
  assert.equal(reticOutlook(ready(), null, monday, true).detail, "Too far ahead to forecast rain");
});

test("a run Home Assistant has just skipped isn't still shown as due", () => {
  const justAfter = Date.parse("2026-11-11T06:02:00+08:00");
  const status = ready({ history: [{ at: "2026-11-11T06:00:01+08:00", result: "skipped", reason: "4.1 mm of rain in the last 24 hours", minutes: null, rainBefore: 4.1, rainAfter: 0 }] });
  assert.deepEqual(reticOutlook(status, { before: 0, after: 0 }, justAfter), { headline: "Today's watering skipped", detail: "4.1 mm of rain in the last 24 hours", tone: "skip" });
  const stopped = ready({ history: [{ at: "2026-11-11T06:00:01+08:00", result: "stopped", reason: null, minutes: 1, rainBefore: 0, rainAfter: 0 }] });
  assert.equal(reticOutlook(stopped, { before: 0, after: 0 }, justAfter).headline, "Today's watering stopped early");
});

test("calls tomorrow's run tomorrow", () => {
  const tuesday = Date.parse("2026-11-10T20:00:00+08:00");
  assert.equal(reticOutlook(ready(), { before: 0, after: 0 }, tuesday).headline, "Next watering tomorrow, 6 am");
  assert.equal(reticOutlook(ready(), { before: 9, after: 0 }, tuesday).headline, "Tomorrow's watering will skip");
});

test("says when a scheduled run will finish", () => {
  const status = ready({
    zones: [closed(1, "Back grass right", "valve.retic_back_grass_right"), { ...closed(2, "Back grass left", "valve.retic_back_grass_left"), state: "open", open: true }, closed(5, "Front grass", "valve.retic_front_grass")],
    run: { entityId: "valve.retic_back_grass_left", endsAt: "2026-11-11T06:30:00+08:00" },
  });
  status.schedule.running = true;
  const outlook = reticOutlook(status, null, Date.parse("2026-11-11T06:22:00+08:00"));
  // 8 minutes left here, then 10 for the front grass.
  assert.deepEqual(outlook, { headline: "Watering now, done about 6:40 am", detail: "Zone 2 of 3, back grass left", tone: "watering" });
});

test("a zone run by hand points at the next scheduled run", () => {
  const status = ready({ zones: [{ ...closed(5, "Front grass", "valve.retic_front_grass"), state: "open", open: true }], controllerMinutesLeft: 4 });
  assert.deepEqual(reticOutlook(status, null, monday), { headline: "Watering front grass", detail: "Next on the schedule Wednesday, 6 am", tone: "watering" });
});

test("the switch, the controller and the dial come before the forecast", () => {
  assert.equal(reticOutlook(ready({ enabled: false }), null, monday).headline, "Retic is off");
  assert.equal(reticOutlook(ready({ enabled: null }), null, monday).headline, "Retic switch unknown");
  assert.equal(reticOutlook(ready({ available: false }), null, monday).headline, "Controller offline");
  assert.deepEqual(reticOutlook(ready({ dial: "Off" }), null, monday), { headline: "Won't water", detail: "The controller's dial is on Off. Turn it to RUN.", tone: "warn" });
  const offSeason = ready();
  offSeason.schedule.nextRun = null;
  assert.equal(reticOutlook(offSeason, null, monday).headline, "No watering scheduled");
});

test("marks each scheduled run on its local date, plus the next one", () => {
  const status = ready({
    history: [
      // 6 am in Perth is still the day before in UTC.
      { at: "2026-11-01T06:00:00+08:00", result: "stopped", reason: null, minutes: 32, rainBefore: null, rainAfter: null },
      { at: "2026-11-04T06:02:35+08:00", result: "skipped", reason: "4.1 mm", minutes: null, rainBefore: 4.1, rainAfter: 0 },
      { at: "2026-11-08T06:00:00+08:00", result: "watering", reason: null, minutes: null, rainBefore: 0, rainAfter: 0 },
    ],
  });
  assert.deepEqual([...runMarks(status, false)], [
    ["2026-11-01", "stopped"],
    ["2026-11-04", "skipped"],
    // Left as watering by a restart, so it ended early.
    ["2026-11-08", "stopped"],
    ["2026-11-11", "next"],
  ]);
  assert.equal(runMarks(status, true).get("2026-11-11"), "next-skip");
  // While Wednesday's run waters, only it is running. Sunday's stays stopped.
  const wednesday = { ...status, history: [...status.history, { at: "2026-11-11T06:00:00+08:00", result: "watering", reason: null, minutes: null, rainBefore: 0, rainAfter: 0 }] };
  wednesday.schedule = { ...status.schedule, running: true };
  const marks = runMarks(wednesday, false);
  assert.equal(marks.get("2026-11-08"), "stopped");
  assert.equal(marks.get("2026-11-11"), "running");
  assert.equal(runMarks(ready({ enabled: false }), false).size, 0);
});

test("adds up rain by local day and around a 6 am run like Home Assistant", () => {
  const time = [];
  const precipitation = [];
  for (let day = 9; day <= 11; day++) {
    for (let hour = 0; hour < 24; hour++) {
      time.push(`2026-11-${String(day).padStart(2, "0")}T${String(hour).padStart(2, "0")}:00`);
      // 1 mm an hour from 10 pm Tuesday to 3 am Wednesday, then 0.5 mm at 9 am.
      precipitation.push((day === 10 && hour >= 22) || (day === 11 && hour <= 3) ? 1 : day === 11 && hour === 9 ? 0.5 : 0);
    }
  }
  const hourly = { time, precipitation };
  assert.deepEqual(dailyRain(hourly, monday).map(({ date, mm, forecast }) => [date, mm, forecast]), [
    ["2026-11-09", 0, true], ["2026-11-10", 2, true], ["2026-11-11", 4.5, true],
  ]);
  assert.deepEqual(rainAroundRun(hourly, "2026-11-11T06:00:00+08:00"), { before: 6, after: 0.5 });
  // Monday 6 am has no 24 hours before it in this series.
  assert.equal(rainAroundRun(hourly, "2026-11-09T06:00:00+08:00"), null);
});

test("says when a queue of zones run by hand will finish", () => {
  const status = ready({
    zones: [{ ...closed(1, "Back grass right", "valve.retic_back_grass_right"), state: "open", open: true }, closed(2, "Back grass left", "valve.retic_back_grass_left"), closed(5, "Front grass", "valve.retic_front_grass")],
    run: { entityId: "valve.retic_back_grass_right", endsAt: "2026-11-09T08:00:00+08:00" },
    queue: [{ entityId: "valve.retic_back_grass_right", minutes: 15 }, { entityId: "valve.retic_front_grass", minutes: 5 }, { entityId: "valve.retic_back_grass_left", minutes: 10 }],
    queueRunning: true,
  });
  // 11 minutes left here, then 5 and 10.
  assert.deepEqual(reticOutlook(status, null, monday), { headline: "Watering now, done about 8:15 am", detail: "Back grass right, then 2 more", tone: "watering" });
  status.queue = status.queue.slice(0, 1);
  assert.deepEqual(reticOutlook(status, null, monday), { headline: "Watering now, done about 8 am", detail: "Back grass right", tone: "watering" });
});

const A = "valve.retic_back_grass_right";
const B = "valve.retic_front_grass";
const C = "valve.retic_back_flower_beds";
const queued = [{ entityId: A, minutes: 15 }, { entityId: B, minutes: 5 }];

test("queues zones in the order they're tapped", () => {
  let queue = editQueue([], { action: "add", entityId: A, minutes: 15 }, false);
  queue = editQueue(queue, { action: "add", entityId: B, minutes: 5 }, true);
  queue = editQueue(queue, { action: "add", entityId: C, minutes: 10 }, true);
  assert.deepEqual(queue.map(({ entityId }) => entityId), [A, B, C]);
});

test("a waiting zone's minutes change in place, the watering one's don't", () => {
  assert.deepEqual(editQueue(queued, { action: "add", entityId: B, minutes: 15 }, true), [{ entityId: A, minutes: 15 }, { entityId: B, minutes: 15 }]);
  assert.deepEqual(editQueue(queued, { action: "add", entityId: A, minutes: 5 }, true), queued);
  // Before the runner starts, the first zone is still just waiting.
  assert.deepEqual(editQueue(queued, { action: "add", entityId: A, minutes: 5 }, false)[0], { entityId: A, minutes: 5 });
});

test("removing or clearing leaves the zone watering now", () => {
  assert.deepEqual(editQueue(queued, { action: "remove", entityId: B }, true), [queued[0]]);
  assert.deepEqual(editQueue(queued, { action: "remove", entityId: A }, true), queued);
  assert.deepEqual(editQueue(queued, { action: "clear" }, true), [queued[0]]);
  assert.deepEqual(editQueue(queued, { action: "clear" }, false), []);
  assert.deepEqual(editQueue(queued, { action: "stop" }, true), []);
});

test("tapping a queued zone's minutes again takes it out", () => {
  assert.deepEqual(tapEdit(queued, B, 5), { action: "remove", entityId: B });
  assert.deepEqual(tapEdit(queued, B, 10), { action: "add", entityId: B, minutes: 10 });
  assert.deepEqual(tapEdit(queued, C, 10), { action: "add", entityId: C, minutes: 10 });
});

test("labels a start time and when a run that long finishes", () => {
  assert.equal(startLabel("05:45"), "5:45 am");
  assert.equal(startLabel("06:00", 65), "7:05 am");
  assert.equal(startLabel("11:30", 45), "12:15 pm");
  assert.equal(startLabel("23:30", 45), "12:15 am");
  assert.equal(startLabel(null), null);
});

test("turns the running schedule into a draft and spots changes to it", () => {
  const draft = scheduleDraft(ready().schedule);
  assert.deepEqual(draft, {
    start: "06:00",
    mode: "days",
    level: "normal",
    zones: [{ entityId: "valve.retic_back_grass_right", minutes: 15 }, { entityId: "valve.retic_back_grass_left", minutes: 15 }, { entityId: "valve.retic_front_grass", minutes: 10 }],
    week: setWeek({ 2: 25 }),
  });
  assert.equal(totalMinutes(draft.zones), 40);
  assert.ok(sameSchedule(draft, structuredClone(draft)));
  assert.ok(!sameSchedule(draft, { ...draft, start: "05:45" }));
  assert.ok(!sameSchedule(draft, { ...draft, week: setWeek({ 3: 25 }) }));
  assert.ok(!sameSchedule(draft, { ...draft, mode: "smart" }));
  assert.ok(!sameSchedule(draft, { ...draft, level: "greener" }));
  assert.ok(!sameSchedule(draft, { ...draft, zones: [...draft.zones].reverse() }));
  assert.ok(!sameSchedule(draft, { ...draft, zones: draft.zones.slice(1) }));
  // The schedule's zones are picked the same way as the queue's: in the order they're tapped.
  const picked = editQueue(editQueue([], tapEdit([], "valve.retic_front_grass", 5), false), { action: "add", entityId: "valve.retic_back_grass_left", minutes: 15 }, false);
  assert.deepEqual(picked.map(({ entityId }) => entityId), ["valve.retic_front_grass", "valve.retic_back_grass_left"]);
});

test("Set days with nothing switched on says so, rather than blaming winter", () => {
  const off = (week, nextRun = null) => reticOutlook(ready({ schedule: { ...ready().schedule, nextRun, week } }), null, monday).detail;
  assert.equal(off(setWeek({})), "No days are switched on");
  assert.equal(off(setWeek({ 2: 25 })), "The schedule is off June to August");
});

test("describes, changes, switches and compares a day of the week", () => {
  const [off, on] = setWeek({ 1: 40 });
  assert.equal(describeSetDay(on), "8:00 pm · 1 part · 40 min");
  assert.equal(describeSetDay(off), "No watering");
  const longer = setDayMinutes(setDayMinutes(on, "valve.retic_back_grass_right", 45), "valve.retic_front_grass", 99);
  assert.equal(describeSetDay(longer), "8:00 pm · 2 parts · 1 h 30 min");
  // Taking away the last minutes switches the day off, and adding some switches it on.
  assert.equal(setDayMinutes(on, "valve.retic_front_grass", 0).on, false);
  assert.equal(setDayMinutes(off, "valve.retic_front_grass", 5).on, true);
  // Off keeps the minutes. A day that never had any starts with 15 each.
  assert.equal(totalMinutes(switchDay(on, false).zones), 40);
  assert.deepEqual(switchDay(switchDay(on, false), true), on);
  assert.equal(totalMinutes(switchDay(off, true).zones), 30);
  assert.ok(sameSetDay(on, { ...on, zones: [...on.zones].reverse() }));
  assert.ok(!sameSetDay(on, { ...on, start: "06:00" }));
  assert.ok(!sameSetDay(on, off));
});

test("steps through the start times offered", () => {
  const times = ["07:45", "08:00", "18:00", "18:15"];
  assert.equal(stepStartTime(times, "08:00", 1), "18:00");
  assert.equal(stepStartTime(times, "18:00", -1), "08:00");
  assert.equal(stepStartTime(times, "18:15", 1), "18:15");
  assert.equal(stepStartTime(times, "17:00", 1), "18:00");
});

const RIGHT = "valve.retic_back_grass_right";
const LEFT = "valve.retic_back_grass_left";
const FRONT = "valve.retic_front_grass";
const clock = (ms) => new Date(ms).toISOString();
/** A scheduled run with this zone open for `left` more minutes. */
const scheduledRun = (steps, index, { left = null, skipped = [] } = {}) => ready({
  run: left == null ? null : { entityId: steps[index][0], endsAt: clock(monday + left * 60_000) },
  schedule: { ...ready().schedule, running: true, progress: { run: "a", index, skipped, steps: steps.map(([entityId, minutes]) => ({ entityId, minutes })) } },
});
const brief = ({ rows }) => rows.map(({ entityId, state, minutesLeft, turn }) => [entityId, state, minutesLeft, turn && `${turn.number}/${turn.of}`]);

test("lists a Set days run with each part once, however many goes the controller needs", () => {
  const steps = [[RIGHT, 15], [RIGHT, 15], [LEFT, 10], [FRONT, 13], [FRONT, 12]];
  const list = listRunRows(scheduledRun(steps, 0, { left: 5 }), monday);
  // 5 minutes, 28 seconds to open it again, then 15.
  assert.deepEqual(brief(list), [[RIGHT, "now", 21, null], [LEFT, "next", null, null], [FRONT, "next", null, null]]);
  assert.equal(list.rows[1].startsAt, monday + (20 * 60 + 28 + 8) * 1000);
  assert.equal(list.endsAt, monday + ((20 + 10 + 25) * 60 + 28 * 2 + 8 * 2) * 1000);
  // Between its two goes the valve is shut, and it's still the one on now.
  assert.deepEqual(brief(listRunRows(scheduledRun(steps, 1), monday))[0], [RIGHT, "now", 15, null]);
  assert.deepEqual(brief(listRunRows(scheduledRun(steps, 4, { left: 2 }), monday)), [[RIGHT, "done", null, null], [LEFT, "done", null, null], [FRONT, "now", 2, null]]);
  assert.equal(reticOutlook(scheduledRun(steps, 4, { left: 2 }), null, monday).tone, "watering");
});

test("lists Auto's turns, and a skipped part misses the rest of its turns", () => {
  const steps = [[RIGHT, 15], [FRONT, 10], [RIGHT, 15], [FRONT, 10]];
  assert.deepEqual(brief(listRunRows(scheduledRun(steps, 1, { left: 4 }), monday)), [
    [RIGHT, "done", null, "1/2"], [FRONT, "now", 4, "1/2"], [RIGHT, "next", null, "2/2"], [FRONT, "next", null, "2/2"],
  ]);
  const skipping = listRunRows(scheduledRun(steps, 1, { left: 4, skipped: [FRONT] }), monday);
  assert.deepEqual(brief(skipping), [[RIGHT, "done", null, "1/2"], [FRONT, "now", 0, "1/2"], [RIGHT, "next", null, "2/2"], [FRONT, "skipped", null, "2/2"]]);
  assert.equal(skipping.endsAt, monday + (15 * 60 + 8) * 1000);
  assert.deepEqual(brief(listRunRows(scheduledRun(steps, 2, { left: 4, skipped: [FRONT] }), monday))[1], [FRONT, "skipped", null, "1/2"]);
});

test("there's no list without a run under way", () => {
  const status = scheduledRun([[RIGHT, 15]], 0);
  assert.equal(listRunRows({ ...status, schedule: { ...status.schedule, running: false } }, monday), null);
  assert.equal(listRunRows({ ...status, schedule: { ...status.schedule, progress: null } }, monday), null);
});

test("joins scheduled goes of the same zone that follow straight on", () => {
  const run = (entityId, start, end, kind = "scheduled") => ({ entityId, startAt: `2026-12-05T20:${start}+08:00`, endAt: `2026-12-05T20:${end}+08:00`, minutes: 10, mm: 5, kind });
  const joined = joinBackToBackRuns([run(RIGHT, "00:00", "10:00"), run(RIGHT, "10:28", "20:28"), run(FRONT, "20:36", "30:36"), run(RIGHT, "30:44", "40:44"), run(RIGHT, "41:00", "51:00", "manual")]);
  assert.deepEqual(joined.map(({ entityId, minutes, mm }) => [entityId, minutes, mm]), [[RIGHT, 20, 10], [FRONT, 10, 5], [RIGHT, 10, 5], [RIGHT, 10, 5]]);
  assert.deepEqual([joined[0].startAt, joined[0].endAt], ["2026-12-05T20:00:00+08:00", "2026-12-05T20:20:28+08:00"]);
});

test("Auto says when it expects to water, or that nothing's needed this week", () => {
  const smart = (nextRun) => ready({ schedule: { ...ready().schedule, mode: "smart", nextRun } });
  assert.deepEqual(reticOutlook(smart("2026-11-11T06:00:00+08:00"), { before: 9, after: 9 }, monday), {
    headline: "Next watering Wednesday, 6 am", detail: "When Auto expects the garden to need it", tone: "water",
  });
  assert.equal(reticOutlook(smart(null), null, monday).headline, "No watering needed this week");
  assert.equal(predictedSkip(smart("2026-11-11T06:00:00+08:00"), { before: 9, after: 9 }), null);
});

test("builds a 7-day watering history plus 3-day forecast with per-zone segments and depth", () => {
  const today = Date.parse("2026-12-05T10:00:00+08:00");
  const status = ready({
    zones: [
      closed(1, "Back grass right", "valve.retic_back_grass_right"),
      closed(2, "Back grass left", "valve.retic_back_grass_left"),
      closed(3, "Back flower beds", "valve.retic_back_flower_beds"),
      closed(4, "Front garden beds", "valve.retic_front_garden_beds"),
      closed(5, "Front grass", "valve.retic_front_grass"),
    ],
    schedule: { ...ready().schedule, mode: "smart", nextRun: "2026-12-06T06:00:00+08:00" },
  });
  const runs = [
    { entityId: "valve.retic_back_grass_right", startAt: "2026-12-05T06:00:03+08:00", endAt: "2026-12-05T06:09:04+08:00", minutes: 9.0, mm: 5.4, kind: "scheduled" },
    { entityId: "valve.retic_front_grass", startAt: "2026-12-05T06:35:03+08:00", endAt: "2026-12-05T06:43:04+08:00", minutes: 8.0, mm: 5.6, kind: "scheduled" },
    { entityId: "valve.retic_front_grass", startAt: "2026-12-05T09:30:00+08:00", endAt: "2026-12-05T09:35:00+08:00", minutes: 5.0, mm: 3.5, kind: "manual" },
  ];
  const rain = { time: ["2026-12-04T08:00", "2026-12-07T08:00"], precipitation: [3.2, 5.4] };
  const days = buildReticChartDays({ retic: status, rainDays: dailyRain(rain, today), runs, willSkip: false, now: today });

  assert.equal(days.length, 10);
  assert.equal(days[0].date, "2026-11-29");
  assert.equal(days[6].date, "2026-12-05");
  assert.equal(days[6].isToday, true);
  assert.equal(days[6].shortLabel, "Today");
  assert.equal(days[6].totalMinutes, 22);
  // (5.4 + 5.6 + 3.5) / 5 zones = 2.9 mm average across the 5 zones.
  assert.equal(days[6].avgMm, 2.9);
  assert.deepEqual(days[6].segments, [
    { entityId: "valve.retic_back_grass_right", minutes: 9 },
    { entityId: "valve.retic_front_grass", minutes: 13 },
  ]);
  assert.equal(days[5].rainMm, 3.2);
  assert.equal(days[7].mark, "next");
  assert.equal(days[7].isForecast, true);
  assert.equal(days[8].rainMm, 5.4);
});

test("scales chart max minutes up in 30-min steps when a day exceeds 60 min", () => {
  assert.equal(computeChartMaxMinutes([{ totalMinutes: 0 }, { totalMinutes: 43 }]), 60);
  assert.equal(computeChartMaxMinutes([{ totalMinutes: 60 }]), 60);
  assert.equal(computeChartMaxMinutes([{ totalMinutes: 62 }]), 90);
  assert.equal(computeChartMaxMinutes([{ totalMinutes: 95 }]), 120);
});

test("formats run times, durations and zone colours cleanly", () => {
  assert.equal(formatRunTime("2026-12-05T06:00:03+08:00"), "6:00 am");
  assert.equal(formatRunTime("2026-12-05T14:05:00+08:00"), "2:05 pm");
  assert.equal(formatRunMinutes(0.4), "<1 min");
  assert.equal(formatRunMinutes(8.6), "9 min");
  assert.equal(formatBarMinutes(0.3), "<1m");
  assert.equal(formatBarMinutes(43.2), "43m");
  assert.equal(getZoneColor("valve.retic_front_grass"), "#58a6d8");
  assert.equal(getZoneColor("valve.unknown"), "#2f7fb8");
});

test("splits a run crossing Perth midnight across both days with prorated minutes and depth", () => {
  const overnight = {
    entityId: "valve.retic_front_grass",
    startAt: "2026-12-04T23:55:00+08:00",
    endAt: "2026-12-05T00:05:00+08:00",
    minutes: 10.0,
    mm: 7.0,
    kind: "manual",
    open: true,
  };
  const slices = splitRunByPerthDay(overnight);
  assert.deepEqual(slices, [
    {
      date: "2026-12-04",
      run: {
        entityId: "valve.retic_front_grass",
        startAt: "2026-12-04T23:55:00+08:00",
        endAt: "2026-12-05T00:00:00+08:00",
        minutes: 5.0,
        mm: 3.5,
        kind: "manual",
        open: false,
      },
    },
    {
      date: "2026-12-05",
      run: {
        entityId: "valve.retic_front_grass",
        startAt: "2026-12-05T00:00:00+08:00",
        endAt: "2026-12-05T00:05:00+08:00",
        minutes: 5.0,
        mm: 3.5,
        kind: "manual",
        open: true,
      },
    },
  ]);

  const days = buildReticChartDays({
    retic: ready({ zones: [closed(5, "Front grass", "valve.retic_front_grass")] }),
    rainDays: [],
    runs: [overnight],
    willSkip: false,
    now: Date.parse("2026-12-05T09:00:00+08:00"),
  });
  assert.equal(days[5].date, "2026-12-04");
  assert.equal(days[5].totalMinutes, 5);
  assert.equal(days[5].avgMm, 3.5);
  assert.equal(days[6].date, "2026-12-05");
  assert.equal(days[6].totalMinutes, 5);
  assert.equal(days[6].avgMm, 3.5);
});

test("groups WMO weather codes into the chart's icons", () => {
  assert.equal(weatherKind(0), "sun");
  assert.equal(weatherKind(2), "partly");
  assert.equal(weatherKind(3), "cloud");
  assert.equal(weatherKind(45), "fog");
  assert.equal(weatherKind(53), "drizzle");
  assert.equal(weatherKind(63), "rain");
  assert.equal(weatherKind(81), "rain");
  assert.equal(weatherKind(95), "storm");
  assert.equal(weatherKind(null), null);
});

const planZones = ["valve.retic_back_grass_right", "valve.retic_back_grass_left", "valve.retic_front_grass"];
const planStatus = (plan) => ({
  configured: true,
  zones: planZones.map((entityId, index) => ({ zone: index + 1, entityId, name: `Zone ${index + 1}`, state: "closed", open: false })),
  schedule: { zones: [{ entityId: planZones[0], minutes: 15 }, { entityId: planZones[1], minutes: 10 }] },
  plan,
});

test("the plan sheet starts from the planned minutes, with every zone listed", () => {
  const day = { date: "2026-12-23", at: "", zones: [{ entityId: planZones[0], minutes: 15 }], totalMinutes: 15, reason: null };
  assert.deepEqual(planDraft(planStatus([day]), day, false), [
    { entityId: planZones[0], minutes: 15 },
    { entityId: planZones[1], minutes: 0 },
    { entityId: planZones[2], minutes: 0 },
  ]);
  assert.equal(planDraftChanged(planDraft(planStatus([day]), day, false), day), false);
});

test("watering an empty morning starts from each zone's schedule maximum", () => {
  const day = { date: "2026-12-24", at: "", zones: [], totalMinutes: 0, reason: "a morning off" };
  assert.deepEqual(planDraft(planStatus([day]), day, true).map(({ minutes }) => minutes), [15, 10, 15]);
});

test("a skipped morning differs from any minutes, and back from a skip to nothing doesn't", () => {
  const day = { date: "2026-12-23", at: "", zones: [], totalMinutes: 0, reason: null, override: "skip", autoZones: [{ entityId: planZones[0], minutes: 12 }] };
  const draft = planDraft(planStatus([day]), day, true);
  assert.deepEqual(draft.map(({ minutes }) => minutes), [12, 0, 0]);
  assert.equal(planDraftChanged(draft, day), true);
  assert.equal(planDraftChanged(planDraft(planStatus([day]), day, false), day), false);
});

test("says why a morning waters from its weather and the driest zone", () => {
  const status = { ...planStatus([]), weather: [{ date: "2026-12-23", maxC: 29.8, rainMm: 0, et0Mm: 7.48, code: 0 }], dryness: [{ entityId: planZones[0], shortMm: 5, minutes: 9, triggerMm: 5 }] };
  assert.equal(planWhy(status, "2026-12-23"), "30°, no rain due, about 7 mm drying. Zone 1 is 5 mm dry now (Auto waters at 5 mm).");
});

test("pages back a week at a time from the current page's first day", () => {
  assert.equal(weekPageEnd("2026-12-21", 1), "2026-12-14");
  assert.equal(weekPageEnd("2026-12-21", 2), "2026-12-07");
  assert.equal(weekRangeLabel("2026-12-08", "2026-12-14"), "Tue 8 – Mon 14 Dec");
  assert.equal(weekRangeLabel("2026-11-28", "2026-12-04"), "Sat 28 Nov – Fri 4 Dec");
});

test("an older week shows seven past days, with planned bars only on coming days", () => {
  const today = Date.parse("2026-12-21T09:00:00+08:00");
  const plan = [{ date: "2026-12-23", at: "2026-12-23T06:00:00+08:00", zones: [{ entityId: planZones[0], minutes: 15 }], totalMinutes: 15, reason: null }];
  const current = buildReticChartDays({ retic: planStatus(plan), rainDays: [], runs: [], willSkip: false, now: today });
  assert.equal(current.length, 10);
  assert.deepEqual(current.find((day) => day.date === "2026-12-23").plannedSegments, [{ entityId: planZones[0], minutes: 15 }]);
  const older = buildReticChartDays({ retic: planStatus(plan), rainDays: [], runs: [], willSkip: false, now: today, endDate: "2026-12-14" });
  assert.deepEqual(older.map(({ date }) => date), ["2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13", "2026-12-14"]);
  assert.ok(older.every((day) => !day.isToday && !day.isForecast && day.planned == null));
});

test("a scheduled run's finish comes from its planned time, even with no zone open", () => {
  const run = { at: "2026-11-11T20:00:00+08:00", result: "watering", reason: null, minutes: null, plannedMinutes: 153, rainBefore: 0, rainAfter: 0 };
  const status = ready({ history: [run] });
  status.schedule = { ...status.schedule, running: true };
  assert.deepEqual(reticOutlook(status, null, Date.parse("2026-11-11T20:30:00+08:00")), { headline: "Watering now, done about 10:33 pm", detail: "Between zones", tone: "watering" });
});
