import { describe, expect, it } from "vitest";

import {
  advanceController,
  buildSegments,
  describeController,
  LANES,
  startController,
  type LaneId,
  type SignalSettings,
} from "@/lib/signalLogic";

const SETTINGS: SignalSettings = { cycleTime: 120, minGreen: 10, maxGreen: 60, yellowTime: 3 };
const zero = (): Record<LaneId, number> => ({ North: 0, East: 0, South: 0, West: 0 });

describe("cycle state machine", () => {
  it("runs each approach once per cycle, in order, with a yellow after every green", () => {
    let state = startController("adaptive", zero(), SETTINGS);
    const seen: string[] = [];
    for (let i = 0; i < state.plan.cycleLength * 4; i++) {
      state = advanceController(state, 0.25, "adaptive", zero, SETTINGS);
      if (state.cycle > 1) break;
      const v = describeController(state);
      const tag = `${v.activeLane}:${v.phase}`;
      if (seen[seen.length - 1] !== tag) seen.push(tag);
    }
    expect(seen).toEqual(LANES.flatMap((l) => [`${l}:green`, `${l}:yellow`]));
  });

  it("never changes a phase mid-cycle when demand changes (regression)", () => {
    // The old hook recomputed the cycle number from the *current* plan length,
    // so a plan change made the phase jump. Here the plan only changes at a
    // cycle boundary, so the first cycle must keep its original segments.
    let demand: Record<LaneId, number> = zero();
    const getDemand = () => demand;
    let state = startController("adaptive", demand, SETTINGS);
    const first = buildSegments(state.plan, state.yellowTime, state.order);
    demand = { North: 50, East: 0, South: 0, West: 0 };
    for (let t = 0; t < state.plan.cycleLength - 1; t += 0.25) {
      state = advanceController(state, 0.25, "adaptive", getDemand, SETTINGS);
      expect(state.cycle).toBe(1);
      expect(buildSegments(state.plan, state.yellowTime, state.order)).toEqual(first);
    }
    // Crossing the boundary adopts the new, demand-driven plan.
    state = advanceController(state, 2, "adaptive", getDemand, SETTINGS);
    expect(state.cycle).toBe(2);
    expect(state.plan.greens.North).toBeGreaterThan(state.plan.greens.East);
  });

  it("fixed mode gives equal greens regardless of demand", () => {
    const state = startController("fixed", { North: 99, East: 0, South: 0, West: 0 }, SETTINGS);
    const greens = LANES.map((l) => state.plan.greens[l]);
    expect(new Set(greens).size).toBe(1);
    expect(state.plan.cycleLength).toBeCloseTo(SETTINGS.cycleTime);
  });

  it("reports whole seconds left and the lane colours", () => {
    const state = startController("adaptive", zero(), SETTINGS);
    const v = describeController(state);
    expect(v.activeLane).toBe("North");
    expect(v.laneStates).toEqual({ North: "green", East: "red", South: "red", West: "red" });
    expect(v.secondsLeft).toBe(Math.ceil(state.plan.greens.North));
  });
});
