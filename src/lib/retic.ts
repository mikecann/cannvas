export type ReticZone = {
  zone: number;
  entityId: string;
  name: string;
  /** null while Home Assistant can't reach the controller. */
  state: string | null;
  open: boolean;
};

export type ReticMode = "smart" | "days";
export type ReticLevel = "greener" | "normal" | "saver";

/** One day of the week in Set days: when it starts and each zone's minutes, 0 for not that day. */
export type ReticSetDay = { start: string; on: boolean; zones: ReticQueueItem[] };

/** The scheduled run under way: its steps in order, the one it's up to, and zones skipped part way. */
export type ReticProgress = { run: string; steps: ReticQueueItem[]; index: number; skipped: string[] };

export type ReticSchedule = {
  /** ISO time of the next scheduled watering, or null outside the season. */
  nextRun: string | null;
  /** Auto (smart) picks the days and amounts from the weather. Set days (days) follows `week`. */
  mode: ReticMode | null;
  /** How green Auto keeps things. */
  level: ReticLevel;
  /** Set days, Monday first. Null until Home Assistant sends all seven. */
  week?: ReticSetDay[] | null;
  /** Auto's local start time, like "06:00". */
  start: string | null;
  skipPastMm: number | null;
  skipForecastMm: number | null;
  running: boolean;
  /** Only while a scheduled run waters. */
  progress?: ReticProgress | null;
  lastResult: string | null;
  rainLast24h: number | null;
  rainNext12h: number | null;
  /** The zones Auto waters, in order. */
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

export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** True when a day of Set days will water something. */
export function isWateringDay(day: ReticSetDay): boolean {
  return day.on && totalMinutes(day.zones) > 0;
}

/** "45 min", "1 h 40 min", "2 h". */
export function formatLongMinutes(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return [hours ? `${hours} h` : "", rest || !hours ? `${rest} min` : ""].filter(Boolean).join(" ");
}

/** "8:00 pm · 5 parts · 1 h 40 min", or "No watering". */
export function describeSetDay(day: ReticSetDay): string {
  if (!isWateringDay(day)) return "No watering";
  const parts = day.zones.filter(({ minutes }) => minutes > 0).length;
  return `${startLabel(day.start)} · ${parts} ${parts === 1 ? "part" : "parts"} · ${formatLongMinutes(totalMinutes(day.zones))}`;
}

/** "Sunday, Wednesday and Friday" from weekday positions, Monday 0. */
function listWeekdays(days: number[]): string {
  const names = days.map((day) => WEEKDAYS[day]);
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0] ?? "";
}

/** "When needed, at 6:00 am" for Auto, or the days that water for Set days. */
export function scheduleLabel(schedule: Pick<ReticSchedule, "mode" | "start" | "week">): string {
  if (schedule.mode !== "days") {
    const time = startLabel(schedule.start);
    return time ? `When needed, at ${time}` : "When needed";
  }
  const days = (schedule.week ?? []).flatMap((day, index) => (isWateringDay(day) ? [index] : []));
  if (days.length === 7) return "Every day";
  return days.length ? listWeekdays(days) : "No days switched on";
}

/** A schedule being changed on the page. */
export type ReticScheduleDraft = { start: string; mode: ReticMode; level: ReticLevel; zones: ReticQueueItem[]; week: ReticSetDay[] };

/** The schedule Home Assistant is running, as a draft to change. */
export function scheduleDraft(schedule: ReticSchedule | undefined): ReticScheduleDraft {
  return {
    start: schedule?.start ?? "06:00",
    mode: schedule?.mode ?? "smart",
    level: schedule?.level ?? "normal",
    zones: (schedule?.zones ?? []).flatMap(({ entityId, minutes }) => (minutes == null ? [] : [{ entityId, minutes }])),
    week: schedule?.week ?? [],
  };
}

export function sameSchedule(left: ReticScheduleDraft, right: ReticScheduleDraft): boolean {
  return left.start === right.start
    && left.mode === right.mode
    && left.level === right.level
    && left.zones.length === right.zones.length
    && left.zones.every((zone, index) => zone.entityId === right.zones[index].entityId && zone.minutes === right.zones[index].minutes)
    && left.week.length === right.week.length
    && left.week.every((day, index) => sameSetDay(day, right.week[index]));
}

