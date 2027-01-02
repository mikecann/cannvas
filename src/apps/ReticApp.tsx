import { ChevronLeft, ChevronRight, CircleCheck, Cloud, CloudDrizzle, CloudFog, CloudLightning, CloudRain, CloudSun, Info, ListX, LoaderCircle, Minus, Plus, Settings, SkipForward, Square, Sun, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { errorText, readJsonResponse } from "../lib/http";
import {
  buildReticChartDays,
  computeChartMaxMinutes,
  editQueue,
  clockLabel,
  describeSetDay,
  formatLongMinutes,
  isWateringDay,
  listRunRows,
  perthTime,
  sameSetDay,
  setDayMinutes,
  stepStartTime,
  switchDay,
  WEEKDAYS,
  type ReticProgress,
  type ReticRunRow,
  type ReticSetDay,
  formatBarMinutes,
  formatMm,
  formatRunMinutes,
  formatRunTime,
  getZoneColor,
  minutesLeftLabel,
  perthDate,
  planDraft,
  planDraftChanged,
  planWhy,
  predictedSkip,
  getDayPart,
  type ReticPlanDay,
  type ReticPlanEdit,
  type ReticWeatherDay,
  type WeatherKind,
  weatherKind,
  weekPageEnd,
  weekRangeLabel,
  type ReticChartDay,
  type ReticOutlook,
  reticOutlook,
  MAX_PLAN_MINUTES,
  type ReticQueueEdit,
  type ReticQueueItem,
  type ReticStatus,
  type ReticZone,
  type ReticLevel,
  type ReticMode,
  type ReticScheduleDraft,
  type RunMark,
  sameSchedule,
  scheduleDraft,
  scheduleLabel,
  startLabel,
  tapEdit,
  totalMinutes,
  zoneMinutesLeft,
} from "../lib/retic";
import { dailyRain, type HourlyRain, rainAroundRun } from "../lib/reticRain";
import { useMinuteClock } from "../lib/useMinuteClock";
import { useRetic } from "../lib/useRetic";
import { useReticRain } from "../lib/useReticRain";
import { type ReticRunsState, useReticRuns, useReticWeek } from "../lib/useReticRuns";

type QueueEdit = { id: number; edit: ReticQueueEdit };

// Home Assistant opens or closes the valve a second or two after the request.
const REFRESH_AFTER_MS = [1500, 4000];
const PENDING_LIMIT_MS = 10_000;

export function ReticApp() {
  const { state, refresh } = useRetic(5000);
  const rain = useReticRain();
  const { runsState, refresh: refreshRuns } = useReticRuns();
  const clock = useMinuteClock();
  // Edits sent but not yet seen in a refresh, laid over the queue so taps show at once.
  const [edits, setEdits] = useState<QueueEdit[]>([]);
  // The zone a tap is starting, until it opens.
  const [starting, setStarting] = useState<string | null>(null);
  const [stopping, setStopping] = useState(false);
  // The state the master switch is being moved to, until Home Assistant reports it.
  const [switchPending, setSwitchPending] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The schedule panel: what it does, or straight to changing it.
  const [panel, setPanel] = useState<"info" | "edit" | null>(null);
  // The day tapped on the 7-day graph to view its section-by-section timeline.
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  // A coming morning tapped to see or change its plan.
  const [planDate, setPlanDate] = useState<string | null>(null);
  // Weeks back from the current page (0): the chart swipes a week at a time.
  const [page, setPage] = useState(0);
  // Zones observed closed since the last successful /api/retic/runs fetch, so a
  // stale open history row never flips back to "Watering now" on a later run.
  const [closedTracker, setClosedTracker] = useState<{ fetchedAt: number | null; closed: string[] }>({ fetchedAt: null, closed: [] });
  const timers = useRef<number[]>([]);
  const nextEdit = useRef(0);
  // Requests go one at a time, in the order they were tapped.
  const chain = useRef<Promise<void>>(Promise.resolve());
  const waiting = useRef({ starting, stopping, switchPending });
  const prevAnyOpen = useRef<boolean | null>(null);

  useEffect(() => {
    waiting.current = { starting, stopping, switchPending };
  });

  useEffect(() => () => timers.current.forEach((timer) => window.clearTimeout(timer)), []);

  // Clear each spinner as soon as the controller reports the change.
  const retic = state.kind === "ready" ? state.retic : null;
  const anyOpen = (retic?.zones ?? []).some(({ open }) => open);
  useEffect(() => {
    if (!retic) return;
    if (switchPending != null && retic.enabled === switchPending) setSwitchPending(null);
    if (starting && retic.zones?.some(({ entityId, open }) => open && entityId === starting)) setStarting(null);
    if (stopping && !anyOpen && !retic.queue?.length && !retic.schedule?.running) setStopping(false);
    if (prevAnyOpen.current !== null && prevAnyOpen.current !== anyOpen) void refreshRuns();
    prevAnyOpen.current = anyOpen;
  }, [retic, anyOpen, starting, stopping, switchPending, refreshRuns]);

  const fetchedAt = runsState.fetchedAt;
  const closedNow = (retic?.zones ?? []).filter(({ state: zoneState, open }) => zoneState != null && !open).map(({ entityId }) => entityId);
  const trackerBase = closedTracker.fetchedAt === fetchedAt ? closedTracker.closed : [];
  const nextClosed = [...new Set([...trackerBase, ...closedNow])];
  if (closedTracker.fetchedAt !== fetchedAt || nextClosed.length !== closedTracker.closed.length) {
    setClosedTracker({ fetchedAt, closed: nextClosed });
  }

  /** Refreshes while Home Assistant moves the valve, and says so if nothing happens. */
  function watch(stillWaiting: () => boolean, giveUp: () => void, message: string) {
    timers.current.push(...REFRESH_AFTER_MS.map((delay) => window.setTimeout(() => void refresh(), delay)));
    timers.current.push(window.setTimeout(() => {
      if (!stillWaiting()) return;
      giveUp();
      setError(message);
    }, PENDING_LIMIT_MS));
  }

  /** Sends a request, showing any failure. Home Assistant accepts it before the valve moves. */
  async function post(path: string, body: object) {
    try {
      const response = await fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(PENDING_LIMIT_MS),
      });
      await readJsonResponse(response, "The retic controller did not respond");
      return true;
    } catch (requestError) {
      // A timed-out request throws a DOMException whose message means nothing to people.
      setError(requestError instanceof DOMException ? "The retic controller did not respond" : errorText(requestError, "The retic controller did not respond"));
      return false;
    }
  }

  const running = (retic?.queueRunning ?? false) || starting != null;
  const queue = edits.reduce((current, { edit }) => editQueue(current, edit, running), retic?.queue ?? []);

  function changeQueue(edit: ReticQueueEdit) {
    setError(null);
    const id = nextEdit.current++;
    setEdits((current) => [...current, { id, edit }]);
    // The first zone into an empty queue starts watering straight away.
    const starts = edit.action === "add" && !running && queue.length === 0;
    if (starts) {
      setStarting(edit.entityId);
      watch(() => waiting.current.starting === edit.entityId, () => setStarting(null), "The zone didn't turn on. Check the controller and try again.");
    }
    chain.current = chain.current.then(async () => {
      const sent = edit.action === "add"
        ? await post("/api/retic/run", { entityId: edit.entityId, minutes: edit.minutes })
        : await post("/api/retic/queue", edit);
      if (!sent && starts) setStarting(null);
      await refresh();
      setEdits((current) => current.filter((pending) => pending.id !== id));
    });
  }

  function stop() {
    setError(null);
    setStopping(true);
    setStarting(null);
    watch(() => waiting.current.stopping, () => setStopping(false), "The retic didn't stop. Try Stop again, or press STOP on the controller.");
    chain.current = chain.current.then(async () => {
      if (!await post("/api/retic/stop", {})) setStopping(false);
      await refresh();
    });
  }

  /** Moves the scheduled run on to its next part. Resolves false when that didn't work. */
  async function skipPart(run: string, index: number, entityId: string) {
    setError(null);
    const sent = await post("/api/retic/skip", { run, index, entityId });
    timers.current.push(...REFRESH_AFTER_MS.map((delay) => window.setTimeout(() => void refresh(), delay)));
    await refresh();
    return sent;
  }

  async function setEnabled(enabled: boolean) {
    setError(null);
    setSwitchPending(enabled);
    if (!await post("/api/retic/enabled", { enabled })) {
      setSwitchPending(null);
      return;
    }
    watch(() => waiting.current.switchPending === enabled, () => setSwitchPending(null), "Home Assistant didn't change the retic switch. Try again.");
  }

  // Zones waiting behind the one watering.
  // While a scheduled run waters, its own list has Stop and the chart makes way for it.
  const runList = retic ? listRunRows(retic) : null;
  const waitingCount = running ? Math.max(queue.length - 1, 0) : queue.length;
  const runRain = retic && rain ? rainAroundRun(rain, retic.schedule?.nextRun ?? null) : null;
  const willSkip = retic ? predictedSkip(retic, runRain) != null : false;
  // Ticks each minute, so the chart rolls over to the new day by itself.
  const today = perthDate(clock.getTime());
  const weekEnd = page > 0 ? weekPageEnd(today, page) : null;
  const week = useReticWeek(weekEnd);
  const earliest = runsState.earliest ?? null;
  const canGoBack = earliest != null && weekPageEnd(today, page + 1) >= earliest;
  const pageRuns = week ? week.runs : runsState.runs;
  const chartDays = retic?.configured
    ? buildReticChartDays({ retic, rainDays: rain ? dailyRain(rain) : [], runs: pageRuns, willSkip, endDate: weekEnd ?? undefined })
    : [];
  const pageState: ReticRunsState = week ?? runsState;

  function openDayDetail(date: string) {
    const day = chartDays.find((candidate) => candidate.date === date);
    // A coming morning (or today's, before it starts) opens its plan instead of its history.
    if (day && (day.isForecast || (day.isToday && day.planned && day.runs.length === 0))) {
      setPlanDate(date);
      return;
    }
    setSelectedDate(date);
    if (page === 0) void refreshRuns();
  }

  const pager: ChartPager = {
    title: page === 0 ? "This week" : chartDays.length ? weekRangeLabel(chartDays[0].date, chartDays[chartDays.length - 1].date) : "",
    canBack: canGoBack,
    canForward: page > 0,
    loading: week?.kind === "loading",
    onBack: () => { if (canGoBack) setPage(page + 1); },
    onForward: () => { if (page > 0) setPage(page - 1); },
    onToday: page > 0 ? () => setPage(0) : null,
  };

  return (
    <section className="retic-app">
      <h1>Garden watering</h1>

      {state.kind === "loading" && <div className="retic-message">Checking the controller…</div>}
      {state.kind === "error" && <div className="retic-message">{state.message}</div>}
      {retic && !retic.configured && <div className="retic-message">Connect Home Assistant in Home controls to use the retic.</div>}
      {retic?.configured && (
        <>
          <AnswerCard
            retic={retic}
            rain={rain}
            chartDays={chartDays}
            pager={pager}
            switchPending={switchPending}
            onSwitch={(enabled) => void setEnabled(enabled)}
            onInfo={() => setPanel("info")}
            onSettings={() => setPanel("edit")}
            onSelectDay={openDayDetail}
            runList={runList?.rows ?? null}
            stopping={stopping}
            onStop={stop}
            onSkip={skipPart}
          />
          {error && <div className="retic-alert error" role="alert">{error}</div>}
          {retic.available && (retic.zones ?? []).some(({ state }) => state == null) && (
            <div className="retic-alert">
              Home Assistant can't read {(retic.zones ?? []).filter(({ state }) => state == null).map(({ name }) => name).join(", ")}.
              Runs are paused in case it's still watering.
            </div>
          )}
          <div className="retic-zones">
            {(retic.zones ?? []).map((zone) => (
              <ZoneRow
                key={zone.entityId}
                zone={zone}
                retic={retic}
                queue={queue}
                running={running}
                starting={starting === zone.entityId}
                // The script refuses to run while the retic is off or any
                // zone's state is unknown, because that zone might be open.
                blocked={stopping || retic.enabled !== true || (retic.zones ?? []).some(({ state }) => state == null)}
                partMinutesLeft={runList?.rows.find(({ entityId, state: rowState }) => rowState === "now" && entityId === zone.entityId)?.minutesLeft ?? null}
                onTap={(minutes) => changeQueue(tapEdit(queue, zone.entityId, minutes))}
              />
            ))}
          </div>
          {/* Under the zones, so it showing up never moves a button about to be tapped. */}
          {!runList && (anyOpen || queue.length > 0 || retic.schedule?.running || stopping) && (
            <div className="retic-queue-actions">
              {waitingCount > 0 && (
                <button className="retic-clear" onClick={() => changeQueue({ action: "clear" })} disabled={stopping}>
                  <ListX aria-hidden="true" />
                  Clear queue
                </button>
              )}
              <button className="retic-stop" onClick={stop} disabled={stopping}>
                {stopping ? <LoaderCircle className="spin" aria-hidden="true" /> : <Square aria-hidden="true" />}
                {stopping ? "Stopping…" : "Stop watering"}
              </button>
            </div>
          )}
          <HealthLine retic={retic} />
          {panel && <ScheduleInfo retic={retic} rain={rain} refresh={refresh} startEditing={panel === "edit"} onClose={() => setPanel(null)} />}
          {selectedDate && (
            <DayRunsDialog
              retic={retic}
              days={chartDays}
              selectedDate={selectedDate}
              runsState={pageState}
              closedSinceFetch={closedTracker.fetchedAt === runsState.fetchedAt ? closedTracker.closed : []}
              onSelectDate={setSelectedDate}
              onClose={() => setSelectedDate(null)}
            />
          )}
          {planDate && (
            <PlanDialog
              key={planDate}
              retic={retic}
              date={planDate}
              refresh={refresh}
              onClose={() => setPlanDate(null)}
            />
          )}
        </>
      )}
    </section>
  );
}

