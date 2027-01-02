export type ReticZone = {
  zone: number;
  entityId: string;
  name: string;
  /** null while Home Assistant can't reach the controller. */
  state: string | null;
  open: boolean;
};

export type ReticMode = "smart" | "days" | "fixed";
export type ReticLevel = "greener" | "normal" | "saver";

export type ReticSchedule = {
  /** ISO time of the next scheduled watering, or null outside the season. */
  nextRun: string | null;
  /** How many days apart runs are: the next is this many days after the last that watered or was skipped for rain. */
  everyDays: number | null;
  /** Auto (smart) picks the mornings and amounts, Set days (days) picks amounts, Manual (fixed) picks neither. */
  mode: ReticMode | null;
  /** How green Auto and Set days keep things. */
  level: ReticLevel;
  /** Local start time, like "06:00". */
  start: string | null;
  skipPastMm: number | null;
  skipForecastMm: number | null;
  running: boolean;
  lastResult: string | null;
  rainLast24h: number | null;
  rainNext12h: number | null;
  /** The zones a scheduled run waters, in order. */
  zones?: { entityId: string; minutes: number | null }[];
};

/** One scheduled run from the Home Assistant log, oldest first. */
export type ReticRun = {
  at: string;
  /** "watering" while it runs, or forever if Home Assistant restarted mid-run. */
  result: "watering" | "watered" | "stopped" | "skipped";
  reason: string | null;
  minutes: number | null;
  /** How long the whole run should take from when it starts, waits between passes included. */
  plannedMinutes?: number | null;
  rainBefore: number | null;
  rainAfter: number | null;
};

export type ReticStatus = {
  configured: boolean;
  /** The master switch. Off closes every zone and skips the schedule. */
  enabled?: boolean | null;
  available?: boolean;
  schedule?: ReticSchedule;
  zones?: ReticZone[];
  /** A timed run started from Cannvas, while Home Assistant is timing it. */
  run?: { entityId: string; endsAt: string } | null;
  runMinutes?: number[];
  /** The start times the schedule can be set to, like "05:45", earliest first. */
  startTimes?: string[];
  /** Zones queued by hand, in order. The first is watering while `queueRunning`. */
  queue?: ReticQueueItem[];
  queueRunning?: boolean;
  /** The WX8's own countdown for a zone started on the controller or in Smart Life. */
  controllerMinutesLeft?: number | null;
  dial?: string | null;
  rainDetected?: boolean | null;
  batteryLow?: boolean | null;
  batteryVolts?: number | null;
  mainsProblem?: boolean | null;
  history?: ReticRun[];
  /** How many mm of water each zone is short, and the minutes that would put it back. */
  dryness?: { entityId: string; shortMm: number; minutes: number; triggerMm: number | null }[];
  /** What the schedule is expected to do on each coming morning (today's only while it's still ahead). */
  plan?: ReticPlanDay[];
  /** Each day's weather from the past week through the coming days. */
  weather?: ReticWeatherDay[];
};

/** One coming morning: the zones it's expected to water, or why it won't. */
export type ReticPlanDay = {
  /** Local date, like "2026-12-23". */
  date: string;
  /** The scheduled start, as a Perth ISO timestamp. */
  at: string;
  zones: ReticQueueItem[];
  /** What the schedule alone would water that morning, before any change on the wall. */
  autoZones: ReticQueueItem[];
  /** Changed on the wall: skipped, or its own zones and minutes. Null when left to the schedule. */
  override: "skip" | "custom" | null;
  totalMinutes: number;
  /** Why nothing waters, like "Auto waters Sunday, Wednesday and Friday". Null when it waters. */
  reason: string | null;
};

/** A change to one coming morning, sent to /api/retic/plan. */
export type ReticPlanEdit =
  | { date: string; zones: ReticQueueItem[] }
  | { date: string; skip: true }
  | { date: string; clear: true };

export type WeatherKind = "sun" | "partly" | "cloud" | "fog" | "drizzle" | "rain" | "storm";

