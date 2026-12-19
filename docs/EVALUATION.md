# Evaluation protocol

The app's replay panel tells you how two timing rules compare **given the arrivals the detector
and tracker found**. It cannot tell you whether those arrivals are right. A publishable result
needs both, reported separately.

## 1. Measure the detector and tracker (ground truth)

1. Choose clips that represent the conditions you claim to cover (time of day, camera angle,
   weather, traffic mix). Hold some out: never tune thresholds on the clips you report on.
2. For each clip, hand-count **arrivals** (each vehicle once, when it first enters view) and
   **vehicles in view** at a fixed set of frames. Record the vehicle class.
3. Report, per class and overall:
   - arrival count error: mean absolute error and signed bias against your hand count;
   - in-view count error at the sampled frames;
   - precision and recall of the detector if you have box annotations.
4. Report the sampling rate and confidence threshold. At 2 fps fast vehicles can move further
   than the tracker's gate between samples and be counted twice; compare 2 fps against 5 fps.

The exported JSON record stores every detected arrival with its time and class, so you can line
the tracker's output up against your hand count.

The displayed stopped-in-view count is not a traffic queue. A queue estimate is reported as
unavailable until a lane-specific ROI, stop-line segment, upstream direction, and maximum stop-line
distance are configured. The app does not yet provide a configuration UI. Do not invent geometry:
report the coordinate convention and configuration used for each lane when evaluating queue
estimates.

## 2. Compare the controllers

1. Export the **CSV** from the replay panel after each clip has played through once.
2. Re-run it independently:

   ```bash
   cd ml-service
   python scripts/evaluate.py --counts-csv path/to/signal-scout-arrivals.csv --runs 5 --seed 42
   ```

   The Python simulator uses different assumptions (one vehicle per green second, randomised
   arrival times inside each interval). If it and the in-app replay disagree about which
   controller is better, report both and say why.

3. Vary the things a reviewer will ask about: cycle time, minimum and maximum green, the flow
   window, and the discharge time per PCU. Report the range, not one favourable setting.
   The in-app replay uses steps of at most 0.25 seconds, shortens the final step at the horizon,
   records served delay at step ends and residual delay at the exact horizon, and counts arrivals
   exactly at the horizon as residual with zero delay.

## 3. Report honestly

- Label every delay figure as **simulated**. Never describe it as measured waiting time.
- Report where adaptive did **not** help (balanced or saturated demand). The replay panel shows
  these cases as "worse" or "about the same" on purpose.
- State clip length. Anything under about a minute is indicative only; the app warns about this.
- State that the detector is COCO-pretrained unless you have fine-tuned it and can document the
  dataset, split and training results.
- Describe the built-in tracker as a custom tracker, not ByteTrack, and the in-app replay as its
  own simplified simulator, not SUMO.
- Do not present the prototype as suitable for controlling real signals. It has no pedestrian
  phases, all-red clearance, conflict monitor or fail-safe behaviour.

## What the replay model assumes

See the "What the replay assumes" section in the app, or `REPLAY_ASSUMPTIONS` in
`src/lib/experiment.ts`. The same text is written into every exported record.
