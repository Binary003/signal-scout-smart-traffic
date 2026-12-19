"""FastAPI application for vehicle detection and signal planning."""

from __future__ import annotations

import logging
import time
from collections.abc import Callable
from contextlib import asynccontextmanager
from typing import Protocol

import cv2
import numpy as np
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool

from app.config import Settings, get_settings
from app.detector import Inference, YOLODetector
from app.schemas import (
    DetectionResponse,
    HealthResponse,
    ModelInfo,
    SignalPlanRequest,
    SignalPlanResponse,
    VehicleCounts,
)
from app.signal_logic import allocate_green_times, fixed_green_times

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("ml-service")


class DetectorBackend(Protocol):
    name: str
    version: str

    def load(self) -> None: ...

    def detect(self, image: np.ndarray) -> Inference: ...


def create_app(
    detector_factory: Callable[[Settings], DetectorBackend] = YOLODetector,
) -> FastAPI:
    settings = get_settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        detector = detector_factory(settings)
        await run_in_threadpool(detector.load)
        app.state.detector = detector
        yield

    application = FastAPI(title="Smart Traffic ML Service", lifespan=lifespan)
    application.add_middleware(
        CORSMiddleware,
        allow_origins=list(settings.allowed_origins),
        allow_credentials=False,
        allow_methods=["GET", "POST"],
        allow_headers=["*"],
    )

    @application.exception_handler(Exception)
    async def unexpected_error_handler(request: Request, exc: Exception) -> JSONResponse:
        logger.exception("Unhandled request error on %s", request.url.path)
        return JSONResponse(status_code=500, content={"detail": "Internal server error"})

    @application.get("/health", response_model=HealthResponse)
    async def health(request: Request) -> HealthResponse:
        model: DetectorBackend | None = getattr(request.app.state, "detector", None)
        if model is None:
            raise HTTPException(status_code=503, detail="Model is not loaded")
        return HealthResponse(status="ok", model=model.name, version=model.version)

    @application.post("/detect", response_model=DetectionResponse)
    async def detect(
        request: Request,
        lane: str = Form(..., min_length=1, max_length=64),
        frame: UploadFile = File(...),
    ) -> DetectionResponse:
        started = time.perf_counter()
        lane = lane.strip()
        if not lane:
            raise HTTPException(status_code=422, detail="lane must not be blank")
        if frame.content_type != "image/jpeg":
            raise HTTPException(status_code=415, detail="frame must be a JPEG image")
        contents = await frame.read(settings.max_upload_bytes + 1)
        if len(contents) > settings.max_upload_bytes:
            raise HTTPException(status_code=413, detail="frame exceeds the 5 MB limit")
        if not contents.startswith(b"\xff\xd8"):
            raise HTTPException(status_code=400, detail="frame is not a valid JPEG image")

        image = cv2.imdecode(np.frombuffer(contents, dtype=np.uint8), cv2.IMREAD_COLOR)
        if image is None:
            raise HTTPException(status_code=400, detail="frame contains an undecodable image")

        model: DetectorBackend = request.app.state.detector
        try:
            inference = await run_in_threadpool(model.detect, image)
        except Exception as exc:
            logger.exception("Inference failed for lane %s", lane)
            raise HTTPException(status_code=500, detail="Vehicle inference failed") from exc

        duration_ms = (time.perf_counter() - started) * 1000
        logger.info(
            "detect lane=%s counts=%s request_ms=%.2f",
            lane,
            inference.counts,
            duration_ms,
        )
        return DetectionResponse(
            lane=lane,
            counts=VehicleCounts(**inference.counts),
            total=sum(inference.counts.values()),
            boxes=[box.__dict__ for box in inference.boxes],
            inference_ms=inference.inference_ms,
            model=ModelInfo(name=model.name, version=model.version),
        )

    @application.post("/signal-plan", response_model=SignalPlanResponse)
    async def signal_plan(payload: SignalPlanRequest) -> SignalPlanResponse:
        names = list(payload.counts)
        weights = settings.vehicle_weights
        try:
            adaptive = allocate_green_times(
                payload.counts,
                cycle_time=payload.cycle_time,
                min_green=payload.min_green,
                max_green=payload.max_green,
                yellow=payload.yellow,
                vehicle_weights=weights,
            )
            fixed = fixed_green_times(
                names,
                cycle_time=payload.cycle_time,
                min_green=payload.min_green,
                max_green=payload.max_green,
                yellow=payload.yellow,
            )
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        return SignalPlanResponse(
            adaptive=adaptive,
            fixed=fixed,
            cycle_time=payload.cycle_time,
        )

    return application


app = create_app()
