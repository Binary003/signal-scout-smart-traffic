/**
 * replay — paired counterfactual replay of detected arrivals.
 *
 * The uploaded videos show traffic that was recorded under *some other* signal,
 * so the queues you see in them say nothing about how our signals would have
 * performed. What the videos do tell us is *when vehicles arrived*. This module
 * takes those arrival times and pushes the identical stream through two
 * controllers in a small queue simulation:
 *
 *   - fixed:    equal green per approach, every cycle
 *   - adaptive: the controller from signalLogic.ts, fed the trailing PCU
 *               arrival flow of each approach (demand.ts), using only
 *               arrivals that have already happened
 *
 * Because both controllers face the same arrivals, the difference between
 * them is attributable to the timing logic, not to luck.
 *
 * Model assumptions (all surfaced in the UI and the exported record):
 *   - one stream per approach; no turning movements, no pedestrians
 *   - unbounded FIFO queues; no spillback between approaches
 *   - discharge of one PCU every `headway` seconds once `startupLoss` seconds
 *     of green have elapsed; nothing discharges on yellow
 *   - fixed rotation order; the simulation is repeated for all four starting
 *     approaches because the arbitrary start phase affects short runs
 *   - vehicles still queued at the end are counted with the delay they have
 *     accumulated so far (censored), so an unserved queue is never hidden
 *   - time advances in steps no larger than 0.25 seconds, with a shortened
 *     final step; arrivals are admitted at step boundaries and served delays
 *     are recorded at step ends, while residual delays are measured at horizon
 */
import { flowDemand } from "@/lib/demand";
import {
  advanceController,
  describeController,
  LANES,
  startController,
  type LaneId,
  type PlanMode,
  type SignalSettings,
} from "@/lib/signalLogic";

export interface ReplayArrival {
  /** Seconds from the start of the recording. */
  t: number;
  /** Passenger-car-unit weight of the vehicle. */
  pcu: number;
}

export interface ReplayParams {
  /** Seconds of green needed to discharge one PCU at saturation. */
  headway: number;
  /** Seconds of green lost at the start of each green. */
  startupLoss: number;
  /** Trailing window, in seconds, the adaptive controller averages flow over. */
  rateWindow: number;
}

export const DEFAULT_REPLAY_PARAMS: ReplayParams = { headway: 2, startupLoss: 2, rateWindow: 60 };

export interface LaneMetrics {
  meanDelay: number;
  served: number;
  maxQueue: number;
  residual: number;
}

export interface ControllerMetrics {
  /** Mean delay per vehicle in seconds, including vehicles still queued. */
  meanDelay: number;
  p95Delay: number;
  maxDelay: number;
  /** Largest queue on any approach, in PCU. */
  maxQueue: number;
  /** Vehicles that got through the junction. */
  served: number;
  /** Vehicles still waiting at the end of the recording. */
  residual: number;
  perLane: Record<LaneId, LaneMetrics>;
}

export interface Range {
  mean: number;
  min: number;
  max: number;
}

export interface MetricRanges {
  meanDelay: Range;
  p95Delay: Range;
  maxDelay: Range;
  maxQueue: Range;
  served: Range;
  residual: Range;
}

export interface ReplayResult {
  horizon: number;
  arrivals: number;
  fixed: MetricRanges;
  adaptive: MetricRanges;
  /** Per-approach mean delay, averaged over the four start rotations. */
  perLane: Record<LaneId, { fixed: number; adaptive: number }>;
  /** (adaptive - fixed) / fixed of mean delay, in percent. Negative is better. */
  meanDelayChangePct: number | null;
}

const DT = 0.25;

interface QueuedVehicle {
  t: number;
  pcu: number;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1);
  return sorted[Math.max(0, index)] ?? 0;
}

