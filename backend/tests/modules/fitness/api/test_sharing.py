"""Sharing a workout template or the weekly routine (``fitness.sharing``).

``kai`` shares; ``mia`` is his friend (Kai follows her); ``sam`` is in the
same tenant and connected to nobody. What sharing gives is a copy: tests
check what is copied, how it is named and credited, and every fence of who
may send, see and accept a share, straight or by link."""

import secrets
import uuid
from dataclasses import dataclass
from datetime import timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, col, select

from app.core.config import settings
from app.modules.dashboard.models import Notification
from app.modules.fitness.models import Exercise, FitnessShare, WorkoutTemplate
from app.modules.invites.models import Invite
from tests.modules.fitness.api.helpers import API
from tests.utils.mobile import signed_in

INVITES = f"{settings.API_V1_STR}/invites"
SOCIAL = f"{settings.API_V1_STR}/social"


@dataclass
class P:
    id: uuid.UUID
    h: dict[str, str]
    c: TestClient

    def call(self, method: str, path: str, body: Any = None, status: int = 200) -> Any:
        r = self.c.request(method, path, headers=self.h, json=body)
        assert r.status_code == status, r.text
        return r.json() if r.content else None

    def fit(self, method: str, path: str, body: Any = None, status: int = 200) -> Any:
        return self.call(method, f"{API}{path}", body, status)

    def templates(self) -> dict[str, dict[str, Any]]:
        return {t["name"]: t for t in self.fit("GET", "/templates")["data"]}

    def exercises(self) -> dict[str, dict[str, Any]]:
        data = self.fit("GET", "/exercises?include_archived=true")["data"]
        return {e["name"]: e for e in data}

    def exercise(self, name: str, **shape: Any) -> str:
        body = {"name": name, "equipment": "barbell", "muscle": "chest", **shape}
        return str(self.fit("POST", "/exercises", body)["id"])

    def template(self, name: str, items: list[tuple[str, int]]) -> str:
        body = {
            "name": name,
            "items": [{"exercise_id": e, "sets": s} for e, s in items],
        }
        return str(self.fit("POST", "/templates", body)["id"])


def _person(client: TestClient, db: Session, name: str) -> P:
    user, h = signed_in(db)
    r = client.patch(
        f"{settings.API_V1_STR}/profile",
        headers=h,
        json={"name": name, "handle": f"{name.lower()}{secrets.token_hex(5)}"},
    )
    assert r.status_code == 200, r.text
    p = P(id=user.id, h=h, c=client)
    p.fit("GET", "/settings")  # seeds the tenant's built-in catalog
    return p


@dataclass
class Trio:
    kai: P
    mia: P
    sam: P


@pytest.fixture()
def trio(client: TestClient, db: Session) -> Trio:
    t = Trio(
        kai=_person(client, db, "Kai"),
        mia=_person(client, db, "Mia"),
        sam=_person(client, db, "Sam"),
    )
    t.kai.call("PUT", f"{SOCIAL}/people/{t.mia.id}/follow")
    return t


def _code(r: Any) -> str:
    detail = r.get("detail", r)
    return str(detail.get("code") if isinstance(detail, dict) else r.get("code"))


def _built_in(p: P) -> tuple[str, str]:
    """A built-in exercise's name and id."""
    name, ex = next((n, e) for n, e in sorted(p.exercises().items()) if e["is_global"])
    return name, str(ex["id"])


def _push_day(kai: P) -> tuple[str, str, str]:
    """Kai's own "Push day": a built-in lift and his own custom one."""
    _, bench = _built_in(kai)
    landmine = kai.exercise("Landmine press", rep_min=6, rep_max=10)
    tid = kai.template("Push day", [(bench, 4), (landmine, 3)])
    return tid, bench, landmine


def _send(by: P, to: list[uuid.UUID], status: int = 200, **what: Any) -> Any:
    body = {"member_ids": [str(u) for u in to], **what}
    return by.fit("POST", "/shares/send", body, status)


def _share_id(db: Session, kai: P, mia: P) -> str:
    row = db.exec(
        select(FitnessShare)
        .where(FitnessShare.owner_id == kai.id, FitnessShare.recipient_id == mia.id)
        .order_by(col(FitnessShare.created_at).desc())
    ).first()
    assert row is not None
    return str(row.id)


