"""Beta feedback: the "Send feedback" sheet's reports and the day-7 Sean
Ellis survey, from the tester's side and the triage side."""

import uuid
from datetime import timedelta
from typing import Any

from fastapi.testclient import TestClient
from sqlmodel import Session, delete

from app.core.db import engine as db_engine
from app.modules.feedback import services
from app.modules.feedback.models import Feedback, PmfSurvey
from app.shared.owned import utcnow
from tests.modules.capture.api.helpers import (
    Api,
    FakeStorage,
    media,
    storage,  # noqa: F401 - fixture
    user,
)
from tests.utils.mobile import ctx_for


def report(**over: Any) -> dict[str, Any]:
    return {
        "id": str(uuid.uuid4()),
        "kind": "bug",
        "text": "The Today list jumps when I tick a habit.",
        "app_version": "1.4.0",
        "build_number": "53",
        "platform": "ios",
        "os_version": "19.1",
        "route": "/(tabs)/today",
        **over,
    }


def _superuser(api: Api) -> None:
    api.get("/feedback/survey")
    api.user.is_superuser = True  # type: ignore[attr-defined]
    with Session(db_engine) as s:
        u = s.merge(api.user)  # type: ignore[attr-defined]
        u.is_superuser = True
        s.add(u)
        s.commit()


def _joined(api: Api, days_ago: float) -> None:
    api.get("/feedback/survey")  # syncs the user row first
    when = utcnow() - timedelta(days=days_ago)
    api.user.created_at = when  # type: ignore[attr-defined]
    with Session(db_engine) as s:
        u = s.merge(api.user)  # type: ignore[attr-defined]
        u.created_at = when
        s.add(u)
        s.commit()


def _wipe_survey() -> None:
    with Session(db_engine) as s:
        s.exec(delete(PmfSurvey))
        s.exec(delete(Feedback))
        s.commit()


# ------------------------------------------------------------------ reports


def test_a_report_is_stored_with_where_it_was_sent_from(
    client: TestClient, db: Session
) -> None:
    api = user(client, db, accounts=False)
    body = report()
    sent = api.post("/feedback/", body, status=201)
    assert sent["id"] == body["id"]
    assert sent["status"] == "new"
    with Session(db_engine) as s:
        row = s.get(Feedback, uuid.UUID(body["id"]))
        assert row is not None
        assert row.owner_id == api.user.id  # type: ignore[attr-defined]
        assert (row.kind, row.route, row.app_version, row.build_number) == (
            "bug",
            "/(tabs)/today",
            "1.4.0",
            "53",
        )
        assert (row.platform, row.os_version, row.screenshot_id) == (
            "ios",
            "19.1",
            None,
        )


def test_a_retried_send_lands_once(client: TestClient, db: Session) -> None:
    api = user(client, db, accounts=False)
    body = report(kind="idea", text="Let me reorder habits")
    api.post("/feedback/", body, status=201)
    again = api.post("/feedback/", body, status=200)
    assert again["id"] == body["id"]
    with Session(db_engine) as s:
        rows = s.exec(
            Feedback.__table__.select().where(  # type: ignore[attr-defined]
                Feedback.owner_id == api.user.id  # type: ignore[attr-defined]
            )
        ).all()
    assert len(rows) == 1


def test_another_persons_id_is_refused(client: TestClient, db: Session) -> None:
    a = user(client, db, accounts=False)
    b = user(client, db, accounts=False)
    body = report()
    a.post("/feedback/", body, status=201)
    b.post("/feedback/", body, status=409)


def test_blank_text_and_unknown_kind_are_refused(
    client: TestClient, db: Session
) -> None:
    api = user(client, db, accounts=False)
    api.post("/feedback/", report(text="   "), status=422)
    api.post("/feedback/", report(kind="praise"), status=422)
    api.post("/feedback/", report(platform="windows"), status=422)


def test_a_screenshot_must_be_the_senders_ready_image(
    client: TestClient,
    db: Session,
    storage: FakeStorage,  # noqa: F811
) -> None:
    api = user(client, db, accounts=False)
    other = user(client, db, accounts=False)
    theirs = media(other, storage, kind="image", mime="image/png", data=b"png")
    api.post("/feedback/", report(screenshot_id=theirs), status=404)
    audio = media(api, storage, kind="audio", mime="audio/m4a", data=b"m4a")
    api.post("/feedback/", report(screenshot_id=audio), status=422)
    mine = media(api, storage, kind="image", mime="image/png", data=b"png")
    body = report(screenshot_id=mine)
    api.post("/feedback/", body, status=201)
    with Session(db_engine) as s:
        row = s.get(Feedback, uuid.UUID(body["id"]))
        assert row is not None and str(row.screenshot_id) == mine


