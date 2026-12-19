import type { SignalSettings } from "./signalLogic";

/** Everything the settings drawer controls. */
export interface AppSettings extends SignalSettings {
  /** Confidence threshold applied to detections before display/counting. */
  confidenceThreshold: number;
  /** Detection sampling rate per lane, frames per second. */
  detectionFps: number;
  /** Trailing window, seconds, over which arrival flow is averaged. */
  rateWindow: number;
  /** Replay model: seconds of green to discharge one PCU at saturation. */
  headway: number;
  /** Replay model: seconds of green lost at the start of each green. */
  startupLoss: number;
}

export const DEFAULT_SETTINGS: AppSettings = {
  cycleTime: 120,
  minGreen: 10,
  maxGreen: 60,
  yellowTime: 3,
  confidenceThreshold: 0.5,
  detectionFps: 2,
  rateWindow: 60,
  headway: 2,
  startupLoss: 2,
};

/** Keep the settings physically consistent (cycle ≥ N·(minGreen+yellow), etc.). */
export function sanitizeSettings(raw: AppSettings): AppSettings {
  const minGreen = clampNumber(raw.minGreen, 5, 30);
  const maxGreen = clampNumber(raw.maxGreen, Math.max(minGreen, 10), 90);
  const yellowTime = clampNumber(raw.yellowTime, 2, 6);
  const floorCycle = 4 * (minGreen + yellowTime);
  const cycleTime = Math.max(clampNumber(raw.cycleTime, 60, 300), floorCycle);
  return {
    cycleTime,
    minGreen,
    maxGreen,
    yellowTime,
    confidenceThreshold: clampNumber(raw.confidenceThreshold, 0.05, 0.9),
    detectionFps: clampNumber(raw.detectionFps, 0.5, 5),
    rateWindow: clampNumber(raw.rateWindow, 20, 180),
    headway: clampNumber(raw.headway, 1, 4),
    startupLoss: clampNumber(raw.startupLoss, 0, 5),
  };
}

function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}
