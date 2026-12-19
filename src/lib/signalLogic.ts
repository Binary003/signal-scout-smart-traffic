/**
 * signalLogic — pure, unit-testable signal-timing maths. No React, no DOM.
 *
 * ADAPTIVE TIMING FORMULA
 * -----------------------
 * For N lanes with vehicle counts n_i (summed over all vehicle classes):
 *
 *   green_i = g_min + (n_i / Σn) * (cycle - N * g_min)      then clamp to [g_min, g_max]
 *
 * i.e. every lane first gets the minimum green; the remaining budget
 * (cycle - N * g_min) is shared proportionally to vehicle density.
 * If all counts are zero the budget is split equally.
 *
 * The yellow intervals sit BETWEEN phases and are not part of a lane's green,
 * so the green budget available inside one configured cycle time is
 * (cycle - N * yellowTime). That is the "cycle" used below, which keeps the
 * real simulated cycle (greens + 4 yellows) equal to the configured cycle time.
 */

export type LaneId = "North" | "East" | "South" | "West";

/** Fixed rotation order of the phases. */
export const LANES: LaneId[] = ["North", "East", "South", "West"];

export interface SignalSettings {
  /** Total intended cycle time in seconds (greens + all yellows). */
  cycleTime: number;
  /** Minimum green per lane, seconds. */
  minGreen: number;
  /** Maximum green per lane, seconds. */
  maxGreen: number;
  /** Yellow interval between phases, seconds. */
  yellowTime: number;
}

