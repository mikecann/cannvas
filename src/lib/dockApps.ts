// Which apps get the dock's spare slots. A couple of apps are always there;
// the rest of the slots go to whatever the family opens most, so Vacuum or
// Retic don't always sit behind More.
//
// The dock is a family touchscreen, so buttons must not jump around:
// - the auto slots keep a fixed (canonical) order, whatever their rank,
// - an app only takes a slot when it beats the weakest one by a clear margin,
// - App.tsx only re-picks while the wall is idle on Home, never mid-use.

/** How far back opens count. */
export const USAGE_WINDOW_MS = 14 * 86_400_000;
/** An app left within this long was a mis-tap or a peek, so it doesn't count. */
export const MIN_COUNTED_VIEW_MS = 3_000;
/** How many more opens an app needs than the weakest auto slot to replace it. */
export const SWAP_MARGIN = 2;
/**
 * Keeps localStorage small (about 70 KB) however busy the wall gets. Only
 * reached at over 140 opens a day, when the oldest opens drop out early.
 */
export const MAX_USAGE_ENTRIES = 2_000;

export type AppUsage = { app: string; at: number };

/** Count opens per app inside the usage window. */
export function countOpens(usage: readonly AppUsage[], now: number): Map<string, number> {
  const counts = new Map<string, number>();
  for (const { app, at } of usage) {
    if (at > now || now - at > USAGE_WINDOW_MS) continue;
    counts.set(app, (counts.get(app) ?? 0) + 1);
  }
  return counts;
}

/** Record one counted open, dropping entries that have aged out. */
export function recordOpen(usage: readonly AppUsage[], app: string, at: number): AppUsage[] {
  const kept = usage.filter((entry) => entry.at <= at && at - entry.at <= USAGE_WINDOW_MS);
  kept.push({ app, at });
  return kept.slice(-MAX_USAGE_ENTRIES);
}

/**
 * The auto slots, in `candidates` order. Starts from `current` (unknown or
 * ineligible apps are dropped and refilled), then lets the most-opened
 * outsider replace the least-opened slot while it leads by `SWAP_MARGIN`.
 */
export function pickAutoApps({
  candidates,
  current,
  usage,
  now,
  slots,
}: {
  /** Apps allowed in auto slots, in the order the dock shows them. */
  candidates: readonly string[];
  /** What the dock shows now (or the default for a new screen). */
  current: readonly string[];
  usage: readonly AppUsage[];
  now: number;
  slots: number;
}): string[] {
  const counts = countOpens(usage, now);
  const count = (app: string) => counts.get(app) ?? 0;
  const rank = (app: string) => candidates.indexOf(app);
  // Most opened first; ties go to the app earlier in the canonical order.
  const byUse = (a: string, b: string) => count(b) - count(a) || rank(a) - rank(b);

  const chosen = [...new Set(current.filter((app) => candidates.includes(app)))].slice(0, slots);
  for (const app of [...candidates].sort(byUse)) {
    if (chosen.length >= slots) break;
    if (!chosen.includes(app)) chosen.push(app);
  }

  for (;;) {
    const weakest = [...chosen].sort(byUse).at(-1);
    const challenger = candidates.filter((app) => !chosen.includes(app)).sort(byUse)[0];
    if (weakest === undefined || challenger === undefined) break;
    if (count(challenger) < count(weakest) + SWAP_MARGIN) break;
    chosen[chosen.indexOf(weakest)] = challenger;
  }

  return chosen.sort((a, b) => rank(a) - rank(b));
}

/** Read a JSON value from localStorage, falling back on anything unexpected. */
export function readStored<T>(key: string, isValid: (value: unknown) => value is T, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return fallback;
    const value: unknown = JSON.parse(raw);
    return isValid(value) ? value : fallback;
  } catch {
    return fallback;
  }
}

export function writeStored(key: string, value: unknown) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // A full or blocked localStorage only costs the dock its memory.
  }
}

export const isAppUsage = (value: unknown): value is AppUsage[] =>
  Array.isArray(value) &&
  value.every((entry) => typeof entry?.app === "string" && typeof entry?.at === "number" && Number.isFinite(entry.at));

export const isStringList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((entry) => typeof entry === "string");