type ChartPager = {
  title: string;
  canBack: boolean;
  canForward: boolean;
  loading: boolean;
  onBack: () => void;
  onForward: () => void;
  /** Set while showing an older week. */
  onToday: (() => void) | null;
};

function AnswerCard({ retic, rain, chartDays, pager, switchPending, onSwitch, onInfo, onSettings, onSelectDay, runList, stopping, onStop, onSkip }: {
  retic: ReticStatus;
  rain: HourlyRain | null;
  chartDays: ReticChartDay[];
  pager: ChartPager;
  /** The state the switch is being moved to, or null. */
  switchPending: boolean | null;
  onSwitch: (enabled: boolean) => void;
  onInfo: () => void;
  onSettings: () => void;
  onSelectDay: (date: string) => void;
  /** What the scheduled run is doing, or null when there isn't one. */
  runList: ReticRunRow[] | null;
  stopping: boolean;
  onStop: () => void;
  onSkip: (run: string, index: number, entityId: string) => Promise<boolean>;
}) {
  const [showingWeek, setShowingWeek] = useState(false);
  const progress = retic.schedule?.progress ?? null;
  const runRain = rain ? rainAroundRun(rain, retic.schedule?.nextRun ?? null) : null;
  const outlook: ReticOutlook = reticOutlook(retic, runRain, Date.now(), rain != null);
  return (
    <article className={`retic-answer ${outlook.tone}`}>
      <div className="retic-answer-top">
        <div>
          <h2>{outlook.headline}</h2>
          <p>
            {outlook.detail}
            <button className="retic-info" onClick={onInfo} aria-label="How the schedule works"><Info aria-hidden="true" /></button>
          </p>
        </div>
        <div className="retic-answer-controls">
          <button className="retic-settings" onClick={onSettings} disabled={!retic.schedule?.week || !retic.startTimes?.length} aria-label="Change the schedule"><Settings aria-hidden="true" /></button>
          <MasterSwitch enabled={retic.enabled ?? null} pending={switchPending} onChange={onSwitch} />
        </div>
      </div>
      {runList && progress && (
        <RunList
          // A new run or part starts with its buttons ready again.
          key={`${progress.run} ${progress.index}`}
          rows={runList}
          progress={progress}
          names={new Map((retic.zones ?? []).map(({ entityId, name }) => [entityId, name]))}
          showingWeek={showingWeek}
          onToggleWeek={() => setShowingWeek(!showingWeek)}
          stopping={stopping}
          onStop={onStop}
          onSkip={onSkip}
        />
      )}
      {(!runList || showingWeek) && <WateringChart days={chartDays} pager={pager} onSelectDay={onSelectDay} />}
    </article>
  );
}

// Home Assistant closes the valve, checks it and opens the next within about 15 seconds.
const SKIP_LIMIT_MS = 30_000;

