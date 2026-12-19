import { describe, expect, it } from "vitest";

import { runPairedReplay, type ReplayArrival } from "@/lib/replay";
import { LANES, type LaneId, type SignalSettings } from "@/lib/signalLogic";

const SETTINGS: SignalSettings = { cycleTime: 120, minGreen: 10, maxGreen: 60, yellowTime: 3 };
const PARAMS = { headway: 2, startupLoss: 2, rateWindow: 60 };

function stream(ratePerSec: number, horizon: number, offset = 0): ReplayArrival[] {
  const out: ReplayArrival[] = [];
  for (let t = offset; t < horizon; t += 1 / ratePerSec) out.push({ t, pcu: 1 });
  return out;
}

const empty = (): Record<LaneId, ReplayArrival[]> => ({
  North: [],
  East: [],
  South: [],
  West: [],
});

describe("runPairedReplay", () => {
  it("is deterministic", () => {
    const a = { ...empty(), North: stream(0.3, 300), East: stream(0.1, 300) };
    const one = runPairedReplay(a, 300, SETTINGS, PARAMS);
    const two = runPairedReplay(a, 300, SETTINGS, PARAMS);
    expect(two).toEqual(one);
  });

  it("returns zeros, not NaN, when nothing arrives", () => {
    const r = runPairedReplay(empty(), 120, SETTINGS, PARAMS);
    expect(r.arrivals).toBe(0);
    expect(r.meanDelayChangePct).toBeNull();
    expect(r.fixed.meanDelay.mean).toBe(0);
    expect(Number.isNaN(r.adaptive.maxQueue.mean)).toBe(false);
  });

  it("conserves vehicles: served + residual equals arrivals", () => {
    const a = {
      ...empty(),
      North: stream(0.25, 240),
      South: stream(0.2, 240),
      West: stream(0.05, 240),
    };
    const r = runPairedReplay(a, 240, SETTINGS, PARAMS);
    for (const ctrl of [r.fixed, r.adaptive]) {
      expect(ctrl.served.mean + ctrl.residual.mean).toBeCloseTo(r.arrivals, 6);
    }
  });

  it("does not simulate past a fractional horizon", () => {
    const arrivals = { ...empty(), North: [{ t: 0.05, pcu: 1 }] };
    const r = runPairedReplay(arrivals, 0.1, SETTINGS, {
      ...PARAMS,
      headway: 0.2,
      startupLoss: 0,
    });
    for (const controller of [r.fixed, r.adaptive]) {
      expect(controller.served.mean).toBe(0);
      expect(controller.residual.mean).toBe(1);
      expect(controller.meanDelay.mean).toBeCloseTo(0.05);
    }
  });

  it("does not serve a later arrival with green credit from an empty queue", () => {
    const arrivals = { ...empty(), North: [{ t: 0.25, pcu: 1 }] };
    const r = runPairedReplay(arrivals, 0.5, SETTINGS, {
      ...PARAMS,
      headway: 0.5,
      startupLoss: 0,
    });
    for (const controller of [r.fixed, r.adaptive]) {
      expect(controller.served.mean).toBe(0);
      expect(controller.residual.mean).toBe(1);
    }
  });

  it("discards leftover credit when a discharge empties the queue", () => {
    const arrivals = {
      ...empty(),
      North: [
        { t: 0, pcu: 1 },
        { t: 0.5, pcu: 1 },
      ],
    };
    const r = runPairedReplay(arrivals, 0.75, SETTINGS, {
      ...PARAMS,
      headway: 0.3,
      startupLoss: 0,
    });
    expect(r.fixed.served.mean).toBeCloseTo(0.25);
    expect(r.fixed.residual.mean).toBeCloseTo(1.75);
  });

  it("preserves fractional credit while a queue remains non-empty", () => {
    const arrivals = {
      ...empty(),
      North: [
        { t: 0, pcu: 1 },
        { t: 0.25, pcu: 1 },
      ],
    };
    const r = runPairedReplay(arrivals, 0.75, SETTINGS, {
      ...PARAMS,
      headway: 0.3,
      startupLoss: 0,
    });
    expect(r.fixed.served.mean).toBeCloseTo(0.5);
    expect(r.fixed.residual.mean).toBeCloseTo(1.5);
  });

  it("counts an arrival exactly at the horizon as residual with zero delay", () => {
    const arrivals = {
      ...empty(),
      North: [
        { t: 1, pcu: 1 },
        { t: 1.01, pcu: 1 },
      ],
    };
    const r = runPairedReplay(arrivals, 1, SETTINGS, PARAMS);
    expect(r.arrivals).toBe(1);
    for (const controller of [r.fixed, r.adaptive]) {
      expect(controller.served.mean).toBe(0);
      expect(controller.residual.mean).toBe(1);
      expect(controller.meanDelay.mean).toBe(0);
      expect(controller.served.mean + controller.residual.mean).toBe(r.arrivals);
    }
  });

  it("measures served delay at discharge and residual delay at the horizon", () => {
    const arrivals = { ...empty(), North: [{ t: 0, pcu: 1 }] };
    const r = runPairedReplay(arrivals, 0.1, SETTINGS, {
      ...PARAMS,
      headway: 0.05,
      startupLoss: 0,
    });
    expect(r.fixed.served.mean).toBeCloseTo(0.25);
    expect(r.fixed.residual.mean).toBeCloseTo(0.75);
    expect(r.fixed.meanDelay.mean).toBeCloseTo(0.1);
  });

  it("favours adaptive timing when demand is heavily lopsided", () => {
    const a = { ...empty(), North: stream(0.4, 600), South: stream(0.05, 600) };
    const r = runPairedReplay(a, 600, SETTINGS, PARAMS);
    expect(r.adaptive.meanDelay.mean).toBeLessThan(r.fixed.meanDelay.mean);
    expect(r.meanDelayChangePct).toBeLessThan(0);
  });

  it("does not claim a win when demand is perfectly balanced", () => {
    const a = {} as Record<LaneId, ReplayArrival[]>;
    LANES.forEach((l, i) => (a[l] = stream(0.12, 600, i * 0.1)));
    const r = runPairedReplay(a, 600, SETTINGS, PARAMS);
    // With nothing to adapt to, adaptive can only pay for estimation noise.
    expect(r.meanDelayChangePct).toBeGreaterThan(-5);
  });

  it("regression: balanced light traffic is not hurt by rotation-order bias", () => {
    // A demand signal based on the queue at cycle start made adaptive ~38%
    // worse than fixed-time here, because the approach served longest ago
    // always had the longest queue. Flow-based demand must stay close to fixed.
    const a = {} as Record<LaneId, ReplayArrival[]>;
    LANES.forEach((l, i) => (a[l] = stream(0.1, 600, i * 0.37)));
    const r = runPairedReplay(a, 600, SETTINGS, PARAMS);
    expect(r.meanDelayChangePct).toBeLessThan(15);
  });

  it("is roughly neutral near saturation", () => {
    const a = {} as Record<LaneId, ReplayArrival[]>;
    LANES.forEach((l, i) => (a[l] = stream(0.2, 600, i * 0.37)));
    const r = runPairedReplay(a, 600, SETTINGS, PARAMS);
    expect(Math.abs(r.meanDelayChangePct ?? 0)).toBeLessThan(10);
  });

  it("every approach still gets served (no starvation) under lopsided demand", () => {
    const a = { ...empty(), North: stream(0.5, 600), East: stream(0.02, 600) };
    const r = runPairedReplay(a, 600, SETTINGS, PARAMS);
    expect(r.perLane.East.adaptive).toBeLessThan(120);
  });
});