/** Groups a WMO weather code (Open-Meteo) into the few icons the chart shows. */
export function weatherKind(code: number | null | undefined): WeatherKind | null {
  if (code == null || !Number.isFinite(code)) return null;
  if (code <= 1) return "sun";
  if (code === 2) return "partly";
  if (code === 3) return "cloud";
  if (code === 45 || code === 48) return "fog";
  if (code >= 51 && code <= 57) return "drizzle";
  if (code >= 95) return "storm";
  return "rain";
}

/** One day's weather, observed or forecast. */
export type ReticWeatherDay = {
  date: string;
  maxC: number | null;
  rainMm: number | null;
  /** Reference evaporation (FAO ET0) in mm. */
  et0Mm: number | null;
  /** WMO weather code from Open-Meteo, for an icon. */
  code: number | null;
};

export type ReticQueueItem = { entityId: string; minutes: number };

/** A change to the queue the page has asked for, mirroring Home Assistant's retic_queue script. */
export type ReticQueueEdit =
  | { action: "add"; entityId: string; minutes: number }
  | { action: "remove"; entityId: string }
  | { action: "clear" | "stop" };

/**
 * The queue after an edit, as Home Assistant will make it, so taps show
 * straight away. While `running`, the first zone is watering and only stop
 * changes it.
 */
export function editQueue(queue: ReticQueueItem[], edit: ReticQueueEdit, running: boolean): ReticQueueItem[] {
  const watering = (index: number) => running && index === 0;
  switch (edit.action) {
    case "stop":
      return [];
    case "clear":
      return queue.filter((_, index) => watering(index));
    case "remove":
      return queue.filter((item, index) => watering(index) || item.entityId !== edit.entityId);
    case "add": {
      const at = queue.findIndex(({ entityId }) => entityId === edit.entityId);
      if (at < 0) return [...queue, { entityId: edit.entityId, minutes: edit.minutes }];
      if (watering(at)) return queue;
      return queue.map((item, index) => (index === at ? { ...item, minutes: edit.minutes } : item));
    }
  }
}

/** What tapping a zone's minutes button does: queue it, change its minutes, or take it out again. */
export function tapEdit(queue: ReticQueueItem[], entityId: string, minutes: number): ReticQueueEdit {
  const queued = queue.find((item) => item.entityId === entityId);
  return queued?.minutes === minutes ? { action: "remove", entityId } : { action: "add", entityId, minutes };
}

export type ReticState =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; retic: ReticStatus };

export const RETIC_STALE_AFTER_MS = 60 * 1000;

/** Whole minutes left for an open zone, rounded up, or null when unknown. */
export function zoneMinutesLeft(status: ReticStatus, zone: ReticZone, now = Date.now()): number | null {
  if (!zone.open) return null;
  if (status.run?.entityId === zone.entityId) {
    const ends = Date.parse(status.run.endsAt);
    if (Number.isFinite(ends)) return Math.max(0, Math.ceil((ends - now) / 60_000));
  }
  return status.controllerMinutesLeft ?? null;
}

export function minutesLeftLabel(minutes: number | null): string {
  if (minutes == null) return "Watering now";
  if (minutes <= 1) return "Less than a minute left";
  return `${minutes} min left`;
}

/** The dial has to sit on RUN for app or scheduled watering to happen. */
export function dialBlocksWatering(dial: string | null | undefined): boolean {
  return dial != null && dial.toLowerCase() !== "run";
}

/** "6:00 am" from "06:00", or null if it isn't a time. Past midnight wraps round. */
export function startLabel(start: string | null, addMinutes = 0): string | null {
  const [hours, minutes] = (start ?? "").split(":").map(Number);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return null;
  const total = (((hours * 60 + minutes + addMinutes) % 1440) + 1440) % 1440;
  const hour = Math.floor(total / 60);
  return `${hour % 12 || 12}:${String(total % 60).padStart(2, "0")} ${hour < 12 ? "am" : "pm"}`;
}

/** "morning" or "evening", for wording a watering by its start time ("20:00"). Morning when there isn't one. */
export function getDayPart(start: string | null | undefined): "morning" | "evening" {
  return Number((start ?? "").split(":")[0]) >= 12 ? "evening" : "morning";
}