/** The scheduled run, part by part: what's done, on now and next, with a way to move on or stop. */
function RunList({ rows, progress, names, showingWeek, onToggleWeek, stopping, onStop, onSkip }: {
  rows: ReticRunRow[];
  progress: ReticProgress;
  names: Map<string, string>;
  showingWeek: boolean;
  onToggleWeek: () => void;
  stopping: boolean;
  onStop: () => void;
  onSkip: (run: string, index: number, entityId: string) => Promise<boolean>;
}) {
  // Until the next part starts, which remounts this, or it's clear it hasn't worked.
  const [asked, setAsked] = useState(false);
  const current = rows.find(({ state }) => state === "now");
  const skipping = asked || (current != null && progress.skipped.includes(current.entityId));

  useEffect(() => {
    if (!asked) return;
    const timer = window.setTimeout(() => setAsked(false), SKIP_LIMIT_MS);
    return () => window.clearTimeout(timer);
  }, [asked]);

  async function skip() {
    if (!current) return;
    setAsked(true);
    if (!await onSkip(progress.run, progress.index, current.entityId)) setAsked(false);
  }

  function describeRow({ state, minutesLeft, startsAt }: ReticRunRow): string {
    switch (state) {
      case "done": return "Done";
      case "skipped": return "Skipped";
      case "now": return skipping ? "Moving on…" : minutesLeftLabel(minutesLeft);
      case "next": return startsAt == null ? "Later" : `About ${clockLabel(startsAt)}`;
    }
  }

  return (
    <div className="retic-run-list">
      <ol aria-label="This watering">
        {rows.map((row, index) => (
          <li key={index} className={row.state} aria-current={row.state === "now" ? "step" : undefined}>
            <i className="retic-swatch" style={{ background: getZoneColor(row.entityId) }} aria-hidden="true" />
            <strong>{names.get(row.entityId) ?? row.entityId}{row.turn && <small>turn {row.turn.number} of {row.turn.of}</small>}</strong>
            <span>{describeRow(row)}</span>
          </li>
        ))}
      </ol>
      <div className="retic-run-actions">
        <button className="retic-clear" onClick={() => void skip()} disabled={skipping || stopping}>
          {skipping ? <LoaderCircle className="spin" aria-hidden="true" /> : <SkipForward aria-hidden="true" />}
          Skip this part
        </button>
        <button className="retic-stop" onClick={onStop} disabled={stopping}>
          {stopping ? <LoaderCircle className="spin" aria-hidden="true" /> : <Square aria-hidden="true" />}
          {stopping ? "Stopping…" : "Stop watering"}
        </button>
      </div>
      <button className="retic-run-week" onClick={onToggleWeek} aria-expanded={showingWeek}>{showingWeek ? "Hide the week" : "Show the week"}</button>
    </div>
  );
}

function MasterSwitch({ enabled, pending, onChange }: { enabled: boolean | null; pending: boolean | null; onChange: (enabled: boolean) => void }) {
  // Moves straight away while Home Assistant catches up, with a spinner in the knob.
  const on = pending ?? enabled === true;
  return (
    <button
      className="retic-toggle"
      role="switch"
      aria-checked={on}
      aria-label="Retic master switch"
      disabled={pending != null || enabled == null}
      onClick={() => onChange(!on)}
    >
      <em>{on ? "On" : "Off"}</em>
      <span>{pending != null && <LoaderCircle className="spin" aria-hidden="true" />}</span>
    </button>
  );
}

// The 7-day watering chart + 3-day forecast, scaled to the 932 px answer card.
// top = 84 leaves clear headroom above a max-height bar for minutes, a schedule mark, and a rain pill.
const CHART = { width: 932, plot: 846, top: 84, height: 176, bar: 44 };
const MAX_LIVE_RUN_AGE_MS = 20 * 60_000;

const LEGEND_ITEMS: [string, string][] = [
  ["#1d6fa5", "Back grass"],
  ["#1c9a7c", "Garden beds"],
  ["#58a6d8", "Front grass"],
  ["#b9cddd", "Rain"],
];

function hasMissingScheduleMark(day: ReticChartDay): boolean {
  if (day.runs.some((run) => run.kind === "scheduled")) return false;
  return day.mark === "watered" || day.mark === "stopped" || day.mark === "running" || day.mark === "skipped";
}

function describeScheduleSummary(day: ReticChartDay, runsState: ReticRunsState): string {
  const at = day.historyEntry ? formatRunTime(day.historyEntry.at) : "";
  const dur = day.historyEntry?.minutes != null ? formatRunMinutes(day.historyEntry.minutes) : null;
  const summary = day.mark === "stopped"
    ? `Scheduled watering${at ? ` started at ${at} and` : ""} stopped early${dur ? ` after ${dur}` : ""}`
    : `Scheduled watering ran${at ? ` at ${at}` : ""}${dur ? ` for ${dur}` : ""}`;
  const suffix = runsState.kind === "loading"
    ? ". Loading per-section details…"
    : runsState.kind === "error"
      ? ". Couldn't load per-section valve history."
      : ". Per-section valve history isn't available.";
  return `${summary}${suffix}`;
}

function describeDayButton(day: ReticChartDay): string {
  const parts = [day.fullLabel];
  if (day.totalMinutes > 0) parts.push(`${formatRunMinutes(day.totalMinutes)} watered`);
  if (day.totalMinutes === 0 || hasMissingScheduleMark(day)) {
    if (day.mark === "watered") parts.push(day.historyEntry?.minutes != null ? `${formatRunMinutes(day.historyEntry.minutes)} scheduled` : "scheduled watering");
    else if (day.mark === "stopped") parts.push(day.historyEntry?.minutes != null ? `${formatRunMinutes(day.historyEntry.minutes)} schedule stopped early` : "schedule stopped early");
    else if (day.mark === "running") parts.push("watering now");
    else if (day.mark === "next") parts.push("next scheduled watering");
    else if (day.mark === "next-skip") parts.push("scheduled watering expected to skip");
    else if (day.mark === "skipped") parts.push("schedule skipped");
  }
  if (day.rainMm != null && day.rainMm >= 0.1) parts.push(`${day.rainMm.toFixed(1)} mm rain${day.isForecast ? " forecast" : ""}`);
  return parts.join(", ");
}

// Below the day labels: each day's weather icon, top temperature and any rain.
const WEATHER_ROW = 104;
const WEATHER_ICONS: Record<WeatherKind, typeof Sun> = {
  sun: Sun,
  partly: CloudSun,
  cloud: Cloud,
  fog: CloudFog,
  drizzle: CloudDrizzle,
  rain: CloudRain,
  storm: CloudLightning,
};
const WEATHER_WORDS: Record<WeatherKind, string> = {
  sun: "sunny",
  partly: "partly cloudy",
  cloud: "cloudy",
  fog: "foggy",
  drizzle: "drizzle",
  rain: "rain",
  storm: "storms",
};
// A sideways swipe this far turns the page; shorter ones are taps.
const SWIPE_PX = 60;

function describeWeather(weather: ReticWeatherDay | null): string | null {
  if (!weather) return null;
  const kind = weatherKind(weather.code);
  const parts = [kind ? WEATHER_WORDS[kind] : null, weather.maxC != null ? `top of ${Math.round(weather.maxC)}°` : null].filter(Boolean);
  return parts.length ? parts.join(", ") : null;
}

function describePlanned(day: ReticChartDay): string | null {
  const planned = day.planned;
  if (!planned) return null;
  if (planned.override === "skip") return "skipped from Cannvas";
  if (planned.totalMinutes > 0) return `${planned.override === "custom" ? "changed on Cannvas, " : ""}about ${formatRunMinutes(planned.totalMinutes)} planned`;
  return planned.reason ? `nothing planned, ${planned.reason}` : "nothing planned";
}

function showsRainPill(day: ReticChartDay): boolean {
  return day.rainMm != null && day.rainMm >= 0.1 && day.weather?.rainMm == null;
}

