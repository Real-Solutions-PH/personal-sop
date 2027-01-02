"""Fern assesses the full day with the portions that will actually be logged."""

from datetime import date
from unittest.mock import Mock

import pytest

from app.modules.capture import agent, ports
from app.modules.capture import public as capture
from app.modules.companion import services as fern
from app.modules.fitness import public as fitness

TARGET = {
    "kcal": 1750,
    "protein": 140,
    "carbs": 185,
    "fat": 50,
    "fiber_g": 27,
    "sat_fat_max_g": 13,
    "sugar_max_g": 26,
    "sodium_max_mg": 2000,
}
SALAD = {
    "name": "Salad",
    "kcal": 110,
    "protein": 4,
    "carbs": 11,
    "fat": 5.5,
    "sugar": 2.5,
    "sodium": 110,
    "sat_fat": 0.9,
    "fiber": 0.7,
}


@pytest.mark.parametrize("state", ["proposed", "saved"])
def test_log_meal_uses_library_portions_and_counts_each_meal_once(
    monkeypatch: pytest.MonkeyPatch, state: str
) -> None:
    ctx = Mock(today=date(2026, 12, 31))
    ctx.clock.day_of.return_value = ctx.today
    run = agent.Run(ctx, Mock(), Mock(), Mock(), False)
    for key in ("library_candidates", "meal_item_gaps", "meal_item_problems"):
        monkeypatch.setattr(ports, key, lambda *_: [])
    monkeypatch.setattr(ports, "library_items", lambda *_: ([SALAD], ["Salad"]))
    monkeypatch.setattr(agent, "_card", lambda *_: {"card_id": "new", "state": state})
    monkeypatch.setattr(agent, "_withdraw_earlier_versions", lambda *_: 0)
    eaten: dict[str, float] = {
        "kcal": 1000,
        "sodium_mg": 1800,
        "sugar_g": 22,
        "sat_fat_g": 8,
        "fiber_g": 10,
    }
    if state == "saved":
        eaten.update(
            kcal=1110, sodium_mg=1910, sugar_g=24.5, sat_fat_g=8.9, fiber_g=10.7
        )
    day = {"target": TARGET, "eaten": eaten, "meals_ahead": ["lunch", "dinner"]}
    monkeypatch.setattr(fitness, "nutrition_today", lambda _: day)
    waiting = Mock(
        return_value=[
            {
                "meal": "snack",
                "kcal": 150,
                "sodium_mg": 100,
                "sat_fat_g": 1,
                "sugar_g": 1,
                "fiber_g": 2,
            }
        ]
    )
    monkeypatch.setattr(capture, "waiting_meals", waiting)
    tool = next(t for t in agent.capture_tools(run) if t.name == "log_meal")
    result = fern.with_day_after(ctx, tool).invoke(
        {
            "description": "salad",
            "eaten_again": True,
            "items": [{**SALAD, "kcal": 90, "sodium": 10}],
        }
    )
    after = result["day_after_this_meal"]
    waiting.assert_called_once_with(ctx, ctx.today, skip=["new"])
    assert after["this_meal"]["kcal"] == 110
    assert after["daily_fit"] == "over a daily limit"
    assert after["left_today"]["kcal"] == 490
    assert after["left_today"]["fiber_g"] == 14.3
    assert after["limits_left"] == {
        "sat_fat_left_g": 3.1,
        "sugar_left_g": 0.5,
        "sodium_left_mg": -10,
    }
    assert after["per_meal_ahead"]["sodium_left_mg"] == 0
    assert "day_after_this_meal" not in fern.with_day_after(ctx, tool).invoke(
        {
            "description": "salad",
            "days_ago": 1,
            "eaten_again": True,
            "items": [SALAD],
        }
    )


def test_calories_are_a_limit_and_protein_is_a_goal() -> None:
    day = {"target": TARGET, "eaten": {"kcal": 1640, "protein": 140}}
    meal = agent.meal_nutrients([SALAD])
    assert (
        fern._meal_fit(day, [meal])["daily_fit"] == "within daily calories and limits"
    )
    assert fern._meal_fit(day, [meal, meal])["daily_fit"] == "over a daily limit"
    assert fern._meal_fit({}, [meal])["daily_fit"] == "no daily target set"
    assert fern._meal_fit(day, [{"kcal": 30}])["incomplete"]
    partial = agent.meal_nutrients([SALAD, {"kcal": 0}])
    assert fern._meal_fit(day, [partial])["incomplete"]
    assert fern._meal_fit({**day, "partial_nutrients": ["sugar_g"]}, [meal])[
        "incomplete"
    ]
