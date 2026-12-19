import { Droplets, Fan, Flame, LoaderCircle, Minus, Plus, Snowflake } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { errorText, readJsonResponse } from "../lib/http";
import {
  AIRCON_MAX_TEMP,
  AIRCON_MIN_TEMP,
  type AirconChanges,
  type AirconFan,
  type AirconMode,
  type AirconStatus,
  clampSetpoint,
  turnOnMode,
  useAircon,
} from "../lib/aircon";

// The ducted Daikin in the roof, through the Faikin. Kept to a thermostat:
// on or off, a temperature, a mode and a fan speed.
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

const MODES: { mode: Exclude<AirconMode, "off">; label: string; Icon: typeof Snowflake }[] = [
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

function degrees(value: number | null | undefined) {
  return value == null ? "–" : `${Math.round(value)}°`;
}

function AirconControls({ aircon, refresh }: { aircon: AirconStatus; refresh: () => void | Promise<void> }) {
  // Changes not yet read back from Home Assistant, shown straight away.
  const [draft, setDraft] = useState<AirconChanges>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const saveTimer = useRef<number | undefined>(undefined);
  const giveUpTimer = useRef<number | undefined>(undefined);
  const latest = useRef<AirconChanges>({});
  const unsent = useRef<AirconChanges | null>(null);
  const current = useRef(aircon);
  useEffect(() => { current.current = aircon; });
  useEffect(() => () => {
    window.clearTimeout(saveTimer.current);
    window.clearTimeout(giveUpTimer.current);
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

  function change(next: AirconChanges, delay = 0) {
    setError(null);
    const merged = { ...latest.current, ...next };
    latest.current = merged;
    // Only what hasn't been sent yet goes, so an earlier change isn't sent again.
    const toSend = { ...unsent.current, ...next };
    unsent.current = toSend;
    setDraft(merged);
    window.clearTimeout(saveTimer.current);
    window.clearTimeout(giveUpTimer.current);
    saveTimer.current = window.setTimeout(() => void save(toSend, merged), delay);
  }

  // `changes` goes to Home Assistant; `shown` is every change still on screen.
  async function save(changes: AirconChanges, shown: AirconChanges) {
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
        const reported: AirconChanges = { mode: current.current.mode ?? undefined, setpoint: current.current.setpoint ?? undefined, fan: current.current.fan ?? undefined };
        if (Object.entries(shown).some(([key, value]) => reported[key as keyof AirconChanges] !== value)) {
          setError("The aircon didn't take that. Try again.");
        }
      }, ACTION_LIMIT_MS);
    } catch (err) {
      if (latest.current === shown) {
        setDraft({});
        latest.current = {};
      }
      const message = err instanceof DOMException ? "Home Assistant didn't answer" : errorText(err, "Home Assistant didn't answer");
      setError(message);
    } finally {
      setSaving(false);
    }
  }

  const reported: AirconChanges = { mode: aircon.mode ?? undefined, setpoint: aircon.setpoint ?? undefined, fan: aircon.fan ?? undefined };
  const unsaved = Object.fromEntries(Object.entries(draft).filter(([key, value]) => reported[key as keyof AirconChanges] !== value)) as AirconChanges;
  const shown = { ...reported, ...unsaved };
  const busy = saving || Object.keys(unsaved).length > 0;
  const mode = shown.mode ?? "off";
  const on = mode !== "off";
  const setpoint = shown.setpoint ?? null;
  // Switching between on and off, rather than between modes.
  const switching = unsaved.mode !== undefined && (unsaved.mode === "off") !== ((aircon.mode ?? "off") === "off");

  let detail = `${degrees(aircon.inside)} inside · ${degrees(aircon.outside)} outside`;
  if (on && (mode === "cool" || mode === "heat") && aircon.compressor === false) detail += " · resting";

  return (
    <>
      <div className="aircon-power">
        <div>
          <strong>{RUNNING[mode]}</strong>
          <span>{detail}</span>
          {error && <span className="lights-error">{error}</span>}
        </div>
        <button type="button" className="lights-power-button" disabled={switching} onClick={() => change({ mode: on ? "off" : turnOnMode(aircon.inside) })}>
          {switching ? <><LoaderCircle className="spin" /> {on ? "Turning on" : "Turning off"}</> : on ? "Turn off" : "Turn on"}
        </button>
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
            <button key={option} type="button" role="radio" aria-checked={mode === option} className={mode === option ? "is-current" : ""} onClick={() => mode !== option && change({ mode: option })}>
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
        {!on && <small>Pick a mode to turn it on in that mode</small>}
        {busy && !switching && <small><LoaderCircle className="spin" aria-hidden="true" /> Saving</small>}
      </div>
    </>
  );
}