function WateringChart({ days, pager, onSelectDay }: { days: ReticChartDay[]; pager: ChartPager; onSelectDay: (date: string) => void }) {
  const maxMinutes = computeChartMaxMinutes(days.map((day) => ({ totalMinutes: Math.max(day.totalMinutes, day.planned?.totalMinutes ?? 0) })));
  const column = CHART.plot / Math.max(days.length, 1);
  const base = CHART.top + CHART.height;
  const todayIndex = days.findIndex((day) => day.isToday);
  const forecastStart = todayIndex >= 0 ? (todayIndex + 1) * column + 2 : null;
  const hasWeather = days.some((day) => day.weather);
  const swipe = useRef<{ x: number; y: number } | null>(null);
  // Set by a swipe so the column under the finger doesn't also open.
  const swiped = useRef(false);

  function stack(segments: { entityId: string; minutes: number }[]) {
    let yCursor = base;
    const rects = segments.map((segment, segIndex) => {
      const rawHeight = Math.max(4, (segment.minutes / maxMinutes) * CHART.height);
      const y = Math.max(CHART.top, yCursor - rawHeight);
      const height = Math.max(2, yCursor - y - 2);
      yCursor = y;
      return { entityId: segment.entityId, y, height, radius: segIndex === segments.length - 1 ? 7 : 2 };
    });
    return { rects, top: yCursor };
  }

  function select(date: string) {
    if (swiped.current) return;
    onSelectDay(date);
  }

  return (
    <div
      className="retic-chart"
      onPointerDown={(event) => {
        swiped.current = false;
        swipe.current = { x: event.clientX, y: event.clientY };
      }}
      onPointerUp={(event) => {
        const start = swipe.current;
        swipe.current = null;
        if (!start) return;
        const dx = event.clientX - start.x;
        if (Math.abs(dx) < SWIPE_PX || Math.abs(dx) < Math.abs(event.clientY - start.y)) return;
        swiped.current = true;
        // Swiping right reaches back in time, like turning back a page.
        if (dx > 0) pager.onBack();
        else pager.onForward();
      }}
      onPointerCancel={() => { swipe.current = null; }}
    >
      <div className="retic-chart-head">
        <h3>{pager.title}{pager.loading && <LoaderCircle className="spin" aria-hidden="true" />}</h3>
        <div className="retic-chart-nav">
          {pager.onToday && <button className="retic-chart-today" onClick={pager.onToday}>Back to today</button>}
          <button className="retic-day-step" onClick={pager.onBack} disabled={!pager.canBack} aria-label="Earlier week"><ChevronLeft aria-hidden="true" /></button>
          <button className="retic-day-step" onClick={pager.onForward} disabled={!pager.canForward} aria-label="Later week"><ChevronRight aria-hidden="true" /></button>
        </div>
      </div>
      <svg viewBox={`0 0 ${CHART.width} ${base + 56 + (hasWeather ? WEATHER_ROW : 0)}`} role="group" aria-label={`Watering each day, ${pager.title.toLowerCase()}`}>
        <defs><clipPath id="retic-half-drop"><rect x="0" y="12.5" width="24" height="12" /></clipPath></defs>
        {forecastStart != null && forecastStart < CHART.plot - 4 && (
          <rect className="forecast-box" x={forecastStart} y={CHART.top - 10} width={CHART.plot - forecastStart - 2} height={CHART.height + 10} rx={12} />
        )}
        {[maxMinutes / 2, maxMinutes].map((value) => {
          const y = base - (value / maxMinutes) * CHART.height;
          return (
            <g key={value}>
              <line className="grid" x1={0} x2={CHART.plot} y1={y} y2={y} />
              <text className="axis" x={CHART.plot + 10} y={y + 6}>{value} min</text>
            </g>
          );
        })}
        <line className="baseline" x1={0} x2={CHART.plot} y1={base} y2={base} />
        {days.map((day, index) => {
          const cx = index * column + column / 2;
          const x = cx - CHART.bar / 2;
          const actual = stack(day.segments);
          const hasBar = day.totalMinutes > 0 && actual.rects.length > 0;
          // A coming morning (or today's, before it starts) shows what the schedule plans, paler and dashed.
          const plan = !hasBar && day.planned && day.plannedSegments.length > 0 ? stack(day.plannedSegments) : null;
          const override = day.planned?.override ?? null;
          // The plan replaces the old "next" droplet; other marks still show as before.
          const mark = day.planned && (day.mark === "next" || day.mark === "next-skip") ? null : day.mark;
          const yCursor = plan ? plan.top : actual.top;
          // Show any schedule mark when no valve bar exists, and keep unrepresented schedule marks
          // (skipped, or watered/stopped whose valve history is missing) visible above manual bars.
          const showEmptyMark = !hasBar && !plan && mark != null;
          const showScheduleMarkOnBar = hasBar && hasMissingScheduleMark(day) && mark != null;
          // The weather row says the day's rain, so the pill only shows for days without one.
          const hasRain = showsRainPill(day);
          const markOnBarY = yCursor - 40;
          const tagY = (plan || hasBar ? yCursor - 44 : base - 30);
          const rainY = hasBar || plan
            ? (showScheduleMarkOnBar || override ? yCursor - 79 : yCursor - 56)
            : showEmptyMark || override
              ? base - 76
              : base - 38;
          const weather = day.weather;
          const kind = weatherKind(weather?.code);
          const Icon = kind ? WEATHER_ICONS[kind] : null;
          const label = [describeDayButton(day), describePlanned(day), describeWeather(weather)].filter(Boolean).join(", ");

          return (
            <g
              key={day.date}
              className={`day-col${day.isToday ? " is-today" : ""}`}
              role="button"
              tabIndex={0}
              aria-label={label}
              onClick={() => select(day.date)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  onSelectDay(day.date);
                }
              }}
            >
              <rect className="col-hit" x={index * column + 3} y={4} width={column - 6} height={base + 48 + (hasWeather ? WEATHER_ROW : 0)} rx={14} />
              {actual.rects.map((segment) => (
                <rect key={segment.entityId} x={x} y={segment.y} width={CHART.bar} height={segment.height} rx={segment.radius} fill={getZoneColor(segment.entityId)} />
              ))}
              {plan && plan.rects.map((segment) => (
                <rect key={segment.entityId} className="planned-seg" x={x} y={segment.y} width={CHART.bar} height={segment.height} rx={segment.radius} fill={getZoneColor(segment.entityId)} />
              ))}
              {plan && <rect className="planned-outline" x={x - 4} y={plan.top - 4} width={CHART.bar + 8} height={base - plan.top + 4} rx={10} />}
              {(hasBar || plan) && (
                <text className={`bar-minutes${plan ? " planned" : ""}`} x={cx} y={yCursor - 10} textAnchor="middle">
                  {plan ? `~${formatBarMinutes(day.planned?.totalMinutes ?? 0)}` : formatBarMinutes(day.totalMinutes)}
                </text>
              )}
              {override && (
                <g className={`plan-tag ${override}`}>
                  <rect x={cx - 40} y={tagY - 20} width={80} height={26} rx={13} />
                  <text x={cx} y={tagY - 2} textAnchor="middle">{override === "skip" ? "skipped" : "changed"}</text>
                </g>
              )}
              {showScheduleMarkOnBar && mark && <MarkIcon kind={mark} x={cx} y={markOnBarY} size={22} />}
              {showEmptyMark && mark && <MarkIcon kind={mark} x={cx} y={base - 25} />}
              {hasRain && day.rainMm != null && (
                <g>
                  <rect className={day.isForecast ? "rain-pill forecast" : "rain-pill"} x={cx - 28} y={rainY} width={56} height={24} rx={12} />
                  <text className="rain-pill-text" x={cx} y={rainY + 17} textAnchor="middle">{day.rainMm.toFixed(1)}</text>
                </g>
              )}
              {day.isToday ? (
                <>
                  <rect className="today-pill" x={cx - 37} y={base + 14} width={74} height={30} rx={15} />
                  <text className="today-label" x={cx} y={base + 35} textAnchor="middle">Today</text>
                </>
              ) : (
                <text className="dow-label" x={cx} y={base + 35} textAnchor="middle">{day.shortLabel}</text>
              )}
              {weather && (
                <g className="weather-cell">
                  {Icon && <Icon className={`weather-icon ${kind}`} x={cx - 17} y={base + 56} width={34} height={34} aria-hidden="true" />}
                  {weather.maxC != null && <text className="weather-temp" x={cx} y={base + 116} textAnchor="middle">{Math.round(weather.maxC)}°</text>}
                  {weather.rainMm != null && weather.rainMm >= 0.1 && (
                    <text className="weather-rain" x={cx} y={base + 142} textAnchor="middle">{weather.rainMm < 1 ? weather.rainMm.toFixed(1) : Math.round(weather.rainMm)} mm</text>
                  )}
                </g>
              )}
            </g>
          );
        })}
      </svg>
      <div className="retic-legend">
        {LEGEND_ITEMS.filter(([, label]) => label !== "Rain" || days.some(showsRainPill)).map(([color, label]) => (
          <span key={label}><i className="retic-swatch" style={{ background: color }} aria-hidden="true" />{label}</span>
        ))}
        {days.some((day) => day.plannedSegments.length > 0) && (
          <span><i className="retic-swatch planned" aria-hidden="true" />Planned</span>
        )}
      </div>
    </div>
  );
}

function summarizeDayHeader(day: ReticChartDay, startTime: string | null): string {
  const parts: string[] = [];
  const missingSchedule = hasMissingScheduleMark(day) && day.mark !== "skipped";
  if (day.totalMinutes > 0) {
    parts.push(`${formatRunMinutes(day.totalMinutes)} ${missingSchedule ? "manual" : "total"}`);
    if (day.avgMm != null && day.avgMm > 0) parts.push(`~${day.avgMm.toFixed(1)} mm`);
  }
  if (day.totalMinutes === 0 || missingSchedule) {
    if (day.mark === "watered" || day.mark === "running") {
      parts.push(day.historyEntry?.minutes != null ? `${formatRunMinutes(day.historyEntry.minutes)} scheduled` : day.mark === "running" ? "Watering now" : "Watered");
    } else if (day.mark === "stopped") {
      parts.push(day.historyEntry?.minutes != null ? `${formatRunMinutes(day.historyEntry.minutes)} · stopped early` : "Stopped early");
    }
  }
  if (day.rainMm != null && day.rainMm >= 0.1) parts.push(`${day.rainMm.toFixed(1)} mm rain${day.isForecast ? " forecast" : ""}`);
  if (parts.length > 0) return parts.join(" · ");
  if (day.mark === "next" || day.mark === "next-skip") {
    const start = startLabel(startTime);
    return start ? `Scheduled ${start}` : "Scheduled";
  }
  if (day.historyEntry?.result === "skipped") return "Skipped";
  return day.isForecast ? "No rain forecast" : "Dry day";
}