/** True when two days water the same: on or off, when, and each zone's minutes. */
export function sameSetDay(left: ReticSetDay, right: ReticSetDay): boolean {
  const minutesFor = (day: ReticSetDay, entityId: string) => day.zones.find((zone) => zone.entityId === entityId)?.minutes ?? 0;
  return left.on === right.on
    && left.start === right.start
    && [...left.zones, ...right.zones].every(({ entityId }) => minutesFor(left, entityId) === minutesFor(right, entityId));
}

/** A day with one zone's minutes changed, 0 to 45. Giving a day water switches it on, and taking it all away switches it off. */
export function setDayMinutes(day: ReticSetDay, entityId: string, minutes: number): ReticSetDay {
  const limited = Math.max(0, Math.min(MAX_PLAN_MINUTES, minutes));
  const zones = day.zones.map((zone) => (zone.entityId === entityId ? { ...zone, minutes: limited } : zone));
  return { ...day, zones, on: totalMinutes(zones) > 0 };
}

/** A day switched on or off. It keeps its minutes, and one that never had any starts with 15 each. */
export function switchDay(day: ReticSetDay, on: boolean): ReticSetDay {
  const empty = totalMinutes(day.zones) === 0;
  return { ...day, on, zones: on && empty ? day.zones.map((zone) => ({ ...zone, minutes: 15 })) : day.zones };
}

/** The start time `by` places along from `current`. One that isn't offered moves to the nearest that is. */
export function stepStartTime(times: string[], current: string, by: number): string {
  const at = times.indexOf(current);
  if (at >= 0) return times[Math.min(Math.max(at + by, 0), times.length - 1)];
  const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
  const gap = (time: string) => Math.abs(minutesOf(time) - minutesOf(current));
  return times.reduce((best, time) => (gap(time) < gap(best) ? time : best), times[0] ?? current);
}

/** One line of the list shown while the schedule waters. */
export type ReticRunRow = {
  entityId: string;
  state: "done" | "skipped" | "now" | "next";
  /** For the zone on now, counting turns that follow straight on. */
  minutesLeft: number | null;
  /** When a coming zone should start, as epoch ms. */
  startsAt: number | null;
  /** Auto waters a long zone in turns with others between, so it can be listed more than once. */
  turn: { number: number; of: number } | null;
};

// What Home Assistant takes to close one zone and open the next, and to open the same one again.
const NEXT_ZONE_MS = 8_000;
const SAME_ZONE_MS = 28_000;

/** What the scheduled run has done, is doing and has to come, and when it ends. Null when there isn't one. */
export function listRunRows(status: ReticStatus, now = Date.now()): { rows: ReticRunRow[]; endsAt: number } | null {
  const progress = status.schedule?.running ? status.schedule.progress : null;
  if (!progress) return null;
  const { steps, index, skipped } = progress;
  const groups: { entityId: string; first: number; last: number }[] = [];
  steps.forEach(({ entityId }, step) => {
    const group = groups.at(-1);
    if (group?.entityId === entityId) group.last = step;
    else groups.push({ entityId, first: step, last: step });
  });
  const lengthFrom = (from: number, to: number) => steps.slice(from, to + 1).reduce((ms, { minutes }, offset) => ms + minutes * 60_000 + (offset ? SAME_ZONE_MS : 0), 0);

  let cursor = now;
  const rows = groups.map(({ entityId, first, last }, position): ReticRunRow => {
    const turns = groups.flatMap((group, at) => (group.entityId === entityId ? [at] : []));
    const turn = turns.length > 1 ? { number: turns.indexOf(position) + 1, of: turns.length } : null;
    const row = { entityId, minutesLeft: null, startsAt: null, turn };
    const isSkipped = skipped.includes(entityId);
    if (last < index) {
      // An earlier turn of a zone skipped later did water.
      const skippedLater = turns.some((at) => at > position && groups[at].first <= index);
      return { ...row, state: isSkipped && !skippedLater ? "skipped" : "done" };
    }
    if (first <= index) {
      const ends = status.run?.entityId === entityId ? Date.parse(status.run.endsAt) : Number.NaN;
      const current = Number.isFinite(ends) ? Math.max(0, ends - now) : steps[index].minutes * 60_000;
      const left = isSkipped ? 0 : current + (last > index ? SAME_ZONE_MS + lengthFrom(index + 1, last) : 0);
      cursor += left;
      return { ...row, state: "now", minutesLeft: Math.ceil(left / 60_000) };
    }
    if (isSkipped) return { ...row, state: "skipped" };
    const startsAt = cursor + NEXT_ZONE_MS;
    cursor = startsAt + lengthFrom(first, last);
    return { ...row, state: "next", startsAt };
  });
  return { rows, endsAt: cursor };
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

/** The local time, "20:00", of a time in Perth. */
export function perthTime(time: number): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: ZONE, hour: "2-digit", minute: "2-digit" }).format(time);
}

