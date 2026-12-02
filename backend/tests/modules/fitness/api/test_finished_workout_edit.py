"""Editing a finished workout: sets, exercises, name and time, owner only.

Totals and personal records come back from the same calc the history and
the detail use, so an edit shows up in them with no second calculation."""

import uuid
from datetime import date, datetime, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session

from app.modules.stats.public import DIRTY_KEY
from app.modules.sync.registry import registry
from app.shared.owned import utcnow
from tests.modules.fitness.api.helpers import (
    API,
    err,
    exercise_ids,
    finished_workout,
    ok,
)
from tests.utils.mobile import ctx_for, signed_in


def _at(v: str) -> datetime:
    return datetime.fromisoformat(v.replace("Z", "+00:00"))


def _two_bench_sessions(
    client: TestClient, db: Session
) -> tuple[Any, dict[str, str], str, dict[str, str]]:
    """An earlier bench session and the finished one to edit, both 2 × 8 at
    60 kg, so the edited one holds no PR until it is edited."""
    user, h = signed_in(db)
    ids = exercise_ids(client, h)
    bench = uuid.UUID(ids["Barbell Bench Press"])
    finished_workout(
        user,
        started_at=utcnow() - timedelta(days=5),
        lifts=[(bench, [(8, 60), (8, 60)])],
    )
    wid = finished_workout(
        user,
        started_at=utcnow() - timedelta(days=2),
        lifts=[(bench, [(8, 60), (8, 60)])],
        name="Push",
    )
    return user, h, str(wid), ids


def _get(client: TestClient, h: dict[str, str], wid: str) -> dict[str, Any]:
    return ok(client.get(f"{API}/workouts/{wid}", headers=h))  # type: ignore[no-any-return]


def test_a_finished_workout_edits_and_its_totals_and_prs_follow(
    client: TestClient, db: Session
) -> None:
    _, h, wid, ids = _two_bench_sessions(client, db)
    w = _get(client, h, wid)
    assert w["prs"] == [] and w["totals"]["volume"] == 960
    we = w["exercises"][0]
    first, second = we["sets"][0]["id"], we["sets"][1]["id"]
    base = f"{API}/workouts/{wid}/exercises/{we['id']}/sets"

    # A set's weight and reps.
    s = ok(client.patch(f"{base}/{first}", headers=h, json={"weight": 70, "reps": 9}))
    assert (s["weight"], s["reps"]) == (70, 9)
    w = _get(client, h, wid)
    assert w["totals"]["volume"] == 70 * 9 + 60 * 8
    assert w["prs"], "the heavier set is a new PR"

    # A missed set, added afterwards, is done and counts.
    added = ok(client.post(base, headers=h, json={}))
    assert added["completed_at"] is not None
    assert (added["reps"], added["weight"]) == (8, 60)
    w = _get(client, h, wid)
    assert w["totals"]["done"] == 3
    assert w["totals"]["volume"] == 70 * 9 + 60 * 8 * 2

    # A wrong set removed takes its PR with it.
    ok(client.delete(f"{base}/{first}", headers=h))
    w = _get(client, h, wid)
    assert [x["id"] for x in w["exercises"][0]["sets"]] == [second, added["id"]]
    assert w["prs"] == [] and w["totals"]["volume"] == 60 * 8 * 2

    # An exercise added afterwards: its planned sets are done.
    w = ok(
        client.post(
            f"{API}/workouts/{wid}/exercises",
            headers=h,
            json={"exercise_ids": [ids["Back Squat"]]},
        )
    )
    squat = w["exercises"][1]
    assert squat["exercise_name"] == "Back Squat"
    assert squat["sets"] and all(x["completed_at"] for x in squat["sets"])
    assert w["totals"]["done"] == 2 + len(squat["sets"])

    # And removed again.
    ok(client.delete(f"{API}/workouts/{wid}/exercises/{squat['id']}", headers=h))
    assert len(_get(client, h, wid)["exercises"]) == 1


def test_a_timed_set_takes_a_new_duration(client: TestClient, db: Session) -> None:
    user, h = signed_in(db)
    plank = uuid.UUID(exercise_ids(client, h)["Plank"])
    wid = finished_workout(
        user, started_at=utcnow() - timedelta(days=1), lifts=[(plank, [(0, 0)])]
    )
    w = _get(client, h, str(wid))
    we = w["exercises"][0]
    url = f"{API}/workouts/{wid}/exercises/{we['id']}/sets/{we['sets'][0]['id']}"
    assert (
        ok(client.patch(url, headers=h, json={"duration_sec": 95}))["duration_sec"]
        == 95
    )
    assert client.patch(url, headers=h, json={"duration_sec": -1}).status_code == 422


