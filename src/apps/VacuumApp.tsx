import {
  AlertTriangle,
  BatteryCharging,
  BedDouble,
  Bot,
  ChevronDown,
  Droplets,
  House,
  LoaderCircle,
  MapIcon,
  Pause,
  Play,
  Settings,
  Sofa,
  Volume2,
  Wrench,
} from "lucide-react";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { whenLabel } from "../lib/dates";
import { runHomeAssistantAction } from "../lib/homeAssistantAction";
import { errorText, readJsonResponse } from "../lib/http";
import { useMinuteClock } from "../lib/useMinuteClock";
import { useVacuum } from "../lib/useVacuum";
import {
  consumableLabel,
  LIVING_ROOM_AND_KITCHEN,
  lowConsumables,
  MAIN_BEDROOM_AND_ENSUITE,
  type Vacuum,
  type VacuumAction,
  type VacuumAreaPreset,
  VACUUM_FAN_SPEEDS,
  type VacuumFanSpeed,
  VACUUM_MOP_INTENSITIES,
  type VacuumMopIntensity,
  vacuumActions,
  vacuumHeadline,
  vacuumHomeBadge,
} from "../lib/vacuum";

const POLL_MS = 5_000;
const HOME_WIDGET_POLL_MS = 30_000;
// The Roborock reports back through its cloud, so check twice after a tap.
const AFTER_ACTION_REFRESH_MS = [2_000, 8_000];
const SETTING_PENDING_LIMIT_MS = 10_000;
const LOCATE_CONFIRM_MS = 3_000;

export function VacuumApp() {
  const { state, refresh } = useVacuum(POLL_MS);
  const vacuum = state.kind === "ready" ? state.vacuum : null;

  return (
    <section className="vacuum-app">
      <header className="vacuum-header">
        <h1>Vacuum</h1>
        {vacuum?.battery != null && (
          <span className="vacuum-battery-pill">
            {vacuum.charging && <BatteryCharging aria-hidden="true" />}
            {Math.round(vacuum.battery)}%
            {vacuum.charging ? " · Charging" : " battery"}
          </span>
        )}
      </header>

      {state.kind === "loading" && <div className="car-message">Checking the vacuum…</div>}
      {state.kind === "error" && <div className="car-message">{state.message}</div>}
      {state.kind === "ready" && !state.configured && (
        <div className="car-message">Connect Home Assistant in Home controls to see the vacuum.</div>
      )}
      {state.kind === "ready" && state.configured && !vacuum && (
        <div className="car-message">The Roborock isn't showing up in Home Assistant yet.</div>
      )}
      {vacuum && (
        <>
          <VacuumOverview vacuum={vacuum} />
          <VacuumControls vacuum={vacuum} onChanged={() => void refresh()} />
          <VacuumSettingsDrawer vacuum={vacuum} onChanged={() => void refresh()} />
        </>
      )}
    </section>
  );
}

/** The home screen's vacuum badge, next to solar and car. Shown only while active or stuck. */
export function VacuumHomeWidget({ onOpen }: { onOpen: () => void }) {
  const { state } = useVacuum(HOME_WIDGET_POLL_MS);
  if (state.kind !== "ready" || !state.configured || !state.vacuum) return null;
  const badge = vacuumHomeBadge(state.vacuum);
  if (!badge) return null;
  return (
    <button
      type="button"
      className={`vacuum-home-widget tone-${badge.tone}`}
      aria-label={`${badge.label}. Open vacuum controls`}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={onOpen}
    >
      {badge.tone === "problem" ? <AlertTriangle aria-hidden="true" /> : <Bot aria-hidden="true" />}
      <span>{badge.label}</span>
    </button>
  );
}