/** "Every day", "Every 2 days". */
export function everyLabel(days: number | null): string {
  return days === 1 ? "Every day" : `Every ${days ?? "few"} days`;
}

/** "Every 2 days at 6:00 am", or "When needed, at 6:00 am" for Auto. */
export function scheduleLabel(everyDays: number | null, start: string | null, mode: ReticMode | null = "fixed"): string {
  const time = startLabel(start);
  if (mode === "smart") return time ? `When needed, at ${time}` : "When needed";
  return time ? `${everyLabel(everyDays)} at ${time}` : everyLabel(everyDays);
}

/** A schedule being changed on the page. */
export type ReticScheduleDraft = { start: string; everyDays: number; mode: ReticMode; level: ReticLevel; zones: ReticQueueItem[] };

/** The schedule Home Assistant is running, as a draft to change. */
export function scheduleDraft(schedule: ReticSchedule | undefined): ReticScheduleDraft {
  return {
    start: schedule?.start ?? "06:00",
    everyDays: schedule?.everyDays ?? 2,
    mode: schedule?.mode ?? "smart",
    level: schedule?.level ?? "normal",
    zones: (schedule?.zones ?? []).flatMap(({ entityId, minutes }) => (minutes == null ? [] : [{ entityId, minutes }])),
  };
}

export function sameSchedule(left: ReticScheduleDraft, right: ReticScheduleDraft): boolean {
  return left.start === right.start
    && left.everyDays === right.everyDays
    && left.mode === right.mode
    && left.level === right.level
    && left.zones.length === right.zones.length
    && left.zones.every((zone, index) => zone.entityId === right.zones[index].entityId && zone.minutes === right.zones[index].minutes);
}

export function totalMinutes(zones: { minutes: number | null }[]): number {
  return zones.reduce((total, zone) => total + (zone.minutes ?? 0), 0);
}

export function formatMm(value: number | null | undefined): string {
  return value == null ? "–" : `${value.toFixed(1)} mm`;
}

const ZONE = "Australia/Perth";
const DAY_MS = 24 * 60 * 60 * 1000;

/** The local date, "2026-11-09", of a time in Perth. */
export function perthDate(time: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: ZONE }).format(time);
}

/** "6 am", "6:30 am". */
function clockLabel(time: number): string {
  return new Intl.DateTimeFormat("en-AU", { timeZone: ZONE, hour: "numeric", minute: "2-digit" })
    .format(time).replace(/\s/g, " ").replace(":00", "").toLowerCase();
}

/** "today", "tomorrow", "Wednesday" within the week, or "Tue 1 Sep" further out. */
function dayLabel(time: number, now: number): string {
  const day = perthDate(time);
  if (day === perthDate(now)) return "today";
  if (day === perthDate(now + DAY_MS)) return "tomorrow";
  if (time - now < 6 * DAY_MS) return new Intl.DateTimeFormat("en-AU", { timeZone: ZONE, weekday: "long" }).format(time);
  return new Intl.DateTimeFormat("en-AU", { timeZone: ZONE, weekday: "short", day: "numeric", month: "short" }).format(time).replace(",", "");
}

const capitalise = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * Why the next scheduled run looks set to skip, or null if it should water.
 * Matches the Home Assistant checks that can be known ahead: rain data it
 * can't read (it fails closed), and rain before or after the run. `runRain`
 * is null when the forecast doesn't reach that far yet. The rain sensor isn't
 * here: it dries out, so it only counts if it's still wet at the start time.
 */
export function predictedSkip(
  status: Pick<ReticStatus, "schedule">,
  runRain: { before: number; after: number } | null,
): string | null {
  const schedule = status.schedule;
  if (schedule && (schedule.rainLast24h == null || schedule.rainNext12h == null)) return "Home Assistant has no rain data";
  const pastLimit = schedule?.skipPastMm ?? 3;
  const forecastLimit = schedule?.skipForecastMm ?? 5;
  // Auto already plans its mornings around the rain.
  if (schedule?.mode === "smart") return null;
  // With Set days, rain that's already fallen just means less watering.
  if (runRain && schedule?.mode !== "days" && runRain.before >= pastLimit) return `${formatMm(runRain.before)} of rain by then`;
  if (runRain && runRain.after >= forecastLimit) return `${formatMm(runRain.after)} of rain forecast that ${getDayPart(schedule?.start) === "evening" ? "night" : "morning"}`;
  return null;
}

