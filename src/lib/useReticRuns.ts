import { useState } from "react";
import { readJsonResponse } from "./http";
import type { ReticZoneRun } from "./retic";
import { usePolling } from "./usePolling";

const RUNS_INTERVAL_MS = 60 * 1000;

/** `earliest` is the first day with saved runs; `weekEnd` echoes an older week asked for. */
type ReticRunsResponse = { configured: boolean; runs?: ReticZoneRun[]; earliest?: string; weekEnd?: string };

export type ReticRunsState =
  | { kind: "loading"; runs: null; fetchedAt: null }
  | { kind: "ready"; runs: ReticZoneRun[]; fetchedAt: number }
  | { kind: "error"; runs: ReticZoneRun[] | null; fetchedAt: number | null };

/** Per-zone watering runs for the last seven days, distinguishing loading from an outage. */
export function useReticRuns() {
  const [runsState, setRunsState] = useState<ReticRunsState>({ kind: "loading", runs: null, fetchedAt: null });

  const refresh = usePolling(async (signal) => {
    try {
      const body = await readJsonResponse<ReticRunsResponse>(
        await fetch("/api/retic/runs", { signal }),
        "Couldn't load watering history",
      );
      if (body.configured && Array.isArray(body.runs)) {
        setRunsState({ kind: "ready", runs: body.runs, fetchedAt: Date.now() });
      } else {
        setRunsState((current) => ({ kind: "error", runs: current.runs, fetchedAt: current.fetchedAt }));
      }
    } catch {
      // Keep any previous runs so the chart stays readable, while signalling the fetch failed.
      setRunsState((current) => ({ kind: "error", runs: current.runs, fetchedAt: current.fetchedAt }));
    }
  }, RUNS_INTERVAL_MS);

  return { runsState, refresh };
}
