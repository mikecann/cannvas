import { useEffect, useRef, useState } from "react";
import { errorText, readJsonResponse } from "./http";
import { isPollStopped, isPollTimeout } from "./poller";
import { usePolling } from "./usePolling";
import { vacuumErrorState, vacuumFrom, type VacuumState, type VacuumStatus } from "./vacuum";

const UNAVAILABLE_MESSAGE = "The vacuum is unavailable";

export function useVacuum(intervalMs: number) {
  const [state, setState] = useState<VacuumState>({ kind: "loading" });
  const lastSuccess = useRef(0);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const refresh = usePolling(async (signal) => {
    try {
      const response = await fetch("/api/vacuum", { cache: "no-store", signal });
      const body = await readJsonResponse<VacuumStatus>(response, UNAVAILABLE_MESSAGE);
      if (!mounted.current || isPollStopped(signal)) return;
      lastSuccess.current = Date.now();
      if (!body.configured) {
        setState({ kind: "ready", configured: false, vacuum: null });
      } else {
        setState({ kind: "ready", configured: true, vacuum: vacuumFrom(body.entities ?? []) });
      }
    } catch (error) {
      if (!mounted.current || isPollStopped(signal)) return;
      const message = isPollTimeout(signal) ? UNAVAILABLE_MESSAGE : errorText(error, UNAVAILABLE_MESSAGE);
      setState((current) => vacuumErrorState(current, lastSuccess.current, Date.now(), message));
    }
  }, intervalMs);

  return { state, refresh };
}
