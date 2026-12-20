import { useRef, useState } from "react";
import { errorText, readJsonResponse } from "./http";
import { usePolling } from "./usePolling";

export type AirconMode = "off" | "cool" | "dry" | "heat" | "fan_only";
export type AirconFan = "low" | "medium" | "high";

/** What /api/aircon reports. See AIRCON in deploy/cannvas-server. */
export type AirconStatus = {
  configured: boolean;
  /** False while the Faikin is offline. */
  available?: boolean;
  mode?: AirconMode | null;
  setpoint?: number | null;
  fan?: AirconFan | null;
  /** The house, from the air coming back to the unit. */
  inside?: number | null;
  outside?: number | null;
  compressor?: boolean | null;
  /** When Home Assistant will turn it off, ISO. Null with no timer. */
  offAt?: string | null;
  /** When the timer last turned it off, ISO, for a few hours afterwards. */
  timerEndedAt?: string | null;
};

/** What POST /api/aircon takes. */
export type AirconChanges = { mode?: AirconMode; setpoint?: number; fan?: AirconFan; /** 0 clears the timer. */ timerMinutes?: number };

/** The timer choices when turning it on. 0 is "keep it on". */
export const AIRCON_TIMER_HOURS = [1, 2, 3, 4, 5];
export const AIRCON_TIMER_MAX_MINUTES = 12 * 60;

/** "3:40pm", the way the lights page says times. */
export function clockText(date: Date) {
  return date.toLocaleTimeString("en-AU", { hour: "numeric", minute: "2-digit" }).replace(/\s/g, "").toLowerCase();
}

/** "2 h 14 min left", rounding up so it never says 0 min while still on. */
export function timeLeftText(ms: number) {
  const minutes = Math.max(1, Math.ceil(ms / 60_000));
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (!hours) return `${rest} min left`;
  return rest ? `${hours} h ${rest} min left` : `${hours} h left`;
}

export const AIRCON_MIN_TEMP = 16;
export const AIRCON_MAX_TEMP = 32;

export type AirconState =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; aircon: AirconStatus };

const STALE_AFTER_MS = 60 * 1000;

/** The mode "Turn on" picks: heat on a cold day, otherwise cool. */
export function turnOnMode(inside: number | null | undefined): Exclude<AirconMode, "off"> {
  return inside != null && inside < 18 ? "heat" : "cool";
}

export function clampSetpoint(value: number) {
  return Math.min(AIRCON_MAX_TEMP, Math.max(AIRCON_MIN_TEMP, Math.round(value)));
}

export function useAircon(intervalMs: number) {
  const [state, setState] = useState<AirconState>({ kind: "loading" });
  const lastSuccess = useRef(0);

  const refresh = usePolling(async (signal) => {
    try {
      const aircon = await readJsonResponse<AirconStatus>(await fetch("/api/aircon", { signal }), "The aircon is unavailable");
      lastSuccess.current = Date.now();
      setState({ kind: "ready", aircon });
    } catch (error) {
      if (signal.aborted) return;
      const message = errorText(error, "The aircon is unavailable");
      setState((current) => current.kind === "ready" && Date.now() - lastSuccess.current < STALE_AFTER_MS
        ? current
        : { kind: "error", message });
    }
  }, intervalMs);

  return { state, refresh };
}
