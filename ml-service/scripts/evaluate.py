"""Evaluate real videos or lane-count CSVs against fixed and adaptive control."""

from __future__ import annotations

import argparse
import csv
import math
import random
import statistics
import sys
from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path

import cv2
import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt

SERVICE_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SERVICE_ROOT))

from app.config import VEHICLE_LABELS, get_settings  # noqa: E402
from app.detector import YOLODetector  # noqa: E402
from app.signal_logic import allocate_green_times, fixed_green_times  # noqa: E402

LANES = ("north", "east", "south", "west")
VIDEO_SUFFIXES = {".mp4", ".webm", ".mov", ".avi", ".mkv"}
ASSUMPTIONS = (
    "CSV count values represent arrivals in that sample interval; video counts "
    "are detections in sampled frames and are replayed as interval arrivals. "
    "Vehicles arrive uniformly at randomized times within each interval. "
    "Counts are rounded to whole arrivals and the simulation advances in one-second "
    "steps. Queues are unbounded, vehicles depart FIFO at one vehicle per green second, "
    "and yellow intervals provide no departures. Controller plans update at "
    "cycle boundaries from the most recent lane counts. Waiting time for "
    "uncleared vehicles is measured through the end of the scenario."
)


@dataclass(frozen=True)
class Sample:
    time: float
    counts: dict[str, float]
    class_counts: dict[str, dict[str, float]] | None = None


@dataclass(frozen=True)
class DetectionSample:
    frame: int
    lane: str
    counts: dict[str, int]


def _normalize_times(samples: list[Sample]) -> list[Sample]:
    """Sort samples and make the first timestamp the simulation origin."""
    ordered = sorted(samples, key=lambda sample: sample.time)
    if not ordered:
        return []
    start = ordered[0].time
    return [
        Sample(sample.time - start, sample.counts, sample.class_counts)
        for sample in ordered
    ]


def load_counts_csv(path: Path) -> list[Sample]:
    """Load long (time,lane,count) or wide (time,north,east,...) count CSV."""
    with path.open(newline="", encoding="utf-8-sig") as file:
        reader = csv.DictReader(file)
        if not reader.fieldnames:
            raise ValueError("counts CSV must include a header row")
        fields = {name.lower() for name in (reader.fieldnames or [])}
        rows = [
            {key.lower(): value for key, value in row.items()}
            for row in reader
        ]
    if "lane" in fields and "count" in fields:
        if "time" not in fields and "timestamp" not in fields:
            raise ValueError("long-format counts CSV needs a time or timestamp column")
        grouped: dict[float, dict[str, float]] = defaultdict(
            lambda: dict.fromkeys(LANES, 0.0)
        )
        for row in rows:
            lane = row.get("lane", "").strip().lower()
            if lane not in LANES:
                raise ValueError(f"unknown lane in counts CSV: {lane}")
            moment = float(row.get("time") or row.get("timestamp") or 0)
            count = float(row["count"])
            if not math.isfinite(moment) or moment < 0:
                raise ValueError("sample times must be finite and non-negative")
            if not math.isfinite(count) or count < 0:
                raise ValueError("lane counts must be finite and non-negative")
            grouped[moment][lane] += count
        return _normalize_times(
            [Sample(time, grouped[time]) for time in sorted(grouped)]
        )

    if not set(LANES).issubset(fields):
        raise ValueError("CSV needs lane,count columns or north,east,south,west columns")
    samples = []
    for index, row in enumerate(rows):
        moment = float(row.get("time") or row.get("timestamp") or index)
        counts = {lane: float(row[lane]) for lane in LANES}
        if not math.isfinite(moment) or moment < 0:
            raise ValueError("sample times must be finite and non-negative")
        if any(not math.isfinite(count) or count < 0 for count in counts.values()):
            raise ValueError("lane counts must be finite and non-negative")
        samples.append(
            Sample(moment, counts)
        )
    return _normalize_times(samples)


