/**
 * tracker — a small, dependency-free multi-object tracker for one lane.
 *
 * Why it exists: a per-frame detector count is a *density*, not a flow. To say
 * how many vehicles arrived, or which ones are standing still in view, the
 * same vehicle has to be recognised from one sampled frame to the next.
 *
 * Method: constant-velocity prediction + global minimum-cost association,
 * gated by distance measured in units of the track's own box diagonal (so it
 * works at any perspective scale). A track becomes "confirmed" after
 * `minHits` sightings; only confirmed tracks count as arrivals, which
 * suppresses one-frame false positives.
 *
 * Known limits (also stated in the app): at low sampling rates fast vehicles
 * can move further than the gate between samples and be counted twice, and a
 * vehicle that leaves and re-enters view is counted again. Treat arrivals as
 * an estimate and validate against a hand count before relying on them.
 */
import type { Detection, VehicleClass } from "@/lib/detectors";

export interface TrackerOptions {
  /** Max centre distance, in box diagonals, for a detection to join a track. */
  gate: number;
  /** Drop a track unseen for this many seconds of video time. */
  maxMissSeconds: number;
  /** Sightings needed before a track is confirmed (counted as an arrival). */
  minHits: number;
  /** Below this speed (box diagonals per second) a track counts as stopped. */
  stoppedSpeed: number;
  /** Seconds of history required before a track may be called stopped. */
  stoppedWindow: number;
}

export const DEFAULT_TRACKER_OPTIONS: TrackerOptions = {
  gate: 1.2,
  maxMissSeconds: 1.5,
  minHits: 2,
  stoppedSpeed: 0.15,
  stoppedWindow: 1,
};

export interface ArrivalEvent {
  /** Video time of the first sighting, seconds. */
  t: number;
  label: VehicleClass;
  trackId: number;
}

export interface TrackerUpdate {
  /** One entry per detection in this frame, in the order given. */
  vehicles: TrackedVehicle[];
  /** Arrivals confirmed by this frame. */
  arrivals: ArrivalEvent[];
}

export interface TrackedPoint {
  x: number;
  y: number;
}

export interface TrackedVehicle {
  trackId: number;
  label: VehicleClass;
  stopped: boolean;
  confirmed: boolean;
  center: TrackedPoint;
}

interface Track {
  id: number;
  label: VehicleClass;
  box: { x: number; y: number; w: number; h: number };
  history: { t: number; cx: number; cy: number }[];
  firstSeen: number;
  lastSeen: number;
  hits: number;
  confirmed: boolean;
}

const centre = (b: { x: number; y: number; w: number; h: number }) => ({
  cx: b.x + b.w / 2,
  cy: b.y + b.h / 2,
});
const diag = (b: { w: number; h: number }) => Math.max(1, Math.hypot(b.w, b.h));

function minimumCostAssignment(costs: number[][]): number[] {
  const rows = costs.length;
  const columns = costs[0]?.length ?? 0;
  const rowPotential = Array(rows + 1).fill(0) as number[];
  const columnPotential = Array(columns + 1).fill(0) as number[];
  const matchedRow = Array(columns + 1).fill(0) as number[];
  const previousColumn = Array(columns + 1).fill(0) as number[];

  for (let row = 1; row <= rows; row++) {
    matchedRow[0] = row;
    let currentColumn = 0;
    const minCost = Array(columns + 1).fill(Number.POSITIVE_INFINITY) as number[];
    const visited = Array(columns + 1).fill(false) as boolean[];
    do {
      visited[currentColumn] = true;
      const currentRow = matchedRow[currentColumn]!;
      let delta = Number.POSITIVE_INFINITY;
      let nextColumn = 0;
      for (let column = 1; column <= columns; column++) {
        if (visited[column]) continue;
        const cost =
          costs[currentRow - 1]![column - 1]! -
          rowPotential[currentRow]! -
          columnPotential[column]!;
        if (cost < minCost[column]!) {
          minCost[column] = cost;
          previousColumn[column] = currentColumn;
        }
        if (minCost[column]! < delta) {
          delta = minCost[column]!;
          nextColumn = column;
        }
      }
      for (let column = 0; column <= columns; column++) {
        if (visited[column]) {
          const matched = matchedRow[column]!;
          rowPotential[matched] = rowPotential[matched]! + delta;
          columnPotential[column] = columnPotential[column]! - delta;
        } else {
          minCost[column] = minCost[column]! - delta;
        }
      }
      currentColumn = nextColumn;
    } while (matchedRow[currentColumn] !== 0);

    do {
      const nextColumn = previousColumn[currentColumn]!;
      matchedRow[currentColumn] = matchedRow[nextColumn]!;
      currentColumn = nextColumn;
    } while (currentColumn !== 0);
  }

  const assignment = Array(rows).fill(-1) as number[];
  for (let column = 1; column <= columns; column++) {
    const row = matchedRow[column]!;
    if (row > 0) assignment[row - 1] = column - 1;
  }
  return assignment;
}