/** "6 am", "6:30 am". */
export function clockLabel(time: number): string {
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
  // Auto already plans its days around the rain.
  if (schedule?.mode === "smart") return null;
  if (runRain && runRain.before >= pastLimit) return `${formatMm(runRain.before)} of rain by then`;
  if (runRain && runRain.after >= forecastLimit) return `${formatMm(runRain.after)} of rain forecast that ${getDayPart(schedule?.nextRun ? perthTime(Date.parse(schedule.nextRun)) : schedule?.start) === "evening" ? "night" : "morning"}`;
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
  const list = listRunRows(status, now);
  if (list) {
    const names = new Map((status.zones ?? []).map(({ entityId, name }) => [entityId, name]));
    const current = list.rows.find(({ state }) => state === "now");
    return { headline: `Watering now, done about ${clockLabel(list.endsAt)}`, detail: names.get(current?.entityId ?? "") ?? "Between zones", tone: "watering" };
  }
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
    if (schedule?.mode === "days" && !(schedule.week ?? []).some(isWateringDay)) {
      return { headline: "No watering scheduled", detail: "No days are switched on", tone: "off" };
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

/** Joins scheduled turns of the same zone that follow straight on, as one run. The controller can only water 15 minutes at a time. */
export function joinBackToBackRuns(runs: ReticZoneRun[]): ReticZoneRun[] {
  const joined: ReticZoneRun[] = [];
  for (const run of runs) {
    const last = joined.at(-1);
    const gap = last ? Date.parse(run.startAt) - Date.parse(last.endAt) : Number.NaN;
    if (last && last.entityId === run.entityId && last.kind === "scheduled" && run.kind === "scheduled" && !last.open && gap >= 0 && gap <= 60_000) {
      joined[joined.length - 1] = {
        ...run,
        startAt: last.startAt,
        minutes: roundTenths(last.minutes + run.minutes),
        mm: last.mm != null && run.mm != null ? roundTenths(last.mm + run.mm) : null,
      };
    } else joined.push(run);
  }
  return joined;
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
  for (const run of joinBackToBackRuns(runs ?? [])) {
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

/** The Set days entry for a local date, like "2026-12-23". */
function findSetDay(week: ReticSetDay[] | null | undefined, date: string): ReticSetDay | null {
  return week?.[(new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7] ?? null;
}

/** The minutes each scheduled zone starts with in the plan sheet, in the schedule's order. */
export function planDraft(retic: ReticStatus, planned: ReticPlanDay | null, fill: boolean): ReticQueueItem[] {
  // The schedule's zones in its order, then any others, so a morning can water a zone the schedule leaves out.
  const setDay = retic.schedule?.mode === "days" && planned ? findSetDay(retic.schedule.week, planned.date) : null;
  const scheduled = setDay
    // A day that's switched off still remembers its minutes.
    ? setDay.zones.map(({ entityId, minutes }) => ({ entityId, most: totalMinutes(setDay.zones) ? minutes : 15 }))
    : (retic.schedule?.zones ?? []).map(({ entityId, minutes }) => ({ entityId, most: minutes ?? 15 }));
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
  const weatherSentence = parts.length ? `${capitaliseFirst(parts.join(", "))}.` : "";
  // Set days waters the same however dry it is.
  if (retic.schedule?.mode === "days") return weatherSentence;
  const names = new Map((retic.zones ?? []).map(({ entityId, name }) => [entityId, name]));
  const driest = [...(retic.dryness ?? [])].sort((a, b) => b.shortMm - a.shortMm)[0];
  const sentence = weatherSentence;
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
