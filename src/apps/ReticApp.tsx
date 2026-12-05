import { ChevronLeft, ChevronRight, CircleCheck, Info, ListX, LoaderCircle, Minus, Plus, RotateCcw, Settings, Square, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { errorText, readJsonResponse } from "../lib/http";
import {
  buildReticChartDays,
  computeChartMaxMinutes,
  editQueue,
  everyLabel,
  formatBarMinutes,
  formatMm,
  formatRunMinutes,
  formatRunTime,
  getZoneColor,
  minutesLeftLabel,
  predictedSkip,
  type ReticChartDay,
  type ReticOutlook,
  reticOutlook,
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
import { useRetic } from "../lib/useRetic";
import { useReticRain } from "../lib/useReticRain";
import { type ReticRunsState, useReticRuns } from "../lib/useReticRuns";

type QueueEdit = { id: number; edit: ReticQueueEdit };

// Home Assistant opens or closes the valve a second or two after the request.
const REFRESH_AFTER_MS = [1500, 4000];
const PENDING_LIMIT_MS = 10_000;

export function ReticApp() {
  const { state, refresh } = useRetic(5000);
  const rain = useReticRain();
  const { runsState, refresh: refreshRuns } = useReticRuns();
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
    if (stopping && !anyOpen && !retic.queue?.length) setStopping(false);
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
  const waitingCount = running ? Math.max(queue.length - 1, 0) : queue.length;
  const runRain = retic && rain ? rainAroundRun(rain, retic.schedule?.nextRun ?? null) : null;
  const willSkip = retic ? predictedSkip(retic, runRain) != null : false;
  const chartDays = retic?.configured ? buildReticChartDays({ retic, rainDays: rain ? dailyRain(rain) : [], runs: runsState.runs, willSkip }) : [];

  function openDayDetail(date: string) {
    setSelectedDate(date);
    void refreshRuns();
  }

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
            switchPending={switchPending}
            onSwitch={(enabled) => void setEnabled(enabled)}
            onInfo={() => setPanel("info")}
            onSettings={() => setPanel("edit")}
            onSelectDay={openDayDetail}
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
                onTap={(minutes) => changeQueue(tapEdit(queue, zone.entityId, minutes))}
              />
            ))}
          </div>
          {/* Under the zones, so it showing up never moves a button about to be tapped. */}
          {(anyOpen || queue.length > 0 || stopping) && (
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
              runsState={runsState}
              closedSinceFetch={closedTracker.fetchedAt === runsState.fetchedAt ? closedTracker.closed : []}
              onSelectDate={setSelectedDate}
              onClose={() => setSelectedDate(null)}
            />
          )}
        </>
      )}
    </section>
  );
}

