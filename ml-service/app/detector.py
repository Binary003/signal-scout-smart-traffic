"""Thread-safe YOLO inference wrapper."""

from __future__ import annotations

import threading
import logging
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from time import perf_counter

import numpy as np
import torch
from ultralytics import YOLO

from app.config import Settings, VEHICLE_LABELS

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class Box:
    x: float
    y: float
    width: float
    height: float
    label: str
    confidence: float


@dataclass(frozen=True)
class Inference:
    counts: dict[str, int]
    boxes: list[Box]
    inference_ms: float


class YOLODetector:
    """Loads one YOLO model and serializes access to its inference backend."""

    def __init__(self, settings: Settings):
        self.settings = settings
        self.model: YOLO | None = None
        self._lock = threading.Lock()
        self._name = settings.model_path.stem
        self._version = "unknown"
        self._cuda_available = False
        self._device = settings.device

    @property
    def name(self) -> str:
        return self._name

    @property
    def version(self) -> str:
        return self._version

    def load(self) -> None:
        """Load weights once and derive a stable identifier from the file."""
        if self.model is not None:
            return
        if not self.settings.model_path.is_file():
            raise FileNotFoundError(
                f"YOLO weights not found: {self.settings.model_path}. "
                "Download yolov8n.pt or set MODEL_PATH."
            )
        weights = self.settings.model_path
        modified = datetime.fromtimestamp(
            weights.stat().st_mtime, timezone.utc
        ).strftime("%Y%m%dT%H%M%SZ")
        self.model = YOLO(str(weights))
        self._name = weights.stem
        self._version = f"{weights.stem}-{modified}"
        cuda_available = torch.cuda.is_available()
        self._cuda_available = self.settings.device.lower() != "cpu" and cuda_available
        if self.settings.device.lower() != "cpu" and not cuda_available:
            logger.warning("CUDA is unavailable; using CPU inference")
            self._device = "cpu"

    def detect(self, image: np.ndarray) -> Inference:
        if self.model is None:
            raise RuntimeError("The YOLO model has not been loaded")

        with self._lock:
            started = perf_counter()
            results = self.model.predict(
                source=image,
                conf=self.settings.conf_threshold,
                iou=self.settings.iou_threshold,
                imgsz=self.settings.img_size,
                device=self._device,
                half=self._cuda_available,
                verbose=False,
            )
            elapsed_ms = (perf_counter() - started) * 1000

        counts = {label: 0 for label in VEHICLE_LABELS}
        boxes: list[Box] = []
        result = results[0] if results else None
        if result is None or result.boxes is None:
            return Inference(counts, boxes, elapsed_ms)

        names = result.names
        for detected in result.boxes:
            class_id = int(detected.cls.item())
            source_name = str(names[class_id]).lower()
            if (
                source_name not in self.settings.vehicle_classes
                and source_name not in self.settings.vehicle_class_map
            ):
                continue
            label = self.settings.vehicle_class_map.get(source_name, source_name)
            if label not in counts:
                continue
            x1, y1, x2, y2 = (float(value) for value in detected.xyxy[0].tolist())
            boxes.append(
                Box(
                    x=x1,
                    y=y1,
                    width=max(0.0, x2 - x1),
                    height=max(0.0, y2 - y1),
                    label=label,
                    confidence=float(detected.conf.item()),
                )
            )
            counts[label] += 1
        return Inference(counts, boxes, elapsed_ms)