export type ReticOutlook = {
  headline: string;
  detail: string;
  tone: "water" | "skip" | "watering" | "off" | "warn";
};

/**
 * The page's one-line answer to "will it water, and when?". `forecastLoaded`
 * is false while the Pi has no recent rain forecast, as opposed to a run
 * that's beyond the forecast.
 */
export function reticOutlook(
  status: ReticStatus,
  runRain: { before: number; after: number } | null,
  now = Date.now(),
  forecastLoaded = true,
): ReticOutlook {
  const schedule = status.schedule;
  if (status.enabled === false) return { headline: "Retic is off", detail: "Nothing will water, not even the schedule", tone: "off" };
  if (status.enabled !== true) return { headline: "Retic switch unknown", detail: "Home Assistant can't read the master switch", tone: "warn" };
  if (!status.available) return { headline: "Controller offline", detail: "Check it's plugged in and on Wi-Fi", tone: "warn" };

  const open = status.zones?.find((zone) => zone.open);
  // A scheduled run can water a zone in several passes, with gaps between, so
  // its finish comes from what the whole run set out to do.
  const run = schedule?.running ? status.history?.at(-1) : null;
  if (run?.result === "watering" && run.plannedMinutes) {
    const ends = Date.parse(run.at) + run.plannedMinutes * 60_000;
    return { headline: ends > now ? `Watering now, done about ${clockLabel(ends)}` : "Watering now, nearly done", detail: open?.name ?? "Between zones", tone: "watering" };
  }
  if (open) {
    const minutes = zoneMinutesLeft(status, open, now);
    const order = schedule?.zones ?? [];
    const index = order.findIndex(({ entityId }) => entityId === open.entityId);
    if (schedule?.running && index >= 0) {
      const rest = order.slice(index + 1).reduce((total, zone) => total + (zone.minutes ?? 0), 0);
      const detail = `Zone ${index + 1} of ${order.length}, ${open.name.toLowerCase()}`;
      if (minutes == null) return { headline: "Watering now", detail, tone: "watering" };
      return { headline: `Watering now, done about ${clockLabel(now + (minutes + rest) * 60_000)}`, detail, tone: "watering" };
    }
    const queue = status.queue ?? [];
    if (status.queueRunning && queue[0]?.entityId === open.entityId) {
      const rest = queue.slice(1).reduce((total, zone) => total + zone.minutes, 0);
      const detail = queue.length > 1 ? `${open.name}, then ${queue.length - 1} more` : open.name;
      if (minutes == null) return { headline: "Watering now", detail, tone: "watering" };
      return { headline: `Watering now, done about ${clockLabel(now + (minutes + rest) * 60_000)}`, detail, tone: "watering" };
    }
    // The zone's own row shows the minutes left, so say what's next instead.
    const next = schedule?.nextRun ? Date.parse(schedule.nextRun) : Number.NaN;
    const detail = Number.isFinite(next) ? `Next on the schedule ${dayLabel(next, now)}, ${clockLabel(next)}` : "Started by hand";
    return { headline: `Watering ${open.name.toLowerCase()}`, detail, tone: "watering" };
  }

  if (dialBlocksWatering(status.dial)) {
    return { headline: "Won't water", detail: `The controller's dial is on ${status.dial}. Turn it to RUN.`, tone: "warn" };
  }
  // Home Assistant won't start a schedule while any zone might be open.
  if ((status.zones ?? []).some(({ state }) => state == null)) {
    return { headline: "Won't water", detail: "Home Assistant can't read every zone", tone: "warn" };
  }

  const at = schedule?.nextRun ? Date.parse(schedule.nextRun) : Number.NaN;
  if (!Number.isFinite(at)) {
    if (schedule?.mode === "smart" && ![6, 7, 8].includes(Number(perthDate(now).slice(5, 7)))) {
      return { headline: "No watering needed this week", detail: "Auto checks again each watering day", tone: "off" };
    }
    return { headline: "No watering scheduled", detail: "The schedule is off June to August", tone: "off" };
  }
  const day = dayLabel(at, now);

  // Home Assistant keeps the start time for 5 minutes after a run, so a run
  // it has just skipped, or that was stopped straight away, still looks due.
  // Say what happened instead.
  const last = status.history?.at(-1);
  if (last && last.result !== "watering" && Math.abs(Date.parse(last.at) - at) < 10 * 60_000) {
    if (last.result === "skipped") return { headline: `${capitalise(day)}'s watering skipped`, detail: capitalise(last.reason ?? "it was too wet"), tone: "skip" };
    return { headline: last.result === "stopped" ? `${capitalise(day)}'s watering stopped early` : `${capitalise(day)}'s watering is done`, detail: "Nothing else is due today", tone: "off" };
  }

  if (schedule?.mode === "smart") {
    return { headline: `Next watering ${day}, ${clockLabel(at)}`, detail: "When Auto expects the garden to need it", tone: "water" };
  }
  const skip = predictedSkip(status, runRain);
  if (skip) return { headline: `${capitalise(day)}'s watering will skip`, detail: capitalise(skip), tone: "skip" };
  const due = runRain ? runRain.before + runRain.after : null;
  const detail = status.rainDetected ? "Unless the rain sensor's still wet then"
    : !forecastLoaded ? "No rain forecast right now"
    : due == null ? "Too far ahead to forecast rain"
    : due < 0.5 ? "No rain due"
    : `${formatMm(due)} of rain due, not enough to skip`;
  return { headline: `Next watering ${day}, ${clockLabel(at)}`, detail, tone: "water" };
}