def detect_video_folder(
    folder: Path, sample_every: float, model_path: Path | None
) -> tuple[list[Sample], list[DetectionSample], list[float]]:
    """Detect vehicles in one video per lane and return measured frame records."""
    videos = {
        path.stem.lower(): path
        for path in folder.iterdir()
        if path.suffix.lower() in VIDEO_SUFFIXES
    }
    missing = [lane for lane in LANES if lane not in videos]
    if missing:
        raise ValueError(f"video folder is missing clips for lanes: {', '.join(missing)}")
    settings = get_settings()
    if model_path is not None:
        from dataclasses import replace

        settings = replace(settings, model_path=model_path.resolve())
    detector = YOLODetector(settings)
    detector.load()

    lane_counts: dict[str, list[int]] = {lane: [] for lane in LANES}
    lane_class_counts: dict[str, list[dict[str, int]]] = {
        lane: [] for lane in LANES
    }
    frame_records: list[DetectionSample] = []
    lane_durations: dict[str, list[float]] = {lane: [] for lane in LANES}
    for lane in LANES:
        capture = cv2.VideoCapture(str(videos[lane]))
        if not capture.isOpened():
            raise ValueError(f"could not open video: {videos[lane]}")
        fps = capture.get(cv2.CAP_PROP_FPS) or 1.0
        step = max(1, round(fps * sample_every))
        frame_index = 0
        sampled_frame = 0
        try:
            while True:
                ok, image = capture.read()
                if not ok:
                    break
                if frame_index % step == 0:
                    result = detector.detect(image)
                    lane_counts[lane].append(sum(result.counts.values()))
                    lane_class_counts[lane].append(result.counts)
                    frame_records.append(
                        DetectionSample(sampled_frame, lane, result.counts)
                    )
                    lane_durations[lane].append(result.inference_ms)
                    sampled_frame += 1
                frame_index += 1
        finally:
            capture.release()
    common_frames = min(len(lane_counts[lane]) for lane in LANES)
    samples = [
        Sample(
            time=index * sample_every,
            counts={lane: float(lane_counts[lane][index]) for lane in LANES},
            class_counts={
                lane: {
                    label: float(count)
                    for label, count in lane_class_counts[lane][index].items()
                }
                for lane in LANES
            },
        )
        for index in range(common_frames)
    ]
    frame_records = [record for record in frame_records if record.frame < common_frames]
    durations = [
        duration
        for lane in LANES
        for duration in lane_durations[lane][:common_frames]
    ]
    return samples, frame_records, durations