def test_triage_lists_every_testers_reports_and_moves_their_status(
    client: TestClient,
    db: Session,
    storage: FakeStorage,  # noqa: F811
) -> None:
    _wipe_survey()
    tester = user(client, db, accounts=False)
    shot = media(tester, storage, kind="image", mime="image/png", data=b"png")
    bug = report(screenshot_id=shot)
    idea = report(kind="idea", text="A widget for water")
    tester.post("/feedback/", bug, status=201)
    tester.post("/feedback/", idea, status=201)

    tester.get("/feedback/", status=403)
    tester.patch(f"/feedback/{bug['id']}", {"status": "ticketed"}, status=403)

    admin = user(client, db, accounts=False)
    _superuser(admin)
    page = admin.get("/feedback/")
    assert page["count"] == 2
    by_id = {r["id"]: r for r in page["data"]}
    listed = by_id[bug["id"]]
    assert listed["user_email"] == tester.user.email  # type: ignore[attr-defined]
    assert listed["route"] == "/(tabs)/today"
    assert listed["screenshot_url"] and "http" in listed["screenshot_url"]
    assert by_id[idea["id"]]["screenshot_url"] is None

    only_ideas = admin.get("/feedback/", kind="idea")
    assert [r["id"] for r in only_ideas["data"]] == [idea["id"]]

    moved = admin.patch(f"/feedback/{bug['id']}", {"status": "wont_do"})
    assert moved["status"] == "wont_do"
    new_only = admin.c.get(
        "/api/v1/feedback/", params={"status": "new"}, headers=admin.h
    ).json()
    assert [r["id"] for r in new_only["data"]] == [idea["id"]]
    admin.patch(f"/feedback/{uuid.uuid4()}", {"status": "ticketed"}, status=404)
    admin.patch(f"/feedback/{bug['id']}", {"status": "done"}, status=422)


# ------------------------------------------------------------------- survey


def test_the_survey_waits_for_a_week_after_sign_up(
    client: TestClient, db: Session
) -> None:
    api = user(client, db, accounts=False)
    _joined(api, days_ago=6.9)
    assert api.get("/feedback/survey") == {"show": False}
    _joined(api, days_ago=7.01)
    assert api.get("/feedback/survey") == {"show": True}


def test_an_answer_is_kept_and_the_card_never_returns(
    client: TestClient, db: Session
) -> None:
    api = user(client, db, accounts=False)
    _joined(api, days_ago=8)
    api.post(
        "/feedback/survey/answer",
        {"answer": "very", "alternative": "  a notebook  "},
        status=204,
    )
    assert api.get("/feedback/survey") == {"show": False}
    with Session(db_engine) as s:
        row = s.exec(
            PmfSurvey.__table__.select().where(  # type: ignore[attr-defined]
                PmfSurvey.owner_id == api.user.id  # type: ignore[attr-defined]
            )
        ).one()
    assert (row.answer, row.alternative) == ("very", "a notebook")
    api.post("/feedback/survey/answer", {"answer": "maybe"}, status=422)


def test_two_dismissals_on_different_days_retire_the_card(
    client: TestClient, db: Session
) -> None:
    api = user(client, db, accounts=False)
    _joined(api, days_ago=10)
    u = api.user  # type: ignore[attr-defined]
    now = utcnow()
    with ctx_for(u, now=now) as ctx:
        assert services.survey_due(ctx)
        services.dismiss(ctx)
        # A retried dismiss the same day does not use up the second chance.
        services.dismiss(ctx)
        assert not services.survey_due(ctx)
    with ctx_for(u, now=now + timedelta(days=1)) as ctx:
        assert services.survey_due(ctx)
        services.dismiss(ctx)
    with ctx_for(u, now=now + timedelta(days=5)) as ctx:
        assert not services.survey_due(ctx)
    with Session(db_engine) as s:
        row = s.exec(
            PmfSurvey.__table__.select().where(  # type: ignore[attr-defined]
                PmfSurvey.owner_id == u.id
            )
        ).one()
    assert (row.dismissals, row.answer) == (2, None)


def test_results_count_answers_by_option(client: TestClient, db: Session) -> None:
    _wipe_survey()
    answers = ["very", "very", "somewhat", "not"]
    for a in answers:
        api = user(client, db, accounts=False)
        api.post("/feedback/survey/answer", {"answer": a}, status=204)
    put_away = user(client, db, accounts=False)
    put_away.post("/feedback/survey/dismiss", status=204)

    put_away.get("/feedback/survey/results", status=403)
    admin = user(client, db, accounts=False)
    _superuser(admin)
    assert admin.get("/feedback/survey/results") == {
        "very": 2,
        "somewhat": 1,
        "not_disappointed": 1,
        "total": 4,
        "very_share": 0.5,
        "dismissed_only": 1,
    }
