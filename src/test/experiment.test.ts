import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { APP_VERSION } from "@/lib/appInfo";
import {
  arrivalsToCsv,
  buildExperimentRecord,
  EXPERIMENT_SCHEMA,
  toRecordedArrivals,
} from "@/lib/experiment";
import { DEFAULT_SETTINGS, sanitizeSettings } from "@/lib/settings";

describe("experiment export", () => {
  it("writes the wide CSV that evaluate.py reads, with no comment lines", () => {
    const csv = arrivalsToCsv(
      {
        North: [{ t: 1 }, { t: 2 }, { t: 7 }],
        East: [{ t: 4.9 }],
        South: [],
        West: [{ t: 12 }],
      },
      15,
      5,
    );
    const lines = csv.trim().split("\n");
    expect(lines[0]).toBe("time,north,east,south,west");
    expect(lines.slice(1)).toEqual(["0,2,1,0,0", "5,1,0,0,0", "10,0,0,0,1"]);
  });

  it("puts an arrival exactly at the horizon in the last bin, not a new one", () => {
    const csv = arrivalsToCsv({ North: [{ t: 10 }], East: [], South: [], West: [] }, 10, 5);
    expect(csv.trim().split("\n")).toHaveLength(3);
  });

  it("records everything needed to reproduce a run", () => {
    const record = buildExperimentRecord({
      detector: { mode: "browser", model: "coco-ssd", version: "pretrained" },
      settings: DEFAULT_SETTINGS,
      clips: {
        North: { name: "n.mp4", durationSec: 30, recordedSec: 30 },
        East: null,
        South: null,
        West: null,
      },
      horizonSec: 30,
      arrivals: {
        North: toRecordedArrivals([{ t: 1.234, label: "bus", trackId: 1 }]),
        East: [],
        South: [],
        West: [],
      },
      replay: null,
      now: new Date("2026-01-01T00:00:00Z"),
    });
    expect(record.schema).toBe(EXPERIMENT_SCHEMA);
    expect(record.appVersion).toBe(APP_VERSION);
    expect(record.createdAt).toBe("2026-01-01T00:00:00.000Z");
    expect(record.arrivals.North[0]).toEqual({ t: 1.23, label: "bus", pcu: 2.5 });
    expect(record.assumptions.length).toBeGreaterThan(4);
    expect(JSON.parse(JSON.stringify(record))).toEqual(record);
  });
});

describe("settings", () => {
  it("clamps the new replay and flow settings", () => {
    const s = sanitizeSettings({
      ...DEFAULT_SETTINGS,
      rateWindow: 5000,
      headway: 0,
      startupLoss: -3,
    });
    expect(s.rateWindow).toBe(180);
    expect(s.headway).toBe(1);
    expect(s.startupLoss).toBe(0);
  });
});

describe("app info", () => {
  it("matches package.json", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };
    expect(pkg.version).toBe(APP_VERSION);
  });
});
