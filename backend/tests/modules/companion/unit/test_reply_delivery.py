"""Worker delivery needs neither an open client nor a timer."""

import uuid
from datetime import datetime, timezone
from unittest.mock import MagicMock

import pytest
from fastapi import HTTPException

from app.modules.ai_providers import public
from app.modules.capture.schema import AISettingsUpdate
from app.modules.companion import notify
from app.modules.companion.schema import AskOut, MessagePublic
from app.shared.context import Ctx
from app.shared.push import PushTicket


def _answer(text: str | None = None) -> AskOut:
    msg = MessagePublic(
        id=uuid.uuid4(),
        thread_id=uuid.uuid4(),
        role="sol",
        text=text,
        blocks=[{"t": "chart"}],
        version=1,
        created_at=datetime.now(timezone.utc),
    )
    return AskOut(kind="reply", engine="ai", messages=[msg])


def _ctx(permission: str = "granted") -> MagicMock:
    ctx = MagicMock(spec=Ctx)
    ctx.now = datetime.now(timezone.utc)
    ctx.user_id = uuid.uuid4()
    ctx.tenant_id = uuid.uuid4()
    ctx.session = MagicMock()
    ctx.session.exec.return_value.first.side_effect = [permission, "Fern"]
    ctx.session.exec.return_value.all.return_value = ["phone", "tablet", "phone"]
    return ctx


@pytest.mark.parametrize("text", ["**All done**", None])
def test_worker_sends_one_per_device_even_for_a_chart(
    monkeypatch: pytest.MonkeyPatch, text: str | None
) -> None:
    ctx = _ctx()
    out = _answer(text)
    send = MagicMock(
        return_value=[PushTicket(token=t, ok=True) for t in ["phone", "tablet"]]
    )
    monkeypatch.setattr(notify, "send_push", send)
    assert notify.reply_pushed(ctx, out, asked_at=ctx.now)
    send.assert_called_once()
    messages = send.call_args.args[0]
    assert [m.token for m in messages] == ["phone", "tablet"]
    assert messages[0].body == ("All done" if text else "Your reply is ready.")
    assert messages[0].data["href"] == f"/capture?thread={out.messages[0].thread_id}"


def test_push_denied_or_rejected(monkeypatch: pytest.MonkeyPatch) -> None:
    send = MagicMock(
        return_value=[PushTicket(token="phone", ok=False, error="DeviceNotRegistered")]
    )
    monkeypatch.setattr(notify, "send_push", send)
    ctx = _ctx("denied")
    assert not notify.reply_pushed(ctx, _answer(), asked_at=ctx.now)
    send.assert_not_called()
    ctx = _ctx()
    assert not notify.reply_pushed(ctx, _answer(), asked_at=ctx.now)
    send.assert_called_once()


def test_legacy_capture_settings_never_restore_spend_limits() -> None:
    data = AISettingsUpdate.model_validate({"spend_cap_minor": 0, "ai_enabled": True})
    assert data.model_dump(exclude_unset=True) == {"ai_enabled": True}
    ctx = _ctx()
    ctx.session.exec.return_value.first.side_effect = [True, False]
    public.check_budget(ctx)
    ctx.session.exec.assert_called_once()
    with pytest.raises(HTTPException) as err:
        public.check_budget(ctx)
    assert err.value.status_code == 403
