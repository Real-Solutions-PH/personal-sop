"""Fees charged on top of an expense (a transfer fee, a service charge): each
is its own expense in the Fees category, on the expense's account, linked
back by ``fee_of``. Written over REST and over sync (the phone's path)."""

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from fastapi.testclient import TestClient
from sqlmodel import Session

from tests.modules.finance.api.helpers import Fin, op
from tests.utils.mobile import signed_in


def _fin(client: TestClient, db: Session) -> Fin:
    _, headers = signed_in(db)
    return Fin(client, headers)


def _code(r: Any) -> str:
    detail = r.get("detail", r)
    return str(detail.get("code") if isinstance(detail, dict) else r.get("code"))


def _fee(f: Fin, parent: dict[str, Any], amount: int, **extra: Any) -> Any:
    status = extra.pop("status", 200)
    body = {
        "type": "expense",
        "amount_minor": amount,
        "account_id": parent["account_id"],
        "category_id": f.cats()["fees"],
        "fee_of": parent["id"],
        **extra,
    }
    r = f.post("/records", body, status)
    return r["data"][0] if status == 200 else r


def test_fees_move_the_balance_count_as_fees_and_go_with_the_expense(
    client: TestClient, db: Session
) -> None:
    f = _fin(client, db)
    cats = f.cats()
    gcash = f.account("GCash", opening=500_000)
    food = f.expense(gcash, 100_000, cats["dining"], payee="Jollibee")
    delivery = _fee(f, food, 4_900, payee="Delivery fee")
    service = _fee(f, food, 1_550, payee="Service charge")
    assert (delivery["fee_of"], delivery["category_id"]) == (food["id"], cats["fees"])
    assert f.balances()[gcash] == 500_000 - 100_000 - 4_900 - 1_550
    # The fees are not the dining spend: the next expense still suggests
    # Dining, not Fees.
    assert f.get("/settings")["last_category_id"] == cats["dining"]
    # Deleting the expense takes its fees; restoring brings them back.
    gone = f.post("/records/delete", {"ids": [food["id"]]})["ids"]
    assert set(gone) == {food["id"], delivery["id"], service["id"]}
    assert f.balances()[gcash] == 500_000
    back = f.post("/records/restore", {"ids": [food["id"]]})["ids"]
    assert set(back) == {food["id"], delivery["id"], service["id"]}
    assert f.balances()[gcash] == 500_000 - 106_450


def test_a_fee_follows_its_expense_and_cannot_be_moved_off_it(
    client: TestClient, db: Session
) -> None:
    f = _fin(client, db)
    cats = f.cats()
    gcash = f.account("GCash", opening=500_000)
    maya = f.account("Maya", opening=500_000)
    food = f.expense(gcash, 30_000, cats["dining"])
    fee = _fee(f, food, 2_000)
    later = (datetime.now(UTC) - timedelta(days=2)).isoformat()
    f.patch(f"/records/{food['id']}", {"account_id": maya, "at": later})
    moved = {r["id"]: r for r in f.get("/records", limit=50)["data"]}[fee["id"]]
    assert moved["account_id"] == maya
    assert datetime.fromisoformat(moved["at"]) == datetime.fromisoformat(later)
    bal = f.balances()
    assert (bal[gcash], bal[maya]) == (500_000, 500_000 - 32_000)
    # What it was charged on, and its account, stay with the expense.
    r = f.patch(f"/records/{fee['id']}", {"fee_of": str(uuid.uuid4())}, status=422)
    assert _code(r) == "fee_of_locked"
    r = f.patch(f"/records/{fee['id']}", {"account_id": gcash}, status=422)
    assert _code(r) == "fee_account"
    r = f.patch(f"/records/{fee['id']}", {"type": "income"}, status=422)
    assert _code(r) == "fee_not_expense"
    # Its amount and label are its own.
    assert (
        f.patch(f"/records/{fee['id']}", {"amount_minor": 2_500})["amount_minor"]
        == 2_500
    )


def test_fee_refusals(client: TestClient, db: Session) -> None:
    f = _fin(client, db)
    cats = f.cats()
    gcash = f.account("GCash", opening=500_000)
    maya = f.account("Maya", opening=500_000)
    food = f.expense(gcash, 30_000, cats["dining"])
    fee = _fee(f, food, 2_000)
    # Each seeds every other fence to pass.
    assert _code(_fee(f, fee, 100, status=422)) == "fee_parent"
    assert _code(_fee(f, food, 100, account_id=maya, status=422)) == "fee_account"
    r = _fee(f, food, 100, type="income", category_id=cats["salary"], status=422)
    assert _code(r) == "fee_not_expense"
    r = _fee(f, {**food, "id": str(uuid.uuid4())}, 100, status=404)
    assert _code(r) == "record_not_found"


def test_another_persons_record_cannot_carry_my_fee(
    client: TestClient, db: Session
) -> None:
    mine = _fin(client, db)
    theirs = _fin(client, db)
    gcash = mine.account("GCash", opening=500_000)
    their_food = theirs.expense(
        theirs.account("Cash", opening=10_000), 5_000, theirs.cats()["dining"]
    )
    r = _fee(mine, {**their_food, "account_id": gcash}, 100, status=404)
    assert _code(r) == "record_not_found"


def test_fees_over_sync_name_their_expense(client: TestClient, db: Session) -> None:
    f = _fin(client, db)
    cats = f.cats()
    gcash = f.account("GCash", opening=500_000)
    rid, fid = uuid.uuid4(), uuid.uuid4()
    res = f.push(
        op(
            "upsert",
            "fin_record",
            rid,
            type="expense",
            amount_minor=80_000,
            account_id=gcash,
            category_id=cats["dining"],
        ),
        op(
            "upsert",
            "fin_record",
            fid,
            type="expense",
            amount_minor=1_500,
            account_id=gcash,
            category_id=cats["fees"],
            payee="Card fee",
            fee_of=str(rid),
        ),
    )
    assert [r["status"] for r in res] == ["applied", "applied"], res
    pulled = {
        c["id"]: c["row"] for c in f.pull()["changes"] if c["entity"] == "fin_record"
    }
    assert pulled[str(fid)]["fee_of"] == str(rid)
    assert f.balances()[gcash] == 500_000 - 81_500
    # An edit that sends the same link back is fine; a new one is refused.
    same = f.push(op("upsert", "fin_record", fid, fee_of=str(rid), amount_minor=2_000))
    assert same[0]["status"] == "applied", same
    moved = f.push(op("upsert", "fin_record", fid, fee_of=str(uuid.uuid4())))
    assert (moved[0]["status"], moved[0].get("code")) == ("rejected", "fee_of_locked")