function AnswerCard({ retic, rain, chartDays, switchPending, onSwitch, onInfo, onSettings, onSelectDay }: {
  retic: ReticStatus;
  rain: HourlyRain | null;
  chartDays: ReticChartDay[];
  /** The state the switch is being moved to, or null. */
  switchPending: boolean | null;
  onSwitch: (enabled: boolean) => void;
  onInfo: () => void;
  onSettings: () => void;
  onSelectDay: (date: string) => void;
}) {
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
          <button className="retic-settings" onClick={onSettings} disabled={!retic.schedule || !retic.startTimes?.length} aria-label="Change the schedule"><Settings aria-hidden="true" /></button>
          <MasterSwitch enabled={retic.enabled ?? null} pending={switchPending} onChange={onSwitch} />
        </div>
      </div>
      <WateringChart days={chartDays} onSelectDay={onSelectDay} />
    </article>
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

function WateringChart({ days, onSelectDay }: { days: ReticChartDay[]; onSelectDay: (date: string) => void }) {
  const maxMinutes = computeChartMaxMinutes(days);
  const column = CHART.plot / Math.max(days.length, 1);
  const base = CHART.top + CHART.height;
  const todayIndex = days.findIndex((day) => day.isToday);
  const forecastStart = todayIndex >= 0 ? (todayIndex + 1) * column + 2 : null;

  return (
    <div className="retic-chart">
      <svg viewBox={`0 0 ${CHART.width} ${base + 56}`} role="group" aria-label="Watering each day for the last seven days and the next three">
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
          let yCursor = base;
          const segments = day.segments.map((segment, segIndex) => {
            const rawHeight = Math.max(4, (segment.minutes / maxMinutes) * CHART.height);
            const y = Math.max(CHART.top, yCursor - rawHeight);
            const actualHeight = Math.max(2, yCursor - y - 2);
            yCursor = y;
            return {
              entityId: segment.entityId,
              y,
              height: actualHeight,
              radius: segIndex === day.segments.length - 1 ? 7 : 2,
            };
          });
          const hasBar = day.totalMinutes > 0 && segments.length > 0;
          // Show any schedule mark when no valve bar exists, and keep unrepresented schedule marks
          // (skipped, or watered/stopped whose valve history is missing) visible above manual bars.
          const showEmptyMark = !hasBar && day.mark != null;
          const showScheduleMarkOnBar = hasBar && hasMissingScheduleMark(day) && day.mark != null;
          const hasRain = day.rainMm != null && day.rainMm >= 0.1;
          const markOnBarY = yCursor - 40;
          const rainY = hasBar
            ? (showScheduleMarkOnBar ? yCursor - 79 : yCursor - 56)
            : showEmptyMark
              ? base - 76
              : base - 38;

          return (
            <g
              key={day.date}
              className={`day-col${day.isToday ? " is-today" : ""}`}
              role="button"
              tabIndex={0}
              aria-label={describeDayButton(day)}
              onClick={() => onSelectDay(day.date)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  onSelectDay(day.date);
                }
              }}
            >
              <rect className="col-hit" x={index * column + 3} y={4} width={column - 6} height={base + 48} rx={14} />
              {segments.map((segment) => (
                <rect
                  key={segment.entityId}
                  x={x}
                  y={segment.y}
                  width={CHART.bar}
                  height={segment.height}
                  rx={segment.radius}
                  fill={getZoneColor(segment.entityId)}
                />
              ))}
              {hasBar && (
                <text className="bar-minutes" x={cx} y={yCursor - 10} textAnchor="middle">
                  {formatBarMinutes(day.totalMinutes)}
                </text>
              )}
              {showScheduleMarkOnBar && day.mark && <MarkIcon kind={day.mark} x={cx} y={markOnBarY} size={22} />}
              {showEmptyMark && day.mark && <MarkIcon kind={day.mark} x={cx} y={base - 25} />}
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
            </g>
          );
        })}
      </svg>
      <div className="retic-legend">
        {LEGEND_ITEMS.map(([color, label]) => (
          <span key={label}><i className="retic-swatch" style={{ background: color }} aria-hidden="true" />{label}</span>
        ))}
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