def simulate(
    samples: list[Sample],
    controller: str,
    cycle_time: float,
    min_green: float,
    max_green: float,
    yellow: float,
    sample_interval: float,
    seed: int,
    vehicle_weights: dict[str, float] | None = None,
) -> dict[str, float | str]:
    """Replay arrivals through a deterministic-capacity, time-stepped junction."""
    rng = random.Random(seed)
    events: list[tuple[float, str]] = []
    periods: list[float] = []
    for index, sample in enumerate(samples):
        if index + 1 < len(samples):
            period = max(0.0, samples[index + 1].time - sample.time)
        else:
            period = sample_interval
        periods.append(period)
        for lane in LANES:
            arrivals = max(0, round(sample.counts.get(lane, 0)))
            for _ in range(arrivals):
                events.append((sample.time + rng.random() * period, lane))
    events.sort()
    duration = max(
        sample.time + (periods[index] if index < len(periods) else sample_interval)
        for index, sample in enumerate(samples)
    )
    queues: dict[str, list[float]] = {lane: [] for lane in LANES}
    waits: list[float] = []
    lane_queue_seconds: dict[str, int] = dict.fromkeys(LANES, 0)
    event_index = 0
    queue_seconds = 0
    cleared = 0
    elapsed = 0.0
    current_plan: dict[str, float] | None = None
    cycle_start = 0.0
    cycle_end = 0.0
    segments: list[tuple[str, str, float, float]] = []
    while elapsed < duration:
        if current_plan is None or elapsed >= cycle_end:
            latest = max(
                (sample for sample in samples if sample.time <= elapsed),
                key=lambda sample: sample.time,
                default=samples[0],
            )
            if controller == "adaptive":
                current_plan = allocate_green_times(
                    latest.class_counts or latest.counts,
                    cycle_time,
                    min_green,
                    max_green,
                    yellow,
                    vehicle_weights,
                )
            else:
                current_plan = fixed_green_times(
                    list(LANES), cycle_time, min_green, max_green, yellow
                )
            cycle_start = elapsed
            segments = []
            cursor = 0.0
            for lane in LANES:
                green_end = cursor + current_plan[lane]
                segments.append((lane, "green", cursor, green_end))
                cursor = green_end + yellow
                segments.append((lane, "yellow", green_end, cursor))
            cycle_end = cycle_start + cursor

        while event_index < len(events) and events[event_index][0] <= elapsed:
            arrival_time, lane = events[event_index]
            queues[lane].append(arrival_time)
            event_index += 1

        offset = elapsed - cycle_start
        active = next(
            (segment for segment in segments if segment[2] <= offset < segment[3]),
            None,
        )
        if active and active[1] == "green" and queues[active[0]]:
            lane = active[0]
            waits.append(max(0.0, elapsed - queues[lane].pop(0)))
            cleared += 1
        queue_seconds += sum(len(queue) for queue in queues)
        for lane in LANES:
            lane_queue_seconds[lane] += len(queues[lane])

        elapsed += 1

    for queue in queues.values():
        waits.extend(max(0.0, duration - arrival_time) for arrival_time in queue)
    vehicle_count = len(waits)
    metrics = {
        "average_wait_seconds": statistics.fmean(waits) if waits else "n/a",
        "average_queue_per_lane": queue_seconds / max(1.0, duration * len(LANES)),
        "throughput_per_minute": cleared / (duration / 60) if duration else 0.0,
        "vehicles": float(vehicle_count),
        "cleared": float(cleared),
    }
    for lane in LANES:
        metrics[f"average_queue_{lane}"] = (
            lane_queue_seconds[lane] / max(1.0, duration)
        )
    return metrics


def load_ground_truth(path: Path) -> dict[tuple[int, str, str], int]:
    """Load manual counts keyed by sampled frame, lane, and vehicle class."""
    truth: dict[tuple[int, str, str], int] = defaultdict(int)
    class_totals: dict[tuple[int, str], int] = defaultdict(int)
    with path.open(newline="", encoding="utf-8-sig") as file:
        reader = csv.DictReader(file)
        if not reader.fieldnames or not {"lane", "count"}.issubset(
            {name.lower() for name in reader.fieldnames}
        ):
            raise ValueError("ground-truth CSV needs lane and count columns")
        for source_row in reader:
            row = {key.lower(): value for key, value in source_row.items()}
            frame_value = row.get("frame") or row.get("time")
            if frame_value is None:
                raise ValueError("ground-truth CSV needs a frame or time column")
            frame = int(row.get("frame") or row.get("time") or 0)
            lane = row["lane"].strip().lower()
            label = row.get("class", "total").strip().lower() or "total"
            count = int(row["count"])
            if frame < 0 or lane not in LANES or count < 0:
                raise ValueError("ground-truth frame, lane, or count is invalid")
            if label != "total" and label not in VEHICLE_LABELS:
                raise ValueError(f"unknown ground-truth vehicle class: {label}")
            truth[(frame, lane, label)] += count
            if label != "total":
                class_totals[(frame, lane)] += count
    for (frame, lane), count in class_totals.items():
        truth.setdefault((frame, lane, "total"), count)
    return truth


