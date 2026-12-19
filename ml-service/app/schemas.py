"""Request and response models for the public API."""

from __future__ import annotations

from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, model_validator

NonNegativeCount = Annotated[int, Field(ge=0)]
NonNegativeWeight = Annotated[float, Field(ge=0)]
PositiveSeconds = Annotated[float, Field(gt=0)]
LANE_NAMES = {"north", "east", "south", "west"}


class HealthResponse(BaseModel):
    status: str
    model: str
    version: str


class VehicleCounts(BaseModel):
    model_config = ConfigDict(extra="forbid")

    car: NonNegativeCount = 0
    motorcycle: NonNegativeCount = 0
    bus: NonNegativeCount = 0
    truck: NonNegativeCount = 0


class ModelInfo(BaseModel):
    name: str
    version: str


class DetectionBox(BaseModel):
    x: float
    y: float
    width: float
    height: float
    label: str
    confidence: float


class DetectionResponse(BaseModel):
    lane: str
    counts: VehicleCounts
    total: int
    boxes: list[DetectionBox]
    inference_ms: float
    model: ModelInfo


LaneCounts = dict[str, NonNegativeCount | dict[str, NonNegativeWeight]]


class SignalPlanRequest(BaseModel):
    counts: LaneCounts
    cycle_time: PositiveSeconds = 120
    min_green: PositiveSeconds = 10
    max_green: PositiveSeconds = 60
    yellow: Annotated[float, Field(ge=0)] = 3

    @model_validator(mode="after")
    def require_four_lanes(self) -> "SignalPlanRequest":
        if set(self.counts) != LANE_NAMES:
            raise ValueError("counts must include north, east, south, and west")
        return self


class SignalPlanResponse(BaseModel):
    adaptive: dict[str, float]
    fixed: dict[str, float]
    cycle_time: float