function ZoneRow({ zone, retic, queue, running, starting, blocked, onTap }: {
  zone: ReticZone;
  retic: ReticStatus;
  queue: ReticQueueItem[];
  /** The queue's first zone is watering, so it can only be stopped. */
  running: boolean;
  starting: boolean;
  blocked: boolean;
  onTap: (minutes: number) => void;
}) {
  const unavailable = zone.state == null;
  const place = queue.findIndex(({ entityId }) => entityId === zone.entityId);
  const queued = place >= 0 ? queue[place] : null;
  const locked = starting || (running && place === 0);
  const status = unavailable
    ? "Unavailable"
    : starting ? "Starting…"
    : zone.open ? minutesLeftLabel(zoneMinutesLeft(retic, zone))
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
            <h2 id="retic-info-title">{schedule ? scheduleLabel(schedule.everyDays, schedule.start, schedule.mode) : "No schedule"}</h2>
            {schedule?.mode === "fixed" ? (
              <p>
                September to May: {order.map(({ entityId, minutes }, index) => `${index === 0 ? "" : "then "}${(names.get(entityId) ?? entityId).toLowerCase()} for ${minutes ?? "?"} min`).join(", ")}.
                {order.length > 0 && ` ${totalMinutes(order)} min in all.`} It skips when {schedule.skipPastMm ?? 3} mm or more fell in the 24 hours before,
                {" "}{schedule.skipForecastMm ?? 5} mm or more is forecast for the 12 hours after, or the rain sensor is wet.
              </p>
            ) : schedule?.mode === "days" ? (
              <p>
                September to May, each zone gets what rain and evaporation (heat, wind and sun) say it&apos;s short, up to 15 min.
                It skips when {schedule.skipForecastMm ?? 5} mm or more is forecast for the 12 hours after, or the rain sensor is wet.
              </p>
            ) : (
              <p>
                September to May, it works out how dry each zone is from rain and evaporation (heat, wind and sun), and waters the
                ones that need it that morning. It leaves zones the coming rain will see to, and skips when the rain sensor is wet.
              </p>
            )}
            {schedule?.mode !== "fixed" && (retic.dryness ?? []).length > 0 && (
              <p>
                <strong>Right now:</strong>{" "}
                {(retic.dryness ?? []).filter(({ entityId }) => order.some((zone) => zone.entityId === entityId)).map(({ entityId, minutes }) => `${(names.get(entityId) ?? entityId).toLowerCase()} ${minutes < 3 ? "is fine" : `needs ${Math.min(minutes, 15)} min`}`).join(", ")}.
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
              <button className="button secondary" onClick={() => setEditing(true)} disabled={!schedule || !retic.startTimes?.length}>Change schedule</button>
              <button className="button primary" onClick={onClose}>Got it</button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}

const MODES: [ReticMode, string][] = [["smart", "Auto"], ["days", "Set days"], ["fixed", "Manual"]];
const MODE_HINTS: Record<ReticMode, string> = {
  smart: "Waters when the garden needs it.",
  days: "Waters every few days, as much as each zone needs.",
  fixed: "Waters every few days for the minutes you pick.",
};
const LEVELS: [ReticLevel, string][] = [["greener", "Greener"], ["normal", "Normal"], ["saver", "Saver"]];

// Home Assistant saves at once, but the schedule only shows once the next poll reads it back.
const SAVE_LIMIT_MS = 10_000;

/** The schedule's start time and zones, picked the same way as the queue: tap zones in the order to water them. */
function ScheduleEditor({ retic, refresh, onDone }: { retic: ReticStatus; refresh: () => Promise<void>; onDone: () => void }) {
  const saved = scheduleDraft(retic.schedule);
  const [draft, setDraft] = useState<ReticScheduleDraft>(saved);
  // The draft being saved, until a refresh shows Home Assistant has it.
  const [saving, setSaving] = useState<ReticScheduleDraft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const times = retic.startTimes ?? [];
  const at = times.indexOf(draft.start);
  const minutes = totalMinutes(draft.zones);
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
    setSaving(draft);
    try {
      await readJsonResponse(await fetch("/api/retic/schedule", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(draft),
        signal: AbortSignal.timeout(SAVE_LIMIT_MS),
      }), "Home Assistant didn't answer");
      await refresh();
    } catch (requestError) {
      setSaving(null);
      setError(requestError instanceof DOMException ? "Home Assistant didn't answer" : errorText(requestError, "Home Assistant didn't answer"));
    }
  }

  // A start the page doesn't offer (set some other way) snaps to the nearest one it does.
  function step(by: number) {
    const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
    const nearest = times.reduce((best, time, index) => (Math.abs(minutesOf(time) - minutesOf(draft.start)) < Math.abs(minutesOf(times[best]) - minutesOf(draft.start)) ? index : best), 0);
    const next = at >= 0 ? times[Math.min(Math.max(at + by, 0), times.length - 1)] : times[nearest];
    if (next) setDraft({ ...draft, start: next });
  }

  return (
    <>
      <h2 id="retic-info-title">Change the schedule</h2>
      <div className="retic-edit-choice retic-edit-modes" role="radiogroup" aria-label="How it decides">
        {MODES.map(([value, label]) => (
          <button key={value} role="radio" aria-checked={draft.mode === value} className={draft.mode === value ? "on" : ""} disabled={busy} onClick={() => setDraft({ ...draft, mode: value })}>{label}</button>
        ))}
      </div>
      <p className="retic-edit-hint">{MODE_HINTS[draft.mode]}</p>
      <div className="retic-edit-start">
        <span>Starts</span>
        <div className="car-stepper">
          <button aria-label="Earlier" disabled={busy || at === 0} onClick={() => step(-1)}><Minus /></button>
          <strong>{startLabel(draft.start)}</strong>
          <button aria-label="Later" disabled={busy || at === times.length - 1} onClick={() => step(1)}><Plus /></button>
        </div>
      </div>
      {draft.mode !== "smart" && (
        <div className="retic-edit-start">
          <span>Waters</span>
          <div className="car-stepper">
            <button aria-label="More often" disabled={busy || draft.everyDays <= 1} onClick={() => setDraft({ ...draft, everyDays: draft.everyDays - 1 })}><Minus /></button>
            <strong>{everyLabel(draft.everyDays).toLowerCase()}</strong>
            <button aria-label="Less often" disabled={busy || draft.everyDays >= 7} onClick={() => setDraft({ ...draft, everyDays: draft.everyDays + 1 })}><Plus /></button>
          </div>
        </div>
      )}
      {draft.mode !== "fixed" && (
        <div className="retic-edit-start">
          <span>Level</span>
          <div className="retic-edit-choice" role="radiogroup" aria-label="Level">
            {LEVELS.map(([value, label]) => (
              <button key={value} role="radio" aria-checked={draft.level === value} className={draft.level === value ? "on" : ""} disabled={busy} onClick={() => setDraft({ ...draft, level: value })}>{label}</button>
            ))}
          </div>
        </div>
      )}
      {draft.mode === "fixed" && <p className="retic-edit-hint">Tap zones in the order to water them.</p>}
      <div className="retic-edit-zones">
        {(retic.zones ?? []).map((zone) => {
          const place = draft.zones.findIndex(({ entityId }) => entityId === zone.entityId);
          if (draft.mode !== "fixed") {
            const dry = dryness.get(zone.entityId);
            const on = place >= 0;
            return (
              <div key={zone.entityId} className={`retic-edit-zone${on ? "" : " left-out"}`}>
                <div className="retic-edit-zone-text">
                  <h3>{zone.name}</h3>
                  {dry && <small>{dry.minutes < 3 ? "Fine right now" : `${dry.shortMm.toFixed(0)} mm dry, needs ${Math.min(dry.minutes, 15)} min`}</small>}
                </div>
                <button
                  className="retic-zone-switch"
                  role="switch"
                  aria-checked={on}
                  aria-label={`Water ${zone.name}`}
                  disabled={busy}
                  onClick={() => setDraft({
                    ...draft,
                    zones: on
                      ? draft.zones.filter(({ entityId }) => entityId !== zone.entityId)
                      : [...draft.zones, { entityId: zone.entityId, minutes: saved.zones.find(({ entityId }) => entityId === zone.entityId)?.minutes ?? 15 }],
                  })}
                >
                  <span />
                </button>
              </div>
            );
          }
          return (
            <div key={zone.entityId} className={`retic-edit-zone${place < 0 ? " left-out" : ""}`}>
              <div className="retic-edit-zone-text">
                <h3>{zone.name}</h3>
              </div>
              <div className="retic-zone-actions">
                {(retic.runMinutes ?? []).map((value) => {
                  const picked = place >= 0 && draft.zones[place].minutes === value;
                  return (
                    <button
                      key={value}
                      className={`retic-run${picked ? " picked" : ""}`}
                      disabled={busy}
                      onClick={() => setDraft({ ...draft, zones: editQueue(draft.zones, tapEdit(draft.zones, zone.entityId, value), false) })}
                      aria-label={picked
                        ? `${zone.name} for ${value} minutes, number ${place + 1} in the schedule. Tap to leave it out.`
                        : `${zone.name} for ${value} minutes`}
                    >
                      <strong>{value}</strong>
                      <small>min</small>
                      {picked && <span className="retic-run-place" aria-hidden="true">{place + 1}</span>}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
      {draft.mode === "fixed" ? (
        <p className="retic-edit-summary">
          {draft.zones.length === 0
            ? "Pick at least one zone"
            : `${draft.zones.length} ${draft.zones.length === 1 ? "zone" : "zones"}, ${minutes} min, done about ${startLabel(draft.start, minutes)}`}
          {draft.zones.length > 0 && (
            <button className="retic-edit-reset" onClick={() => setDraft({ ...draft, zones: [] })} disabled={busy}>
              <RotateCcw aria-hidden="true" />
              Start again
            </button>
          )}
        </p>
      ) : draft.zones.length === 0 && <p className="retic-edit-summary">Turn on at least one zone</p>}
      {error && <p className="retic-edit-error" role="alert">{error}</p>}
      <div className="retic-info-actions">
        <button className="button secondary" onClick={onDone} disabled={busy}>Cancel</button>
        <button className="button primary" onClick={() => void save()} disabled={busy || draft.zones.length === 0 || at < 0 || sameSchedule(draft, saved)}>
          {busy && <LoaderCircle className="spin" aria-hidden="true" />}
          {busy ? "Saving…" : "Save"}
        </button>
      </div>
    </>
  );
}
