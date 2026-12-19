/**
 * useLaneDetection — sampling loop for one lane. Captures a frame from the
 * lane's <video> at the configured rate, runs it through the VehicleDetector,
 * and feeds the detections to a LaneTracker so we know which vehicles are new
 * (arrivals) and which are standing still in view.
 *
 * Never lets two requests for the same lane race: a frame is skipped while the
 * previous one is still being processed.
 *
 * Two clocks matter here. Clips loop, so a monotonic "media clock" is kept
 * (loops * duration + currentTime). Arrivals feeding the live controller use
 * that clock indefinitely; arrivals kept for the exported replay are limited
 * to the FIRST pass, so a looping clip is never counted twice.
 */
import { useEffect, useRef, useState } from "react";

import {
  filterByConfidence,
  PendingRequestError,
  type DetectionResult,
  type VehicleDetector,
} from "@/lib/detectors";
import {
  estimateQueue,
  flowDemand,
  pcuOf,
  standingQueuePcu,
  type FlowDemand,
  type QueueEstimate,
  type QueueEstimationConfig,
} from "@/lib/demand";
import { captureFrame } from "@/lib/frameCapture";
import { LaneTracker, type ArrivalEvent } from "@/lib/tracker";

export interface LaneTracking {
  /** Arrivals from the first pass of the clip (what the replay uses). */
  arrivals: ArrivalEvent[];
  /** Trailing arrival flow, kept up to date across loops. */
  flow: FlowDemand;
  /** Vehicles standing still in view right now. */
  stoppedCount: number;
  /** PCU of all standing vehicles in view; not a queue estimate. */
  standingQueue: number;
  /** Unavailable until lane ROI, stop line, and upstream direction are configured. */
  queueEstimate: QueueEstimate;
  /** Seconds of the first pass analysed so far (never exceeds the clip). */
  recordedSec: number;
  /** Clip length in seconds when the browser reports it. */
  durationSec: number | null;
  firstPassDone: boolean;
}

export interface LaneDetectionState {
  result: DetectionResult | null;
  /** Human-friendly error for the banner, null when fine. */
  error: string | null;
  tracking: LaneTracking | null;
}

export interface LaneDetectionOptions {
  lane: string;
  detector: VehicleDetector | null;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  running: boolean;
  fps: number;
  confidenceThreshold: number;
  /** Trailing window for the flow estimate, seconds. */
  rateWindow: number;
  /** Optional, lane-specific geometry in frame pixels; no app UI configures it yet. */
  queueConfig?: QueueEstimationConfig;
  /** Changing this clears everything for the lane (new clip, reset). */
  resetKey: string;
}

const EMPTY: LaneDetectionState = { result: null, error: null, tracking: null };
const KEEP_SECONDS = 180;

export function useLaneDetection(options: LaneDetectionOptions): LaneDetectionState {
  const { lane, detector, videoRef, running, fps, resetKey, queueConfig } = options;
  const [state, setState] = useState<LaneDetectionState>(EMPTY);
  const inFlight = useRef(false);
  const thresholdRef = useRef(options.confidenceThreshold);
  thresholdRef.current = options.confidenceThreshold;
  const windowRef = useRef(options.rateWindow);
  windowRef.current = options.rateWindow;

  const trackerRef = useRef(new LaneTracker());
  const session = useRef({
    arrivals: [] as ArrivalEvent[],
    rolling: [] as { t: number; pcu: number }[],
    pass: 0,
    offset: 0,
    lastTime: 0,
    maxFirstPass: 0,
  });

  // New clip or reset: forget everything about this lane.
  useEffect(() => {
    trackerRef.current.reset();
    session.current = {
      arrivals: [],
      rolling: [],
      pass: 0,
      offset: 0,
      lastTime: 0,
      maxFirstPass: 0,
    };
    setState(EMPTY);
  }, [resetKey]);

  useEffect(() => {
    if (!running || !detector) return;

    let cancelled = false;
    const intervalMs = Math.max(1, Math.round(1000 / fps));

    const sample = async () => {
      const video = videoRef.current;
      if (!video || inFlight.current || video.readyState < 2) return;
      const captured = captureFrame(video);
      if (!captured) return;
      const capturedAt = video.currentTime;
      const duration = Number.isFinite(video.duration) ? video.duration : null;

      inFlight.current = true;
      try {
        const raw = await detector.detect(captured.canvas, lane);
        if (cancelled) return;
        const filtered = filterByConfidence(raw, thresholdRef.current);
        const s = session.current;

        // A drop in currentTime means the clip looped.
        if (capturedAt < s.lastTime - 0.5) {
          s.pass += 1;
          s.offset += duration ?? s.lastTime;
          trackerRef.current.reset();
        }
        s.lastTime = capturedAt;
        const clock = s.offset + capturedAt;

        const update = trackerRef.current.update(filtered.detections, clock);
        for (const event of update.arrivals) {
          s.rolling.push({ t: event.t, pcu: pcuOf(event.label) });
          if (s.pass === 0) s.arrivals.push(event);
        }
        s.rolling = s.rolling.filter((a) => a.t > clock - KEEP_SECONDS);
        if (s.pass === 0) s.maxFirstPass = Math.max(s.maxFirstPass, capturedAt);

        const standing = update.vehicles.filter((v) => v.stopped);
        setState({
          result: filtered,
          error: null,
          tracking: {
            arrivals: s.arrivals.slice(),
            flow: flowDemand(s.rolling, clock, windowRef.current),
            stoppedCount: standing.length,
            standingQueue: standingQueuePcu(update.vehicles),
            queueEstimate: estimateQueue(
              update.vehicles.map(({ label, stopped, center }) => ({
                label,
                stopped,
                center,
              })),
              queueConfig,
            ),
            recordedSec: s.pass > 0 && duration !== null ? duration : s.maxFirstPass,
            durationSec: duration,
            firstPassDone: s.pass > 0,
          },
        });
      } catch (err) {
        if (cancelled) return;
        if (err instanceof PendingRequestError) return; // skipped frame, not an error
        setState((prev) => ({
          ...prev,
          error: err instanceof Error ? err.message : "Detection failed",
        }));
      } finally {
        inFlight.current = false;
      }
    };

    const id = setInterval(() => void sample(), intervalMs);
    void sample(); // first sample immediately
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [running, detector, fps, lane, videoRef, queueConfig]);

  return state;
}
