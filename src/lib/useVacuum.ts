import { useRef, useState } from "react";
import { errorText, readJsonResponse } from "./http";
import { usePolling } from "./usePolling";
import { vacuumFrom, type VacuumState, type VacuumStatus } from "./vacuum";

const STALE_AFTER_MS = 60 * 1000;

export function useVacuum(intervalMs: number) {
  const [state, setState] = useState<VacuumState>({ kind: "loading" });
  const lastSuccess = useRef(0);

  const refresh = usePolling(async (signal) => {
    try {
      const response = await fetch("/api/vacuum", { cache: "no-store", signal });
      const body = await readJsonResponse<VacuumStatus>(response, "The vacuum is unavailable");
      lastSuccess.current = Date.now();
      if (!body.configured) {
        setState({ kind: "ready", configured: false, vacuum: null });
      } else {
        setState({ kind: "ready", configured: true, vacuum: vacuumFrom(body.entities ?? []) });
      }
    } catch (error) {
      if (signal.aborted) return;
      const message = errorText(error, "The vacuum is unavailable");
      setState((current) => current.kind === "ready" && Date.now() - lastSuccess.current < STALE_AFTER_MS
        ? current
        : { kind: "error", message });
    }
  }, intervalMs);

  return { state, refresh };
}
