import assert from "node:assert/strict";
import test from "node:test";
import { countOpens, MAX_USAGE_ENTRIES, pickAutoApps, recordOpen, SWAP_MARGIN, USAGE_WINDOW_MS } from "../src/lib/dockApps.ts";

const candidates = ["todos", "calendar", "weather", "home", "vacuum", "retic", "solar", "car"];
const defaults = ["todos", "calendar", "weather", "home"];
const now = Date.parse("2026-12-18T12:00:00Z");
const opens = (app, times, at = now - 60_000) => Array.from({ length: times }, () => ({ app, at }));
const pick = (usage, current = defaults) => pickAutoApps({ candidates, current, usage, now, slots: 4 });

test("a new screen keeps the default dock", () => {
  assert.deepEqual(pick([]), defaults);
});

test("an app takes a slot only once it clearly beats the weakest one", () => {
  const base = [...opens("todos", 5), ...opens("calendar", 5), ...opens("weather", 5), ...opens("home", 1)];
  assert.deepEqual(pick([...base, ...opens("vacuum", 1 + SWAP_MARGIN - 1)]), defaults);
  assert.deepEqual(pick([...base, ...opens("vacuum", 1 + SWAP_MARGIN)]), ["todos", "calendar", "weather", "vacuum"]);
});

test("auto slots keep the canonical order, not their rank", () => {
  const usage = [...opens("retic", 9), ...opens("vacuum", 8), ...opens("todos", 1)];
  assert.deepEqual(pick(usage), ["todos", "calendar", "vacuum", "retic"]);
});

test("an app that just dropped out doesn't flip straight back", () => {
  const usage = [...opens("todos", 3), ...opens("calendar", 3), ...opens("weather", 3), ...opens("vacuum", 3), ...opens("home", 4)];
  const current = ["todos", "calendar", "weather", "vacuum"];
  assert.deepEqual(pick(usage, current), current);
});

test("opens older than the window stop counting", () => {
  const old = opens("vacuum", 20, now - USAGE_WINDOW_MS - 1);
  assert.deepEqual(pick(old), defaults);
  assert.equal(countOpens(old, now).get("vacuum"), undefined);
});

test("unknown or duplicate stored apps are refilled from the most used", () => {
  const refilled = pick(opens("car", 3), ["todos", "gone", "todos", "admin"]);
  assert.deepEqual(refilled, ["todos", "calendar", "weather", "car"]);
});

test("recordOpen drops aged entries and caps the log", () => {
  const usage = [{ app: "car", at: now - USAGE_WINDOW_MS - 1 }, { app: "car", at: now - 1 }];
  assert.deepEqual(recordOpen(usage, "retic", now), [{ app: "car", at: now - 1 }, { app: "retic", at: now }]);
  const full = opens("solar", MAX_USAGE_ENTRIES + 10);
  const capped = recordOpen(full, "retic", now);
  assert.equal(capped.length, MAX_USAGE_ENTRIES);
  assert.deepEqual(capped.at(-1), { app: "retic", at: now });
});
