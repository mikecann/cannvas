import assert from "node:assert/strict";
import test from "node:test";
import { estimateRun, estimateText, solarAt, spareAt, sunCoversUntil, todayText } from "../src/lib/airconPower.ts";

process.env.TZ = "Australia/Perth";
const at = (local) => Date.parse(`${local}+08:00`);
const hour = (local, kw) => ({ at: new Date(at(local)).toISOString(), kw });
// 2pm on a clear December afternoon: what Home Assistant reported on 20 Dec 2026.
const power = {
  configured: true, solarKw: 6, houseKw: 0.5, carKw: 1.5, airconKw: 0, fullKw: 6.5, fanKw: 0.6, price: 0.33,
  forecast: [hour("2026-12-20T13:00", 8), hour("2026-12-20T14:00", 5.4), hour("2026-12-20T15:00", 4.2), hour("2026-12-20T16:00", 3.1),
    hour("2026-12-20T17:00", 2), hour("2026-12-20T18:00", 1.1), hour("2026-12-20T19:00", 0.1), hour("2026-12-20T19:27", 0)],
};
const now = at("2026-12-20T14:00");

test("the sun starts from now and follows the middle of each forecast hour", () => {
  assert.equal(solarAt(power, now, now), 6);
  assert.equal(solarAt(power, at("2026-12-20T14:30"), now), 5.4);
  assert.ok(Math.abs(solarAt(power, at("2026-12-20T15:00"), now) - 4.8) < 1e-9);
  assert.equal(solarAt(power, at("2026-12-20T21:00"), now), 0);
});

test("spare sun takes off the house and the car, and never goes below zero", () => {
  assert.equal(spareAt(power, now, now), 4);
  assert.equal(spareAt(power, at("2026-12-20T19:00"), now), 0);
});

test("an hour of cooling takes the shortfall from the grid", () => {
  const run = estimateRun(power, 6.5, 1, now);
  assert.equal(run.kwh, 6.5);
  // Spare falls from 4 to ~2.8 kW over the hour, so ~2.5-3.7 kW a time from the grid.
  assert.ok(run.gridKwh > 2.5 && run.gridKwh < 3.5, String(run.gridKwh));
  assert.ok(Math.abs(run.cost - run.gridKwh * 0.33) < 1e-9);
});

test("the fan alone runs on the sun", () => {
  assert.equal(estimateRun(power, 0.6, 2, now).gridKwh, 0);
  assert.deepEqual(estimateText(estimateRun(power, 0.6, 2, now)), { total: "About 1.2 kWh", grid: "All from the sun", fromGrid: false });
});

test("the words for a run", () => {
  assert.deepEqual(estimateText({ kwh: 13, gridKwh: 6.04, cost: 2.0 }), { total: "About 13 kWh", grid: "6.0 from the grid ($2.00)", fromGrid: true });
  assert.deepEqual(estimateText({ kwh: 32.5, gridKwh: 25.2, cost: 8.38 }), { total: "About 33 kWh", grid: "25 from the grid ($8.38)", fromGrid: true });
});

test("when the spare sun stops covering a run", () => {
  assert.equal(sunCoversUntil(power, 6.5, now), now);
  const fan = sunCoversUntil(power, 0.6, now);
  assert.ok(fan > at("2026-12-20T16:30") && fan < at("2026-12-20T17:30"), new Date(fan).toString());
  // Plenty of sun now: it covers cooling until the afternoon falls away.
  const morning = sunCoversUntil({ ...power, solarKw: 8, houseKw: 0.5, carKw: 0 }, 6.5, at("2026-12-20T13:00"));
  assert.ok(morning > at("2026-12-20T13:00") && morning < at("2026-12-20T14:30"), new Date(morning).toString());
});

test("the words for what it used today", () => {
  assert.equal(todayText({ ...power, today: null }), null);
  assert.equal(todayText({ ...power, today: { kwh: 0, gridKwh: 0 } }), "Not used yet");
  assert.equal(todayText({ ...power, today: { kwh: 3.4, gridKwh: 0 } }), "3.4 kWh · all from the sun");
  assert.equal(todayText({ ...power, price: 0.33, today: { kwh: 55.82, gridKwh: 20.84 } }), "56 kWh · 21 from the grid ($6.88)");
});
