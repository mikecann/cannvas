import type { Point, Stroke } from "../data/types";

// Points are stored normalized to 0..1 of the canvas. Four decimals is about
// 0.2px on the 1920px tall display, so rounding is invisible.
const PRECISION = 10_000;
// Pointer events fire far more often than a finger moves a visible distance.
// Points closer than roughly one display pixel add size without adding shape.
export const MIN_POINT_DISTANCE = 0.0005;
// Bounds keep dense multi-finger kids' drawings well below Convex's 900 KB
// per-board document limit and 8,192-element array limit, and prevent
// unbounded renderer memory growth.
export const MAX_STROKE_POINTS = 2_000;
export const MAX_BOARD_POINTS = 15_000;
export const MAX_BOARD_STROKES = 1_500;
const SIMPLIFY_STEPS = [0.002, 0.005, 0.01];

export function roundPoint({ x, y }: Point): Point {
  return { x: Math.round(x * PRECISION) / PRECISION, y: Math.round(y * PRECISION) / PRECISION };
}

function thinPointsToLimit(points: readonly Point[], maxPoints: number): Point[] {
  if (points.length <= maxPoints) return [...points];
  if (maxPoints <= 1) return [points[0]];
  const lastIndex = points.length - 1;
  const thinned: Point[] = [];
  for (let slot = 0; slot < maxPoints - 1; slot += 1) {
    const sourceIndex = Math.round((slot * lastIndex) / (maxPoints - 1));
    thinned.push(points[sourceIndex]);
  }
  thinned.push(points[lastIndex]);
  return thinned;
}

export function compactStroke(
  stroke: Stroke,
  minDistance = MIN_POINT_DISTANCE,
  maxPoints = MAX_STROKE_POINTS,
): Stroke {
  if (stroke.kind === "sticker" || stroke.points.length <= 1) {
    const rounded = stroke.points.map(roundPoint);
    return {
      ...stroke,
      points: rounded.length > maxPoints ? thinPointsToLimit(rounded, maxPoints) : rounded,
    };
  }
  const points: Point[] = [];
  for (const raw of stroke.points) {
    const point = roundPoint(raw);
    const last = points.at(-1);
    if (last && Math.hypot(point.x - last.x, point.y - last.y) < minDistance) continue;
    points.push(point);
  }
  // Always end where the finger lifted, even if that last move was tiny.
  const end = roundPoint(stroke.points.at(-1)!);
  const last = points.at(-1)!;
  if (last.x !== end.x || last.y !== end.y) points.push(end);
  return {
    ...stroke,
    points: points.length > maxPoints ? thinPointsToLimit(points, maxPoints) : points,
  };
}

export function compactStrokes(strokes: Stroke[]): Stroke[] {
  return strokes.map((stroke) => compactStroke(stroke));
}

export type AppendPointResult = "ignored" | "appended" | "compacted";

// Filter near-duplicate pointer moves during live drawing and thin a single
// marathon stroke in place if it exceeds MAX_STROKE_POINTS.
export function appendStrokePoint(
  stroke: Stroke,
  raw: Point,
  maxPoints = MAX_STROKE_POINTS,
): AppendPointResult {
  const point = roundPoint(raw);
  const last = stroke.points.at(-1);
  if (last && Math.hypot(point.x - last.x, point.y - last.y) < MIN_POINT_DISTANCE) {
    return "ignored";
  }
  stroke.points.push(point);
  if (stroke.points.length <= maxPoints) return "appended";

  // Halve point density on overflow so a continuous drag doesn't re-thin on
  // every single subsequent pointermove.
  const target = Math.min(maxPoints, Math.max(1, Math.floor(maxPoints / 2) + 1));
  stroke.points = thinPointsToLimit(stroke.points, target);
  return "compacted";
}

function measureBoard(strokes: readonly Stroke[], maxStrokePoints: number) {
  let totalPoints = 0;
  let hasOversizedStroke = false;
  for (const stroke of strokes) {
    const count = stroke.points.length;
    totalPoints += count;
    if (count > maxStrokePoints) hasOversizedStroke = true;
  }
  return { totalPoints, hasOversizedStroke };
}

// Keep a single day's whiteboard within memory and backup budgets. Fast-path
// returns the input array untouched when already within limits; when over,
// caps any oversized legacy stroke, simplifies older strokes first, and only
// drops the oldest strokes if still over budget.
export function boundBoardStrokes(
  strokes: Stroke[],
  maxPoints = MAX_BOARD_POINTS,
  maxStrokes = MAX_BOARD_STROKES,
  maxStrokePoints = Math.min(MAX_STROKE_POINTS, maxPoints),
): Stroke[] {
  const initial = measureBoard(strokes, maxStrokePoints);
  if (strokes.length <= maxStrokes && initial.totalPoints <= maxPoints && !initial.hasOversizedStroke) {
    return strokes;
  }

  const bounded = (strokes.length > maxStrokes ? strokes.slice(-maxStrokes) : [...strokes]).map((stroke) =>
    stroke.points.length > maxStrokePoints
      ? compactStroke(stroke, MIN_POINT_DISTANCE, maxStrokePoints)
      : stroke,
  );
  let totalPoints = measureBoard(bounded, maxStrokePoints).totalPoints;

  for (const spacing of SIMPLIFY_STEPS) {
    if (totalPoints <= maxPoints) break;
    for (let index = 0; index < bounded.length && totalPoints > maxPoints; index += 1) {
      const candidate = bounded[index];
      if (candidate.kind === "sticker" || candidate.points.length <= 2) continue;
      const simplified = compactStroke(candidate, spacing, maxStrokePoints);
      if (simplified.points.length < candidate.points.length) {
        totalPoints -= candidate.points.length - simplified.points.length;
        bounded[index] = simplified;
      }
    }
  }

  let drop = 0;
  while (totalPoints > maxPoints && bounded.length - drop > 1) {
    totalPoints -= bounded[drop].points.length;
    drop += 1;
  }
  const result = drop > 0 ? bounded.slice(drop) : bounded;
  if (result.length === 1 && result[0].points.length > maxPoints) {
    return [{ ...result[0], points: thinPointsToLimit(result[0].points, maxPoints) }];
  }
  return result;
}
