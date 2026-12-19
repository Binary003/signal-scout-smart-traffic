"""Train a YOLO model and print the resulting best.pt path."""

from __future__ import annotations

import argparse
from pathlib import Path

from ultralytics import YOLO


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path, required=True, help="Path to data.yaml")
    parser.add_argument("--epochs", type=int, default=100)
    parser.add_argument("--imgsz", type=int, default=640)
    parser.add_argument("--batch", type=int, default=16)
    parser.add_argument("--weights", default="yolov8n.pt")
    parser.add_argument("--project", type=Path, default=Path("runs"))
    parser.add_argument("--name", default="traffic")
    args = parser.parse_args()

    if not args.data.is_file():
        parser.error(f"data.yaml not found: {args.data}")
    model = YOLO(args.weights)
    result = model.train(
        data=str(args.data),
        epochs=args.epochs,
        imgsz=args.imgsz,
        batch=args.batch,
        project=str(args.project),
        name=args.name,
    )
    best = Path(result.save_dir) / "weights" / "best.pt"
    if not best.is_file():
        raise FileNotFoundError(f"Training completed but best weights are missing: {best}")
    print(best.resolve())


if __name__ == "__main__":
    main()
