/**
 * frameCapture — grab a still frame from a playing <video> into a canvas,
 * optionally as a JPEG blob for upload to the ML API.
 */

export interface CapturedFrame {
  canvas: HTMLCanvasElement;
  /** Resolves once the JPEG encoding finishes (null if encoding failed). */
  blob: Promise<Blob | null>;
  width: number;
  height: number;
}

/** Maximum captured width; keeps upload payloads small. */
const MAX_WIDTH = 640;

/**
 * Draw the current video frame onto a (downscaled) canvas.
 * Returns null when the video has no frame yet (videoWidth === 0).
 */
export function captureFrame(video: HTMLVideoElement): CapturedFrame | null {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) return null;

  const scale = Math.min(1, MAX_WIDTH / vw);
  const width = Math.round(vw * scale);
  const height = Math.round(vh * scale);

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, width, height);

  const blob = new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), "image/jpeg", 0.7),
  );

  return { canvas, blob, width, height };
}

/** Capture from an already-captured canvas (used when re-sending frames). */
export function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), "image/jpeg", 0.7));
}
