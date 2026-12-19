/**
 * useReplay — runs the paired fixed-vs-adaptive replay on the arrivals
 * recorded so far, and keeps the exportable record in step.
 *
 * Re-running is cheap (milliseconds) but arrivals change many times a second,
 * so the replay is refreshed only when the analysed horizon advances by 5 s or
 * the arrival count changes.
 */
import { useMemo } from "react";

import type { LaneTracking } from "@/hooks/useLaneDetection";
import { toRecordedArrivals, type RecordedArrival } from "@/lib/experiment";
import { runPairedReplay, type ReplayResult } from "@/lib/replay";
import type { AppSettings } from "@/lib/settings";
import { LANES, type LaneId } from "@/lib/signalLogic";

/** Fewest seconds / arrivals before a comparison is worth showing. */
export const MIN_HORIZON_SECONDS = 20;
export const MIN_ARRIVALS = 8;

export type ReplayStatus = "no-video" | "collecting" | "ready";

export interface UseReplayResult {
  status: ReplayStatus;
  /** Seconds of video analysed, limited to the shortest clip. */
  horizon: number;
  arrivalCount: number;
  arrivals: Record<LaneId, RecordedArrival[]>;
  result: ReplayResult | null;
}

export function useReplay(
  tracking: Record<LaneId, LaneTracking | null>,
  hasVideo: Record<LaneId, boolean>,
  settings: AppSettings,
): UseReplayResult {
  const active = LANES.filter((lane) => hasVideo[lane]);
  const horizon =
    active.length === 0 ? 0 : Math.min(...active.map((l) => tracking[l]?.recordedSec ?? 0));
  const arrivalCount = LANES.reduce((n, l) => n + (tracking[l]?.arrivals.length ?? 0), 0);
  const bucket = Math.floor(horizon / 5);

  const { arrivals, result } = useMemo(() => {
    const recorded = {} as Record<LaneId, RecordedArrival[]>;
    for (const lane of LANES) {
      recorded[lane] = toRecordedArrivals(
        (tracking[lane]?.arrivals ?? []).filter((a) => a.t <= horizon),
      );
    }
    const ready = horizon >= MIN_HORIZON_SECONDS && arrivalCount >= MIN_ARRIVALS;
    return {
      arrivals: recorded,
      result: ready
        ? runPairedReplay(recorded, horizon, settings, {
            headway: settings.headway,
            startupLoss: settings.startupLoss,
            rateWindow: settings.rateWindow,
          })
        : null,
    };
    // Deliberately keyed on the bucketed horizon and count, not on `tracking`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bucket, arrivalCount, settings, active.length]);

  const status: ReplayStatus = active.length === 0 ? "no-video" : result ? "ready" : "collecting";
  return { status, horizon, arrivalCount, arrivals, result };
}