function iou(
  a: { x: number; y: number; w: number; h: number },
  b: { x: number; y: number; w: number; h: number },
): number {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w);
  const y2 = Math.min(a.y + a.h, b.y + b.h);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  const union = a.w * a.h + b.w * b.h - inter;
  return union <= 0 ? 0 : inter / union;
}

export class LaneTracker {
  private tracks: Track[] = [];
  private nextId = 1;
  private readonly opts: TrackerOptions;

  constructor(options: Partial<TrackerOptions> = {}) {
    this.opts = { ...DEFAULT_TRACKER_OPTIONS, ...options };
  }

  reset(): void {
    this.tracks = [];
  }

  update(detections: Detection[], t: number): TrackerUpdate {
    this.tracks = this.tracks.filter((track) => t - track.lastSeen <= this.opts.maxMissSeconds);
    const boxes = detections.map((d) => ({ x: d.x, y: d.y, w: d.width, h: d.height }));

    const unmatchedCost = 3 * this.tracks.length + 1;
    const invalidCost = unmatchedCost * (this.tracks.length + 1);
    const costs = this.tracks.map((track) => {
      const predicted = this.predict(track, t);
      const scale = diag(track.box);
      const detectionCosts = boxes.map((box) => {
        const c = centre(box);
        const dist = Math.hypot(c.cx - predicted.cx, c.cy - predicted.cy) / scale;
        const overlap = iou(track.box, box);
        if (dist > this.opts.gate && overlap < 0.3) return invalidCost;
        return Math.min(dist / Math.max(this.opts.gate, 1e-6), 2) + (1 - overlap);
      });
      return [...detectionCosts, ...Array(this.tracks.length).fill(unmatchedCost)];
    });

    const assignment = minimumCostAssignment(costs);
    const trackForDetection = new Map<number, Track>();
    assignment.forEach((column, ti) => {
      if (column >= 0 && column < boxes.length && costs[ti]![column]! < invalidCost) {
        trackForDetection.set(column, this.tracks[ti]!);
      }
    });

    const arrivals: ArrivalEvent[] = [];
    const vehicles: TrackedVehicle[] = [];
    detections.forEach((det, di) => {
      const box = boxes[di]!;
      let track = trackForDetection.get(di);
      if (track) {
        track.hits += 1;
        track.box = box;
        track.lastSeen = t;
        track.label = det.label;
        const c = centre(box);
        track.history.push({ t, cx: c.cx, cy: c.cy });
        if (track.history.length > 6) track.history.shift();
      } else {
        const c = centre(box);
        track = {
          id: this.nextId++,
          label: det.label,
          box,
          history: [{ t, cx: c.cx, cy: c.cy }],
          firstSeen: t,
          lastSeen: t,
          hits: 1,
          confirmed: false,
        };
        this.tracks.push(track);
      }
      if (!track.confirmed && track.hits >= this.opts.minHits) {
        track.confirmed = true;
        arrivals.push({ t: track.firstSeen, label: track.label, trackId: track.id });
      }
      const currentCenter = centre(box);
      vehicles.push({
        trackId: track.id,
        label: track.label,
        stopped: this.isStopped(track),
        confirmed: track.confirmed,
        center: { x: currentCenter.cx, y: currentCenter.cy },
      });
    });

    return { vehicles, arrivals };
  }

  private predict(track: Track, t: number): { cx: number; cy: number } {
    const last = track.history[track.history.length - 1]!;
    const prev = track.history[track.history.length - 2];
    if (!prev || last.t === prev.t) return { cx: last.cx, cy: last.cy };
    const dt = t - last.t;
    const vx = (last.cx - prev.cx) / (last.t - prev.t);
    const vy = (last.cy - prev.cy) / (last.t - prev.t);
    return { cx: last.cx + vx * dt, cy: last.cy + vy * dt };
  }

  /** Speed over the available history, in box diagonals per second. */
  private isStopped(track: Track): boolean {
    const first = track.history[0]!;
    const last = track.history[track.history.length - 1]!;
    const span = last.t - first.t;
    if (track.history.length < 3 || span < this.opts.stoppedWindow) return false;
    const speed = Math.hypot(last.cx - first.cx, last.cy - first.cy) / span / diag(track.box);
    return speed < this.opts.stoppedSpeed;
  }
}
