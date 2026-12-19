/**
 * demand — turns tracked vehicles into the number the controller allocates on.
 *
 * The controller splits green time in proportion to each approach's recent
 * arrival FLOW, weighted by vehicle size, rather than to how many vehicles
 * happen to be visible in one frame. Two reasons:
 *
 * 1. A frame count is a density. It says nothing about how many vehicles are
 *    arriving, and it double counts a queue that sits in view for minutes.
 * 2. Flow does not depend on where in the rotation we look. A demand signal
 *    based on the queue at cycle start is biased toward whichever approach was
 *    served longest ago, which made the adaptive plan lose to fixed-time on
 *    balanced traffic in our own replay tests (see replay.test.ts).
 *
 * PCU weights match the ML service (`VEHICLE_WEIGHTS`), so both detectors weigh
 * mixed traffic the same way. A small prior (one PCU per approach) keeps the
 * first cycles from swinging on a handful of vehicles; its influence fades as
 * real arrivals accumulate.
 */
import type { VehicleClass } from "@/lib/detectors";

export const PCU_WEIGHTS: Record<VehicleClass, number> = {
  car: 1,
  motorcycle: 0.5,
  bus: 2.5,
  truck: 2.5,
};

export function pcuOf(label: VehicleClass): number {
  return PCU_WEIGHTS[label];
}

/** Pseudo-arrivals (PCU) added to every approach before allocating. */
export const PRIOR_PCU = 1;
/** Shortest averaging window used for a rate, so the first seconds stay calm. */
const MIN_WINDOW_SECONDS = 10;

export interface WeightedArrival {
  t: number;
  pcu: number;
}

export interface FlowDemand {
  /** Observed arrivals in the window, PCU per minute (no prior). For display. */
  perMinute: number;
  /** PCU per minute including the prior. This is what the controller uses. */
  allocation: number;
}

export interface ImagePoint {
  x: number;
  y: number;
}

export interface QueueEstimationConfig {
  /** Lane-specific polygon in source-frame pixel coordinates. */
  roi: ImagePoint[];
  /** Configured stop-line segment in source-frame pixel coordinates. */
  stopLine: { start: ImagePoint; end: ImagePoint };
  /** Source-frame vector from the stop line pointing toward this lane's upstream side. */
  upstreamDirection: ImagePoint;
  /** Maximum distance from the stop line for a stopped vehicle to count. */
  maxStopLineDistancePx: number;
}

export interface QueueEstimationVehicle {
  label: VehicleClass;
  stopped: boolean;
  center: ImagePoint;
}

export interface EstimatedQueueVehicle {
  label: VehicleClass;
  distanceFromStopLinePx: number;
  pcu: number;
}

export type QueueEstimate =
  | { available: false; reason: "not-configured" }
  | {
      available: true;
      vehicleCount: number;
      pcu: number;
      vehicles: EstimatedQueueVehicle[];
    };

function isInsideRegion(point: ImagePoint, polygon: ImagePoint[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i]!;
    const b = polygon[j]!;
    const cross = (point.x - a.x) * (b.y - a.y) - (point.y - a.y) * (b.x - a.x);
    if (
      Math.abs(cross) < 1e-8 &&
      point.x >= Math.min(a.x, b.x) &&
      point.x <= Math.max(a.x, b.x) &&
      point.y >= Math.min(a.y, b.y) &&
      point.y <= Math.max(a.y, b.y)
    ) {
      return true;
    }
    if (
      a.y > point.y !== b.y > point.y &&
      point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x
    ) {
      inside = !inside;
    }
  }
  return inside;
}

function distanceToSegment(point: ImagePoint, start: ImagePoint, end: ImagePoint): number {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSquared = dx * dx + dy * dy;
  const projection = Math.max(
    0,
    Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared),
  );
  return Math.hypot(point.x - (start.x + projection * dx), point.y - (start.y + projection * dy));
}

function isUpstreamOfStopLine(point: ImagePoint, config: QueueEstimationConfig): boolean {
  const lineX = config.stopLine.end.x - config.stopLine.start.x;
  const lineY = config.stopLine.end.y - config.stopLine.start.y;
  const pointX = point.x - config.stopLine.start.x;
  const pointY = point.y - config.stopLine.start.y;
  const vehicleSide = lineX * pointY - lineY * pointX;
  const upstreamSide = lineX * config.upstreamDirection.y - lineY * config.upstreamDirection.x;
  const isOnPositiveSide = vehicleSide > 0;
  const upstreamIsOnPositiveSide = upstreamSide > 0;
  return vehicleSide === 0 || isOnPositiveSide === upstreamIsOnPositiveSide;
}

/** Estimate a stopped queue only when lane geometry and its stop line are configured. */
export function estimateQueue(
  vehicles: QueueEstimationVehicle[],
  config?: QueueEstimationConfig,
): QueueEstimate {
  if (!config) return { available: false, reason: "not-configured" };
  if (
    config.roi.length < 3 ||
    !Number.isFinite(config.maxStopLineDistancePx) ||
    config.maxStopLineDistancePx < 0 ||
    ![...config.roi, config.stopLine.start, config.stopLine.end, config.upstreamDirection].every(
      (point) => Number.isFinite(point.x) && Number.isFinite(point.y),
    ) ||
    (config.stopLine.start.x === config.stopLine.end.x &&
      config.stopLine.start.y === config.stopLine.end.y) ||
    (config.upstreamDirection.x === 0 && config.upstreamDirection.y === 0) ||
    (config.stopLine.end.x - config.stopLine.start.x) * config.upstreamDirection.y ===
      (config.stopLine.end.y - config.stopLine.start.y) * config.upstreamDirection.x
  ) {
    throw new RangeError(
      "Queue estimate geometry must include a valid ROI, stop line, and upstream direction",
    );
  }

  const estimatedVehicles = vehicles.flatMap((vehicle) => {
    if (
      !vehicle.stopped ||
      !isInsideRegion(vehicle.center, config.roi) ||
      !isUpstreamOfStopLine(vehicle.center, config)
    ) {
      return [];
    }
    const distanceFromStopLinePx = distanceToSegment(
      vehicle.center,
      config.stopLine.start,
      config.stopLine.end,
    );
    if (distanceFromStopLinePx > config.maxStopLineDistancePx) return [];
    return [
      {
        label: vehicle.label,
        distanceFromStopLinePx,
        pcu: pcuOf(vehicle.label),
      },
    ];
  });

  return {
    available: true,
    vehicleCount: estimatedVehicles.length,
    pcu: estimatedVehicles.reduce((total, vehicle) => total + vehicle.pcu, 0),
    vehicles: estimatedVehicles,
  };
}

/**
 * Arrival flow over the trailing `window` seconds ending at `now`.
 * Only arrivals with `now - window < t <= now` are used, so it is causal.
 */
export function flowDemand(arrivals: WeightedArrival[], now: number, window: number): FlowDemand {
  const span = Math.max(MIN_WINDOW_SECONDS, Math.min(window, now));
  let pcu = 0;
  for (const a of arrivals) if (a.t <= now && a.t > now - window) pcu += a.pcu;
  return {
    perMinute: (pcu / span) * 60,
    allocation: ((pcu + PRIOR_PCU) / span) * 60,
  };
}

/** PCU of all tracked vehicles standing still in view; this is not a queue estimate. */
export function standingQueuePcu(vehicles: { label: VehicleClass; stopped: boolean }[]): number {
  let total = 0;
  for (const v of vehicles) if (v.stopped) total += pcuOf(v.label);
  return total;
}
