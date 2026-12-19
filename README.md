# Signal Scout

Adaptive traffic-signal timing from video, with a built-in way to check whether it actually beats
equal-time signals.

Upload a clip for each approach of a four-way junction. Signal Scout detects and tracks vehicles,
splits green time in proportion to measured traffic flow, and then replays **the same detected
arrivals** through both an equal-time controller and the adaptive one, so any difference comes from
the timing rule and not from luck.

> **Scope.** This is a research prototype. It does not control physical signals and must not be
> used to. Every delay figure it shows is simulated on a simplified model, not measured at a real
> junction.

## What is different about it

Most video-based signal demos count vehicles in a frame and stop there. This project adds three
things that make its claims checkable:

1. **Flow, not frame counts.** A custom tracker (`src/lib/tracker.ts`) links detections across
   frames, so a vehicle counts once as an arrival, not once per frame. Demand is arrival flow
   weighted by vehicle size in passenger car units (PCU).
2. **Paired replay.** The detected arrivals are pushed through both controllers in a simplified
   queue simulation (`src/lib/replay.ts`), not SUMO. The result is reported with the spread across
   all four possible starting approaches, and vehicles still queued at the end are counted rather
   than hidden.
3. **A reproducible record.** One click exports a JSON record (app version, detector and model,
   every setting, clip names, detected arrivals, results, and the assumptions made) and a CSV that
   the Python evaluator in `ml-service/` can re-run independently.

The individual ingredients (proportional green splitting, PCU weights, IoU/distance tracking) are
standard. The contribution is putting them behind an honest, repeatable comparison. If you intend
to claim algorithmic novelty in a paper, check the literature first and position the work
accordingly.

### A finding worth knowing

The first version of the controller allocated green in proportion to the queue seen at the start
of each cycle. On light, balanced traffic it was about **38% worse** than equal-time signals,
because the approach served longest ago always has the longest queue and so keeps being favoured.
Switching to arrival flow removed that bias; the regression is locked in by a test
(`src/test/replay.test.ts`). On the synthetic scenarios in the test suite the current controller
gives roughly 12% to 27% lower average delay when demand is uneven, is within noise near
saturation, and costs under 10% on balanced traffic (the price of estimating flow). These are
results from the simplified replay on synthetic arrivals, not field results.

The tracker uses predicted center distance and box overlap with one-to-one global assignment; it
is not ByteTrack. Stopped vehicles anywhere in the frame are only a standing-in-view metric, not
an actual traffic queue. Queue estimates are unavailable until lane-specific regions and
stop-line geometry and upstream directions are configured. The app does not yet include a UI for
that configuration, so its actual queue estimates remain unavailable. The replay is a simplified
simulation, not SUMO.

## Run it

Requirements: Node.js 22.12 or newer. Python 3.10 or newer is only needed for the optional ML
service.

```bash
npm install        # or: bun install
npm run dev
```

Open the printed URL, choose a video for each approach, and press Start. The browser detector
(COCO-SSD via TensorFlow.js) needs nothing else. To use YOLOv8 through the FastAPI service, follow
[ml-service/README.md](./ml-service/README.md), copy `.env.example` to `.env.local`, and pick
**ML API** in Settings.

The bundled detector weights are COCO-pretrained, not fine-tuned on local traffic. If you configure
a custom ML API checkpoint, document its training separately.

## Checks

```bash
npm run check      # typecheck + lint + tests
npm run build && npm start   # production server on port 3000
```

## Doing the evaluation properly

The in-app comparison is a first look. For a result you can defend, follow
[docs/EVALUATION.md](./docs/EVALUATION.md): hand-count a held-out sample to measure detector and
tracker error, then run the exported arrivals through the independent Python simulator.

## Layout

| Path                             | What it holds                                                     |
| -------------------------------- | ----------------------------------------------------------------- |
| `src/lib/signalLogic.ts`         | Green-time allocation and the cycle state machine (pure, tested)  |
| `src/lib/demand.ts`              | PCU weights and arrival-flow demand                               |
| `src/lib/tracker.ts`             | Custom multi-object tracker, arrivals and stopped-in-view status |
| `src/lib/replay.ts`              | Paired fixed-vs-adaptive queue simulation                         |
| `src/lib/experiment.ts`          | JSON record and CSV export                                        |
| `src/components/CycleRibbon.tsx` | The split diagram: adaptive vs equal-time greens on one time axis |
| `ml-service/`                    | FastAPI + YOLOv8 detector, offline evaluator, training wrapper    |

## Licence

MIT. See [LICENSE](./LICENSE).
