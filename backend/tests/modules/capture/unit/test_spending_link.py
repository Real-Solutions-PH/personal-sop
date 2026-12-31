from datetime import date
from unittest.mock import Mock, patch

from app.modules.capture import qa
from app.modules.finance.calc import Rec, State
from app.shared.context import Ctx
from app.shared.currency import PHP


def test_spending_answer_opens_the_same_week_across_months() -> None:
    today = date(2027, 1, 1)
    ctx = Mock(spec=Ctx, today=today, currency=PHP)
    state = State(
        today=today,
        records=[
            Rec("before", "expense", 8000, "cash", date(2026, 12, 27)),
            Rec("monday", "expense", 1200, "cash", date(2026, 12, 28)),
            Rec("today", "expense", 300, "cash", today),
        ],
    )
    with patch.object(qa.ports, "finance_state", return_value=state):
        answer = qa.spend_answer(ctx, "how much did i spend this week?")
    assert answer["money"] == 1500
    assert answer["links"][0]["href"] == (
        "/finance/reports/category?from=2026-12-28&to=2027-01-01"
    )