def _link(by: P, status: int = 200, **what: Any) -> Any:
    pkg = by.fit("POST", "/shares/package", what)
    return by.call(
        "POST",
        INVITES,
        {"kind": pkg["invite_kind"], "object_id": pkg["id"]},
        status,
    )


# ---------------------------------------------------------------- copy correctness


def test_friend_accepts_a_template_and_gets_their_own_copy(
    trio: Trio, db: Session
) -> None:
    kai, mia = trio.kai, trio.mia
    tid, bench, landmine = _push_day(kai)
    assert _send(kai, [mia.id], kind="template", template_id=tid) == {"sent": 1}
    sid = _share_id(db, kai, mia)

    # Mia hears about it in Activity, pointing at the accept screen.
    note = db.exec(
        select(Notification).where(
            Notification.owner_id == mia.id,
            Notification.href == f"/fitness/shared/{sid}",
        )
    ).one()
    assert note.title == "Kai shared a workout with you: Push day"

    seen = mia.fit("GET", f"/shares/{sid}")
    assert seen["state"] == "open" and seen["inviter"]["name"] == "Kai"
    assert seen["expires_at"] is None
    assert seen["subject"]["title"] == "Push day"
    lines = seen["subject"]["sections"][0]["lines"]
    assert lines[1] == "Landmine press · 3 sets · 6–10 reps"
    assert len(lines) == 2

    out = mia.fit("POST", f"/shares/{sid}/accept")
    assert out["joined"] is True and out["result"]["week"] is None
    (copy_id,) = out["result"]["template_ids"]
    assert copy_id != tid

    copy = mia.templates()["Push day"]
    assert copy["id"] == copy_id and copy["is_global"] is False
    assert copy["shared_from"] == "Kai"
    items = copy["items"]
    # The built-in lift is the same built-in lift; set counts kept.
    assert items[0]["exercise_id"] == bench and items[0]["sets"] == 4
    # Kai's own exercise became Mia's own, with its rep range.
    assert items[1]["exercise_id"] != landmine and items[1]["sets"] == 3
    mine = mia.exercises()["Landmine press"]
    assert mine["id"] == items[1]["exercise_id"] and mine["is_global"] is False
    assert (mine["rep_min"], mine["rep_max"]) == (6, 10)
    # Kai's own rows are untouched and still his alone.
    assert kai.templates()["Push day"]["shared_from"] is None
    assert db.get(Exercise, uuid.UUID(landmine)).owner_id == kai.id  # type: ignore[union-attr]

    # Accepting again copies nothing more.
    again = mia.fit("POST", f"/shares/{sid}/accept")
    assert again["joined"] is False
    assert mia.fit("GET", f"/shares/{sid}")["state"] == "member"
    assert [n for n in mia.templates() if n.startswith("Push day")] == ["Push day"]
    # Kai hears that she added it.
    assert db.exec(
        select(Notification).where(
            Notification.owner_id == kai.id, Notification.title == "Mia added Push day"
        )
    ).first()


def test_custom_exercise_reuses_the_recipients_own_of_that_name(trio: Trio) -> None:
    kai, mia = trio.kai, trio.mia
    tid, _, _ = _push_day(kai)
    already = mia.exercise("Landmine Press")
    link = _link(kai, kind="template", template_id=tid)
    out = mia.call("POST", f"{INVITES}/token/{link['token']}/accept")
    copy = mia.templates()["Push day"]
    assert copy["id"] == out["result"]["template_ids"][0]
    assert copy["items"][1]["exercise_id"] == already
    assert [n for n in mia.exercises() if n.lower() == "landmine press"] == [
        "Landmine Press"
    ]


def test_name_is_deduplicated(trio: Trio, db: Session) -> None:
    kai, mia = trio.kai, trio.mia
    tid, bench, _ = _push_day(kai)
    mia.template("Push day", [(bench, 2)])
    for _ in range(2):
        _send(kai, [mia.id], kind="template", template_id=tid)
        mia.fit("POST", f"/shares/{_share_id(db, kai, mia)}/accept")
    names = set(mia.templates())
    assert {"Push day", "Push day (2)", "Push day (3)"} <= names
    assert mia.templates()["Push day (3)"]["shared_from"] == "Kai"


