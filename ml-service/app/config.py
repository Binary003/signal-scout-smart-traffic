"""Environment-backed configuration for the ML service."""

from __future__ import annotations

import json
import math
import os
from dataclasses import dataclass
from pathlib import Path

from dotenv import load_dotenv

SERVICE_ROOT = Path(__file__).resolve().parents[1]
VEHICLE_LABELS = ("car", "motorcycle", "bus", "truck")
load_dotenv(SERVICE_ROOT / ".env")


def _csv_values(value: str) -> tuple[str, ...]:
    return tuple(part.strip().lower() for part in value.split(",") if part.strip())


def _class_map(value: str) -> dict[str, str]:
    raw = json.loads(value)
    if not isinstance(raw, dict):
        raise ValueError("VEHICLE_CLASS_MAP must be a JSON object")
    mapping = {str(key).lower(): str(label).lower() for key, label in raw.items()}
    invalid = set(mapping.values()) - set(VEHICLE_LABELS)
    if invalid:
        raise ValueError(f"VEHICLE_CLASS_MAP values must be one of {VEHICLE_LABELS}")
    return mapping


def _weights(value: str) -> dict[str, float]:
    raw = json.loads(value)
    if not isinstance(raw, dict):
        raise ValueError("VEHICLE_WEIGHTS must be a JSON object")
    weights = {str(key).lower(): float(weight) for key, weight in raw.items()}
    if any(not math.isfinite(weight) or weight < 0 for weight in weights.values()):
        raise ValueError("VEHICLE_WEIGHTS values must be finite and non-negative")
    return weights


@dataclass(frozen=True)
class Settings:
    model_path: Path
    conf_threshold: float
    iou_threshold: float
    img_size: int
    allowed_origins: tuple[str, ...]
    device: str
    vehicle_classes: tuple[str, ...]
    vehicle_class_map: dict[str, str]
    vehicle_weights: dict[str, float]
    max_upload_bytes: int = 5 * 1024 * 1024


def get_settings() -> Settings:
    """Read settings on demand so tests can configure the process environment."""
    model_path = Path(os.getenv("MODEL_PATH", "models/yolov8n.pt"))
    if not model_path.is_absolute():
        model_path = SERVICE_ROOT / model_path
    conf_threshold = float(os.getenv("CONF_THRESHOLD", "0.05"))
    iou_threshold = float(os.getenv("IOU_THRESHOLD", "0.45"))
    img_size = int(os.getenv("IMG_SIZE", "640"))
    if not 0 <= conf_threshold <= 1 or not 0 <= iou_threshold <= 1:
        raise ValueError("CONF_THRESHOLD and IOU_THRESHOLD must be between 0 and 1")
    if img_size <= 0:
        raise ValueError("IMG_SIZE must be positive")
    return Settings(
        model_path=model_path.resolve(),
        conf_threshold=conf_threshold,
        iou_threshold=iou_threshold,
        img_size=img_size,
        allowed_origins=_csv_values(
            os.getenv(
                "ALLOWED_ORIGINS",
                "http://localhost:5173,http://localhost:8080",
            )
        ),
        device=os.getenv("DEVICE", "cpu").strip() or "cpu",
        vehicle_classes=_csv_values(
            os.getenv("VEHICLE_CLASSES", "car,motorcycle,bus,truck")
        ),
        vehicle_class_map=_class_map(
            os.getenv("VEHICLE_CLASS_MAP", '{"auto_rickshaw":"car"}')
        ),
        vehicle_weights=_weights(
            os.getenv(
                "VEHICLE_WEIGHTS",
                '{"car":1.0,"motorcycle":0.5,"bus":2.5,"truck":2.5}',
            )
        ),
    )
