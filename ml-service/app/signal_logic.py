"""Pure green-time allocation functions shared by the API and evaluation."""

from __future__ import annotations

from collections.abc import Mapping


def _weighted_count(
    count: int | float | Mapping[str, int | float],
    weights: Mapping[str, float],
) -> float:
    if isinstance(count, Mapping):
        return sum(
            max(0.0, float(value)) * weights.get(str(label).lower(), 1.0)
            for label, value in count.items()
        )
    return max(0.0, float(count))


def _distribute(
    greens: list[float],
    seconds: float,
    weights: list[float],
    max_green: float,
) -> None:
    """Share leftover green among lanes with headroom until none remains."""
    remaining = seconds
    while remaining > 1e-9:
        eligible = [i for i, green in enumerate(greens) if green < max_green - 1e-9]
        if not eligible:
            return
        weight_total = sum(weights[i] for i in eligible)
        shares = (
            [weights[i] / weight_total for i in eligible]
            if weight_total > 0
            else [1 / len(eligible)] * len(eligible)
        )
        distributed = 0.0
        for index, share in zip(eligible, shares):
            addition = min(max_green - greens[index], remaining * share)
            greens[index] += addition
            distributed += addition
        if distributed <= 1e-9:
            return
        remaining -= distributed


def allocate_green_times(
    counts: Mapping[str, int | float | Mapping[str, int | float]],
    cycle_time: float = 120,
    min_green: float = 10,
    max_green: float = 60,
    yellow: float = 3,
    vehicle_weights: Mapping[str, float] | None = None,
) -> dict[str, float]:
    """Allocate greens by weighted density while respecting cycle and caps.

    Yellow time is reserved for each lane first. Any seconds left unused after
    a lane reaches its maximum are redistributed among lanes with headroom,
    proportionally to their weights (equally if those weights are all zero).
    """
    if not counts:
        raise ValueError("at least one lane is required")
    if min_green <= 0 or max_green < min_green or cycle_time <= 0 or yellow < 0:
        raise ValueError("invalid signal timing settings")

    names = list(counts)
    green_budget = cycle_time - len(names) * yellow
    minimum_total = len(names) * min_green
    if green_budget < minimum_total:
        raise ValueError("cycle_time must accommodate minimum green and yellow per lane")

    weights_by_class = vehicle_weights or {}
    lane_weights = [
        _weighted_count(counts[name], weights_by_class) for name in names
    ]
    total_weight = sum(lane_weights)
    if total_weight == 0:
        shares = [1 / len(names)] * len(names)
    else:
        shares = [weight / total_weight for weight in lane_weights]

    distributable = green_budget - minimum_total
    greens = [
        min(max_green, min_green + share * distributable)
        for share in shares
    ]
    unused = green_budget - sum(greens)
    if unused > 1e-9:
        _distribute(greens, unused, lane_weights, max_green)

    return dict(zip(names, greens))


def fixed_green_times(
    lane_names: list[str],
    cycle_time: float = 120,
    min_green: float = 10,
    max_green: float = 60,
    yellow: float = 3,
) -> dict[str, float]:
    """Return an equal-split baseline, clamped to the configured limits."""
    if not lane_names:
        raise ValueError("at least one lane is required")
    if min_green <= 0 or max_green < min_green or cycle_time <= 0 or yellow < 0:
        raise ValueError("invalid signal timing settings")
    budget = cycle_time - len(lane_names) * yellow
    if budget < len(lane_names) * min_green:
        raise ValueError("cycle_time must accommodate minimum green and yellow per lane")
    green = min(max_green, max(min_green, budget / len(lane_names)))
    return dict.fromkeys(lane_names, green)
