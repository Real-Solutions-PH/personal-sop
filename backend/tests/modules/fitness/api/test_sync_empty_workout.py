"""An empty workout started on the phone, through ``/sync/push`` exactly as
the mobile mappers send it: it exists from the moment it starts, so leaving
the app loses nothing; it resumes; and once finished it is in the history
with only the sets that were done.

Also pins the server rule the phone's exercise slots work around: a removed
exercise's tombstone keeps its ``(workout, position)`` slot, so a row
pushed into a slot another row holds is refused.
"""

import uuid
from typing import Any

from fastapi.testclient import TestClient
from sqlmodel import Session

from tests.modules.fitness.api.helpers import API, exercise_ids, ok
from tests.modules.fitness.api.test_sync_fitness import op, pull_all, push
from tests.utils.mobile import signed_in


def _start_empty(client: TestClient, h: dict[str, str], wid: uuid.UUID) -> None:
    """What the phone pushes on "Empty workout": the start action, then the
    workout's own fields (its name and start time)."""
    res = push(
        client,
        h,
        op("action", "fitness.start_workout", source="empty", workout_id=str(wid)),
        op(
            "upsert",
            "workout",
            wid,
            name="Evening workout",
            template_id=None,
            started_at="2026-12-02T10:00:00+00:00",
            ended_at=None,
            notes=None,
            source="live",
            kcal=None,
            steps=None,
        ),
    )
    assert [r["status"] for r in res] == ["applied", "applied"], res


def test_an_empty_workout_is_saved_the_moment_it_starts(
    client: TestClient, db: Session
) -> None:
    _, h = signed_in(db)
    wid = uuid.uuid4()
    _start_empty(client, h, wid)
    # Nothing added yet, and the phone goes away: the server already has it.
    active = ok(client.get(f"{API}/workouts/active", headers=h))
    assert active is not None
    assert (active["id"], active["status"], active["name"]) == (
        str(wid),
        "in_progress",
        "Evening workout",
    )
    assert active["exercises"] == []
    # Another phone (or this one after a reinstall) pulls it as running.
    rows = [
        c["row"]
        for c in pull_all(client, h)
        if c["entity"] == "workout" and c["id"] == str(wid)
    ]
    assert rows and rows[-1]["status"] == "in_progress"
    # Starting again resumes it: never a second workout.
    again = push(
        client,
        h,
        op(
            "action",
            "fitness.start_workout",
            source="empty",
            workout_id=str(uuid.uuid4()),
        ),
    )[0]
    assert again["result"]["resumed"] is True
    assert again["result"]["workout"]["id"] == str(wid)


def test_a_finished_empty_workout_is_in_history_with_its_done_sets(
    client: TestClient, db: Session
) -> None:
    _, h = signed_in(db)
    ids = exercise_ids(client, h)
    wid, we_id = uuid.uuid4(), uuid.uuid4()
    done, open_ = uuid.uuid4(), uuid.uuid4()
    _start_empty(client, h, wid)

    def set_row(sid: uuid.UUID, pos: int) -> dict[str, Any]:
        row = op(
            "upsert",
            "workout_set",
            sid,
            workout_exercise_id=str(we_id),
            position=pos,
            reps=8,
            weight=40,
            duration_sec=None,
            speed_kmh=None,
            unit=None,
        )
        # ``kind`` is also op()'s own first argument.
        row["data"]["kind"] = "working"
        return row

    added = push(
        client,
        h,
        op(
            "upsert",
            "workout_exercise",
            we_id,
            workout_id=str(wid),
            exercise_id=ids["Barbell Row"],
            position=0,
            note=None,
        ),
        set_row(done, 0),
        set_row(open_, 1),
        op(
            "action",
            "fitness.toggle_set",
            workout_id=str(wid),
            workout_exercise_id=str(we_id),
            set_id=str(done),
        ),
    )
    assert all(r["status"] == "applied" for r in added), added
    # "Finish and save": the unticked set is left out.
    fin = push(
        client,
        h,
        op(
            "action", "fitness.finish_workout", workout_id=str(wid), unfinished="remove"
        ),
    )[0]
    assert fin["status"] == "applied"
    history = ok(client.get(f"{API}/workouts", headers=h))["data"]
    assert [w["id"] for w in history] == [str(wid)]
    full = ok(client.get(f"{API}/workouts/{wid}", headers=h))
    assert full["status"] == "finished"
    sets = [s for we in full["exercises"] for s in we["sets"]]
    assert [s["id"] for s in sets] == [str(done)]
    assert sets[0]["completed_at"] is not None


def test_a_removed_exercise_keeps_its_slot(client: TestClient, db: Session) -> None:
    """Why the phone gives every exercise a fresh slot above the highest one
    the workout used: re-using a tombstone's slot is refused, a fresh one
    is not."""
    _, h = signed_in(db)
    ids = exercise_ids(client, h)
    wid, a, b, c = (uuid.uuid4() for _ in range(4))
    _start_empty(client, h, wid)

    def ex(row: uuid.UUID, pos: int) -> dict[str, Any]:
        return op(
            "upsert",
            "workout_exercise",
            row,
            workout_id=str(wid),
            exercise_id=ids["Barbell Row"],
            position=pos,
            note=None,
        )

    assert push(client, h, ex(a, 0))[0]["status"] == "applied"
    assert push(client, h, op("delete", "workout_exercise", a))[0]["status"] == (
        "applied"
    )
    reused = push(client, h, ex(b, 0))[0]
    assert (reused["status"], reused["code"]) == ("rejected", "integrity_conflict")
    assert push(client, h, ex(c, 1))[0]["status"] == "applied"