export type RunMark = "watered" | "stopped" | "skipped" | "next" | "next-skip" | "running";

/** One mark per local date for the history graph: what each scheduled run did, and the next one. */
export function runMarks(status: ReticStatus, willSkip: boolean): Map<string, RunMark> {
  const marks = new Map<string, RunMark>();
  const history = status.history ?? [];
  history.forEach((run, index) => {
    const at = Date.parse(run.at);
    if (!Number.isFinite(at)) return;
    // Only the newest run can be the one watering now. Any other entry still
    // marked watering was cut short by a restart before it could be closed off.
    const current = index === history.length - 1 && status.schedule?.running === true;
    const result = run.result === "watering" ? (current ? "running" : "stopped") : run.result;
    marks.set(perthDate(at), result);
  });
  const next = status.schedule?.nextRun ? Date.parse(status.schedule.nextRun) : Number.NaN;
  if (Number.isFinite(next) && status.enabled === true && !marks.has(perthDate(next))) {
    marks.set(perthDate(next), willSkip ? "next-skip" : "next");
  }
  return marks;
}

/** One zone watering run from Home Assistant's valve history. */
export type ReticZoneRun = {
  entityId: string;
  startAt: string;
  endAt: string;
  minutes: number;
  mm: number | null;
  kind: "scheduled" | "manual";
  open?: boolean;
};

export type ReticZoneSegment = {
  entityId: string;
  minutes: number;
};

export type ReticChartDay = {
  date: string;
  /** Short weekday ("Sun") or "Today" for today. */
  shortLabel: string;
  /** Heading for the day detail sheet ("Today · Sat 5 Dec", "Tomorrow · Sun 6 Dec", "Fri 4 Dec"). */
  fullLabel: string;
  isToday: boolean;
  isForecast: boolean;
  rainMm: number | null;
  mark: RunMark | null;
  historyEntry: ReticRun | null;
  runs: ReticZoneRun[];
  /** Minutes per zone in zone order, for stacked bars. */
  segments: ReticZoneSegment[];
  totalMinutes: number;
  /** Average mm applied across all zones, or null when zone rates are unknown. */
  avgMm: number | null;
  /** What the schedule plans for a coming morning (or today's, while it's still ahead). */
  planned: ReticPlanDay | null;
  /** Planned minutes per zone, for the paler dashed bars. */
  plannedSegments: ReticZoneSegment[];
  weather: ReticWeatherDay | null;
};