def test_built_in_template_shares_the_reference(trio: Trio) -> None:
    kai, mia = trio.kai, trio.mia
    built = next(t for t in kai.templates().values() if t["is_global"])
    before = set(mia.templates())
    link = _link(kai, kind="template", template_id=built["id"])
    seen = mia.call("GET", f"{INVITES}/token/{link['token']}")
    assert seen["subject"]["points"] == [
        "It's built in, so it's already in your Templates"
    ]
    out = mia.call("POST", f"{INVITES}/token/{link['token']}/accept")
    assert out["result"]["template_ids"] == [built["id"]]
    assert set(mia.templates()) == before


def test_routine_copies_each_template_once_and_maps_the_week(
    trio: Trio,
) -> None:
    kai, mia = trio.kai, trio.mia
    push, bench, _ = _push_day(kai)
    pull = kai.template("Pull day", [(bench, 2)])
    built = next(t for t in kai.templates().values() if t["is_global"])
    week = [push, None, pull, push, built["id"], None, None]
    link = _link(kai, kind="routine", week=week)

    seen = mia.call("GET", f"{INVITES}/token/{link['token']}")
    assert seen["subject"]["label"] == "Weekly routine"
    assert seen["subject"]["title"] == "Kai's week"
    days = seen["subject"]["sections"][0]
    assert days["title"] == "The week"
    assert days["lines"][:2] == ["Monday · Push day", "Tuesday · Rest"]
    assert days["lines"][4] == f"Friday · {built['name']}"
    assert seen["subject"]["points"][0] == (
        "Its 2 workouts are added to your Templates as your own"
        " (1 built-in one you already have)"
    )

    out = mia.call("POST", f"{INVITES}/token/{link['token']}/accept")
    got = out["result"]["week"]
    mine = mia.templates()
    assert got == [
        mine["Push day"]["id"],
        None,
        mine["Pull day"]["id"],
        mine["Push day"]["id"],
        built["id"],
        None,
        None,
    ]
    assert len(out["result"]["template_ids"]) == 3
    assert mine["Pull day"]["shared_from"] == "Kai"
    # Push day was copied once, though two days use it.
    assert [n for n in mine if n.startswith("Push day")] == ["Push day"]


def test_routine_link_hands_over_the_latest_week(trio: Trio) -> None:
    kai, mia = trio.kai, trio.mia
    push, bench, _ = _push_day(kai)
    legs = kai.template("Legs", [(bench, 5)])
    link = _link(kai, kind="routine", week=[push, *[None] * 6])
    # Kai changes his week and opens the share sheet again.
    kai.fit("POST", "/shares/package", {"kind": "routine", "week": [legs, *[None] * 6]})
    out = mia.call("POST", f"{INVITES}/token/{link['token']}/accept")
    assert out["result"]["week"][0] == mia.templates()["Legs"]["id"]


def test_day_whose_template_was_deleted_comes_over_as_rest(trio: Trio) -> None:
    kai, mia = trio.kai, trio.mia
    push, bench, _ = _push_day(kai)
    gone = kai.template("Gone", [(bench, 1)])
    _send(kai, [mia.id], kind="routine", week=[push, gone, *[None] * 5])
    kai.fit("DELETE", f"/templates/{gone}")
    sid = mia.fit("GET", "/shares/" + _first_received(mia, kai))["subject"]
    assert sid["sections"][0]["lines"][1] == "Tuesday · Rest"


def _first_received(mia: P, kai: P) -> str:
    from app.core.db import engine

    with Session(engine) as s:
        row = s.exec(
            select(FitnessShare).where(
                FitnessShare.owner_id == kai.id, FitnessShare.recipient_id == mia.id
            )
        ).first()
        assert row is not None
        return str(row.id)


# ---------------------------------------------------------------- fences


def test_fence_stranger_and_sharer_cannot_see_a_share_sent_to_someone(
    trio: Trio, db: Session
) -> None:
    kai, mia, sam = trio.kai, trio.mia, trio.sam
    tid, _, _ = _push_day(kai)
    _send(kai, [mia.id], kind="template", template_id=tid)
    sid = _share_id(db, kai, mia)
    for who in (sam, kai):
        assert _code(who.fit("GET", f"/shares/{sid}", status=404)) == "share_not_found"
        r = who.fit("POST", f"/shares/{sid}/accept", status=404)
        assert _code(r) == "share_not_found"
        who.fit("POST", f"/shares/{sid}/decline", status=404)
    assert "Push day" not in sam.templates()


