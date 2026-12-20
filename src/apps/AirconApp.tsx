import { Droplets, Fan, Flame, LoaderCircle, Minus, Plus, Snowflake } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { DialogBackdrop } from "../components/DialogBackdrop";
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
export function AirconApp() {
  const aircon = useAircon(5000);
  const status = aircon.state.kind === "ready" ? aircon.state.aircon : null;

  return (
    <section className="aircon-app">
      <h1>Aircon</h1>
      {aircon.state.kind === "loading" && <div className="car-message">Checking the aircon…</div>}
      {aircon.state.kind === "error" && <div className="car-message">{aircon.state.message}</div>}
      {status && !status.configured && <div className="car-message">Connect Home Assistant in Home controls to see the aircon.</div>}
      {status?.configured && !status.available && <div className="car-message">Can't reach the aircon. The Faikin in the roof may be offline.</div>}
      {status?.configured && status.available && <AirconControls aircon={status} refresh={aircon.refresh} />}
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
const FOR_HOW_LONG: Record<OnMode, string> = { cool: "Cool for how long?", dry: "Dry for how long?", heat: "Heat for how long?", fan_only: "Fan for how long?" };

type Shown = Omit<AirconChanges, "timerMinutes">;

function degrees(value: number | null | undefined) {
  return value == null ? "–" : `${Math.round(value)}°`;
}

function AirconControls({ aircon, refresh }: { aircon: AirconStatus; refresh: () => void | Promise<void> }) {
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
    const merged = { ...latest.current, ...shownPart };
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
              {AIRCON_TIMER_HOURS.map((hours) => (
                <button key={hours} type="button" onClick={() => chooseHowLong(hours * HOUR_MINUTES)}>
                  {hours}<small>{hours === 1 ? "hour" : "hours"}</small>
                </button>
              ))}
              {asking === "turn-on" && <button type="button" className="is-wide" onClick={() => chooseHowLong(0)}>Until I turn it off</button>}
            </div>
            <button type="button" className="button secondary" onClick={() => setAsking(null)}>Cancel</button>
          </section>
        </DialogBackdrop>
      )}
    </>
  );
}
