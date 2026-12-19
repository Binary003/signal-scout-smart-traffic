/**
 * BrowserDetector — the default detector. Runs a pretrained COCO-SSD model
 * (TensorFlow.js) fully in the browser. Only the four vehicle classes we care
 * about are kept. No component may import this module directly; use
 * getDetector() / useDetector().
 *
 * NOTE: TensorFlow is imported dynamically inside init()/detect() so the heavy
 * library never loads during SSR or when the ML API mode is selected.
 */
import {
  emptyCounts,
  type Detection,
  type DetectionResult,
  type DetectorHealth,
  type VehicleClass,
  type VehicleDetector,
} from "./types";

/** COCO-SSD class names are already exactly "car" | "motorcycle" | "bus" | "truck". */
const KEEP: ReadonlySet<string> = new Set<string>(["car", "motorcycle", "bus", "truck"]);

/** Low internal floor; the user-facing confidence threshold is applied later. */
const MIN_SCORE = 0.05;

type CocoModel = {
  detect(
    input: HTMLVideoElement | HTMLCanvasElement,
    maxNumBoxes?: number,
    minScore?: number,
  ): Promise<Array<{ bbox: number[]; class: string; score: number }>>;
};

export class BrowserDetector implements VehicleDetector {
  name = "Browser demo";
  private model: CocoModel | null = null;

  async init(): Promise<void> {
    if (this.model) return;
    const tf = await import("@tensorflow/tfjs");
    await tf.ready(); // picks the WebGL backend when available
    const cocoSsd = await import("@tensorflow-models/coco-ssd");
    this.model = (await cocoSsd.load({
      base: "lite_mobilenet_v2",
    })) as unknown as CocoModel;
  }

  async detect(
    frame: HTMLVideoElement | HTMLCanvasElement,
    lane: string,
  ): Promise<DetectionResult> {
    if (!this.model) {
      throw new Error("Browser detector not initialised — call init() first");
    }
    const started = performance.now();
    const predictions = await this.model.detect(frame, 20, MIN_SCORE);
    const inferenceMs = Math.round(performance.now() - started);

    const detections: Detection[] = [];
    for (const p of predictions) {
      if (!KEEP.has(p.class)) continue;
      const [x = 0, y = 0, width = 0, height = 0] = p.bbox;
      detections.push({
        x,
        y,
        width,
        height,
        label: p.class as VehicleClass,
        confidence: p.score,
      });
    }

    const counts = emptyCounts();
    for (const d of detections) counts[d.label] += 1;

    return {
      lane,
      detections,
      counts,
      total: detections.length,
      inferenceMs,
      model: { name: "coco-ssd", version: "pretrained" },
      frameWidth: frame instanceof HTMLVideoElement ? frame.videoWidth : frame.width,
      frameHeight: frame instanceof HTMLVideoElement ? frame.videoHeight : frame.height,
    };
  }

  async health(): Promise<DetectorHealth> {
    // The browser model is healthy once it has loaded locally.
    return {
      ok: this.model !== null,
      model: "coco-ssd",
      version: "pretrained",
    };
  }
}