def test_fence_direct_add_only_to_friends(trio: Trio) -> None:
    kai, mia, sam = trio.kai, trio.mia, trio.sam
    tid, _, _ = _push_day(kai)
    r = _send(kai, [sam.id], 403, kind="template", template_id=tid)
    assert _code(r) == "not_connected"
    r = _send(kai, [kai.id], 422, kind="template", template_id=tid)
    assert _code(r) == "self_member"
    # Following is either way: Mia (followed by Kai) may send to Kai.
    mtid = mia.template("Mia's legs", [(_built_in(mia)[1], 3)])
    assert _send(mia, [kai.id], kind="template", template_id=mtid) == {"sent": 1}


def test_fence_cannot_share_someone_elses_template(trio: Trio) -> None:
    kai, sam = trio.kai, trio.sam
    tid, _, _ = _push_day(kai)
    r = sam.fit(
        "POST", "/shares/package", {"kind": "template", "template_id": tid}, 404
    )
    assert _code(r) == "template_not_found"
    r = sam.fit(
        "POST",
        "/shares/package",
        {"kind": "routine", "week": [tid, *[None] * 6]},
        404,
    )
    assert _code(r) == "template_not_found"
    # Nor make a link to Kai's package.
    pkg = kai.fit("POST", "/shares/package", {"kind": "template", "template_id": tid})
    r = sam.call(
        "POST", INVITES, {"kind": "fitness_template", "object_id": pkg["id"]}, 404
    )
    assert _code(r) == "share_not_found"
    sam.call(
        "GET", f"{INVITES}?kind=fitness_template&object_id={pkg['id']}", status=404
    )


def test_fence_empty_routine_is_refused(trio: Trio) -> None:
    r = trio.kai.fit(
        "POST", "/shares/package", {"kind": "routine", "week": [None] * 7}, 422
    )
    assert _code(r) == "routine_empty"


def test_declined_share_cannot_then_be_accepted(trio: Trio, db: Session) -> None:
    kai, mia = trio.kai, trio.mia
    tid, _, _ = _push_day(kai)
    _send(kai, [mia.id], kind="template", template_id=tid)
    sid = _share_id(db, kai, mia)
    mia.fit("POST", f"/shares/{sid}/decline")
    seen = mia.fit("GET", f"/shares/{sid}")
    assert seen["state"] == "declined" and seen["subject"] is None
    r = mia.fit("POST", f"/shares/{sid}/accept", status=409)
    assert _code(r) == "already_answered"
    assert "Push day" not in mia.templates()


def test_link_used_expired_and_own(trio: Trio, db: Session) -> None:
    kai, mia, sam = trio.kai, trio.mia, trio.sam
    tid, _, _ = _push_day(kai)
    link = _link(kai, kind="template", template_id=tid)
    # Own link.
    assert kai.call("GET", f"{INVITES}/token/{link['token']}")["state"] == "own"
    r = kai.call("POST", f"{INVITES}/token/{link['token']}/accept", status=409)
    assert _code(r) == "own_invite"
    # Sam needs no connection: the link is enough. Then it is used up.
    sam.call("POST", f"{INVITES}/token/{link['token']}/accept")
    assert "Push day" in sam.templates()
    seen = mia.call("GET", f"{INVITES}/token/{link['token']}")
    assert seen["state"] == "used" and seen["subject"] is None
    r = mia.call("POST", f"{INVITES}/token/{link['token']}/accept", status=410)
    assert _code(r) == "invite_used"
    # Expired.
    old = _link(kai, kind="template", template_id=tid)
    row = db.get(Invite, uuid.UUID(old["id"]))
    assert row is not None
    row.created_at -= timedelta(days=8)
    row.expires_at -= timedelta(days=8)
    db.add(row)
    db.commit()
    r = mia.call("POST", f"{INVITES}/token/{old['token']}/accept", status=410)
    assert _code(r) == "invite_expired"
    assert "Push day" not in mia.templates()


def test_template_deleted_after_sending_is_gone(trio: Trio, db: Session) -> None:
    kai, mia = trio.kai, trio.mia
    tid, _, _ = _push_day(kai)
    _send(kai, [mia.id], kind="template", template_id=tid)
    sid = _share_id(db, kai, mia)
    kai.fit("DELETE", f"/templates/{tid}")
    assert _code(mia.fit("GET", f"/shares/{sid}", status=404)) == "share_not_found"
    mia.fit("POST", f"/shares/{sid}/accept", status=404)
    assert not db.exec(
        select(WorkoutTemplate).where(
            WorkoutTemplate.owner_id == mia.id, WorkoutTemplate.name == "Push day"
        )
    ).first()