function VacuumOverview({ vacuum }: { vacuum: Vacuum }) {
  const now = useMinuteClock();
  const headline = vacuumHeadline(vacuum);
  const lastCleanWhen = vacuum.state !== "cleaning" && vacuum.lastClean
    ? `Last clean ${whenLabel(vacuum.lastClean, now)}`
    : "";
  const lastCleanStats = vacuum.state !== "cleaning" && vacuum.lastClean
    ? [
      vacuum.cleaningArea === null ? "" : `${vacuum.cleaningArea} m²`,
      vacuum.cleaningMinutes === null ? "" : `${vacuum.cleaningMinutes} min`,
    ].filter(Boolean).join(" · ")
    : "";

  return (
    <div className="vacuum-map-card">
      <VacuumMap version={vacuum.mapVersion} />
      <div className="vacuum-overview-row">
        <div className={`vacuum-status tone-${headline.tone}`} role="status">
          <span>
            {headline.tone === "problem"
              ? <AlertTriangle aria-hidden="true" />
              : headline.tone === "busy"
                ? <Play aria-hidden="true" />
                : <House aria-hidden="true" />}
          </span>
          <div>
            <strong>{headline.title}</strong>
            {headline.detail && <small>{headline.detail}</small>}
          </div>
        </div>
        {lastCleanWhen && (
          <div className="vacuum-last-clean">
            <span>{lastCleanWhen}</span>
            {lastCleanStats && <small>{lastCleanStats}</small>}
          </div>
        )}
      </div>
      {vacuum.waterShortage && (
        <p className="home-feature-warning vacuum-water-warning" role="alert">
          <Droplets aria-hidden="true" />Water tank is empty
        </p>
      )}
    </div>
  );
}

function VacuumControls({ vacuum, onChanged }: { vacuum: Vacuum; onChanged: () => void }) {
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState("");
  const timers = useRef<number[]>([]);
  const allowed = vacuumActions(vacuum);

  useEffect(() => () => timers.current.forEach((id) => window.clearTimeout(id)), []);

  const run = async (action: VacuumAction, preset?: VacuumAreaPreset) => {
    const key = preset ? `${action}:${preset}` : action;
    if (pending) return;
    setPending(key);
    setError("");
    try {
      await runHomeAssistantAction(vacuum.entityId, action, "The vacuum didn't respond", preset);
      for (const delay of AFTER_ACTION_REFRESH_MS) {
        timers.current.push(window.setTimeout(onChanged, delay));
      }
    } catch (requestError) {
      setError(errorText(requestError, "The vacuum didn't respond"));
    } finally {
      setPending(null);
    }
  };

  const button = (
    action: VacuumAction,
    label: string,
    Icon: typeof Play,
    options?: { kind?: "primary" | "room" | "secondary"; preset?: VacuumAreaPreset },
  ) => {
    const { kind = "secondary", preset } = options ?? {};
    const key = preset ? `${action}:${preset}` : action;
    const isPending = pending === key;
    return (
      <button
        type="button"
        className={`vacuum-action-${kind}${isPending ? " is-pending" : ""}`}
        disabled={!allowed[action] || pending !== null}
        onClick={() => void run(action, preset)}
      >
        {isPending ? <LoaderCircle className="spin" aria-hidden="true" /> : <Icon aria-hidden="true" />}
        {label}
      </button>
    );
  };

  return (
    <div className="vacuum-actions-card">
      <div className="vacuum-actions" role="group" aria-label="Vacuum controls">
        {/* Start resumes a paused clean, whichever rooms it was doing. */}
        {button("start", vacuum.state === "paused" ? "Resume" : "Full clean", Play, { kind: "primary" })}
        {button("clean_area", "Living room & kitchen", Sofa, { kind: "room", preset: LIVING_ROOM_AND_KITCHEN })}
        {button("clean_area", "Main bedroom & ensuite", BedDouble, { kind: "room", preset: MAIN_BEDROOM_AND_ENSUITE })}
        {button("pause", "Pause", Pause)}
        {button("return_to_base", "Return to dock", House)}
      </div>
      {error && <p className="home-feature-warning" role="alert"><AlertTriangle aria-hidden="true" />{error}</p>}
    </div>
  );
}

type PendingSetting =
  | { key: "fanSpeed"; value: VacuumFanSpeed }
  | { key: "mopIntensity"; value: VacuumMopIntensity };

/** Suction, mop water, Find beep, and maintenance, folded away so everyday cleaning stays calm. */
function VacuumSettingsDrawer({ vacuum, onChanged }: { vacuum: Vacuum; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className={`car-settings-toggle${open ? " is-open" : ""}`}
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <Settings aria-hidden="true" />
        Settings &amp; maintenance
        <ChevronDown className="chevron" aria-hidden="true" />
      </button>
      {open && <VacuumSettings vacuum={vacuum} onChanged={onChanged} />}
    </>
  );
}

