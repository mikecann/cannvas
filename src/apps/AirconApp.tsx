import { Droplets, Fan, Flame, LoaderCircle, Minus, Plus, Snowflake } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { DialogBackdrop } from "../components/DialogBackdrop";
import { type AirconPower, drawKw, estimateRun, estimateText, forecastEnd, sunCoversUntil, todayText } from "../lib/airconPower";
import { useAirconPower } from "../lib/useAirconPower";
import { AirconSunChart } from "./AirconSunChart";
import { errorText, readJsonResponse } from "../lib/http";
import { useMinuteClock } from "../lib/useMinuteClock";
import {
  AIRCON_MAX_TEMP,
  AIRCON_MIN_TEMP,
  AIRCON_TIMER_HOURS,
  AIRCON_TIMER_MAX_MINUTES,
  type AirconChanges,
  type AirconFan,
  type AirconMode,
  type AirconStatus,
  clampSetpoint,
  clockText,
  timeLeftText,
  turnOnMode,
  useAircon,
} from "../lib/aircon";

// The ducted Daikin in the roof, through the Faikin. Turning it on asks how
// long for; Home Assistant turns it off when the time's up.
const VIEW_KEY = "cannvas-aircon-view";
type View = "simple" | "power";

function readView(): View {
  try {
    return localStorage.getItem(VIEW_KEY) === "power" ? "power" : "simple";
  } catch {
    return "simple";
  }
}