function simulateOnce(
  arrivals: Record<LaneId, ReplayArrival[]>,
  horizon: number,
  settings: SignalSettings,
  params: ReplayParams,
  mode: PlanMode,
  order: LaneId[],
): ControllerMetrics {
  const queues = {} as Record<LaneId, QueuedVehicle[]>;
  const next = {} as Record<LaneId, number>;
  const delays: number[] = [];
  const laneDelays = {} as Record<LaneId, number[]>;
  const laneServed = {} as Record<LaneId, number>;
  const laneMaxQueue = {} as Record<LaneId, number>;
  for (const lane of LANES) {
    queues[lane] = [];
    next[lane] = 0;
    laneDelays[lane] = [];
    laneServed[lane] = 0;
    laneMaxQueue[lane] = 0;
  }

  const queuePcu = (lane: LaneId) => queues[lane].reduce((a, v) => a + v.pcu, 0);
  // The adaptive controller only sees arrivals that have already happened.
  let now = 0;
  const observed = () => {
    const out = {} as Record<LaneId, number>;
    for (const lane of LANES) {
      out[lane] = flowDemand(arrivals[lane], now, params.rateWindow).allocation;
    }
    return out;
  };

  let state = startController(mode, observed(), settings, order);
  let credit = 0;
  let creditPhaseKey = "";
  let servedVehicles = 0;

  while (now < horizon) {
    for (const lane of LANES) {
      const list = arrivals[lane];
      let i = next[lane];
      while (i < list.length && list[i]!.t <= now) {
        queues[lane].push({ t: list[i]!.t, pcu: list[i]!.pcu });
        i += 1;
      }
      next[lane] = i;
      laneMaxQueue[lane] = Math.max(laneMaxQueue[lane], queuePcu(lane));
    }

    const dt = Math.min(DT, horizon - now);
    const nextTime = Math.min(horizon, now + dt);
    const stepDuration = nextTime - now;
    if (stepDuration <= 0) {
      throw new Error("Replay simulation could not advance by a positive time interval");
    }
    const view = describeController(state);
    if (view.phase === "green") {
      const key = `${state.cycle}:${view.activeLane}`;
      if (creditPhaseKey !== key) {
        creditPhaseKey = key;
        credit = 0;
      }
      const q = queues[view.activeLane];
      if (q.length === 0) {
        credit = 0;
      } else if (view.phaseElapsed >= params.startupLoss) {
        credit += stepDuration;
        while (q.length > 0 && credit >= q[0]!.pcu * params.headway) {
          const v = q.shift()!;
          credit -= v.pcu * params.headway;
          const delay = Math.max(0, nextTime - v.t);
          delays.push(delay);
          laneDelays[view.activeLane].push(delay);
          laneServed[view.activeLane] += 1;
          servedVehicles += 1;
        }
        if (q.length === 0) credit = 0;
      }
    } else {
      credit = 0;
      creditPhaseKey = "";
    }

    now = nextTime;
    state = advanceController(state, stepDuration, mode, observed, settings);
  }

  // Endpoint arrivals are counted but have no time left to be served.
  for (const lane of LANES) {
    const list = arrivals[lane];
    let i = next[lane];
    while (i < list.length && list[i]!.t <= horizon) {
      queues[lane].push({ t: list[i]!.t, pcu: list[i]!.pcu });
      i += 1;
    }
    next[lane] = i;
    laneMaxQueue[lane] = Math.max(laneMaxQueue[lane], queuePcu(lane));
  }

  // Vehicles still queued: count the delay accumulated so far (censored).
  let residual = 0;
  const perLane = {} as Record<LaneId, LaneMetrics>;
  for (const lane of LANES) {
    for (const v of queues[lane]) {
      const delay = Math.max(0, horizon - v.t);
      delays.push(delay);
      laneDelays[lane].push(delay);
      residual += 1;
    }
    const d = laneDelays[lane];
    perLane[lane] = {
      meanDelay: d.length ? d.reduce((a, b) => a + b, 0) / d.length : 0,
      served: laneServed[lane],
      maxQueue: laneMaxQueue[lane],
      residual: queues[lane].length,
    };
  }

  const sorted = [...delays].sort((a, b) => a - b);
  return {
    meanDelay: delays.length ? delays.reduce((a, b) => a + b, 0) / delays.length : 0,
    p95Delay: percentile(sorted, 0.95),
    maxDelay: sorted[sorted.length - 1] ?? 0,
    maxQueue: Math.max(...LANES.map((l) => laneMaxQueue[l])),
    served: servedVehicles,
    residual,
    perLane,
  };
}

function toRange(values: number[]): Range {
  const mean = values.reduce((a, b) => a + b, 0) / Math.max(1, values.length);
  return { mean, min: Math.min(...values), max: Math.max(...values) };
}

function summarise(runs: ControllerMetrics[]): MetricRanges {
  return {
    meanDelay: toRange(runs.map((r) => r.meanDelay)),
    p95Delay: toRange(runs.map((r) => r.p95Delay)),
    maxDelay: toRange(runs.map((r) => r.maxDelay)),
    maxQueue: toRange(runs.map((r) => r.maxQueue)),
    served: toRange(runs.map((r) => r.served)),
    residual: toRange(runs.map((r) => r.residual)),
  };
}

/** Run fixed vs adaptive on the same arrivals for all four start rotations. */
export function runPairedReplay(
  arrivals: Record<LaneId, ReplayArrival[]>,
  horizon: number,
  settings: SignalSettings,
  params: ReplayParams = DEFAULT_REPLAY_PARAMS,
): ReplayResult {
  const sortedArrivals = {} as Record<LaneId, ReplayArrival[]>;
  let total = 0;
  for (const lane of LANES) {
    sortedArrivals[lane] = arrivals[lane].filter((a) => a.t <= horizon).sort((a, b) => a.t - b.t);
    total += sortedArrivals[lane].length;
  }

  const fixedRuns: ControllerMetrics[] = [];
  const adaptiveRuns: ControllerMetrics[] = [];
  LANES.forEach((_, start) => {
    const order = [...LANES.slice(start), ...LANES.slice(0, start)];
    fixedRuns.push(simulateOnce(sortedArrivals, horizon, settings, params, "fixed", order));
    adaptiveRuns.push(simulateOnce(sortedArrivals, horizon, settings, params, "adaptive", order));
  });

  const perLane = {} as Record<LaneId, { fixed: number; adaptive: number }>;
  for (const lane of LANES) {
    const avg = (runs: ControllerMetrics[]) =>
      runs.reduce((a, r) => a + r.perLane[lane].meanDelay, 0) / runs.length;
    perLane[lane] = { fixed: avg(fixedRuns), adaptive: avg(adaptiveRuns) };
  }

  const fixed = summarise(fixedRuns);
  const adaptive = summarise(adaptiveRuns);
  const meanDelayChangePct =
    total > 0 && fixed.meanDelay.mean > 0
      ? ((adaptive.meanDelay.mean - fixed.meanDelay.mean) / fixed.meanDelay.mean) * 100
      : null;

  return { horizon, arrivals: total, fixed, adaptive, perLane, meanDelayChangePct };
}
