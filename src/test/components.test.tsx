import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { CycleRibbon } from "@/components/CycleRibbon";
import { LaneView } from "@/components/LaneView";
import { MethodNotes } from "@/components/MethodNotes";
import { ReplayPanel } from "@/components/ReplayPanel";
import type { LaneTracking } from "@/hooks/useLaneDetection";
import type { UseReplayResult } from "@/hooks/useReplay";
import { runPairedReplay, type ReplayArrival } from "@/lib/replay";
import { computeAdaptivePlan, fixedTimePlan, LANES, type LaneId } from "@/lib/signalLogic";

const SETTINGS = { cycleTime: 120, minGreen: 10, maxGreen: 60, yellowTime: 3 };
const noop = () => {};

function renderLaneView(tracking: LaneTracking | null): string {
  return renderToStaticMarkup(
    <LaneView
      lane="North"
      value={null}
      onFile={noop}
      videoRef={{ current: null }}
      detections={[]}
      counts={null}
      total={null}
      tracking={tracking}
      inferenceMs={null}
      modelName={null}
      frameWidth={null}
      frameHeight={null}
      error={null}
      detectorLoading={false}
    />,
  );
}

function lopsided(): Record<LaneId, ReplayArrival[]> {
  const out = { North: [], East: [], South: [], West: [] } as Record<LaneId, ReplayArrival[]>;
  for (let t = 0; t < 300; t += 2.5) out.North.push({ t, pcu: 1 });
  for (let t = 0; t < 300; t += 20) out.South.push({ t, pcu: 1 });
  return out;
}

describe("CycleRibbon", () => {
  it("describes both plans for screen readers", () => {
    const adaptive = computeAdaptivePlan({ North: 30, East: 5, South: 5, West: 5 }, SETTINGS);
    const html = renderToStaticMarkup(
      <CycleRibbon
        adaptive={adaptive}
        fixed={fixedTimePlan(SETTINGS)}
        yellowTime={3}
        order={LANES}
        cycleElapsed={12}
        started
      />,
    );
    expect(html).toMatch(/aria-label="Green seconds per approach\. Adaptive: North \d+/);
    expect(html).toMatch(/Equal time: North 27/);
  });

  it("renders before the controller has started, without a playhead", () => {
    const html = renderToStaticMarkup(
      <CycleRibbon
        adaptive={null}
        fixed={fixedTimePlan(SETTINGS)}
        yellowTime={3}
        order={LANES}
        cycleElapsed={0}
        started={false}
      />,
    );
    expect(html).toContain("Starting plan");
    expect(html).not.toContain("M -5");
  });
});

describe("ReplayPanel", () => {
  const params = { headway: 2, startupLoss: 2, rateWindow: 60 };
  const result = runPairedReplay(lopsided(), 300, SETTINGS, params);
  const ready: UseReplayResult = {
    status: "ready",
    horizon: 300,
    arrivalCount: result.arrivals,
    arrivals: { North: [], East: [], South: [], West: [] },
    result,
  };

  it("labels results as simulated and states improvements in words", () => {
    const html = renderToStaticMarkup(
      <ReplayPanel replay={ready} onDownloadJson={noop} onDownloadCsv={noop} />,
    );
    expect(html).toMatch(/simulated on a simplified model/i);
    expect(html).toContain("(better)");
    expect(html).not.toContain("NaN");
  });

  it("explains what it is waiting for while collecting", () => {
    const html = renderToStaticMarkup(
      <ReplayPanel
        replay={{ ...ready, status: "collecting", result: null, horizon: 8, arrivalCount: 3 }}
        onDownloadJson={noop}
        onDownloadCsv={noop}
      />,
    );
    expect(html).toMatch(/appears after 20 s and 8 vehicles/);
  });

  it("disables export until something has been counted", () => {
    const html = renderToStaticMarkup(
      <ReplayPanel
        replay={{ ...ready, status: "no-video", result: null, arrivalCount: 0 }}
        onDownloadJson={noop}
        onDownloadCsv={noop}
      />,
    );
    expect(html.match(/disabled=""/g)).toHaveLength(2);
  });
});

describe("MethodNotes", () => {
  it("states the not-for-real-signals limitation", () => {
    expect(renderToStaticMarkup(<MethodNotes />)).toMatch(/does not control physical signals/);
  });

  it("distinguishes standing vehicles from configured queue estimates", () => {
    const html = renderToStaticMarkup(<MethodNotes />);
    expect(html).toMatch(/standing in view, not as a traffic queue/i);
    expect(html).toMatch(/does not yet have a UI for this configuration/i);
    expect(html).toMatch(/not ByteTrack/i);
    expect(html).toMatch(/not SUMO/i);
  });
});

describe("LaneView", () => {
  it("marks queue estimates unavailable without geometry or tracking data", () => {
    const tracking: LaneTracking = {
      arrivals: [],
      flow: { perMinute: 0, allocation: 6 },
      stoppedCount: 0,
      standingQueue: 0,
      queueEstimate: { available: false, reason: "not-configured" },
      recordedSec: 0,
      durationSec: null,
      firstPassDone: false,
    };
    const withTracking = renderLaneView(tracking);
    expect(withTracking).toContain("Standing in view");
    expect(withTracking).toMatch(/Unavailable \(lane geometry is not configured\)/);
    expect(renderLaneView(null)).toMatch(/Unavailable \(lane geometry is not configured\)/);
  });
});