function describeSkipNote(reason: string | null): string {
  return reason ? `Scheduled watering skipped: ${reason}` : "Scheduled watering skipped";
}

function describeEmptyDay(day: ReticChartDay, retic: ReticStatus, runsState: ReticRunsState): string {
  const start = startLabel(retic.schedule?.start ?? null);
  if (day.isForecast) {
    if (day.mark === "next") {
      const modeHint = retic.schedule?.mode === "smart" ? " · Auto checks soil dryness" : "";
      return `${start ? `Scheduled ${start}` : "Watering scheduled"}${modeHint}`;
    }
    if (day.mark === "next-skip") return `${start ? `Scheduled ${start}` : "Watering scheduled"} · expected to skip for rain`;
    if (day.rainMm != null && day.rainMm >= 0.1) return `${day.rainMm.toFixed(1)} mm rain forecast`;
    return "No watering scheduled and no rain forecast";
  }
  if (day.historyEntry?.result === "skipped") return describeSkipNote(day.historyEntry.reason);
  if (day.mark === "watered" || day.mark === "stopped" || day.mark === "running") {
    return describeScheduleSummary(day, runsState);
  }
  if (runsState.kind === "loading") return "Loading watering history…";
  if (runsState.kind === "error") return "Couldn't load watering history";
  if (day.rainMm != null && day.rainMm >= 0.1) return `No watering recorded · ${day.rainMm.toFixed(1)} mm rain`;
  return "No watering recorded";
}

const FOCUSABLE_SELECTOR = 'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

