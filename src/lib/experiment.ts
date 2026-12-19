/**
 * experiment — the exportable record of one run.
 *
 * A result that cannot be reproduced is an anecdote. Everything needed to
 * re-run or audit a replay is written out: app version, detector and model,
 * every setting, the clips used, the detected arrivals, and the assumptions
 * the replay made.
 *
 * `arrivalsToCsv` writes the wide `time,north,east,south,west` format that
 * `ml-service/scripts/evaluate.py --counts-csv` reads, so a browser session can
 * be re-evaluated offline with the Python simulator as an independent check.
 */
import { APP_VERSION } from "@/lib/appInfo";
import { pcuOf } from "@/lib/demand";
import type { VehicleClass } from "@/lib/detectors";
import type { ReplayResult } from "@/lib/replay";
import type { AppSettings } from "@/lib/settings";
import type { ArrivalEvent } from "@/lib/tracker";
import { LANES, type LaneId } from "@/lib/signalLogic";

export const EXPERIMENT_SCHEMA = "signal-scout.experiment/1";

export interface ClipInfo {
  name: string;
  /** Length of the clip in seconds, if the browser reported it. */
  durationSec: number | null;
  /** Seconds of the first pass that were analysed. */
  recordedSec: number;
}

export interface RecordedArrival {
  t: number;
  label: VehicleClass;
  pcu: number;
}

export interface ExperimentRecord {
  schema: typeof EXPERIMENT_SCHEMA;
  appVersion: string;
  createdAt: string;
  detector: { mode: string; model: string; version: string };
  settings: AppSettings;
  clips: Record<LaneId, ClipInfo | null>;
  horizonSec: number;
  arrivals: Record<LaneId, RecordedArrival[]>;
  replay: ReplayResult | null;
  assumptions: string[];
}

export const REPLAY_ASSUMPTIONS: string[] = [
  "Arrivals are first sightings of tracked vehicles in the first pass of each clip; a vehicle that leaves and re-enters view is counted again.",
  "The clips were recorded under other signals, so only arrival times are used, never the queues visible in the video.",
  "One stream per approach; no turning movements, pedestrians, or spillback between approaches.",
  "Unbounded FIFO queues; one PCU discharges every `headway` seconds after `startupLoss` seconds of green; nothing discharges on yellow.",
  "The replay advances in steps of at most 0.25 seconds, shortened at the horizon; arrivals enter at step boundaries.",
  "Served delay is recorded at the end of its modeled step; residual delay is measured at the exact horizon. Arrivals exactly at the horizon are residual with zero delay.",
  "Both controllers see the same arrivals. The adaptive controller only uses arrivals that have already happened.",
  "Results are averaged over the four possible starting approaches; min and max across them are reported.",
  "Vehicles still queued at the end are counted with the delay accumulated so far.",
  "These are simulated results from a simplified model, not measured field performance.",
];

export function toRecordedArrivals(events: ArrivalEvent[]): RecordedArrival[] {
  return events.map((e) => ({
    t: Number(e.t.toFixed(2)),
    label: e.label,
    pcu: pcuOf(e.label),
  }));
}

export function buildExperimentRecord(input: {
  detector: ExperimentRecord["detector"];
  settings: AppSettings;
  clips: ExperimentRecord["clips"];
  horizonSec: number;
  arrivals: ExperimentRecord["arrivals"];
  replay: ReplayResult | null;
  now?: Date;
}): ExperimentRecord {
  return {
    schema: EXPERIMENT_SCHEMA,
    appVersion: APP_VERSION,
    createdAt: (input.now ?? new Date()).toISOString(),
    detector: input.detector,
    settings: input.settings,
    clips: input.clips,
    horizonSec: Number(input.horizonSec.toFixed(2)),
    arrivals: input.arrivals,
    replay: input.replay,
    assumptions: REPLAY_ASSUMPTIONS,
  };
}

/** Vehicle arrivals per `binSeconds`, one row per bin, lanes in lower case. */
export function arrivalsToCsv(
  arrivals: Record<LaneId, { t: number }[]>,
  horizonSec: number,
  binSeconds = 5,
): string {
  const bins = Math.max(1, Math.ceil(horizonSec / binSeconds));
  const counts = LANES.map((lane) => {
    const row = new Array<number>(bins).fill(0);
    for (const a of arrivals[lane]) {
      const i = Math.min(bins - 1, Math.max(0, Math.floor(a.t / binSeconds)));
      row[i] = (row[i] ?? 0) + 1;
    }
    return row;
  });
  // No comment lines: evaluate.py reads the first row as the header.
  const lines = ["time,north,east,south,west"];
  for (let i = 0; i < bins; i++) {
    lines.push([i * binSeconds, ...counts.map((c) => c[i] ?? 0)].join(","));
  }
  return lines.join("\n") + "\n";
}

/** Trigger a browser download. No-op outside the browser. */
export function downloadText(filename: string, text: string, mime: string): void {
  if (typeof document === "undefined") return;
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
