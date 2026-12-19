import { describe, expect, it } from "vitest";

import {
  computeAdaptivePlan,
  estimateAverageWait,
  fixedTimePlan,
  greenBudget,
  movingAverage,
  type SignalSettings,
} from "@/lib/signalLogic";

const SETTINGS: SignalSettings = {
  cycleTime: 120,
  minGreen: 10,
  maxGreen: 60,
  yellowTime: 3,
};

describe("greenBudget", () => {
  it("subtracts the four yellow intervals from the cycle time", () => {
    // 120 - 4 * 3 = 108
    expect(greenBudget(SETTINGS)).toBe(108);
  });
});

describe("computeAdaptivePlan", () => {
  it("gives every lane the minimum green plus a share proportional to density", () => {
    // budget 108, extra beyond N*g_min = 108 - 40 = 68
    // North 60/100 -> 10 + 40.8 = 50.8; East 20/100 -> 23.6; South/West -> 16.8
    const plan = computeAdaptivePlan({ North: 60, East: 20, South: 10, West: 10 }, SETTINGS);
    expect(plan.greens.North).toBeCloseTo(50.8, 5);
    expect(plan.greens.East).toBeCloseTo(23.6, 5);
    expect(plan.greens.South).toBeCloseTo(16.8, 5);
    expect(plan.greens.West).toBeCloseTo(16.8, 5);
  });

  it("keeps the simulated cycle equal to the configured cycle time", () => {
    const plan = computeAdaptivePlan({ North: 60, East: 20, South: 10, West: 10 }, SETTINGS);
    expect(plan.cycleLength).toBeCloseTo(120, 5);
  });

  it("clamps greens to [minGreen, maxGreen]", () => {
    const plan = computeAdaptivePlan({ North: 1000, East: 0, South: 0, West: 0 }, SETTINGS);
    expect(plan.greens.North).toBe(60); // maxGreen
    expect(plan.greens.East).toBeCloseTo(16, 5);
    expect(plan.greens.South).toBeCloseTo(16, 5);
    expect(plan.greens.West).toBeCloseTo(16, 5);
    expect(Object.values(plan.greens).reduce((sum, green) => sum + green, 0)).toBeCloseTo(108, 5);
  });

  it("splits the budget equally when all counts are zero", () => {
    const plan = computeAdaptivePlan({ North: 0, East: 0, South: 0, West: 0 }, SETTINGS);
    // 108 / 4 = 27
    expect(plan.greens.North).toBeCloseTo(27, 5);
    expect(plan.greens.East).toBeCloseTo(27, 5);
    expect(plan.greens.South).toBeCloseTo(27, 5);
    expect(plan.greens.West).toBeCloseTo(27, 5);
  });
});

describe("fixedTimePlan", () => {
  it("gives every lane an equal green", () => {
    const plan = fixedTimePlan(SETTINGS);
    for (const lane of ["North", "East", "South", "West"] as const) {
      expect(plan.greens[lane]).toBeCloseTo(27, 5);
    }
    expect(plan.cycleLength).toBeCloseTo(120, 5);
  });
});

describe("estimateAverageWait", () => {
  it("matches the uniform-arrival estimate red^2 / (2 * cycle)", () => {
    // red = 120 - 30 = 90 -> 90^2 / 240 = 33.75
    expect(estimateAverageWait(30, 120)).toBeCloseTo(33.75, 5);
  });

  it("returns 0 when the green covers the whole cycle", () => {
    expect(estimateAverageWait(120, 120)).toBe(0);
  });
});

describe("movingAverage", () => {
  it("averages the last window samples", () => {
    expect(movingAverage([5, 7, 9])).toBeCloseTo(7, 5);
    expect(movingAverage([1, 2, 3, 100], 3)).toBeCloseTo(35, 5);
  });

  it("returns 0 for empty history", () => {
    expect(movingAverage([])).toBe(0);
  });
});
