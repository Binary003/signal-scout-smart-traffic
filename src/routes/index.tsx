import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pause, Play, RotateCcw } from "lucide-react";

import { CycleRibbon } from "@/components/CycleRibbon";
import { DetectorStatusBadge } from "@/components/DetectorStatusBadge";
import { IntersectionSimulator } from "@/components/IntersectionSimulator";
import { LaneView, type LaneFile } from "@/components/LaneView";
import { MethodNotes } from "@/components/MethodNotes";
import { ReplayPanel } from "@/components/ReplayPanel";
import { SettingsDrawer } from "@/components/SettingsDrawer";
import { TimingTable } from "@/components/TimingTable";
import { useDetector } from "@/hooks/useDetector";
import { useLaneDetection } from "@/hooks/useLaneDetection";
import { useReplay } from "@/hooks/useReplay";
import { useSignalController } from "@/hooks/useSignalController";
import { APP_NAME, APP_VERSION } from "@/lib/appInfo";
import { flowDemand } from "@/lib/demand";
import type { DetectorMode } from "@/lib/detectors";
import { arrivalsToCsv, buildExperimentRecord, downloadText } from "@/lib/experiment";
import { DEFAULT_SETTINGS, type AppSettings } from "@/lib/settings";
import { fixedTimePlan, LANES, type LaneId } from "@/lib/signalLogic";
import { cn } from "@/lib/utils";

const TITLE = "Signal Scout: adaptive signal timing from video";
const DESCRIPTION =
  "Upload a video for each approach of a four-way junction, split green time by measured traffic flow, and replay the same detected arrivals through equal-time and adaptive signals to compare them.";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: TITLE },
      { name: "description", content: DESCRIPTION },
      { property: "og:title", content: TITLE },
      { property: "og:description", content: DESCRIPTION },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Index,
});

type LaneFiles = Record<LaneId, LaneFile | null>;

const EMPTY_FILES: LaneFiles = { North: null, East: null, South: null, West: null };

