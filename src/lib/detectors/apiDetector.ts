/**
 * ApiDetector — talks to the external FastAPI service that runs the
 * configured YOLOv8 model. Base URL comes from VITE_ML_API_URL.
 *
 * Contract (see .env.example):
 *   GET  {url}/health  -> { status: "ok", model, version }
 *   POST {url}/detect  -> multipart form: "lane" (string), "frame" (JPEG blob)
 *                         response JSON:
 *                         { lane, counts: {car, motorcycle, bus, truck}, total,
 *                           boxes: [{x, y, width, height, label, confidence}],
 *                           inference_ms, model: {name, version} }
 *   Box coordinates are pixels relative to the frame that was sent.
 *
 * Guarantees: request timeout, graceful errors, and never more than one
 * in-flight request per lane (extra frames are skipped with PendingRequestError).
 */
import { canvasToBlob, captureFrame } from "../frameCapture";
import {
  emptyCounts,
  PendingRequestError,
  VEHICLE_CLASSES,
  type Detection,
  type DetectionResult,
  type DetectorHealth,
  type VehicleClass,
  type VehicleDetector,
} from "./types";

const VALID_LABELS: ReadonlySet<string> = new Set<string>(VEHICLE_CLASSES);

export class ApiDetector implements VehicleDetector {
  name = "ML API";
  private pendingLanes = new Set<string>();
  private readonly baseUrl: string;

  constructor(
    baseUrl: string,
    private readonly timeoutMs = 8000,
  ) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
  }

  /** Nothing to warm up client-side; health() is used for the status badge. */
  async init(): Promise<void> {
    /* no-op */
  }

  private async fetchWithTimeout(input: string, init?: RequestInit): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      return await fetch(input, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  async health(): Promise<DetectorHealth> {
    try {
      const res = await this.fetchWithTimeout(`${this.baseUrl}/health`);
      if (!res.ok) return { ok: false, model: "unknown", version: "unknown" };
      const data = (await res.json()) as {
        status?: string;
        model?: string;
        version?: string;
      };
      return {
        ok: data.status === "ok",
        model: data.model ?? "unknown",
        version: data.version ?? "unknown",
      };
    } catch {
      return { ok: false, model: "unknown", version: "unknown" };
    }
  }

  async detect(
    frame: HTMLVideoElement | HTMLCanvasElement,
    lane: string,
  ): Promise<DetectionResult> {
    if (this.pendingLanes.has(lane)) throw new PendingRequestError(lane);

    this.pendingLanes.add(lane);
    try {
      // Build the JPEG payload from either a live video or a captured canvas.
      let blobPromise: Promise<Blob | null>;
      let frameWidth: number;
      let frameHeight: number;
      if (frame instanceof HTMLVideoElement) {
        const captured = captureFrame(frame);
        if (!captured) throw new Error(`no video frame available for lane "${lane}"`);
        blobPromise = captured.blob;
        frameWidth = captured.width;
        frameHeight = captured.height;
      } else {
        blobPromise = canvasToBlob(frame);
        frameWidth = frame.width;
        frameHeight = frame.height;
      }

      const blob = await blobPromise;
      if (!blob) throw new Error("could not encode frame to JPEG");

      const form = new FormData();
      form.append("lane", lane);
      form.append("frame", blob, "frame.jpg");

      const res = await this.fetchWithTimeout(`${this.baseUrl}/detect`, {
        method: "POST",
        body: form,
      });
      if (!res.ok) throw new Error(`ML API responded ${res.status}`);
      return this.parseResponse(await res.json(), lane, frameWidth, frameHeight);
    } finally {
      this.pendingLanes.delete(lane);
    }
  }

  private parseResponse(
    raw: unknown,
    lane: string,
    frameWidth: number,
    frameHeight: number,
  ): DetectionResult {
    if (typeof raw !== "object" || raw === null) {
      throw new Error("ML API returned an invalid detection response");
    }
    const data = raw as Record<string, unknown>;
    const model =
      typeof data["model"] === "object" && data["model"] !== null
        ? (data["model"] as Record<string, unknown>)
        : null;
    const responseCounts =
      typeof data["counts"] === "object" && data["counts"] !== null
        ? (data["counts"] as Record<string, unknown>)
        : null;
    const boxes = data["boxes"];
    if (
      typeof data["lane"] !== "string" ||
      typeof data["total"] !== "number" ||
      typeof data["inference_ms"] !== "number" ||
      !model ||
      typeof model["name"] !== "string" ||
      typeof model["version"] !== "string" ||
      !responseCounts ||
      !Array.isArray(boxes)
    ) {
      throw new Error("ML API returned an invalid detection response");
    }

    const detections: Detection[] = [];
    for (const value of boxes) {
      if (typeof value !== "object" || value === null) {
        throw new Error("ML API returned an invalid detection box");
      }
      const box = value as Record<string, unknown>;
      if (
        typeof box["x"] !== "number" ||
        typeof box["y"] !== "number" ||
        typeof box["width"] !== "number" ||
        typeof box["height"] !== "number" ||
        typeof box["label"] !== "string" ||
        typeof box["confidence"] !== "number"
      ) {
        throw new Error("ML API returned an invalid detection box");
      }
      if (!VALID_LABELS.has(box["label"])) continue;
      detections.push({
        x: box["x"],
        y: box["y"],
        width: box["width"],
        height: box["height"],
        label: box["label"] as VehicleClass,
        confidence: box["confidence"],
      });
    }

    const counts = emptyCounts();
    for (const d of detections) counts[d.label] += 1;
    if (data["total"] !== detections.length) {
      throw new Error("ML API total does not match its detection boxes");
    }
    for (const vehicleClass of Object.keys(counts) as VehicleClass[]) {
      if (
        typeof responseCounts[vehicleClass] !== "number" ||
        responseCounts[vehicleClass] !== counts[vehicleClass]
      ) {
        throw new Error("ML API counts do not match its detection boxes");
      }
    }

    return {
      lane: data["lane"] || lane,
      detections,
      counts,
      total: detections.length,
      inferenceMs: Math.round(data["inference_ms"]),
      model: {
        name: model["name"],
        version: model["version"],
      },
      frameWidth,
      frameHeight,
    };
  }
}
