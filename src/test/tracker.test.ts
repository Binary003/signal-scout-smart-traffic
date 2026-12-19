import { describe, expect, it } from "vitest";

import type { Detection } from "@/lib/detectors";
import { estimateQueue, flowDemand, standingQueuePcu } from "@/lib/demand";
import { LaneTracker } from "@/lib/tracker";

const car = (x: number, y = 100): Detection => ({
  x,
  y,
  width: 60,
  height: 40,
  label: "car",
  confidence: 0.9,
});

describe("LaneTracker", () => {
  it("counts a steadily moving vehicle once, not once per frame", () => {
    const tracker = new LaneTracker();
    let arrivals = 0;
    // 2 fps, vehicle moves 50 px per sample (about 0.8 of its box diagonal).
    for (let i = 0; i < 12; i++) {
      arrivals += tracker.update([car(10 + i * 50)], i * 0.5).arrivals.length;
    }
    expect(arrivals).toBe(1);
  });

  it("does not confirm a one-frame false positive", () => {
    const tracker = new LaneTracker();
    expect(tracker.update([car(200)], 0).arrivals).toHaveLength(0);
    expect(tracker.update([], 0.5).arrivals).toHaveLength(0);
    expect(tracker.update([], 1).arrivals).toHaveLength(0);
  });

  it("keeps two parallel vehicles apart", () => {
    const tracker = new LaneTracker();
    let arrivals = 0;
    for (let i = 0; i < 8; i++) {
      arrivals += tracker.update([car(10 + i * 40, 60), car(10 + i * 40, 160)], i * 0.5).arrivals
        .length;
    }
    expect(arrivals).toBe(2);
  });

  it("marks a stationary vehicle as stopped only after enough history", () => {
    const tracker = new LaneTracker();
    const flags: boolean[] = [];
    for (let i = 0; i < 6; i++) {
      const jitter = i % 2; // sub-pixel box jitter from the detector
      flags.push(tracker.update([car(300 + jitter)], i * 0.5).vehicles[0]!.stopped);
    }
    expect(flags[0]).toBe(false);
    expect(flags[1]).toBe(false);
    expect(flags[5]).toBe(true);
  });

  it("does not mark a moving vehicle as stopped", () => {
    const tracker = new LaneTracker();
    let last = true;
    for (let i = 0; i < 8; i++)
      last = tracker.update([car(10 + i * 50)], i * 0.5).vehicles[0]!.stopped;
    expect(last).toBe(false);
  });

  it("starts a new arrival when a vehicle reappears after being lost", () => {
    const tracker = new LaneTracker({ maxMissSeconds: 1 });
    let arrivals = 0;
    for (let i = 0; i < 3; i++) arrivals += tracker.update([car(100)], i * 0.5).arrivals.length;
    tracker.update([], 2);
    tracker.update([], 3);
    for (let i = 0; i < 3; i++) arrivals += tracker.update([car(100)], 4 + i * 0.5).arrivals.length;
    expect(arrivals).toBe(2);
  });

  it("does not reassociate a detection to a track that expired during a long gap", () => {
    const tracker = new LaneTracker({ maxMissSeconds: 1, minHits: 1 });
    const originalId = tracker.update([car(100)], 0).vehicles[0]!.trackId;
    const reassociatedId = tracker.update([car(100)], 2).vehicles[0]!.trackId;
    expect(reassociatedId).not.toBe(originalId);
  });

  it("keeps a track through a temporary occlusion within its miss window", () => {
    const tracker = new LaneTracker({ maxMissSeconds: 1.5 });
    const initial = tracker.update([car(10)], 0).vehicles[0]!.trackId;
    tracker.update([car(20)], 0.5);
    tracker.update([], 1);
    const reappeared = tracker.update([car(40)], 1.5).vehicles[0]!.trackId;
    expect(reappeared).toBe(initial);
  });

  it("uses a global one-to-one assignment for ambiguous detections", () => {
    const tracker = new LaneTracker();
    const original = tracker.update([car(0), car(50)], 0).vehicles;
    const update = tracker.update([car(20), car(-70)], 1);
    expect(update.vehicles.map((vehicle) => vehicle.trackId)).toEqual([
      original[1]!.trackId,
      original[0]!.trackId,
    ]);
  });

  it("keeps track IDs unique when reset", () => {
    const tracker = new LaneTracker({ minHits: 1 });
    const beforeReset = tracker.update([car(100)], 0).vehicles[0]!.trackId;
    tracker.reset();
    const afterReset = tracker.update([car(100)], 0).vehicles[0]!.trackId;
    expect(afterReset).toBeGreaterThan(beforeReset);
  });
});

describe("flowDemand", () => {
  it("is PCU per minute over the trailing window only", () => {
    const arrivals = [
      { t: 5, pcu: 1 }, // outside a 60 s window ending at t=100
      { t: 50, pcu: 2.5 },
      { t: 90, pcu: 1 },
    ];
    const d = flowDemand(arrivals, 100, 60);
    expect(d.perMinute).toBeCloseTo(3.5);
    expect(d.allocation).toBeCloseTo(4.5);
  });

  it("ignores arrivals that have not happened yet (causal)", () => {
    expect(flowDemand([{ t: 40, pcu: 1 }], 30, 60).perMinute).toBe(0);
  });

  it("keeps the first seconds calm instead of dividing by a tiny span", () => {
    const d = flowDemand([{ t: 1, pcu: 1 }], 2, 60);
    expect(d.perMinute).toBeCloseTo(6); // 1 PCU over the 10 s minimum span
  });

  it("gives every approach the same allocation when nothing has arrived", () => {
    expect(flowDemand([], 20, 60).allocation).toBeGreaterThan(0);
  });
});

describe("standingQueuePcu", () => {
  it("counts only stopped vehicles, weighted by class", () => {
    const q = standingQueuePcu([
      { label: "bus", stopped: true },
      { label: "car", stopped: true },
      { label: "car", stopped: false },
    ]);
    expect(q).toBeCloseTo(3.5);
  });
});

describe("estimateQueue", () => {
  const config = {
    roi: [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 150 },
      { x: 0, y: 150 },
    ],
    stopLine: { start: { x: 0, y: 100 }, end: { x: 100, y: 100 } },
    upstreamDirection: { x: 0, y: -1 },
    maxStopLineDistancePx: 15,
  };

  it("reports unavailable when lane geometry is not configured", () => {
    expect(estimateQueue([{ label: "car", stopped: true, center: { x: 10, y: 10 } }])).toEqual({
      available: false,
      reason: "not-configured",
    });
  });

  it("counts stopped vehicles in the configured ROI near its stop line", () => {
    const estimate = estimateQueue(
      [
        { label: "car", stopped: true, center: { x: 50, y: 90 } },
        { label: "bus", stopped: true, center: { x: 50, y: 70 } },
        { label: "truck", stopped: false, center: { x: 50, y: 95 } },
        { label: "car", stopped: true, center: { x: 50, y: 110 } },
      ],
      config,
    );
    expect(estimate).toMatchObject({ available: true, vehicleCount: 1, pcu: 1 });
    expect(estimate.available && estimate.vehicles[0]?.distanceFromStopLinePx).toBeCloseTo(10);
  });

  it("preserves geometry and stop-line distance validation", () => {
    expect(() => estimateQueue([], { ...config, maxStopLineDistancePx: -1 })).toThrow(RangeError);
    expect(() => estimateQueue([], { ...config, upstreamDirection: { x: 1, y: 0 } })).toThrow(
      RangeError,
    );
  });
});