export function AirconApp() {
  const aircon = useAircon(5000);
  const status = aircon.state.kind === "ready" ? aircon.state.aircon : null;
  // Power adds the spare sun chart and what each run would cost. Remembered.
  const [view, setView] = useState<View>(readView);
  const powerState = useAirconPower(30_000, view === "power" && Boolean(status?.available));
  const power = view === "power" && powerState.kind === "ready" && powerState.power.configured ? powerState.power : null;

  function choose(next: View) {
    setView(next);
    try {
      localStorage.setItem(VIEW_KEY, next);
    } catch {
      // Private storage full or off: it just won't be remembered.
    }
  }

  return (
    <section className="aircon-app">
      <div className="aircon-head">
        <h1>Aircon</h1>
        <div className="aircon-view" role="radiogroup" aria-label="View">
          {(["simple", "power"] as const).map((option) => (
            <button key={option} type="button" role="radio" aria-checked={view === option} className={view === option ? "is-current" : ""} onClick={() => choose(option)}>
              {option === "simple" ? "Simple" : "Power"}
            </button>
          ))}
        </div>
      </div>
      {aircon.state.kind === "loading" && <div className="car-message">Checking the aircon…</div>}
      {aircon.state.kind === "error" && <div className="car-message">{aircon.state.message}</div>}
      {status && !status.configured && <div className="car-message">Connect Home Assistant in Home controls to see the aircon.</div>}
      {status?.configured && !status.available && <div className="car-message">Can't reach the aircon. The Faikin in the roof may be offline.</div>}
      {status?.configured && status.available && (
        <AirconControls aircon={status} refresh={aircon.refresh} power={power} powerError={view === "power" && powerState.kind === "error" ? powerState.message : null} />
      )}
    </section>
  );
}

const ACTION_LIMIT_MS = 10_000;
// Taps on the temperature land at once; the save waits for a pause.
const SETPOINT_SAVE_DELAY_MS = 800;
const HOUR_MINUTES = 60;
// -1 h never leaves less than this, so it can't turn off by surprise.
const MIN_TIMER_MINUTES = 5;
// A timer change shows straight away until Home Assistant reports one this close.
const TIMER_MATCH_MS = 2 * 60_000;

type OnMode = Exclude<AirconMode, "off">;
const MODES: { mode: OnMode; label: string; Icon: typeof Snowflake }[] = [
  { mode: "cool", label: "Cool", Icon: Snowflake },
  { mode: "dry", label: "Dry", Icon: Droplets },
  { mode: "heat", label: "Heat", Icon: Flame },
  { mode: "fan_only", label: "Fan", Icon: Fan },
];
const FANS: { fan: AirconFan; label: string }[] = [
  { fan: "low", label: "Low" },
  { fan: "medium", label: "Medium" },
  { fan: "high", label: "High" },
];
const RUNNING: Record<AirconMode, string> = { off: "Off", cool: "Cooling", dry: "Drying", heat: "Heating", fan_only: "Fan only" };
const RUN_NAME: Record<OnMode, string> = { cool: "Cooling", dry: "Drying", heat: "Heating", fan_only: "Fan only" };
const FOR_HOW_LONG: Record<OnMode, string> = { cool: "Cool for how long?", dry: "Dry for how long?", heat: "Heat for how long?", fan_only: "Fan for how long?" };

type Shown = Omit<AirconChanges, "timerMinutes">;

function degrees(value: number | null | undefined) {
  return value == null ? "–" : `${Math.round(value)}°`;
}

type ControlsProps = {
  aircon: AirconStatus;
  refresh: () => void | Promise<void>;
  /** Set in the Power view. */
  power: AirconPower | null;
  powerError: string | null;
};

function AirconControls({ aircon, refresh, power, powerError }: ControlsProps) {
  // Changes not yet read back from Home Assistant, shown straight away.
  const [draft, setDraft] = useState<Shown>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The mode "Turn on" uses. Home Assistant can't hold one while it's off.
  const [nextMode, setNextMode] = useState<OnMode | null>(null);
  // The "how long?" sheet: turning on, or adding a timer while it runs.
  const [asking, setAsking] = useState<"turn-on" | "timer" | null>(null);
  // A timer change not yet read back: the time it turns off, or null for none.
  const [pendingOffAt, setPendingOffAt] = useState<{ at: number | null } | null>(null);
  const pendingTimer = useRef<number | undefined>(undefined);
  const now = useMinuteClock().getTime();
  const saveTimer = useRef<number | undefined>(undefined);
  const giveUpTimer = useRef<number | undefined>(undefined);
  const latest = useRef<Shown>({});
  const unsent = useRef<AirconChanges | null>(null);
  const current = useRef(aircon);
  useEffect(() => { current.current = aircon; });
  useEffect(() => () => {
    window.clearTimeout(saveTimer.current);
    window.clearTimeout(giveUpTimer.current);
    window.clearTimeout(pendingTimer.current);
    // Leaving straight after a tap mustn't drop it.
    if (unsent.current) {
      void fetch("/api/aircon", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(unsent.current),
        keepalive: true,
      }).catch(() => undefined);
    }
  }, []);

  const reportedOffAt = aircon.offAt ? Date.parse(aircon.offAt) : null;

  function change(next: AirconChanges, delay = 0) {
    setError(null);
    const { timerMinutes, ...shownPart } = next;
    // Earlier changes Home Assistant has since reported are done with, so they
    // can't hide a later change made elsewhere (the timer, the wall controller).
    const reportedNow: Shown = { mode: current.current.mode ?? undefined, setpoint: current.current.setpoint ?? undefined, fan: current.current.fan ?? undefined };
    const stillUnsaved = Object.fromEntries(Object.entries(latest.current).filter(([key, value]) => reportedNow[key as keyof Shown] !== value));
    const merged = { ...stillUnsaved, ...shownPart };
    latest.current = merged;
    // Only what hasn't been sent yet goes, so an earlier change isn't sent again.
    const toSend = { ...unsent.current, ...next };
    unsent.current = toSend;
    setDraft(merged);
    if (timerMinutes !== undefined) {
      // Shown until Home Assistant reports it, or gives up.
      setPendingOffAt({ at: timerMinutes ? now + timerMinutes * 60_000 : null });
      window.clearTimeout(pendingTimer.current);
      pendingTimer.current = window.setTimeout(() => setPendingOffAt(null), ACTION_LIMIT_MS);
    }
    window.clearTimeout(saveTimer.current);
    window.clearTimeout(giveUpTimer.current);
    saveTimer.current = window.setTimeout(() => void save(toSend, merged), delay);
  }

  // `changes` goes to Home Assistant; `shown` is every change still on screen.
  async function save(changes: AirconChanges, shown: Shown) {
    if (unsent.current === changes) unsent.current = null;
    setSaving(true);
    try {
      await readJsonResponse(await fetch("/api/aircon", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(changes),
        signal: AbortSignal.timeout(ACTION_LIMIT_MS),
      }), "Home Assistant didn't answer");
      void refresh();
      // By now the poll has read it back. Let go of the draft either way.
      giveUpTimer.current = window.setTimeout(() => {
        if (latest.current !== shown) return;
        setDraft({});
        latest.current = {};
        const reported: Shown = { mode: current.current.mode ?? undefined, setpoint: current.current.setpoint ?? undefined, fan: current.current.fan ?? undefined };
        if (Object.entries(shown).some(([key, value]) => reported[key as keyof Shown] !== value)) {
          setError("The aircon didn't take that. Try again.");
        }
      }, ACTION_LIMIT_MS);
    } catch (err) {
      if (latest.current === shown) {
        setDraft({});
        latest.current = {};
      }
      setPendingOffAt(null);
      const message = err instanceof DOMException ? "Home Assistant didn't answer" : errorText(err, "Home Assistant didn't answer");
      setError(message);
    } finally {
      setSaving(false);
    }
  }

  const reported: Shown = { mode: aircon.mode ?? undefined, setpoint: aircon.setpoint ?? undefined, fan: aircon.fan ?? undefined };
  const unsaved = Object.fromEntries(Object.entries(draft).filter(([key, value]) => reported[key as keyof Shown] !== value)) as Shown;
  const shown = { ...reported, ...unsaved };
  const busy = saving || Object.keys(unsaved).length > 0;
  const mode = shown.mode ?? "off";
  const on = mode !== "off";
  const setpoint = shown.setpoint ?? null;
  // Switching between on and off, rather than between modes.
  const switching = unsaved.mode !== undefined && (unsaved.mode === "off") !== ((aircon.mode ?? "off") === "off");
  const chosenMode: OnMode = on ? mode as OnMode : nextMode ?? turnOnMode(aircon.inside);
  const pendingMatched = pendingOffAt !== null && (pendingOffAt.at === null
    ? reportedOffAt === null
    : reportedOffAt !== null && Math.abs(reportedOffAt - pendingOffAt.at) < TIMER_MATCH_MS);
  const offAt = !on ? null : pendingOffAt && !pendingMatched ? pendingOffAt.at : reportedOffAt;
  const minutesLeft = offAt === null ? null : Math.round((offAt - now) / 60_000);

  function chooseHowLong(minutes: number) {
    const turningOn = asking === "turn-on";
    setAsking(null);
    if (turningOn) change({ mode: chosenMode, timerMinutes: minutes });
    else change({ timerMinutes: minutes });
  }

  function shiftTimer(minutes: number) {
    if (minutesLeft === null) return;
    change({ timerMinutes: Math.min(AIRCON_TIMER_MAX_MINUTES, Math.max(MIN_TIMER_MINUTES, minutesLeft + minutes)) });
  }

  let detail = `${degrees(aircon.inside)} inside · ${degrees(aircon.outside)} outside`;
  if (on && (mode === "cool" || mode === "heat") && aircon.compressor === false) detail += " · resting";
  const timerEnded = !on && aircon.timerEndedAt ? new Date(aircon.timerEndedAt) : null;

  return (
    <>
      <div className={`aircon-power${on ? " is-on" : ""}`}>
        <div className="aircon-power-top">
          <div>
            <strong>{RUNNING[mode]}</strong>
            <span>{detail}</span>
            {timerEnded && <span>The timer turned it off at {clockText(timerEnded)}</span>}
            {error && <span className="lights-error">{error}</span>}
          </div>
          {!on && (
            <button type="button" className="aircon-on-button" disabled={switching} onClick={() => setAsking("turn-on")}>
              {switching ? <><LoaderCircle className="spin" /> Turning on</> : "Turn on"}
            </button>
          )}
        </div>
        {on && (
          <div className="aircon-timer">
            <div>
              <strong>{offAt === null ? "On until you turn it off" : `Off at ${clockText(new Date(offAt))}`}</strong>
              {offAt !== null && <span>{timeLeftText(offAt - now)}</span>}
            </div>
            <div className="aircon-timer-actions">
              {offAt === null ? (
                <button type="button" onClick={() => setAsking("timer")}>Set a timer</button>
              ) : (
                <>
                  <button type="button" aria-label="An hour less" disabled={minutesLeft === null || minutesLeft - HOUR_MINUTES < MIN_TIMER_MINUTES} onClick={() => shiftTimer(-HOUR_MINUTES)}>−1 h</button>
                  <button type="button" aria-label="An hour more" disabled={minutesLeft === null || minutesLeft + HOUR_MINUTES > AIRCON_TIMER_MAX_MINUTES} onClick={() => shiftTimer(HOUR_MINUTES)}>+1 h</button>
                </>
              )}
              <button type="button" className="aircon-off-button" disabled={switching} onClick={() => {
                // Turning on again from here starts in the same mode.
                setNextMode(mode as OnMode);
                change({ mode: "off" });
              }}>
                {switching ? <><LoaderCircle className="spin" /> Turning off</> : "Turn off"}
              </button>
            </div>
          </div>
        )}
      </div>

      {power && <AirconSunCard power={power} mode={chosenMode} running={on} now={now} />}
      {!power && powerError && <div className="car-message">{powerError}</div>}

      <div className={`aircon-setpoint${mode === "fan_only" ? " is-muted" : ""}`}>
        <span>{mode === "fan_only" ? "Fan only ignores the temperature" : "Set to"}</span>
        <div className="aircon-setpoint-row">
          <button type="button" aria-label="Cooler" disabled={setpoint == null || setpoint <= AIRCON_MIN_TEMP} onClick={() => setpoint != null && change({ setpoint: clampSetpoint(setpoint - 1) }, SETPOINT_SAVE_DELAY_MS)}><Minus /></button>
          <strong>{setpoint == null ? "–" : <>{Math.round(setpoint)}<small>°</small></>}</strong>
          <button type="button" aria-label="Warmer" disabled={setpoint == null || setpoint >= AIRCON_MAX_TEMP} onClick={() => setpoint != null && change({ setpoint: clampSetpoint(setpoint + 1) }, SETPOINT_SAVE_DELAY_MS)}><Plus /></button>
        </div>
      </div>

      <div className="aircon-options">
        <strong>Mode</strong>
        <div className="aircon-choice" role="radiogroup" aria-label="Mode">
          {MODES.map(({ mode: option, label, Icon }) => (
            <button
              key={option}
              type="button"
              role="radio"
              aria-checked={chosenMode === option}
              className={chosenMode === option ? "is-current" : ""}
              onClick={() => {
                if (!on) setNextMode(option);
                else if (mode !== option) change({ mode: option });
              }}
            >
              <Icon aria-hidden="true" /> {label}
            </button>
          ))}
        </div>
        <strong>Fan</strong>
        <div className="aircon-choice" role="radiogroup" aria-label="Fan">
          {FANS.map(({ fan, label }) => (
            <button key={fan} type="button" role="radio" aria-checked={shown.fan === fan} className={shown.fan === fan ? "is-current" : ""} onClick={() => shown.fan !== fan && change({ fan })}>
              {label}
            </button>
          ))}
        </div>
        {busy && !switching && <small><LoaderCircle className="spin" aria-hidden="true" /> Saving</small>}
      </div>

      {asking && (
        <DialogBackdrop onDismiss={() => setAsking(null)}>
          <section className="aircon-how-long" role="dialog" aria-modal="true" aria-labelledby="aircon-how-long-title">
            <h2 id="aircon-how-long-title">{asking === "turn-on" ? FOR_HOW_LONG[chosenMode] : "Turn off in"}</h2>
            <div className="aircon-how-long-grid">
              {AIRCON_TIMER_HOURS.map((hours) => {
                const estimate = power ? estimateText(estimateRun(power, drawKw(power, chosenMode), hours, now)) : null;
                return (
                  <button key={hours} type="button" className={estimate ? "has-estimate" : undefined} onClick={() => chooseHowLong(hours * HOUR_MINUTES)}>
                    <span>{hours}<small>{hours === 1 ? "hour" : "hours"}</small></span>
                    {estimate && <em><span>{estimate.total}</span><span className={estimate.fromGrid ? "grid" : "sun"}>{estimate.grid}</span></em>}
                  </button>
                );
              })}
              {asking === "turn-on" && (
                <button type="button" className="is-wide" onClick={() => chooseHowLong(0)}>
                  Until I turn it off{power && <em>{drawKw(power, chosenMode)} kW while it runs flat out</em>}
                </button>
              )}
            </div>
            {power && <p className="aircon-how-long-note">Worst case: it uses less once the house is at {setpoint == null ? "the set temperature" : `${Math.round(setpoint)}°`}. Grid power at {Math.round((power.price ?? 0) * 100)}c a kWh.</p>}
            <button type="button" className="button secondary" onClick={() => setAsking(null)}>Cancel</button>
          </section>
        </DialogBackdrop>
      )}
    </>
  );
}