def detection_metrics(
    records: list[DetectionSample], ground_truth_path: Path | None
) -> dict[str, float | str]:
    """Compare measured frame counts to manual labels; omit metrics without truth."""
    if ground_truth_path is None or not records:
        return {"count_mae": "n/a", "count_percentage_error": "n/a"}
    truth = load_ground_truth(ground_truth_path)
    if not truth:
        return {"count_mae": "n/a", "count_percentage_error": "n/a"}
    measured: dict[tuple[int, str, str], int] = defaultdict(int)
    class_counts_available = any(
        "total" not in record.counts for record in records
    )
    for record in records:
        if "total" in record.counts:
            measured[(record.frame, record.lane, "total")] = record.counts["total"]
        else:
            measured[(record.frame, record.lane, "total")] = sum(record.counts.values())
            for label, count in record.counts.items():
                measured[(record.frame, record.lane, label)] = count
    truth_classes = {label for _, _, label in truth if label != "total"}
    labels = truth_classes if class_counts_available and truth_classes else {"total"}
    keys = {
        key
        for key in set(truth) | set(measured)
        if key[2] in labels
    }
    errors = [abs(measured[key] - truth.get(key, 0)) for key in keys]
    positive = [key for key in keys if truth.get(key, 0) > 0]
    return {
        "count_mae": statistics.fmean(errors) if errors else "n/a",
        "count_percentage_error": (
            statistics.fmean(
                abs(measured[key] - truth[key]) / truth[key] * 100
                for key in positive
            )
            if positive
            else "n/a"
        ),
    }


def _mean_std(values: list[float]) -> tuple[float, float | str]:
    if len(values) == 1:
        return values[0], "n/a"
    return statistics.fmean(values), statistics.stdev(values)


def write_results(
    output: Path,
    scenarios: dict[str, list[dict[str, float | str]]],
    detect_metrics: dict[str, float | str],
    fps: float | str,
    inference_ms: float | str,
) -> list[dict[str, object]]:
    rows: list[dict[str, object]] = []
    for controller, runs in scenarios.items():
        row: dict[str, object] = {"controller": controller}
        for metric in (
            "average_wait_seconds",
            "average_queue_per_lane",
            *(f"average_queue_{lane}" for lane in LANES),
            "throughput_per_minute",
        ):
            metric_runs = [run[metric] for run in runs]
            if not all(isinstance(value, (int, float)) for value in metric_runs):
                mean, std = "n/a", "n/a"
            else:
                mean, std = _mean_std([float(value) for value in metric_runs])
            row[f"{metric}_mean"] = mean
            row[f"{metric}_std"] = std
        row.update(detect_metrics)
        row["inference_fps"] = fps
        row["inference_ms_per_frame"] = inference_ms
        rows.append(row)

    output.parent.mkdir(parents=True, exist_ok=True)
    with output.open("w", newline="", encoding="utf-8") as file:
        file.write(f"# Assumptions: {ASSUMPTIONS}\n")
        writer = csv.DictWriter(file, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)
    return rows