def test_name_date_and_time_move_the_workout_and_its_ticks(
    client: TestClient, db: Session
) -> None:
    user, h, wid, _ = _two_bench_sessions(client, db)
    w = _get(client, h, wid)
    old_start = _at(w["started_at"])
    old_ticks = [_at(x["completed_at"]) for x in w["exercises"][0]["sets"]]
    start = old_start - timedelta(days=1, hours=2)
    end = start + timedelta(minutes=75)
    w = ok(
        client.patch(
            f"{API}/workouts/{wid}",
            headers=h,
            json={
                "name": "Chest day",
                "started_at": start.isoformat(),
                "ended_at": end.isoformat(),
            },
        )
    )
    assert w["name"] == "Chest day"
    assert (_at(w["started_at"]), _at(w["ended_at"])) == (start, end)
    assert w["totals"]["duration_sec"] == 75 * 60
    moved = [_at(x["completed_at"]) for x in w["exercises"][0]["sets"]]
    assert moved == [t + (start - old_start) for t in old_ticks]

    # Ending before it started is refused, and nothing moves.
    err(
        client.patch(
            f"{API}/workouts/{wid}",
            headers=h,
            json={"ended_at": (start - timedelta(minutes=1)).isoformat()},
        ),
        422,
        "end_before_start",
    )
    assert _at(_get(client, h, wid)["ended_at"]) == end


def test_moving_marks_the_day_it_left_and_the_day_it_landed(
    db: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    from app.modules.fitness import services

    user, _ = signed_in(db)
    start = utcnow() - timedelta(days=3)
    wid = finished_workout(user, started_at=start, lifts=[])
    later = start + timedelta(days=2)
    # The commit drains the session's dirty set, so record at the seam.
    marked: list[date] = []
    monkeypatch.setattr(services, "_dirty", lambda _ctx, day: marked.append(day))
    with ctx_for(user) as ctx:
        services.update_workout_meta(
            ctx=ctx,
            workout_id=wid,
            patch={"started_at": later, "ended_at": later + timedelta(minutes=40)},
        )
        assert set(marked) >= {ctx.clock.day_of(start), ctx.clock.day_of(later)}


def test_only_a_finished_workout_moves(client: TestClient, db: Session) -> None:
    _, h = signed_in(db)
    w = ok(client.post(f"{API}/workouts/start", headers=h, json={}))["workout"]
    err(
        client.patch(
            f"{API}/workouts/{w['id']}",
            headers=h,
            json={"started_at": (utcnow() - timedelta(hours=1)).isoformat()},
        ),
        409,
        "workout_not_finished",
    )


def test_another_user_cannot_edit_a_finished_workout(
    client: TestClient, db: Session
) -> None:
    _, h, wid, ids = _two_bench_sessions(client, db)
    _, other = signed_in(db)
    w = _get(client, h, wid)
    we = w["exercises"][0]
    sets = f"{API}/workouts/{wid}/exercises/{we['id']}/sets"
    set_url = f"{sets}/{we['sets'][0]['id']}"
    later = (utcnow() - timedelta(days=1)).isoformat()
    refused = [
        client.patch(
            f"{API}/workouts/{wid}",
            headers=other,
            json={"name": "Mine", "started_at": later},
        ),
        client.patch(set_url, headers=other, json={"reps": 1}),
        client.post(sets, headers=other, json={}),
        client.delete(set_url, headers=other),
        client.post(
            f"{API}/workouts/{wid}/exercises",
            headers=other,
            json={"exercise_ids": [ids["Back Squat"]]},
        ),
        client.delete(f"{API}/workouts/{wid}/exercises/{we['id']}", headers=other),
    ]
    for r in refused:
        err(r, 404, "workout_not_found")
    # Untouched for its owner.
    assert _get(client, h, wid) == w


def test_synced_set_and_exercise_deletes_mark_the_workout_day(
    client: TestClient, db: Session
) -> None:
    user, h, wid, _ = _two_bench_sessions(client, db)
    w = _get(client, h, wid)
    we = w["exercises"][0]
    reg = registry()
    for entity, row_id in (
        ("workout_set", we["sets"][0]["id"]),
        ("workout_exercise", we["id"]),
    ):
        delete = reg.entities[entity].delete
        assert delete is not None
        with ctx_for(user) as ctx:
            delete(ctx, uuid.UUID(row_id))
            dirty = {(m, d) for _, m, d in ctx.session.info.get(DIRTY_KEY, set())}
            assert ("fitness", ctx.clock.day_of(_at(w["started_at"]))) in dirty
            ctx.session.commit()
    assert _get(client, h, wid)["exercises"] == []


def test_another_user_cannot_delete_a_set_through_sync(
    client: TestClient, db: Session
) -> None:
    from tests.modules.fitness.api.test_sync_fitness import op, push

    _, h, wid, _ = _two_bench_sessions(client, db)
    _, other = signed_in(db)
    w = _get(client, h, wid)
    we = w["exercises"][0]
    push(
        client,
        other,
        op("delete", "workout_set", we["sets"][0]["id"]),
        op("upsert", "workout_set", we["sets"][1]["id"], reps=1),
        op("upsert", "workout", wid, name="Mine"),
    )
    assert _get(client, h, wid) == w