function AirconSunCard({ power, mode, running, now }: { power: AirconPower; mode: OnMode; running: boolean; now: number }) {
  const kw = drawKw(power, mode);
  const name = RUN_NAME[mode];
  const sunGone = forecastEnd(power, now) <= now;
  const until = sunCoversUntil(power, kw, now);
  let verdict: string;
  let good: boolean;
  if (sunGone) {
    verdict = `No sun left today, so ${name.toLowerCase()} runs on the grid.`;
    good = false;
  } else if (until > now) {
    verdict = `${name} runs on the spare sun until about ${clockText(new Date(until))}.`;
    good = true;
  } else {
    verdict = `${name} needs more than the spare sun right now.`;
    good = false;
  }
  let detail: string | null = null;
  if (!good && !sunGone && mode !== "fan_only") {
    const fanUntil = sunCoversUntil(power, drawKw(power, "fan_only"), now);
    if (fanUntil > now) detail = `Fan only (${drawKw(power, "fan_only")} kW) runs on the sun until about ${clockText(new Date(fanUntil))}.`;
  }
  const today = todayText(power);
  const using = running && power.airconKw != null ? `Using ${power.airconKw.toFixed(1)} kW right now` : null;

  return (
    <div className="aircon-sun">
      <h2>Spare sun for the rest of the day</h2>
      <span className="aircon-sun-note">What the panels can give, minus the house{power.carKw ? " and the car" : ""}{using ? ` · ${using}` : ""}</span>
      {!sunGone && <AirconSunChart power={power} kw={kw} label={name} now={now} />}
      <div className={`aircon-verdict${good ? " is-good" : ""}`}>
        {verdict}
        {detail && <small>{detail}</small>}
      </div>
      {today && (
        <div className="aircon-today">
          <span>Used today</span>
          <strong>{today}</strong>
        </div>
      )}
    </div>
  );
}
