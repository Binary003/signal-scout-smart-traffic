/**
 * LaneView — one approach: choose a clip, watch it with detection boxes drawn
 * over it, and read the tracker output (arrivals, flow, standing vehicles,
 * and any configured queue estimate).
 * Choosing the clip and watching it live in the same card, so each video is
 * decoded once.
 */
import { useEffect, useRef } from "react";
import { Upload } from "lucide-react";

import type { LaneTracking } from "@/hooks/useLaneDetection";
import { VEHICLE_CLASSES, type Detection, type VehicleClass } from "@/lib/detectors";
import type { LaneId } from "@/lib/signalLogic";

export interface LaneFile {
  file: File;
  url: string;
  error?: string;
}

interface Props {
  lane: LaneId;
  value: LaneFile | null;
  onFile: (file: File | null) => void;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  detections: Detection[];
  counts: Record<VehicleClass, number> | null;
  total: number | null;
  tracking: LaneTracking | null;
  inferenceMs: number | null;
  modelName: string | null;
  frameWidth: number | null;
  frameHeight: number | null;
  error: string | null;
  detectorLoading: boolean;
}

const ACCEPT = "video/mp4,video/webm,video/quicktime,video/*";

/** Box colours per class (plain hex is fine on canvas, not CSS theming). */
const CLASS_COLORS: Record<VehicleClass, string> = {
  car: "#2f6fe4",
  motorcycle: "#d97a06",
  bus: "#1f9d63",
  truck: "#d63a2d",
};

function describeCounts(counts: Record<VehicleClass, number> | null): string {
  if (!counts) return "—";
  const parts = VEHICLE_CLASSES.filter((c) => counts[c] > 0).map(
    (c) => `${counts[c]} ${c}${counts[c] === 1 ? "" : c === "bus" ? "es" : "s"}`,
  );
  return parts.length ? parts.join(", ") : "none";
}

export function LaneView({
  lane,
  value,
  onFile,
  videoRef,
  detections,
  counts,
  total,
  tracking,
  inferenceMs,
  modelName,
  frameWidth,
  frameHeight,
  error,
  detectorLoading,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoUrl = value?.url || null;

  // Match object-fit: cover so boxes stay aligned for downscaled frames.
  useEffect(() => {
    const canvas = canvasRef.current;
    const video = videoRef.current;
    if (!canvas || !video) return;

    const draw = () => {
      const bounds = canvas.getBoundingClientRect();
      const width = frameWidth || video.videoWidth || 640;
      const height = frameHeight || video.videoHeight || 360;
      const scale = Math.max(bounds.width / width, bounds.height / height);
      const offsetX = (bounds.width - width * scale) / 2;
      const offsetY = (bounds.height - height * scale) / 2;
      const pixelRatio = window.devicePixelRatio || 1;
      canvas.width = Math.round(bounds.width * pixelRatio);
      canvas.height = Math.round(bounds.height * pixelRatio);
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
      ctx.clearRect(0, 0, bounds.width, bounds.height);

      for (const d of detections) {
        ctx.strokeStyle = CLASS_COLORS[d.label];
        ctx.lineWidth = 2;
        const x = offsetX + d.x * scale;
        const y = offsetY + d.y * scale;
        ctx.strokeRect(x, y, d.width * scale, d.height * scale);

        const label = `${d.label} ${(d.confidence * 100).toFixed(0)}%`;
        ctx.font = "600 12px Overpass, sans-serif";
        const tw = ctx.measureText(label).width + 8;
        const ty = y > 20 ? y - 16 : y + 2;
        ctx.fillStyle = CLASS_COLORS[d.label];
        ctx.fillRect(x, ty, tw, 16);
        ctx.fillStyle = "#ffffff";
        ctx.fillText(label, x + 4, ty + 12);
      }
    };

    draw();
    window.addEventListener("resize", draw);
    return () => window.removeEventListener("resize", draw);
  }, [detections, frameWidth, frameHeight, videoRef, videoUrl]);

  return (
    <div className="panel flex flex-col gap-3 p-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-[15px] font-extrabold">{lane} approach</h3>
        <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-input bg-background px-2.5 py-1 text-[13px] font-semibold hover:border-ring">
          <Upload className="h-3.5 w-3.5" aria-hidden />
          {value ? "Replace video" : "Choose video"}
          <input
            type="file"
            accept={ACCEPT}
            className="sr-only"
            aria-label={`Choose a traffic video for the ${lane} approach`}
            onChange={(e) => {
              onFile(e.target.files?.[0] ?? null);
              e.target.value = "";
            }}
          />
        </label>
      </div>

      <div className="relative overflow-hidden rounded-md bg-asphalt">
        {videoUrl ? (
          <>
            <video
              ref={videoRef}
              src={videoUrl}
              muted
              loop
              playsInline
              className="aspect-video w-full object-cover"
            />
            <canvas
              ref={canvasRef}
              className="pointer-events-none absolute inset-0 h-full w-full"
            />
          </>
        ) : (
          <div className="flex aspect-video w-full items-center justify-center px-4 text-center text-[13px] text-[#c9cfd2]">
            {value?.error ?? `Add a clip of the ${lane} approach`}
          </div>
        )}
      </div>

      {value?.file ? (
        <p className="truncate text-xs text-muted-foreground" title={value.file.name}>
          {value.file.name}
        </p>
      ) : null}

      {error ? (
        <p role="alert" className="text-[13px] font-semibold text-destructive">
          {error}
        </p>
      ) : detectorLoading ? (
        <p className="text-[13px] text-muted-foreground">Loading the detector…</p>
      ) : null}

      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[13px]">
        <dt className="text-muted-foreground">In view</dt>
        <dd className="font-semibold">
          {total ?? "—"}
          {total !== null ? (
            <span className="font-normal text-muted-foreground"> ({describeCounts(counts)})</span>
          ) : null}
        </dd>
        <dt className="text-muted-foreground">Arrivals counted</dt>
        <dd className="font-semibold">{tracking ? tracking.arrivals.length : "—"}</dd>
        <dt className="text-muted-foreground">Flow</dt>
        <dd className="font-semibold">
          {tracking ? `${tracking.flow.perMinute.toFixed(1)} PCU/min` : "—"}
        </dd>
        <dt className="text-muted-foreground">Standing in view</dt>
        <dd className="font-semibold">
          {tracking
            ? `${tracking.stoppedCount} ${tracking.stoppedCount === 1 ? "vehicle" : "vehicles"}`
            : "—"}
        </dd>
        <dt className="text-muted-foreground">Estimated queue</dt>
        <dd className="font-semibold">
          {tracking?.queueEstimate.available
            ? `${tracking.queueEstimate.vehicleCount} vehicles, ${tracking.queueEstimate.pcu.toFixed(1)} PCU`
            : "Unavailable (lane geometry is not configured)"}
        </dd>
        <dt className="text-muted-foreground">Detector</dt>
        <dd className="text-muted-foreground">
          {inferenceMs !== null ? `${modelName ?? "model"}, ${inferenceMs} ms` : "—"}
        </dd>
      </dl>
    </div>
  );
}