function Index() {
  const [mode, setMode] = useState<DetectorMode>("browser");
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [laneFiles, setLaneFiles] = useState<LaneFiles>(EMPTY_FILES);
  const [running, setRunning] = useState(false);
  const [resetToken, setResetToken] = useState(0);

  const detector = useDetector(mode);

  // One stable ref per lane; each LaneView mounts its own <video>.
  const northVideoRef = useRef<HTMLVideoElement | null>(null);
  const eastVideoRef = useRef<HTMLVideoElement | null>(null);
  const southVideoRef = useRef<HTMLVideoElement | null>(null);
  const westVideoRef = useRef<HTMLVideoElement | null>(null);
  const videoRefs = useMemo<Record<LaneId, React.RefObject<HTMLVideoElement | null>>>(
    () => ({
      North: northVideoRef,
      East: eastVideoRef,
      South: southVideoRef,
      West: westVideoRef,
    }),
    [],
  );

  // Play or pause every lane video with the global control.
  useEffect(() => {
    for (const lane of LANES) {
      const el = videoRefs[lane].current;
      if (!el) continue;
      if (running && el.paused) void el.play().catch(() => undefined);
      if (!running && !el.paused) el.pause();
    }
  }, [running, laneFiles, videoRefs]);

  // Per-lane detection and tracking (one hook per lane, always mounted).
  // No lane-geometry configuration UI exists yet, so queueConfig is intentionally omitted.
  const detection = (lane: LaneId) => ({
    lane,
    detector: detector.detector,
    videoRef: videoRefs[lane],
    running,
    fps: settings.detectionFps,
    confidenceThreshold: settings.confidenceThreshold,
    rateWindow: settings.rateWindow,
    resetKey: laneFiles[lane]?.url ?? "",
  });
  const north = useLaneDetection(detection("North"));
  const east = useLaneDetection(detection("East"));
  const south = useLaneDetection(detection("South"));
  const west = useLaneDetection(detection("West"));
  const laneResults: Record<LaneId, typeof north> = {
    North: north,
    East: east,
    South: south,
    West: west,
  };

  // The controller allocates on arrival flow (PCU/min, with a small prior).
  const idleAllocation = flowDemand([], 0, settings.rateWindow).allocation;
  const demand = {} as Record<LaneId, number>;
  const displayedFlow = {} as Record<LaneId, number | null>;
  for (const lane of LANES) {
    const tracking = laneResults[lane].tracking;
    demand[lane] = tracking?.flow.allocation ?? idleAllocation;
    displayedFlow[lane] = tracking?.flow.perMinute ?? null;
  }

  const signal = useSignalController(demand, settings, running, resetToken);
  const fixedPlan = fixedTimePlan(settings);

  const hasVideo = {} as Record<LaneId, boolean>;
  const tracking = {} as Record<LaneId, (typeof north)["tracking"]>;
  for (const lane of LANES) {
    hasVideo[lane] = Boolean(laneFiles[lane]?.url);
    tracking[lane] = laneResults[lane].tracking;
  }
  const replay = useReplay(tracking, hasVideo, settings);

  const hasAnyVideo = LANES.some((lane) => hasVideo[lane]);
  const canStart = hasAnyVideo && detector.status === "ready" && !running;
  const started = signal.cycle > 0;

  function handleFile(lane: LaneId, file: File | null) {
    setLaneFiles((prev) => {
      const next = { ...prev };
      if (prev[lane]?.url) URL.revokeObjectURL(prev[lane]!.url);
      if (!file) {
        next[lane] = null;
        return next;
      }
      if (!file.type.startsWith("video/")) {
        next[lane] = { file, url: "", error: "Unsupported file. Choose an MP4 or WebM video." };
        return next;
      }
      next[lane] = { file, url: URL.createObjectURL(file) };
      return next;
    });
  }

  function handleReset() {
    setRunning(false);
    setResetToken((n) => n + 1);
    setLaneFiles((prev) => {
      for (const lane of LANES) if (prev[lane]?.url) URL.revokeObjectURL(prev[lane]!.url);
      return EMPTY_FILES;
    });
  }

  function buildRecord() {
    const modelInfo = LANES.map((l) => laneResults[l].result?.model).find(Boolean);
    const clips = {} as Parameters<typeof buildExperimentRecord>[0]["clips"];
    for (const lane of LANES) {
      const file = laneFiles[lane];
      const t = laneResults[lane].tracking;
      clips[lane] = file?.url
        ? {
            name: file.file.name,
            durationSec: t?.durationSec ?? null,
            recordedSec: t?.recordedSec ?? 0,
          }
        : null;
    }
    return buildExperimentRecord({
      detector: {
        mode,
        model: modelInfo?.name ?? detector.health?.model ?? "unknown",
        version: modelInfo?.version ?? detector.health?.version ?? "unknown",
      },
      settings,
      clips,
      horizonSec: replay.horizon,
      arrivals: replay.arrivals,
      replay: replay.result,
    });
  }

  function stamp() {
    return new Date().toISOString().replace(/[:.]/g, "-");
  }

  // Show a banner when the detector itself failed, or the ML API is unreachable.
  const apiUnreachable =
    mode === "api" && detector.status === "ready" && detector.health?.ok === false;
  const banner =
    detector.status === "error"
      ? detector.error
      : apiUnreachable
        ? "The ML API is not reachable. Check that the FastAPI service is running."
        : null;

  let statusText: string;
  if (!started) {
    statusText = !hasAnyVideo
      ? "Add a video to each approach, then press Start."
      : detector.status === "loading"
        ? "Loading the detector…"
        : "Ready. Press Start.";
  } else if (!running) {
    statusText = `Paused in cycle ${signal.cycle}.`;
  } else {
    statusText = `Cycle ${signal.cycle}. ${signal.activeLane} is ${signal.phase} for ${signal.secondsLeft} more seconds.`;
  }

  const button =
    "inline-flex items-center gap-1.5 rounded-md px-4 py-2 text-sm font-bold transition-colors";

  return (
    <div className="min-h-screen bg-background">
      <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
        <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 pb-5">
          <div className="max-w-2xl">
            <h1 className="text-[28px] font-extrabold leading-tight tracking-tight">{APP_NAME}</h1>
            <p className="mt-1 text-[15px] text-muted-foreground">
              Split green time by measured traffic flow, then check it against equal-time signals on
              the same vehicles.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <DetectorStatusBadge
              mode={mode}
              status={detector.status}
              health={detector.health}
              mlApiAvailable={detector.mlApiAvailable}
              onOpenSettings={() => setSettingsOpen(true)}
            />
            <SettingsDrawer
              open={settingsOpen}
              onOpenChange={setSettingsOpen}
              settings={settings}
              onChange={setSettings}
              mode={mode}
              onModeChange={setMode}
              mlApiAvailable={detector.mlApiAvailable}
            />
          </div>
        </header>

        {banner ? (
          <div
            role="alert"
            className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive"
          >
            <span>{banner}</span>
            {mode === "api" ? (
              <button
                type="button"
                onClick={() => setMode("browser")}
                className="rounded-md border border-destructive/50 px-2.5 py-1 text-[13px] font-semibold hover:bg-destructive/10"
              >
                Switch to the browser detector
              </button>
            ) : null}
          </div>
        ) : null}

        <div className="mb-3 flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={!canStart}
            onClick={() => setRunning(true)}
            className={cn(
              button,
              "bg-primary text-primary-foreground hover:bg-primary/90",
              !canStart && "cursor-not-allowed opacity-45 hover:bg-primary",
            )}
          >
            <Play className="h-4 w-4" aria-hidden /> {started ? "Resume" : "Start"}
          </button>
          <button
            type="button"
            disabled={!running}
            onClick={() => setRunning(false)}
            className={cn(
              button,
              "border border-input bg-card hover:border-ring",
              !running && "cursor-not-allowed opacity-45",
            )}
          >
            <Pause className="h-4 w-4" aria-hidden /> Pause
          </button>
          <button
            type="button"
            onClick={handleReset}
            className={cn(button, "border border-input bg-card hover:border-ring")}
          >
            <RotateCcw className="h-4 w-4" aria-hidden /> Reset
          </button>
          <p className="text-sm text-muted-foreground">{statusText}</p>
        </div>

        <CycleRibbon
          adaptive={signal.plan}
          fixed={fixedPlan}
          yellowTime={settings.yellowTime}
          order={signal.order}
          cycleElapsed={signal.cycleElapsed}
          started={started}
        />

        <section className="mt-8" aria-labelledby="approaches-heading">
          <h2 id="approaches-heading" className="mb-3 text-lg font-extrabold">
            Approaches
          </h2>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {LANES.map((lane) => {
              const r = laneResults[lane];
              return (
                <LaneView
                  key={lane}
                  lane={lane}
                  value={laneFiles[lane]}
                  onFile={(file) => handleFile(lane, file)}
                  videoRef={videoRefs[lane]}
                  detections={r.result?.detections ?? []}
                  counts={r.result?.counts ?? null}
                  total={r.result?.total ?? null}
                  tracking={r.tracking}
                  inferenceMs={r.result?.inferenceMs ?? null}
                  modelName={r.result?.model.name ?? null}
                  frameWidth={r.result?.frameWidth ?? null}
                  frameHeight={r.result?.frameHeight ?? null}
                  error={r.error}
                  detectorLoading={detector.status === "loading"}
                />
              );
            })}
          </div>
        </section>

        <section className="mt-8 grid grid-cols-1 items-start gap-3 lg:grid-cols-2">
          <IntersectionSimulator
            laneStates={signal.laneStates}
            activeLane={signal.activeLane}
            phase={signal.phase}
            secondsLeft={signal.secondsLeft}
            running={running}
          />
          <TimingTable
            flow={displayedFlow}
            plan={signal.plan}
            laneStates={signal.laneStates}
            phase={signal.phase}
            cycle={signal.cycle}
            cycleLength={signal.plan?.cycleLength ?? 0}
          />
        </section>

        <section className="mt-8">
          <ReplayPanel
            replay={replay}
            onDownloadJson={() =>
              downloadText(
                `signal-scout-record-${stamp()}.json`,
                JSON.stringify(buildRecord(), null, 2),
                "application/json",
              )
            }
            onDownloadCsv={() =>
              downloadText(
                `signal-scout-arrivals-${stamp()}.csv`,
                arrivalsToCsv(replay.arrivals, replay.horizon),
                "text/csv",
              )
            }
          />
        </section>

        <section className="mt-8">
          <MethodNotes />
        </section>

        <footer className="py-8 text-sm text-muted-foreground">
          {APP_NAME} {APP_VERSION}. A research prototype: it does not control physical signals, and
          every delay figure is simulated.
        </footer>
      </div>
    </div>
  );
}