const ZONE_COLORS: Record<string, string> = {
  "valve.retic_back_grass_right": "#1d6fa5",
  "valve.retic_back_grass_left": "#2d8bc9",
  "valve.retic_back_flower_beds": "#1c9a7c",
  "valve.retic_front_garden_beds": "#4da792",
  "valve.retic_front_grass": "#58a6d8",
};

/** Colour for one retic zone on the stacked bar chart and day timeline. */
export function getZoneColor(entityId: string): string {
  return ZONE_COLORS[entityId] ?? "#2f7fb8";
}

/** "6:00 am", "9:31 am" in Perth time from an ISO timestamp. */
export function formatRunTime(iso: string): string {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return "";
  return new Intl.DateTimeFormat("en-AU", { timeZone: ZONE, hour: "numeric", minute: "2-digit" })
    .format(time).replace(/\s/g, " ").toLowerCase();
}

/** "9 min", "<1 min". */
export function formatRunMinutes(minutes: number): string {
  return minutes < 0.5 ? "<1 min" : `${Math.round(minutes)} min`;
}

/** "43m", "<1m". */
export function formatBarMinutes(minutes: number): string {
  return minutes < 0.5 ? "<1m" : `${Math.round(minutes)}m`;
}

/** Y-axis ceiling in minutes: 60 min by default, stepping up in 30-min increments if a day runs longer. */
export function computeChartMaxMinutes(days: Pick<ReticChartDay, "totalMinutes">[]): number {
  const peak = days.reduce((max, day) => Math.max(max, day.totalMinutes), 0);
  return peak <= 60 ? 60 : Math.ceil(peak / 30) * 30;
}

const roundTenths = (value: number) => Math.round(value * 10) / 10;

/** Formats a UTC epoch ms as a Perth (+08:00) ISO timestamp. */
function perthIso(timeMs: number): string {
  const shifted = new Date(timeMs + 8 * 60 * 60_000);
  return `${shifted.toISOString().slice(0, 19)}+08:00`;
}

/** Splits a run at Perth midnight boundaries so duration and depth land on the days they happened. */
export function splitRunByPerthDay(run: ReticZoneRun): { date: string; run: ReticZoneRun }[] {
  const startMs = Date.parse(run.startAt);
  if (!Number.isFinite(startMs)) return [];
  const startDate = perthDate(startMs);
  const endMs = Date.parse(run.endAt);
  if (!Number.isFinite(endMs) || endMs <= startMs) return [{ date: startDate, run }];
  const endDate = perthDate(endMs);
  if (startDate === endDate) return [{ date: startDate, run }];

  const totalMs = endMs - startMs;
  const slices: { date: string; run: ReticZoneRun }[] = [];
  let cursor = startMs;
  while (cursor < endMs) {
    const date = perthDate(cursor);
    const nextMidnight = Date.parse(`${date}T00:00:00+08:00`) + DAY_MS;
    const sliceEnd = Math.min(endMs, nextMidnight);
    const share = (sliceEnd - cursor) / totalMs;
    slices.push({
      date,
      run: {
        ...run,
        startAt: cursor === startMs ? run.startAt : perthIso(cursor),
        endAt: sliceEnd === endMs ? run.endAt : perthIso(sliceEnd),
        minutes: roundTenths(run.minutes * share),
        mm: run.mm != null ? roundTenths(run.mm * share) : null,
        open: run.open === true && sliceEnd === endMs,
      },
    });
    cursor = sliceEnd;
  }
  return slices;
}

