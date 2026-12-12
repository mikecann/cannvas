import assert from "node:assert/strict";
import test from "node:test";
import { jsonLength, MAX_BACKUP_JSON_LENGTH } from "../src/lib/deviceBackup.ts";
import {
  appendStrokePoint,
  boundBoardStrokes,
  MAX_BOARD_POINTS,
  MAX_BOARD_STROKES,
} from "../src/lib/strokes.ts";

function makeStroke(id, count, step = 0.001) {
  return {
    id,
    kind: "stroke",
    color: "#20252b",
    width: 5,
    points: Array.from({ length: count }, (_, index) => ({
      x: (index * step) % 1,
      y: Math.min(1, Math.floor(index * step) * 0.05 + 0.1),
    })),
  };
}

test("appendStrokePoint drops sub-pixel moves and thins a marathon stroke in place", () => {
  const stroke = { id: "live", kind: "stroke", color: "#000", width: 5, points: [{ x: 0.1, y: 0.1 }] };

  assert.equal(appendStrokePoint(stroke, { x: 0.1001, y: 0.1001 }, 10), "ignored");
  assert.equal(stroke.points.length, 1);

  for (let index = 1; index < 10; index += 1) {
    assert.equal(appendStrokePoint(stroke, { x: 0.1 + index * 0.01, y: 0.1 }, 10), "appended");
  }
  assert.equal(stroke.points.length, 10);

  // Pushing past maxPoints compacts in place and keeps both endpoints.
  assert.equal(appendStrokePoint(stroke, { x: 0.25, y: 0.1 }, 10), "compacted");
  assert.ok(stroke.points.length <= 6);
  assert.deepEqual(stroke.points[0], { x: 0.1, y: 0.1 });
  assert.deepEqual(stroke.points.at(-1), { x: 0.25, y: 0.1 });
});

test("boundBoardStrokes returns the same array when already within budget", () => {
  const strokes = [makeStroke("a", 50), makeStroke("b", 50)];
  assert.equal(boundBoardStrokes(strokes), strokes);
});

test("boundBoardStrokes simplifies older strokes first before dropping oldest strokes", () => {
  const old = makeStroke("old", 400, 0.0006);
  const recent = makeStroke("recent", 80, 0.0006);
  const bounded = boundBoardStrokes([old, recent], 250, 100);

  assert.equal(bounded.length, 2);
  assert.equal(bounded[0].id, "old");
  assert.ok(bounded[0].points.length < old.points.length);
  // The newest stroke stays untouched while simplifying older ones is enough.
  assert.deepEqual(bounded[1], makeStroke("recent", 80, 0.0006));
});

test("boundBoardStrokes drops oldest strokes when simplification alone cannot fit the point cap", () => {
  const strokes = Array.from({ length: 20 }, (_, index) => makeStroke(`s-${index}`, 40, 0.02));
  const bounded = boundBoardStrokes(strokes, 120, 100);

  const totalPoints = bounded.reduce((sum, stroke) => sum + stroke.points.length, 0);
  assert.ok(totalPoints <= 120);
  assert.deepEqual(bounded.map(({ id }) => id), ["s-17", "s-18", "s-19"]);
});

test("boundBoardStrokes caps a lone oversized legacy stroke below Convex's 8192 array limit", () => {
  // Alternating well-separated points defeat distance simplification.
  const zigZag = {
    id: "legacy-huge",
    kind: "stroke",
    color: "#20252b",
    width: 5,
    points: Array.from({ length: 10_000 }, (_, index) => ({
      x: index % 2 === 0 ? 0.1 : 0.9,
      y: 0.5,
    })),
  };
  const bounded = boundBoardStrokes([zigZag]);
  assert.equal(bounded.length, 1);
  assert.ok(bounded[0].points.length <= 2_000);
  assert.ok(jsonLength(bounded) < MAX_BACKUP_JSON_LENGTH);
});

test("boundBoardStrokes enforces MAX_BOARD_STROKES and keeps worst-case boards well below Convex backup limit", () => {
  const strokes = Array.from({ length: MAX_BOARD_STROKES + 200 }, (_, index) => makeStroke(`s-${index}`, 15, 0.02));
  const bounded = boundBoardStrokes(strokes);

  const totalPoints = bounded.reduce((sum, stroke) => sum + stroke.points.length, 0);
  assert.ok(bounded.length <= MAX_BOARD_STROKES);
  assert.ok(totalPoints <= MAX_BOARD_POINTS);
  assert.ok(
    jsonLength(bounded) < MAX_BACKUP_JSON_LENGTH,
    `Expected bounded board JSON (${jsonLength(bounded)}) to stay under ${MAX_BACKUP_JSON_LENGTH}`,
  );
});