def save_charts(output_dir: Path, rows: list[dict[str, object]]) -> None:
    """Save comparisons from the measured result rows."""
    output_dir.mkdir(parents=True, exist_ok=True)
    labels = [str(row["controller"]) for row in rows]
    for metric, title, filename in (
        ("average_wait_seconds_mean", "Average waiting time", "waiting-time.png"),
        ("throughput_per_minute_mean", "Throughput", "throughput.png"),
    ):
        fig, axis = plt.subplots()
        values = [
            (label, float(row[metric]))
            for label, row in zip(labels, rows)
            if isinstance(row[metric], (int, float))
        ]
        if values:
            axis.bar([label for label, _ in values], [value for _, value in values])
        else:
            axis.text(0.5, 0.5, "Not measured: no vehicles were present", ha="center")
            axis.set_axis_off()
        axis.set_ylabel(title)
        axis.set_title(title)
        fig.tight_layout()
        fig.savefig(output_dir / filename)
        plt.close(fig)

    mae = rows[0]["count_mae"]
    fig, axis = plt.subplots()
    if isinstance(mae, (int, float)):
        axis.bar(["measured"], [float(mae)])
    else:
        axis.text(0.5, 0.5, "Not measured: ground-truth counts unavailable", ha="center")
        axis.set_axis_off()
    axis.set_ylabel("Mean absolute count error")
    axis.set_title("Detection count error")
    fig.tight_layout()
    fig.savefig(output_dir / "count-error.png")
    plt.close(fig)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--videos", type=Path, help="Folder with north/east/south/west clips")
    source.add_argument("--counts-csv", type=Path, help="Measured lane-arrival CSV")
    parser.add_argument("--ground-truth-csv", type=Path)
    parser.add_argument("--model", type=Path, help="Weights used for video detection")
    parser.add_argument("--sample-every", type=float, default=1.0)
    parser.add_argument("--sample-interval", type=float, default=1.0)
    parser.add_argument("--cycle-time", type=float, default=120)
    parser.add_argument("--min-green", type=float, default=10)
    parser.add_argument("--max-green", type=float, default=60)
    parser.add_argument("--yellow", type=float, default=3)
    parser.add_argument("--runs", type=int, default=5)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--output-dir", type=Path, default=SERVICE_ROOT / "results")
    args = parser.parse_args()
    if args.runs < 1:
        parser.error("--runs must be at least one")
    if (
        not math.isfinite(args.sample_every)
        or not math.isfinite(args.sample_interval)
        or args.sample_every <= 0
        or args.sample_interval <= 0
    ):
        parser.error("sampling intervals must be positive")
    if (
        not math.isfinite(args.cycle_time)
        or not math.isfinite(args.min_green)
        or not math.isfinite(args.max_green)
        or not math.isfinite(args.yellow)
        or args.cycle_time <= 0
        or args.min_green <= 0
        or args.max_green < args.min_green
        or args.yellow < 0
        or args.cycle_time < 4 * (args.min_green + args.yellow)
    ):
        parser.error("signal settings cannot fit the four minimum greens and yellow intervals")
    if args.counts_csv:
        samples = load_counts_csv(args.counts_csv)
        records = [
            DetectionSample(
                frame=index,
                lane=lane,
                counts={"total": round(sample.counts[lane])},
            )
            for index, sample in enumerate(samples)
            for lane in LANES
        ]
        inference_times: list[float] = []
    else:
        samples, records, inference_times = detect_video_folder(
            args.videos, args.sample_every, args.model
        )
    if not samples:
        parser.error("input did not contain any samples")
    detection = detection_metrics(records, args.ground_truth_csv)
    mean_inference = statistics.fmean(inference_times) if inference_times else None
    fps: float | str = (
        1000 / mean_inference
        if mean_inference is not None and mean_inference > 0
        else "n/a"
    )
    mean_inference_output: float | str = mean_inference or "n/a"
    simulations: dict[str, list[dict[str, float | str]]] = {
        "fixed": [],
        "adaptive": [],
    }
    vehicle_weights = get_settings().vehicle_weights
    for run in range(args.runs):
        for controller in simulations:
            simulations[controller].append(
                simulate(
                    samples,
                    controller,
                    args.cycle_time,
                    args.min_green,
                    args.max_green,
                    args.yellow,
                    args.sample_interval if args.counts_csv else args.sample_every,
                    args.seed + run,
                    vehicle_weights,
                )
            )
    args.output_dir.mkdir(parents=True, exist_ok=True)
    rows = write_results(
        args.output_dir / "evaluation.csv",
        simulations,
        detection,
        fps,
        mean_inference_output,
    )
    save_charts(args.output_dir, rows)
    print(f"Results CSV: {args.output_dir / 'evaluation.csv'}")
    print(f"Charts: {args.output_dir}")


if __name__ == "__main__":
    main()