export interface SignalPlan {
  greens: Record<LaneId, number>;
  /** Actual simulated cycle length = Σ greens + N * yellowTime. */
  cycleLength: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

/** Green budget available inside the configured cycle time. */
export function greenBudget(settings: SignalSettings): number {
  const yellowTotal = settings.yellowTime * LANES.length;
  const floor = LANES.length * settings.minGreen;
  return Math.max(settings.cycleTime - yellowTotal, floor);
}

/**
 * Adaptive plan: distribute the green budget proportionally to counts.
 * Counts are expected already smoothed (moving average) by the caller.
 */
export function computeAdaptivePlan(
  counts: Record<LaneId, number>,
  settings: SignalSettings,
): SignalPlan {
  const budget = greenBudget(settings);
  const n = LANES.map((lane) => Math.max(0, counts[lane] ?? 0));
  const sum = n.reduce((a, b) => a + b, 0);

  const greens = {} as Record<LaneId, number>;
  if (sum === 0) {
    // No traffic anywhere: equal split of the budget.
    const equal = budget / LANES.length;
    for (const lane of LANES) greens[lane] = clamp(equal, settings.minGreen, settings.maxGreen);
  } else {
    LANES.forEach((lane, i) => {
      const share = (n[i] ?? 0) / sum;
      const green = settings.minGreen + share * (budget - LANES.length * settings.minGreen);
      greens[lane] = clamp(green, settings.minGreen, settings.maxGreen);
    });
  }

  let leftover = budget - LANES.reduce((total, lane) => total + greens[lane], 0);
  while (leftover > 1e-9) {
    const eligible = LANES.filter((lane) => greens[lane] < settings.maxGreen - 1e-9);
    if (eligible.length === 0) break;

    const weightTotal = eligible.reduce((total, lane) => total + (counts[lane] ?? 0), 0);
    const shares =
      weightTotal > 0
        ? eligible.map((lane) => (counts[lane] ?? 0) / weightTotal)
        : eligible.map(() => 1 / eligible.length);
    let distributed = 0;
    eligible.forEach((lane, index) => {
      const addition = Math.min(settings.maxGreen - greens[lane], leftover * (shares[index] ?? 0));
      greens[lane] += addition;
      distributed += addition;
    });
    if (distributed <= 1e-9) break;
    leftover -= distributed;
  }

  const cycleLength =
    LANES.reduce((a, lane) => a + greens[lane], 0) + settings.yellowTime * LANES.length;
  return { greens, cycleLength };
}

/** Fixed-time plan: equal green per lane (the baseline for the comparison chart). */
export function fixedTimePlan(settings: SignalSettings): SignalPlan {
  const equal = greenBudget(settings) / LANES.length;
  const greens = {} as Record<LaneId, number>;
  for (const lane of LANES) greens[lane] = clamp(equal, settings.minGreen, settings.maxGreen);
  const cycleLength =
    LANES.reduce((a, lane) => a + greens[lane], 0) + settings.yellowTime * LANES.length;
  return { greens, cycleLength };
}

/**
 * ESTIMATED average waiting time for one lane, in seconds.
 *
 * Assumption (clearly labelled "estimated" in the UI): vehicles arrive
 * uniformly over the cycle. A vehicle arriving during green waits ~0; a
 * vehicle arriving during red waits on average red/2. Mixing the two:
 *
 *   wait ≈ (red / 2) * (red / cycle) = red² / (2 * cycle)
 *
 * This ignores queue spillback / saturation flow, which is fine for a
 * prototype comparison — it is a first-order estimate only.
 */
export function estimateAverageWait(green: number, cycleLength: number): number {
  const red = Math.max(0, cycleLength - green);
  return (red * red) / (2 * cycleLength);
}

/** Per-lane estimated waits for a whole plan. */
export function estimateWaitsForPlan(plan: SignalPlan): Record<LaneId, number> {
  const waits = {} as Record<LaneId, number>;
  for (const lane of LANES) waits[lane] = estimateAverageWait(plan.greens[lane], plan.cycleLength);
  return waits;
}

/**
 * Short moving average over the most recent per-sample counts, to avoid
 * reacting to jitter between consecutive detections.
 */
export function movingAverage(samples: number[], windowSize = 3): number {
  const window = samples.slice(-windowSize);
  if (window.length === 0) return 0;
  return window.reduce((a, b) => a + b, 0) / window.length;
}

/* -------------------------------------------------------------------------- */
/* Cycle state machine                                                         */
/* -------------------------------------------------------------------------- */

export type SignalPhase = "green" | "yellow";

export interface Segment {
  lane: LaneId;
  phase: SignalPhase;
  start: number;
  duration: number;
}

/** Green-then-yellow segments for one cycle, in the given lane order. */
export function buildSegments(
  plan: SignalPlan,
  yellowTime: number,
  order: LaneId[] = LANES,
): Segment[] {
  const segments: Segment[] = [];
  let cursor = 0;
  for (const lane of order) {
    segments.push({ lane, phase: "green", start: cursor, duration: plan.greens[lane] });
    cursor += plan.greens[lane];
    segments.push({ lane, phase: "yellow", start: cursor, duration: yellowTime });
    cursor += yellowTime;
  }
  return segments;
}

/**
 * Controller state. The plan is fixed for the whole cycle it was computed for
 * and is only recomputed when that cycle ends, so a green is never shortened
 * or stretched mid-phase (changed settings take effect at the next cycle).
 */
export interface ControllerState {
  /** 1-based cycle counter. */
  cycle: number;
  /** Seconds elapsed inside the current cycle. */
  cycleElapsed: number;
  plan: SignalPlan;
  /** Yellow interval this plan was built with. */
  yellowTime: number;
  order: LaneId[];
}

export type PlanMode = "adaptive" | "fixed";

function planFor(
  mode: PlanMode,
  demand: Record<LaneId, number>,
  settings: SignalSettings,
): SignalPlan {
  return mode === "fixed" ? fixedTimePlan(settings) : computeAdaptivePlan(demand, settings);
}

export function startController(
  mode: PlanMode,
  demand: Record<LaneId, number>,
  settings: SignalSettings,
  order: LaneId[] = LANES,
): ControllerState {
  return {
    cycle: 1,
    cycleElapsed: 0,
    plan: planFor(mode, demand, settings),
    yellowTime: settings.yellowTime,
    order,
  };
}

/**
 * Advance the controller by `dt` seconds. `getDemand` is only called when a
 * cycle ends, so callers can hand over a smoothed snapshot lazily.
 */
export function advanceController(
  state: ControllerState,
  dt: number,
  mode: PlanMode,
  getDemand: () => Record<LaneId, number>,
  settings: SignalSettings,
): ControllerState {
  let { cycle, cycleElapsed, plan, yellowTime } = state;
  cycleElapsed += dt;
  let guard = 0;
  while (guard++ < 1000) {
    const length = Math.max(plan.cycleLength, 1);
    if (cycleElapsed < length) break;
    cycleElapsed -= length;
    cycle += 1;
    plan = planFor(mode, getDemand(), settings);
    yellowTime = settings.yellowTime;
  }
  return { cycle, cycleElapsed, plan, yellowTime, order: state.order };
}

export type LaneSignalState = "green" | "yellow" | "red";

export interface ControllerView {
  activeLane: LaneId;
  phase: SignalPhase;
  secondsLeft: number;
  /** Seconds since the active phase began. */
  phaseElapsed: number;
  laneStates: Record<LaneId, LaneSignalState>;
}

export function describeController(state: ControllerState): ControllerView {
  const segments = buildSegments(state.plan, state.yellowTime, state.order);
  const active =
    segments.find(
      (s) => state.cycleElapsed >= s.start && state.cycleElapsed < s.start + s.duration,
    ) ?? segments[segments.length - 1]!;
  const laneStates = {} as Record<LaneId, LaneSignalState>;
  for (const lane of LANES) laneStates[lane] = "red";
  laneStates[active.lane] = active.phase;
  return {
    activeLane: active.lane,
    phase: active.phase,
    secondsLeft: Math.max(0, Math.ceil(active.start + active.duration - state.cycleElapsed)),
    phaseElapsed: state.cycleElapsed - active.start,
    laneStates,
  };
}