/** Builds the 7-day history + 3-day forecast series for the watering chart and day detail sheet. */
export function buildReticChartDays({
  retic,
  rainDays,
  runs,
  willSkip,
  now = Date.now(),
  pastDays = 6,
  aheadDays = 3,
  endDate,
}: {
  retic: ReticStatus;
  rainDays: { date: string; mm: number }[];
  runs: ReticZoneRun[] | null;
  willSkip: boolean;
  now?: number;
  pastDays?: number;
  aheadDays?: number;
  /** For an older week: the last date shown, with nothing ahead of it. */
  endDate?: string;
}): ReticChartDay[] {
  const today = perthDate(now);
  const ahead = endDate ? 0 : aheadDays;
  const noon = Date.parse(`${endDate ?? today}T12:00:00+08:00`);
  const tomorrow = perthDate(noon + DAY_MS);
  const marks = runMarks(retic, willSkip);
  const rainByDate = new Map(rainDays.map(({ date, mm }) => [date, mm]));

  const historyByDate = new Map<string, ReticRun>();
  for (const entry of retic.history ?? []) {
    const at = Date.parse(entry.at);
    if (Number.isFinite(at)) historyByDate.set(perthDate(at), entry);
  }

  const runsByDate = new Map<string, ReticZoneRun[]>();
  for (const run of runs ?? []) {
    for (const slice of splitRunByPerthDay(run)) {
      const list = runsByDate.get(slice.date);
      if (list) list.push(slice.run);
      else runsByDate.set(slice.date, [slice.run]);
    }
  }

  const zoneOrder = (retic.zones ?? []).map(({ entityId }) => entityId);
  const zoneCount = Math.max(zoneOrder.length, 1);
  const planByDate = new Map((retic.plan ?? []).map((day) => [day.date, day]));
  const weatherByDate = new Map((retic.weather ?? []).map((day) => [day.date, day]));

  return Array.from({ length: pastDays + 1 + ahead }, (_, index) => {
    const time = noon + (index - pastDays) * DAY_MS;
    const date = perthDate(time);
    const isToday = date === today;
    const isForecast = date > today;
    const shortDow = new Intl.DateTimeFormat("en-AU", { timeZone: ZONE, weekday: "short" }).format(time);
    const datePart = new Intl.DateTimeFormat("en-AU", { timeZone: ZONE, weekday: "short", day: "numeric", month: "short" })
      .format(time).replace(",", "");
    const fullLabel = isToday
      ? `Today · ${datePart}`
      : date === tomorrow
        ? `Tomorrow · ${datePart}`
        : datePart;

    const dayRuns = isForecast ? [] : (runsByDate.get(date) ?? []);
    const byZone = new Map<string, number>();
    let totalMinutes = 0;
    let totalZoneMm = 0;
    let hasMm = false;
    for (const run of dayRuns) {
      byZone.set(run.entityId, (byZone.get(run.entityId) ?? 0) + run.minutes);
      totalMinutes += run.minutes;
      if (run.mm != null) {
        totalZoneMm += run.mm;
        hasMm = true;
      }
    }

    const orderedIds = [...zoneOrder, ...[...byZone.keys()].filter((id) => !zoneOrder.includes(id))];
    const segments: ReticZoneSegment[] = orderedIds.flatMap((entityId) => {
      const minutes = byZone.get(entityId) ?? 0;
      return minutes > 0 ? [{ entityId, minutes: roundTenths(minutes) }] : [];
    });

    const planned = planByDate.get(date) ?? null;
    const plannedSegments: ReticZoneSegment[] = planned
      ? orderedIds.concat(planned.zones.map(({ entityId }) => entityId).filter((id) => !orderedIds.includes(id))).flatMap((entityId) => {
        const minutes = planned.zones.find((zone) => zone.entityId === entityId)?.minutes ?? 0;
        return minutes > 0 ? [{ entityId, minutes }] : [];
      })
      : [];

    return {
      date,
      shortLabel: isToday ? "Today" : shortDow,
      fullLabel,
      isToday,
      isForecast,
      rainMm: rainByDate.get(date) ?? null,
      mark: marks.get(date) ?? null,
      historyEntry: historyByDate.get(date) ?? null,
      runs: dayRuns,
      segments,
      totalMinutes: roundTenths(totalMinutes),
      avgMm: hasMm ? roundTenths(totalZoneMm / zoneCount) : null,
      planned,
      plannedSegments,
      weather: weatherByDate.get(date) ?? null,
    };
  });
}

/** The most a zone gets in one scheduled run. Home Assistant splits it into passes of up to 15 minutes. */
export const MAX_PLAN_MINUTES = 45;

