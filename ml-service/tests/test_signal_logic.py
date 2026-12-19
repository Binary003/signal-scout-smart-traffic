import pytest

from app.signal_logic import allocate_green_times, fixed_green_times


def test_zero_counts_split_green_budget_equally():
    plan = allocate_green_times(
        {lane: 0 for lane in ("north", "east", "south", "west")}
    )
    assert len(set(plan.values())) == 1
    assert sum(plan.values()) == pytest.approx(108)


def test_one_heavy_lane_is_capped_and_leftover_is_redistributed():
    plan = allocate_green_times(
        {"north": 1000, "east": 0, "south": 0, "west": 0},
        max_green=40,
    )
    assert plan["north"] == 40
    assert sum(plan.values()) == pytest.approx(108)
    assert all(value <= 60 for value in plan.values())


def test_weighted_vehicle_counts_change_lane_priority():
    plan = allocate_green_times(
        {
            "north": {"car": 10},
            "south": {"bus": 10},
        },
        cycle_time=60,
        min_green=5,
        max_green=50,
        yellow=3,
        vehicle_weights={"car": 1, "bus": 2.5},
    )
    assert plan["south"] > plan["north"]


def test_clamping_never_exceeds_available_cycle_green():
    plan = allocate_green_times(
        {"north": 1000, "east": 0, "south": 0, "west": 0},
        cycle_time=60,
        min_green=5,
        max_green=10,
        yellow=3,
    )
    assert all(5 <= value <= 10 for value in plan.values())
    assert sum(plan.values()) <= 60 - 4 * 3


def test_rejects_cycle_that_cannot_fit_minimum_green_and_yellow():
    with pytest.raises(ValueError, match="accommodate"):
        allocate_green_times(
            {"north": 0, "east": 0, "south": 0, "west": 0},
            cycle_time=40,
            min_green=10,
            yellow=3,
        )


def test_fixed_plan_is_equal():
    plan = fixed_green_times(["north", "east", "south", "west"])
    assert len(set(plan.values())) == 1