function DayRunsDialog({ retic, days, selectedDate, runsState, closedSinceFetch, onSelectDate, onClose }: {
  retic: ReticStatus;
  days: ReticChartDay[];
  selectedDate: string;
  runsState: ReticRunsState;
  closedSinceFetch: string[];
  onSelectDate: (date: string) => void;
  onClose: () => void;
}) {
  const index = days.findIndex((day) => day.date === selectedDate);
  const dialogRef = useRef<HTMLElement>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement || document.activeElement instanceof SVGElement
      ? document.activeElement
      : null;
    dialogRef.current?.focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab" || !dialogRef.current) return;
      const focusable = [...dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)];
      if (focusable.length === 0) {
        event.preventDefault();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (event.shiftKey) {
        if (active === first || active === dialogRef.current || !dialogRef.current.contains(active)) {
          event.preventDefault();
          last.focus();
        }
      } else if (active === last || !dialogRef.current.contains(active)) {
        event.preventDefault();
        first.focus();
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      previousFocus?.focus();
    };
  }, []);

  if (index < 0) return null;
  const day = days[index];
  const zoneNames = new Map((retic.zones ?? []).map(({ entityId, name }) => [entityId, name]));
  const liveOpenZones = new Set((retic.zones ?? []).filter(({ open }) => open).map(({ entityId }) => entityId));
  const closedSet = new Set(closedSinceFetch);
  const nowMs = Date.now();
  const isRunLive = (entityId: string, startAt: string, open?: boolean) => {
    if (open !== true || !liveOpenZones.has(entityId) || closedSet.has(entityId)) return false;
    const startMs = Date.parse(startAt);
    return Number.isFinite(startMs) && nowMs - startMs <= MAX_LIVE_RUN_AGE_MS;
  };
  const scheduledRuns = day.runs.filter((run) => run.kind === "scheduled");
  const scheduledMinutes = scheduledRuns.reduce((sum, run) => sum + run.minutes, 0);
  const timelineLabel = day.historyEntry?.result === "stopped"
    ? "stopped early"
    : retic.schedule?.mode === "smart"
      ? "auto run"
      : "scheduled";
  const lastScheduled = scheduledRuns[scheduledRuns.length - 1];
  const missingScheduleNote = day.runs.length > 0 && scheduledRuns.length === 0
    ? day.historyEntry?.result === "skipped"
      ? describeSkipNote(day.historyEntry.reason)
      : (day.mark === "watered" || day.mark === "stopped" || day.mark === "running")
        ? describeScheduleSummary(day, runsState)
        : null
    : null;

  return (
    <div className="dialog-backdrop" role="presentation" onPointerDown={onClose}>
      <section
        ref={dialogRef}
        tabIndex={-1}
        className="dialog-card retic-day-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="retic-day-title"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <div className="retic-day-head">
          <div>
            <h2 id="retic-day-title">{day.fullLabel}</h2>
            <p className="retic-day-summary">{summarizeDayHeader(day, retic.schedule?.start ?? null)}</p>
          </div>
          <div className="retic-day-nav">
            <button
              className="retic-day-step"
              disabled={index <= 0}
              onClick={() => onSelectDate(days[index - 1].date)}
              aria-label="Previous day"
            >
              <ChevronLeft aria-hidden="true" />
            </button>
            <button
              className="retic-day-step"
              disabled={index >= days.length - 1}
              onClick={() => onSelectDate(days[index + 1].date)}
              aria-label="Next day"
            >
              <ChevronRight aria-hidden="true" />
            </button>
          </div>
        </div>

        {scheduledRuns.length > 0 && (
          <div className="retic-day-timeline">
            <div className="retic-day-track" aria-hidden="true">
              {scheduledRuns.map((run) => (
                <div
                  key={`${run.entityId}-${run.startAt}`}
                  className="retic-day-seg"
                  style={{ flex: Math.max(run.minutes, 0.5), background: getZoneColor(run.entityId) }}
                />
              ))}
            </div>
            <div className="retic-day-times">
              <span>{formatRunTime(scheduledRuns[0].startAt)}</span>
              <span>{formatRunMinutes(scheduledMinutes)} {timelineLabel}</span>
              <span>{isRunLive(lastScheduled.entityId, lastScheduled.startAt, lastScheduled.open) ? "now" : formatRunTime(lastScheduled.endAt)}</span>
            </div>
          </div>
        )}

        {missingScheduleNote && <p className="retic-day-note">{missingScheduleNote}</p>}

        {day.runs.length > 0 && runsState.kind === "error" && (
          <p className="retic-day-note">Couldn&apos;t refresh watering history. Showing last loaded runs.</p>
        )}

        {day.runs.length > 0 ? (
          <div className="retic-day-runs">
            {day.runs.map((run) => {
              const live = isRunLive(run.entityId, run.startAt, run.open);
              return (
                <div key={`${run.entityId}-${run.startAt}`} className="retic-day-row">
                  <span className="retic-day-dot" style={{ background: getZoneColor(run.entityId) }} aria-hidden="true" />
                  <div className="retic-day-row-text">
                    <strong>
                      {zoneNames.get(run.entityId) ?? run.entityId}
                      {run.kind === "manual" && <span className="retic-day-tag"> · Manual</span>}
                      {live && <span className="retic-day-live"> · Watering now</span>}
                    </strong>
                    <span>{formatRunTime(run.startAt)} – {live ? "now" : formatRunTime(run.endAt)}</span>
                  </div>
                  <div className="retic-day-dur">
                    <strong>{formatRunMinutes(run.minutes)}</strong>
                    {run.mm != null && <small>{formatMm(run.mm)}</small>}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <p className="retic-day-empty">{describeEmptyDay(day, retic, runsState)}</p>
        )}

        <button className="button primary retic-day-done" onClick={onClose}>Done</button>
      </section>
    </div>
  );
}

/** "Wed 23 Dec · 6 am" for a coming morning. */
function planDayLabel(date: string, at: string | null, start: string | null): string {
  const noon = Date.parse(`${date}T12:00:00+08:00`);
  const day = new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Perth", weekday: "short", day: "numeric", month: "short" }).format(noon).replace(",", "");
  const time = at ? formatRunTime(at).replace(":00", "") : startLabel(start)?.replace(":00", "") ?? null;
  return time ? `${day} · ${time}` : day;
}

/** A coming morning: what Auto plans and why, with each zone's minutes to change, or the morning to skip. */
function PlanDialog({ retic, date, refresh, onClose }: {
  retic: ReticStatus;
  date: string;
  refresh: () => Promise<void>;
  onClose: () => void;
}) {
  const planned: ReticPlanDay | null = (retic.plan ?? []).find((day) => day.date === date) ?? null;
  const override = planned?.override ?? null;
  const plannedZones = override === "skip" ? [] : planned?.zones ?? [];
  const emptyAtFirst = plannedZones.every(({ minutes }) => minutes <= 0) && override !== "skip";
  // An empty morning shows why first, and only offers minutes once someone asks to water it.
  const [editing, setEditing] = useState(!emptyAtFirst || override === "custom");
  const [draft, setDraft] = useState(() => planDraft(retic, planned, emptyAtFirst));
  const [saving, setSaving] = useState<"save" | "skip" | "clear" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const names = new Map((retic.zones ?? []).map(({ entityId, name }) => [entityId, name]));
  const auto = planned?.autoZones ?? (override ? [] : plannedZones);
  const dirty = editing && planDraftChanged(draft, planned);
  const busy = saving != null;
  const total = draft.reduce((sum, { minutes }) => sum + minutes, 0);
  const dayPart = getDayPart(planned ? perthTime(Date.parse(planned.at)) : retic.schedule?.start);
  const isAuto = retic.schedule?.mode !== "days";
  const title = planDayLabel(date, planned?.at ?? null, retic.schedule?.start ?? null);
  const status = override === "skip"
    ? "Skipped from Cannvas"
    : override === "custom"
      ? `Changed on Cannvas · ${formatRunMinutes(planned?.totalMinutes ?? 0)}`
      : plannedZones.length
        ? `${isAuto ? "Planned by Auto · ~" : "On the schedule · "}${formatRunMinutes(planned?.totalMinutes ?? 0)}`
        : "Nothing planned";
  // Leaving is safe while nothing's changed; otherwise only Cancel, Done or a save closes it.
  const canDismiss = !busy && !dirty;
  const dismiss = useRef(onClose);
  useEffect(() => {
    dismiss.current = canDismiss ? onClose : () => {};
  });

  useEffect(() => {
    dialogRef.current?.focus();
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") dismiss.current();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  async function send(kind: "save" | "skip" | "clear") {
    const zones = draft.filter(({ minutes }) => minutes > 0);
    const edit: ReticPlanEdit = kind === "clear" ? { date, clear: true }
      : kind === "skip" || zones.length === 0 ? { date, skip: true }
      : { date, zones };
    setError(null);
    setSaving(kind);
    try {
      await readJsonResponse(await fetch("/api/retic/plan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(edit),
        signal: AbortSignal.timeout(SAVE_LIMIT_MS),
      }), "Home Assistant didn't answer");
      await refresh();
      onClose();
    } catch (requestError) {
      setSaving(null);
      setError(requestError instanceof DOMException ? "Home Assistant didn't answer" : errorText(requestError, "Home Assistant didn't answer"));
    }
  }

  function setMinutes(entityId: string, by: number) {
    setDraft(draft.map((zone) => (zone.entityId === entityId ? { ...zone, minutes: Math.max(0, Math.min(MAX_PLAN_MINUTES, zone.minutes + by)) } : zone)));
  }

  return (
    <div className="dialog-backdrop" role="presentation" onPointerDown={() => dismiss.current()}>
      <section
        ref={dialogRef}
        tabIndex={-1}
        className="dialog-card retic-day-card retic-plan-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="retic-plan-title"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <h2 id="retic-plan-title">{title}</h2>
        <p className="retic-day-summary">{editing && dirty ? `Your change · ${total ? formatRunMinutes(total) : "nothing"}` : status}</p>
        <p className="retic-plan-why">{planWhy(retic, date)}</p>
        {!editing ? (
          <>
            <p className="retic-day-empty">{override === "skip" ? `This ${dayPart} won't water. ${isAuto ? `Auto plans the ${dayPart}s after it as usual.` : "The days after it water as usual."}` : planned?.reason ? capitaliseText(planned.reason) : isAuto ? `Auto doesn't expect the garden to need water this ${dayPart}.` : "This day is switched off."}</p>
            <button className="button secondary retic-plan-water" onClick={() => { setDraft(planDraft(retic, planned, true)); setEditing(true); }} disabled={busy}>Water this {dayPart}</button>
          </>
        ) : (
          <div className="retic-plan-zones">
            {draft.map(({ entityId, minutes }) => {
              const autoMinutes = auto.find((zone) => zone.entityId === entityId)?.minutes ?? 0;
              const name = names.get(entityId) ?? entityId;
              return (
                <div key={entityId} className={`retic-plan-zone${minutes ? "" : " left-out"}`}>
                  <div className="retic-edit-zone-text">
                    <h3>{name}</h3>
                    <small>{autoMinutes ? `${isAuto ? "Auto" : "Usually"} ${autoMinutes}${autoMinutes >= MAX_PLAN_MINUTES ? " (most)" : ""}` : `${isAuto ? "Auto" : "Usually"}: not this ${dayPart}`}</small>
                  </div>
                  <div className="car-stepper">
                    <button aria-label={`Less for ${name}`} disabled={busy || minutes <= 0} onClick={() => setMinutes(entityId, -1)}><Minus /></button>
                    <strong aria-label={`${name}: ${minutes} minutes`}>{minutes ? `${minutes} min` : "Off"}</strong>
                    <button aria-label={`More for ${name}`} disabled={busy || minutes >= MAX_PLAN_MINUTES} onClick={() => setMinutes(entityId, 1)}><Plus /></button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
        {error && <p className="retic-edit-error" role="alert">{error}</p>}
        <div className="retic-info-actions">
          {override ? (
            <button className="button secondary" onClick={() => void send("clear")} disabled={busy}>
              {saving === "clear" && <LoaderCircle className="spin" aria-hidden="true" />}
              {isAuto ? "Back to Auto" : "Back to usual"}
            </button>
          ) : plannedZones.length > 0 && (
            <button className="button secondary" onClick={() => void send("skip")} disabled={busy}>
              {saving === "skip" && <LoaderCircle className="spin" aria-hidden="true" />}
              Skip this day
            </button>
          )}
          {dirty && <button className="button secondary" onClick={onClose} disabled={busy}>Cancel</button>}
          <button className="button primary" onClick={() => (dirty ? void send("save") : onClose())} disabled={busy}>
            {saving === "save" && <LoaderCircle className="spin" aria-hidden="true" />}
            {saving === "save" ? "Saving…" : dirty ? "Save" : "Done"}
          </button>
        </div>
        {editing && <p className="retic-plan-note">Changes count for this {dayPart} only. {isAuto ? "Auto plans the rest." : "To change every week, use the schedule settings."}</p>}
      </section>
    </div>
  );
}

function capitaliseText(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const DROP = "M12 3.5c3 3.6 5.5 6.6 5.5 9.9A5.5 5.5 0 0 1 6.5 13.4C6.5 10.1 9 7.1 12 3.5Z";
const SMALL_DROP = "M12 6.5c1.9 2.3 3.4 4.1 3.4 6.1a3.4 3.4 0 0 1-6.8 0c0-2 1.5-3.8 3.4-6.1Z";

function MarkIcon({ kind, x, y, size = 34 }: { kind: RunMark; x: number; y: number; size?: number }) {
  return (
    <svg x={x - size / 2} y={y - size / 2} width={size} height={size} viewBox="0 0 24 24">
      <MarkPaths kind={kind} />
    </svg>
  );
}

/** Filled drop: watered. Half drop: stopped early. Struck drop: skipped. Ringed drop: next or running. */
function MarkPaths({ kind }: { kind: RunMark }) {
  switch (kind) {
    case "watered":
      return <path className="mark fill" d={DROP} />;
    case "stopped":
      return (
        <>
          <path className="mark solid" d={DROP} clipPath="url(#retic-half-drop)" />
          <path className="mark" d={DROP} />
        </>
      );
    case "skipped":
      return <><path className="mark muted" d={DROP} /><path className="mark muted" d="M5 5l14 14" /></>;
    case "next":
      return <><circle className="mark dashed" cx="12" cy="12" r="10.5" /><path className="mark" d={SMALL_DROP} /></>;
    case "next-skip":
      return <><circle className="mark dashed muted" cx="12" cy="12" r="10.5" /><path className="mark muted" d={SMALL_DROP} /><path className="mark muted" d="M7 7l10 10" /></>;
    case "running":
      return <><circle className="mark" cx="12" cy="12" r="10.5" /><path className="mark fill" d={SMALL_DROP} /></>;
  }
}

function ZoneRow({ zone, retic, queue, running, starting, blocked, partMinutesLeft, onTap }: {
  zone: ReticZone;
  retic: ReticStatus;
  queue: ReticQueueItem[];
  /** The queue's first zone is watering, so it can only be stopped. */
  running: boolean;
  starting: boolean;
  blocked: boolean;
  /** Minutes left in a scheduled run's part, which can be longer than the controller's 15. */
  partMinutesLeft: number | null;
  onTap: (minutes: number) => void;
}) {
  const unavailable = zone.state == null;
  const place = queue.findIndex(({ entityId }) => entityId === zone.entityId);
  const queued = place >= 0 ? queue[place] : null;
  const locked = starting || (running && place === 0);
  const status = unavailable
    ? "Unavailable"
    : starting ? "Starting…"
    : zone.open ? minutesLeftLabel(partMinutesLeft ?? zoneMinutesLeft(retic, zone))
    : null;

  return (
    <article className={`retic-zone${zone.open ? " open" : ""}${unavailable ? " unavailable" : ""}`}>
      <span className="retic-zone-number" aria-hidden="true">{zone.zone}</span>
      <div className="retic-zone-text">
        <h2>{zone.name}</h2>
        {status && <p>{starting ? <LoaderCircle className="spin" aria-hidden="true" /> : null}{status}</p>}
      </div>
      <div className="retic-zone-actions">
        {(retic.runMinutes ?? []).map((value) => {
          const picked = queued?.minutes === value;
          return (
            <button
              key={value}
              className={`retic-run${picked ? " picked" : ""}`}
              onClick={() => onTap(value)}
              disabled={blocked || locked}
              aria-label={picked
                ? `${zone.name} for ${value} minutes, number ${place + 1} in the queue. Tap to take it out.`
                : `Water ${zone.name} for ${value} minutes`}
            >
              <strong>{value}</strong>
              <small>min</small>
              {picked && <span className="retic-run-place" aria-hidden="true">{place + 1}</span>}
            </button>
          );
        })}
      </div>
    </article>
  );
}

/** The controller's own readings in one quiet line, which turns amber when one needs attention. */
function HealthLine({ retic }: { retic: ReticStatus }) {
  const rain = retic.rainDetected == null ? "Rain sensor unknown" : retic.rainDetected ? "Rain sensor wet" : "Rain sensor dry";
  const battery = retic.batteryLow ? "Backup battery low, replace the 9V"
    : retic.batteryVolts != null ? `Battery ${retic.batteryVolts.toFixed(1)} V`
    : "Battery unknown";
  const dial = `Dial on ${retic.dial ?? "unknown"}`;
  // A dial off RUN is the headline whenever it matters, so it isn't flagged twice.
  const problem = retic.batteryLow || retic.mainsProblem || retic.rainDetected == null;
  const parts = [rain, battery, dial, ...(retic.mainsProblem ? ["Mains power problem"] : [])];
  return (
    <p className={`retic-health${problem ? " warn" : ""}`}>
      {problem ? <TriangleAlert aria-hidden="true" /> : <CircleCheck aria-hidden="true" />}
      {parts.join(" · ")}
    </p>
  );
}

function ScheduleInfo({ retic, rain, refresh, startEditing, onClose }: {
  retic: ReticStatus;
  rain: HourlyRain | null;
  refresh: () => Promise<void>;
  /** Opened from the settings button: straight to the editor, and closing it closes the panel. */
  startEditing: boolean;
  onClose: () => void;
}) {
  const [editing, setEditing] = useState(startEditing);
  const schedule = retic.schedule;
  const runRain = rain ? rainAroundRun(rain, schedule?.nextRun ?? null) : null;
  const names = new Map((retic.zones ?? []).map(({ entityId, name }) => [entityId, name]));
  const order = schedule?.zones ?? [];
  return (
    // The editor has its own Cancel, so a stray touch can't throw away a draft
    // or close it mid-save (DialogBackdrop leaves forms the same way).
    <div className="dialog-backdrop" role="presentation" onPointerDown={editing ? undefined : onClose}>
      <section className={`dialog-card retic-info-card${editing ? " editing" : ""}`} role="dialog" aria-modal="true" aria-labelledby="retic-info-title" onPointerDown={(event) => event.stopPropagation()}>
        {editing ? <ScheduleEditor retic={retic} refresh={refresh} onDone={startEditing ? onClose : () => setEditing(false)} /> : (
          <>
            <h2 id="retic-info-title">{schedule ? scheduleLabel(schedule) : "No schedule"}</h2>
            {schedule?.mode === "days" ? (
              <>
                {(schedule.week ?? []).map((day, index) => isWateringDay(day) && (
                  <p key={WEEKDAYS[index]} className="retic-info-day">
                    <strong>{WEEKDAYS[index]}, {startLabel(day.start)}:</strong>{" "}
                    {day.zones.filter(({ minutes }) => minutes > 0).map(({ entityId, minutes }) => `${(names.get(entityId) ?? entityId).toLowerCase()} ${minutes} min`).join(", ")}.
                  </p>
                ))}
                <p>
                  September to May. It skips a day when {schedule.skipPastMm ?? 3} mm or more of rain fell in the 24 hours before,
                  {" "}{schedule.skipForecastMm ?? 5} mm or more is forecast for the 12 hours after, or the rain sensor is wet.
                </p>
              </>
            ) : (
              <p>
                September to May, on Sunday, Wednesday and Friday {getDayPart(schedule?.start)}s, it works out how dry each zone is from rain and
                evaporation (heat, wind and sun), and waters the ones that need it. It leaves zones the coming rain will see to, and skips when the rain sensor is wet.
              </p>
            )}
            {schedule?.mode !== "days" && (retic.dryness ?? []).length > 0 && (
              <p>
                <strong>Right now:</strong>{" "}
                {(retic.dryness ?? []).filter(({ entityId }) => order.some((zone) => zone.entityId === entityId)).map(({ entityId, minutes }) => `${(names.get(entityId) ?? entityId).toLowerCase()} ${minutes < 3 ? "is fine" : `needs ${Math.min(minutes, MAX_PLAN_MINUTES)} min`}`).join(", ")}.
              </p>
            )}
            <dl>
              <div><dt>Rain, last 24 hours</dt><dd>{formatMm(schedule?.rainLast24h)}</dd></div>
              <div><dt>Forecast, next 12 hours</dt><dd>{formatMm(schedule?.rainNext12h)}</dd></div>
              {runRain && <div><dt>24 hours before the next run</dt><dd>{formatMm(runRain.before)}</dd></div>}
              {runRain && <div><dt>12 hours after it starts</dt><dd>{formatMm(runRain.after)}</dd></div>}
            </dl>
            {schedule?.lastResult && <p><strong>Last time:</strong> {schedule.lastResult}</p>}
            <div className="retic-info-actions">
              <button className="button secondary" onClick={() => setEditing(true)} disabled={!schedule?.week || !retic.startTimes?.length}>Change schedule</button>
              <button className="button primary" onClick={onClose}>Got it</button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}

const MODES: [ReticMode, string][] = [["smart", "Auto"], ["days", "Set days"]];
const MODE_HINTS: Record<ReticMode, string> = {
  smart: "Picks the days and minutes from the weather.",
  days: "Waters the days you choose, and skips one by itself when it rains.",
};
const LEVELS: [ReticLevel, string][] = [["greener", "Greener"], ["normal", "Normal"], ["saver", "Saver"]];

// Home Assistant saves at once, but the schedule only shows once the next poll reads it back.
const SAVE_LIMIT_MS = 10_000;

/** Auto's start, level and zones, or the seven Set days, each of which opens to its own start time and minutes. */
function ScheduleEditor({ retic, refresh, onDone }: { retic: ReticStatus; refresh: () => Promise<void>; onDone: () => void }) {
  const saved = scheduleDraft(retic.schedule);
  const [draft, setDraft] = useState<ReticScheduleDraft>(saved);
  // The draft being saved, until a refresh shows Home Assistant has it.
  const [saving, setSaving] = useState<ReticScheduleDraft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const times = retic.startTimes ?? [];
  // The day of the week opened to change it, Monday 0.
  const [openDay, setOpenDay] = useState<number | null>(null);
  const at = times.indexOf(draft.start);
  const busy = saving != null;
  const dryness = new Map((retic.dryness ?? []).map((zone) => [zone.entityId, zone]));

  useEffect(() => {
    if (saving && sameSchedule(saving, saved)) onDone();
  });

  useEffect(() => {
    if (!saving) return;
    const timer = window.setTimeout(() => {
      setSaving(null);
      setError("Home Assistant didn't save the schedule. Try again.");
    }, SAVE_LIMIT_MS);
    return () => window.clearTimeout(timer);
  }, [saving]);

  async function save() {
    setError(null);
    // Set days saves Auto's settings too, so never send Auto with no zones left.
    const sent = draft.zones.length > 0 ? draft : { ...draft, zones: saved.zones };
    setSaving(sent);
    try {
      await readJsonResponse(await fetch("/api/retic/schedule", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(sent),
        signal: AbortSignal.timeout(SAVE_LIMIT_MS),
      }), "Home Assistant didn't answer");
      await refresh();
    } catch (requestError) {
      setSaving(null);
      setError(requestError instanceof DOMException ? "Home Assistant didn't answer" : errorText(requestError, "Home Assistant didn't answer"));
    }
  }

  function changeDay(index: number, day: ReticSetDay) {
    setDraft({ ...draft, week: draft.week.map((current, position) => (position === index ? day : current)) });
  }

  if (openDay != null && draft.week[openDay]) {
    return <SetDayEditor retic={retic} week={draft.week} index={openDay} onChange={changeDay} onDone={() => setOpenDay(null)} />;
  }

  const isAuto = draft.mode === "smart";
  const canSave = isAuto ? draft.zones.length > 0 && at >= 0 : draft.week.some(isWateringDay);

  return (
    <>
      <h2 id="retic-info-title">Change the schedule</h2>
      <div className="retic-edit-choice retic-edit-modes" role="radiogroup" aria-label="How it decides">
        {MODES.map(([value, label]) => (
          <button key={value} role="radio" aria-checked={draft.mode === value} className={draft.mode === value ? "on" : ""} disabled={busy} onClick={() => setDraft({ ...draft, mode: value })}>{label}</button>
        ))}
      </div>
      <p className="retic-edit-hint">{MODE_HINTS[draft.mode]}</p>
      {!isAuto && (
        <div className="retic-week">
          {draft.week.map((day, index) => (
            <div key={WEEKDAYS[index]} className={`retic-week-day${isWateringDay(day) ? "" : " left-out"}`}>
              <button className="retic-week-open" disabled={busy} onClick={() => setOpenDay(index)} aria-label={`Change ${WEEKDAYS[index]}: ${describeSetDay(day)}`}>
                <span>
                  <strong>{WEEKDAYS[index]}</strong>
                  <small>{describeSetDay(day)}</small>
                </span>
                <ChevronRight aria-hidden="true" />
              </button>
              <ZoneSwitch on={isWateringDay(day)} label={`Water on ${WEEKDAYS[index]}`} disabled={busy} onChange={(on) => changeDay(index, switchDay(day, on))} />
            </div>
          ))}
        </div>
      )}
      {isAuto && (
        <>
          <StartStepper times={times} start={draft.start} disabled={busy} onChange={(start) => setDraft({ ...draft, start })} />
          <div className="retic-edit-start">
            <span>Level</span>
            <div className="retic-edit-choice" role="radiogroup" aria-label="Level">
              {LEVELS.map(([value, label]) => (
                <button key={value} role="radio" aria-checked={draft.level === value} className={draft.level === value ? "on" : ""} disabled={busy} onClick={() => setDraft({ ...draft, level: value })}>{label}</button>
              ))}
            </div>
          </div>
          <div className="retic-edit-zones">
            {(retic.zones ?? []).map((zone) => {
              const dry = dryness.get(zone.entityId);
              const on = draft.zones.some(({ entityId }) => entityId === zone.entityId);
              return (
                <div key={zone.entityId} className={`retic-edit-zone${on ? "" : " left-out"}`}>
                  <div className="retic-edit-zone-text">
                    <h3>{zone.name}</h3>
                    {dry && <small>{dry.minutes < 3 ? "Fine right now" : `${dry.shortMm.toFixed(0)} mm dry, needs ${Math.min(dry.minutes, MAX_PLAN_MINUTES)} min`}</small>}
                  </div>
                  <ZoneSwitch
                    on={on}
                    label={`Water ${zone.name}`}
                    disabled={busy}
                    onChange={() => setDraft({
                      ...draft,
                      zones: on
                        ? draft.zones.filter(({ entityId }) => entityId !== zone.entityId)
                        : [...draft.zones, { entityId: zone.entityId, minutes: saved.zones.find(({ entityId }) => entityId === zone.entityId)?.minutes ?? 15 }],
                    })}
                  />
                </div>
              );
            })}
          </div>
        </>
      )}
      {!canSave && <p className="retic-edit-summary">{!isAuto ? "Turn on at least one day" : draft.zones.length === 0 ? "Turn on at least one zone" : "Choose a start time"}</p>}
      {error && <p className="retic-edit-error" role="alert">{error}</p>}
      <div className="retic-info-actions">
        <button className="button secondary" onClick={onDone} disabled={busy}>Cancel</button>
        <button className="button primary" onClick={() => void save()} disabled={busy || !canSave || sameSchedule(draft, saved)}>
          {busy && <LoaderCircle className="spin" aria-hidden="true" />}
          {busy ? "Saving…" : "Save"}
        </button>
      </div>
    </>
  );
}

function ZoneSwitch({ on, label, disabled, onChange }: { on: boolean; label: string; disabled: boolean; onChange: (on: boolean) => void }) {
  return (
    <button className="retic-zone-switch" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)}>
      <span />
    </button>
  );
}

function StartStepper({ times, start, disabled, onChange }: { times: string[]; start: string; disabled: boolean; onChange: (start: string) => void }) {
  return (
    <div className="retic-edit-start">
      <span>Starts</span>
      <div className="car-stepper">
        <button aria-label="Earlier" disabled={disabled || start === times[0]} onClick={() => onChange(stepStartTime(times, start, -1))}><Minus /></button>
        <strong>{startLabel(start)}</strong>
        <button aria-label="Later" disabled={disabled || start === times.at(-1)} onClick={() => onChange(stepStartTime(times, start, 1))}><Plus /></button>
      </div>
    </div>
  );
}

// Minutes go in fives here. The plan for one coming day goes in ones.
const DAY_MINUTES_STEP = 5;

/** One day of Set days: when it starts, each part's minutes, and copying it to other days. Saved with the rest of the week. */
function SetDayEditor({ retic, week, index, onChange, onDone }: {
  retic: ReticStatus;
  week: ReticSetDay[];
  index: number;
  onChange: (index: number, day: ReticSetDay) => void;
  onDone: () => void;
}) {
  const day = week[index];
  const names = new Map((retic.zones ?? []).map(({ entityId, name }) => [entityId, name]));
  const total = totalMinutes(day.zones);
  const waters = isWateringDay(day);

  function step(entityId: string, minutes: number, by: number) {
    // From 12, up goes to 15 and down to 10.
    const next = by > 0 ? Math.floor(minutes / DAY_MINUTES_STEP) + 1 : Math.ceil(minutes / DAY_MINUTES_STEP) - 1;
    onChange(index, setDayMinutes(day, entityId, next * DAY_MINUTES_STEP));
  }

  return (
    <>
      <button className="retic-week-back" onClick={onDone}><ChevronLeft aria-hidden="true" />All days</button>
      <div className="retic-day-title">
        <h2 id="retic-info-title">{WEEKDAYS[index]}</h2>
        <ZoneSwitch on={waters} label={`Water on ${WEEKDAYS[index]}`} disabled={false} onChange={(on) => onChange(index, switchDay(day, on))} />
      </div>
      <StartStepper times={retic.startTimes ?? []} start={day.start} disabled={false} onChange={(start) => onChange(index, { ...day, start })} />
      <div className="retic-edit-zones">
        {day.zones.map(({ entityId, minutes }) => {
          const name = names.get(entityId) ?? entityId;
          return (
            <div key={entityId} className={`retic-edit-zone${minutes && day.on ? "" : " left-out"}`}>
              <i className="retic-swatch" style={{ background: getZoneColor(entityId) }} aria-hidden="true" />
              <div className="retic-edit-zone-text"><h3>{name}</h3></div>
              <div className="car-stepper">
                <button aria-label={`Less for ${name}`} disabled={minutes <= 0} onClick={() => step(entityId, minutes, -1)}><Minus /></button>
                <strong aria-label={`${name}: ${minutes} minutes`}>{minutes ? `${minutes} min` : "Off"}</strong>
                <button aria-label={`More for ${name}`} disabled={minutes >= MAX_PLAN_MINUTES} onClick={() => step(entityId, minutes, 1)}><Plus /></button>
              </div>
            </div>
          );
        })}
      </div>
      <p className="retic-edit-summary">{waters ? `Waters for ${formatLongMinutes(total)}, done about ${startLabel(day.start, total)}` : `No watering on ${WEEKDAYS[index]}`}</p>
      <div className="retic-day-copy" role="group" aria-label={`Use ${WEEKDAYS[index]}'s watering on`}>
        <span>Use the same on</span>
        <div>
          {week.map((other, position) => {
            const same = position !== index && sameSetDay(day, other);
            return (
              <button key={WEEKDAYS[position]} className={same ? "on" : ""} disabled={position === index || same || !waters} onClick={() => onChange(position, day)} aria-label={same ? `${WEEKDAYS[position]} is the same` : WEEKDAYS[position]}>
                {WEEKDAYS[position].slice(0, 3)}
              </button>
            );
          })}
        </div>
      </div>
      <div className="retic-info-actions">
        <button className="button primary" onClick={onDone}>Done</button>
      </div>
    </>
  );
}