/** The minutes each scheduled zone starts with in the plan sheet, in the schedule's order. */
export function planDraft(retic: ReticStatus, planned: ReticPlanDay | null, fill: boolean): ReticQueueItem[] {
  // The schedule's zones in its order, then any others, so a morning can water a zone the schedule leaves out.
  const scheduled = (retic.schedule?.zones ?? []).map(({ entityId, minutes }) => ({ entityId, most: minutes ?? 15 }));
  const others = (retic.zones ?? []).filter(({ entityId }) => !scheduled.some((zone) => zone.entityId === entityId)).map(({ entityId }) => ({ entityId, most: 15 }));
  const order = [...scheduled, ...others];
  const chosen = planned?.override === "skip" ? [] : planned?.zones ?? [];
  const auto = planned?.autoZones ?? (planned?.override ? [] : planned?.zones ?? []);
  return order.map(({ entityId, most }) => {
    const set = chosen.find((zone) => zone.entityId === entityId)?.minutes;
    const autoMinutes = auto.find((zone) => zone.entityId === entityId)?.minutes;
    // An empty morning being turned on starts from Auto's own minutes, or each zone's schedule maximum.
    const minutes = set ?? (fill ? (auto.length ? autoMinutes ?? 0 : most) : 0);
    return { entityId, minutes: Math.max(0, Math.min(MAX_PLAN_MINUTES, Math.round(minutes))) };
  });
}

/** True when a plan sheet's minutes differ from what the morning already plans. */
export function planDraftChanged(draft: ReticQueueItem[], planned: ReticPlanDay | null): boolean {
  const current = planned?.override === "skip" ? [] : planned?.zones ?? [];
  return draft.some(({ entityId, minutes }) => (current.find((zone) => zone.entityId === entityId)?.minutes ?? 0) !== minutes);
}

/** One line on why a coming morning waters or not: its weather and the driest zone now. */
export function planWhy(retic: ReticStatus, date: string): string {
  const weather = (retic.weather ?? []).find((day) => day.date === date);
  const parts: string[] = [];
  if (weather?.maxC != null) parts.push(`${Math.round(weather.maxC)}°`);
  if (weather) parts.push(weather.rainMm != null && weather.rainMm >= 0.1 ? `${weather.rainMm.toFixed(1)} mm rain due` : "no rain due");
  if (weather?.et0Mm != null) parts.push(`about ${Math.round(weather.et0Mm)} mm drying`);
  const names = new Map((retic.zones ?? []).map(({ entityId, name }) => [entityId, name]));
  const driest = [...(retic.dryness ?? [])].sort((a, b) => b.shortMm - a.shortMm)[0];
  const sentence = parts.length ? `${capitaliseFirst(parts.join(", "))}.` : "";
  if (!driest || driest.shortMm <= 0) return `${sentence}${sentence ? " " : ""}Every zone is watered up right now.`.trim();
  const trigger = driest.triggerMm != null ? ` (Auto waters at ${formatTrigger(driest.triggerMm)})` : "";
  return `${sentence}${sentence ? " " : ""}${names.get(driest.entityId) ?? "One zone"} is ${formatTrigger(driest.shortMm)} dry now${trigger}.`;
}

function formatTrigger(mm: number): string {
  return `${Number.isInteger(mm) ? mm : mm.toFixed(1)} mm`;
}

function capitaliseFirst(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** "Fri 4 – Thu 10 Dec", "Sat 28 Nov – Fri 4 Dec": a week's range for the chart title. */
export function weekRangeLabel(firstDate: string, lastDate: string): string {
  const fmt = (date: string, withMonth: boolean) => new Intl.DateTimeFormat("en-AU", {
    timeZone: ZONE, weekday: "short", day: "numeric", ...(withMonth ? { month: "short" } : {}),
  }).format(Date.parse(`${date}T12:00:00+08:00`)).replace(",", "");
  const sameMonth = firstDate.slice(0, 7) === lastDate.slice(0, 7);
  return `${fmt(firstDate, !sameMonth)} – ${fmt(lastDate, true)}`;
}

/** The last date shown on an older week page: page 1 is the week before the current page's first day. */
export function weekPageEnd(today: string, page: number, pastDays = 6): string {
  const noon = Date.parse(`${today}T12:00:00+08:00`);
  return perthDate(noon - (pastDays + 1 + (page - 1) * 7) * DAY_MS);
}
