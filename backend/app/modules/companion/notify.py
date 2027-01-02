"""Send the stored reply from the worker, independently of the SSE reader.

A live stream can be stale or belong to a different device. Each foreground
client suppresses its own banner for the visible chat. Permission and quiet
hours still apply here, with a short exception for fresh asks in quiet hours.
"""

import logging
import re
import uuid
from datetime import datetime, timedelta

from sqlmodel import col, select

from app.modules.companion.defaults import COMPANION_NAME
from app.modules.companion.models import Companion
from app.modules.companion.schema import AskOut
from app.modules.profile.models import PushDevice, UserProfile
from app.shared.context import Ctx
from app.shared.push import PushMessage, send_push

log = logging.getLogger(__name__)

KIND = "companion.reply"
# A reply to a message sent this recently is pushed even in quiet hours.
FRESH_ASK = timedelta(minutes=10)
PREVIEW_CHARS = 120
# Markdown marks the chat renders and a banner would show as-is.
_MARKS = re.compile(r"[*_`#>~]+|\[([^\]]*)\]\([^)]*\)")


def preview(text: str, limit: int = PREVIEW_CHARS) -> str:
    """The reply as one plain line, cut at a word with an ellipsis."""
    plain = " ".join(_MARKS.sub(lambda m: m.group(1) or "", text).split())
    if len(plain) <= limit:
        return plain
    cut = plain[: limit - 1].rsplit(" ", 1)[0].rstrip(" ,;:.-")
    return f"{cut}…"


def _held_back(ctx: Ctx, asked_at: datetime | None) -> bool:
    """Whether the person's settings hold this push back."""
    from app.modules.tasks.jobs import in_quiet_hours
    from app.modules.tasks.repo import settings_or_default

    permission = ctx.session.exec(
        select(UserProfile.push_permission).where(UserProfile.owner_id == ctx.user_id)
    ).first()
    if permission == "denied":
        return True
    if asked_at is not None and ctx.now - asked_at <= FRESH_ASK:
        return False
    quiet = settings_or_default(ctx)
    local = ctx.now.astimezone(ctx.clock.zone)
    return in_quiet_hours(f"{local:%H:%M}", quiet.quiet_start, quiet.quiet_end)


def reply_pushed(ctx: Ctx, out: AskOut, *, asked_at: datetime | None = None) -> bool:
    """A push failure must never fail the committed turn."""
    reply = next(
        (m for m in out.messages if m.role == "sol" and (m.text or m.blocks)), None
    )
    if reply is None or reply.thread_id is None:
        return False
    try:
        return _push(
            ctx, reply.text or "Your reply is ready.", reply.thread_id, asked_at
        )
    except Exception as exc:  # noqa: BLE001 - a push never fails the reply
        log.warning("companion reply push failed: %s", type(exc).__name__)
        return False


def _push(ctx: Ctx, text: str, thread_id: uuid.UUID, asked_at: datetime | None) -> bool:
    if _held_back(ctx, asked_at):
        return False
    tokens = ctx.session.exec(
        select(PushDevice.token).where(
            PushDevice.owner_id == ctx.user_id,
            PushDevice.tenant_id == ctx.tenant_id,
            col(PushDevice.deleted_at).is_(None),
            col(PushDevice.disabled_at).is_(None),
        )
    ).all()
    if not tokens:
        return False
    name = (
        ctx.session.exec(
            select(Companion.name).where(Companion.owner_id == ctx.user_id)
        ).first()
        or COMPANION_NAME
    )
    thread = str(thread_id)
    messages = [
        PushMessage(
            token=t,
            title=f"{name} replied",
            body=preview(text),
            data={
                "href": f"/capture?thread={thread}",
                "thread_id": thread,
                "kind": KIND,
            },
            thread=f"companion:{thread}",
            fern=name,
        )
        for t in dict.fromkeys(tokens)
    ]
    tickets = send_push(messages)
    accepted = sum(ticket.ok for ticket in tickets)
    if accepted < len(messages):
        log.warning(
            "Fern reply push accepted %d/%d, errors=%s",
            accepted,
            len(messages),
            sorted({ticket.error or "unknown" for ticket in tickets if not ticket.ok}),
        )
    return accepted > 0
