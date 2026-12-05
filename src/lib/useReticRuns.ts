import { useState } from "react";
import { readJsonResponse } from "./http";
import type { ReticZoneRun } from "./retic";
import { usePolling } from "./usePolling";

const RUNS_INTERVAL_MS = 60 * 1000;

type ReticRunsResponse = { configured: boolean; runs?: ReticZoneRun[] };

/** Per-zone watering runs for the last seven days, or null until loaded. */
export function useReticRuns() {
  const [runs, setRuns] = useState<ReticZoneRun[] | null>(null);

  const refresh = usePolling(async (signal) => {
    try {
      const body = await readJsonResponse<ReticRunsResponse>(
        await fetch("/api/retic/runs", { signal }),
        "Couldn't load watering history",
      );
      if (body.configured && Array.isArray(body.runs)) setRuns(body.runs);
    } catch {
      // Keep the last history; controls stay usable even when recorder queries fail.
    }
  }, RUNS_INTERVAL_MS);

  return { runs, refresh };
}
