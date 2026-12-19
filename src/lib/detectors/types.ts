/**
 * Swappable detection layer — shared types.
 *
 * This is the ONLY contract the UI is allowed to know about. Components never
 * import TensorFlow or call fetch for detection themselves; they consume a
 * VehicleDetector through the useDetector hook.
 */

export type VehicleClass = "car" | "motorcycle" | "bus" | "truck";

/** Classes we keep from the detector output, in display order. */
export const VEHICLE_CLASSES: VehicleClass[] = ["car", "motorcycle", "bus", "truck"];

/** One detected vehicle, in pixels relative to the analysed frame. */
export interface Detection {
  x: number;
  y: number;
  width: number;
  height: number;
  label: VehicleClass;
  confidence: number;
}

/** Info about the model that produced a result (shown in the status badge). */
export interface DetectorModel {
  name: string;
  version: string;
}

/** Full result of one inference pass on one lane. */
export interface DetectionResult {
  lane: string;
  detections: Detection[];
  counts: Record<VehicleClass, number>;
  total: number;
  inferenceMs: number;
  model: DetectorModel;
  /** Dimensions of the frame used for detection, in pixels. */
  frameWidth: number;
  frameHeight: number;
}

/** Connection health of a detector backend. */
export interface DetectorHealth {
  ok: boolean;
  model: string;
  version: string;
}

/** Thrown by the API detector when a frame is skipped because the previous
 * request for the same lane is still in flight. The sampling loop swallows it. */
export class PendingRequestError extends Error {
  constructor(lane: string) {
    super(`detection skipped: previous request for lane "${lane}" still pending`);
    this.name = "PendingRequestError";
  }
}

/**
 * The swappable detector interface. Implementations: BrowserDetector
 * (coco-ssd in the browser) and ApiDetector (external FastAPI + YOLOv8).
 */
export interface VehicleDetector {
  name: string;
  /** Load the model / warm up the connection. Safe to call more than once. */
  init(): Promise<void>;
  detect(frame: HTMLVideoElement | HTMLCanvasElement, lane: string): Promise<DetectionResult>;
  health(): Promise<DetectorHealth>;
}

/** Keep only detections above the user-configured confidence threshold. */
export function filterByConfidence(result: DetectionResult, threshold: number): DetectionResult {
  const detections = result.detections.filter((d) => d.confidence >= threshold);
  const counts = emptyCounts();
  for (const d of detections) counts[d.label] += 1;
  return { ...result, detections, counts, total: detections.length };
}

export function emptyCounts(): Record<VehicleClass, number> {
  return { car: 0, motorcycle: 0, bus: 0, truck: 0 };
}
