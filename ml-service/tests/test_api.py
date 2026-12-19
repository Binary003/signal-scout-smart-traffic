from fastapi.testclient import TestClient
import cv2
import numpy as np

from app.detector import Box, Inference
from app.main import create_app


class FakeDetector:
    name = "test-model"
    version = "test-version"

    def load(self):
        pass

    def detect(self, image):
        return Inference(
            counts={"car": 1, "motorcycle": 0, "bus": 0, "truck": 0},
            boxes=[Box(1, 2, 8, 9, "car", 0.9)],
            inference_ms=1.5,
        )


def jpeg_bytes():
    image = np.zeros((24, 32, 3), dtype=np.uint8)
    ok, encoded = cv2.imencode(".jpg", image)
    assert ok
    return encoded.tobytes()


def test_health_returns_loaded_model_metadata():
    with TestClient(create_app(lambda _settings: FakeDetector())) as client:
        response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {
        "status": "ok",
        "model": "test-model",
        "version": "test-version",
    }


def test_detect_accepts_jpeg_and_returns_frontend_contract():
    with TestClient(create_app(lambda _settings: FakeDetector())) as client:
        response = client.post(
            "/detect",
            data={"lane": "North"},
            files={"frame": ("frame.jpg", jpeg_bytes(), "image/jpeg")},
        )
    assert response.status_code == 200
    body = response.json()
    assert body["lane"] == "North"
    assert body["counts"] == {"car": 1, "motorcycle": 0, "bus": 0, "truck": 0}
    assert body["total"] == 1
    assert body["boxes"][0] == {
        "x": 1,
        "y": 2,
        "width": 8,
        "height": 9,
        "label": "car",
        "confidence": 0.9,
    }
    assert body["model"] == {"name": "test-model", "version": "test-version"}


def test_detect_rejects_non_jpeg_content_type():
    with TestClient(create_app(lambda _settings: FakeDetector())) as client:
        response = client.post(
            "/detect",
            data={"lane": "North"},
            files={"frame": ("frame.png", b"not a jpeg", "image/png")},
        )
    assert response.status_code == 415


def test_signal_plan_returns_adaptive_and_fixed_green_times():
    with TestClient(create_app(lambda _settings: FakeDetector())) as client:
        response = client.post(
            "/signal-plan",
            json={
                "counts": {"north": 12, "east": 4, "south": 0, "west": 2},
                "cycle_time": 120,
                "min_green": 10,
                "max_green": 60,
                "yellow": 3,
            },
        )
    assert response.status_code == 200
    body = response.json()
    assert set(body) == {"adaptive", "fixed", "cycle_time"}
    assert body["adaptive"]["north"] > body["adaptive"]["south"]
    assert len(set(body["fixed"].values())) == 1