function VacuumSettings({ vacuum, onChanged }: { vacuum: Vacuum; onChanged: () => void }) {
  const [pending, setPending] = useState<PendingSetting | null>(null);
  const [locating, setLocating] = useState(false);
  const [located, setLocated] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const settingTimer = useRef<number | undefined>(undefined);
  const locateTimer = useRef<number | undefined>(undefined);
  const latestVacuum = useRef(vacuum);
  const consumables = lowConsumables(vacuum.consumables);
  const offline = vacuum.state === "unavailable" || vacuum.state === "unknown";

  useEffect(() => {
    latestVacuum.current = vacuum;
  });

  useEffect(() => () => {
    window.clearTimeout(settingTimer.current);
    window.clearTimeout(locateTimer.current);
  }, []);

  const confirmed = pending != null && (
    (pending.key === "fanSpeed" && vacuum.fanSpeed === pending.value) ||
    (pending.key === "mopIntensity" && vacuum.mopIntensity === pending.value)
  );
  const activePending = confirmed ? null : pending;

  async function saveSetting(change: PendingSetting) {
    if (activePending || offline) return;
    setError(null);
    setPending(change);
    window.clearTimeout(settingTimer.current);
    try {
      await readJsonResponse(await fetch("/api/vacuum/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [change.key]: change.value }),
        signal: AbortSignal.timeout(SETTING_PENDING_LIMIT_MS),
      }), "Home Assistant didn't answer");
      onChanged();
      settingTimer.current = window.setTimeout(() => {
        setPending((current) => {
          if (current?.key !== change.key || current.value !== change.value) return current;
          const live = latestVacuum.current;
          const saved = change.key === "fanSpeed"
            ? live.fanSpeed === change.value
            : live.mopIntensity === change.value;
          if (!saved) setError("The vacuum didn't save that. Try again.");
          return null;
        });
      }, SETTING_PENDING_LIMIT_MS);
    } catch (requestError) {
      setError(requestError instanceof DOMException ? "Home Assistant didn't answer" : errorText(requestError, "Home Assistant didn't answer"));
      setPending(null);
    }
  }

  async function locate() {
    if (locating || offline) return;
    setError(null);
    setLocating(true);
    setLocated(false);
    window.clearTimeout(locateTimer.current);
    try {
      await readJsonResponse(await fetch("/api/vacuum/locate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
        signal: AbortSignal.timeout(SETTING_PENDING_LIMIT_MS),
      }), "The vacuum didn't respond");
      setLocated(true);
      locateTimer.current = window.setTimeout(() => setLocated(false), LOCATE_CONFIRM_MS);
    } catch (requestError) {
      setError(requestError instanceof DOMException ? "The vacuum didn't respond" : errorText(requestError, "The vacuum didn't respond"));
    } finally {
      setLocating(false);
    }
  }

  const activeFanSpeed = activePending?.key === "fanSpeed" ? activePending.value : vacuum.fanSpeed;
  const activeMop = activePending?.key === "mopIntensity" ? activePending.value : vacuum.mopIntensity;
  const mopNote = [
    vacuum.mopAttached ? "Mop pad on" : "Mop pad off",
    vacuum.waterBoxAttached ? "Water tank in" : "No water tank",
  ].join(" · ");

  return (
    <div className="vacuum-settings">
      <div className="vacuum-setting-row">
        <strong>Suction</strong>
        <div className="vacuum-choice" role="radiogroup" aria-label="Suction">
          {VACUUM_FAN_SPEEDS.map(({ id, label }) => {
            const isPending = activePending?.key === "fanSpeed" && activePending.value === id;
            const isCurrent = activeFanSpeed === id;
            return (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={isCurrent}
                className={isCurrent ? "is-selected" : undefined}
                disabled={activePending != null || offline}
                onClick={() => activeFanSpeed !== id && void saveSetting({ key: "fanSpeed", value: id })}
              >
                {isPending && <LoaderCircle className="spin" aria-hidden="true" />}
                {label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="vacuum-setting-row">
        <div>
          <strong>Mop water</strong>
          <small>{mopNote}</small>
        </div>
        <div className="vacuum-choice" role="radiogroup" aria-label="Mop water">
          {VACUUM_MOP_INTENSITIES.map(({ id, label }) => {
            const isPending = activePending?.key === "mopIntensity" && activePending.value === id;
            const isCurrent = activeMop === id;
            return (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={isCurrent}
                className={isCurrent ? "is-selected" : undefined}
                disabled={activePending != null || offline}
                onClick={() => activeMop !== id && void saveSetting({ key: "mopIntensity", value: id })}
              >
                {isPending && <LoaderCircle className="spin" aria-hidden="true" />}
                {label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="vacuum-setting-row">
        <div>
          <strong>Find vacuum</strong>
          <small>Plays a voice prompt on the Roborock</small>
        </div>
        <button
          type="button"
          className="vacuum-locate-button"
          disabled={locating || offline}
          onClick={() => void locate()}
        >
          {locating ? <LoaderCircle className="spin" aria-hidden="true" /> : <Volume2 aria-hidden="true" />}
          {locating ? "Sending…" : located ? "Beeped!" : "Make it beep"}
        </button>
      </div>

      {consumables.length > 0 && (
        <div className="vacuum-maintenance">
          <strong>Maintenance</strong>
          <ul className="home-feature-facts vacuum-attention">
            {consumables.map((item) => (
              <li key={item.key}><Wrench aria-hidden="true" />{consumableLabel(item)}</li>
            ))}
          </ul>
        </div>
      )}

      {error && <small className="vacuum-settings-error" role="alert">{error}</small>}
    </div>
  );
}

// A docked vacuum's map version can stay the same for days, so a map that
// failed to load (Home Assistant restarting, say) is asked for again.
const MAP_RETRY_MS = 60_000;

function VacuumMap({ version }: { version: string | null }) {
  const [attempt, setAttempt] = useState(0);
  const src = `/api/vacuum/map?v=${encodeURIComponent(version ?? "none")}&attempt=${attempt}`;
  const [failedSrc, setFailedSrc] = useState("");
  const [crop, setCrop] = useState<string | undefined>(undefined);
  const failed = failedSrc === src;
  useEffect(() => {
    if (!failed) return;
    const timer = window.setTimeout(() => setAttempt((count) => count + 1), MAP_RETRY_MS);
    return () => window.clearTimeout(timer);
  }, [failed]);
  if (failed) {
    return <div className="vacuum-map is-empty"><MapIcon aria-hidden="true" /><span>No map yet</span></div>;
  }
  return (
    <div className="vacuum-map">
      <img
        src={src}
        alt="Map of the house from the vacuum"
        // Chromium-only, so it isn't in React's style types.
        style={crop ? { objectViewBox: crop } as CSSProperties : undefined}
        onLoad={(event) => setCrop(mapCrop(event.currentTarget))}
        onError={() => setFailedSrc(src)}
      />
    </div>
  );
}

/**
 * Roborock maps leave a wide transparent border around the house. Find the
 * drawn part and zoom to it with object-view-box. Undefined shows it all.
 */
function mapCrop(image: HTMLImageElement): string | undefined {
  const { naturalWidth: width, naturalHeight: height } = image;
  if (!width || !height) return undefined;
  const scale = Math.min(1, 320 / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return undefined;
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  let top = canvas.height;
  let left = canvas.width;
  let bottom = -1;
  let right = -1;
  for (let y = 0; y < canvas.height; y += 1) {
    for (let x = 0; x < canvas.width; x += 1) {
      if (data[(y * canvas.width + x) * 4 + 3] < 24) continue;
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
      left = Math.min(left, x);
      right = Math.max(right, x);
    }
  }
  if (right < 0) return undefined;
  const margin = 0.05 * Math.max(right - left, bottom - top);
  const inset = (value: number) => `${Math.max(0, Math.round(value / scale))}px`;
  return `inset(${inset(top - margin)} ${inset(canvas.width - right - 1 - margin)} ${inset(canvas.height - bottom - 1 - margin)} ${inset(left - margin)})`;
}
