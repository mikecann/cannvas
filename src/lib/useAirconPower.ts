import { useRef, useState } from "react";
import type { AirconPower } from "./airconPower";
import { errorText, readJsonResponse } from "./http";
import { usePolling } from "./usePolling";

export type AirconPowerState =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; power: AirconPower };

export function useAirconPower(intervalMs: number, enabled: boolean) {
  const [state, setState] = useState<AirconPowerState>({ kind: "loading" });
  const lastSuccess = useRef(0);
  usePolling(async (signal) => {
    try {
      const power = await readJsonResponse<AirconPower>(await fetch("/api/aircon/power", { signal }), "The solar numbers are unavailable");
      lastSuccess.current = Date.now();
      setState({ kind: "ready", power });
    } catch (error) {
      if (signal.aborted) return;
      const message = errorText(error, "The solar numbers are unavailable");
      setState((current) => current.kind === "ready" && Date.now() - lastSuccess.current < 5 * 60 * 1000 ? current : { kind: "error", message });
    }
  }, intervalMs, { enabled });
  return state;
}
