/**
 * Detector factory — the single place that decides which implementation is
 * active. Components only ever see the VehicleDetector interface.
 */
import type { VehicleDetector } from "./types";

export type DetectorMode = "browser" | "api";

/** True when a ML API base URL is configured at build time. */
export function isMlApiConfigured(): boolean {
  return Boolean(import.meta.env.VITE_ML_API_URL);
}

/**
 * getDetector(mode) returns the right implementation.
 * Default (and fallback) is the in-browser demo detector.
 */
export async function getDetector(mode: DetectorMode): Promise<VehicleDetector> {
  if (mode === "api") {
    const url = import.meta.env.VITE_ML_API_URL as string | undefined;
    if (!url) throw new Error("ML API mode selected but VITE_ML_API_URL is not set");
    const { ApiDetector } = await import("./apiDetector");
    return new ApiDetector(url);
  }
  const { BrowserDetector } = await import("./browserDetector");
  return new BrowserDetector();
}

export type {
  Detection,
  DetectionResult,
  DetectorHealth,
  DetectorModel,
  VehicleClass,
  VehicleDetector,
} from "./types";
export { VEHICLE_CLASSES, emptyCounts, filterByConfidence, PendingRequestError } from "./types";
