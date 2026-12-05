"""``GET /events/stream``: the per-user server-sent event stream.

Frames: ``id: <redis stream id>``, ``event: <type>``, ``data: <json>``. A
comment heartbeat every ``EVENTS_HEARTBEAT_SECONDS`` keeps proxies from
closing an idle stream. Resume with the standard ``Last-Event-ID`` header.

A closed connection is noticed within ``DISCONNECT_POLL_SECONDS``, not at
the next heartbeat: presence (who gets a push instead of a live event) is
read from open streams, and a person who closed the app was still counted
as in it until the heartbeat came round, up to 25 seconds later.
"""

import uuid
from collections.abc import AsyncIterator

import redis.asyncio as aioredis
from fastapi import APIRouter, Header, Request
from fastapi.responses import StreamingResponse
from sqlmodel import Session

from app.core.config import settings
from app.core.db import engine
from app.modules.iam.deps import TokenDep, get_current_user, require_permission
from app.modules.realtime import presence
from app.shared.events import stream_key

router = APIRouter(prefix="/events", tags=["events"])

# How often an idle stream looks whether its connection is still there.
DISCONNECT_POLL_SECONDS = 5


def sse_frame(event_id: str, type_: str, data: str) -> str:
    lines = [f"id: {event_id}", f"event: {type_}"]
    lines += [f"data: {line}" for line in data.split("\n")]
    return "\n".join(lines) + "\n\n"


async def _tail(
    request: Request, user_id: uuid.UUID, last_id: str
) -> AsyncIterator[str]:
    key = stream_key(user_id)
    conn_id = uuid.uuid4().hex
    client = aioredis.Redis.from_url(settings.REDIS_URL, decode_responses=True)
    try:
        await presence.touch(client, user_id, conn_id)
        yield "retry: 3000\n\n"
        cursor = last_id
        if cursor == "$":
            # Pin "now" to a concrete id once: re-sending "$" on every XREAD
            # would drop events published between two calls.
            newest = await client.xrevrange(key, count=1)
            cursor = newest[0][0] if newest else "0-0"
        heartbeat_ms = settings.EVENTS_HEARTBEAT_SECONDS * 1000
        block_ms = min(heartbeat_ms, DISCONNECT_POLL_SECONDS * 1000)
        quiet_ms = 0
        while not await request.is_disconnected():
            await presence.touch(client, user_id, conn_id)
            got = await client.xread({key: cursor}, block=block_ms, count=100)
            if not got:
                quiet_ms += block_ms
                if quiet_ms >= heartbeat_ms:
                    quiet_ms = 0
                    yield ": ping\n\n"
                continue
            quiet_ms = 0
            for _key, entries in got:
                for entry_id, fields in entries:
                    cursor = entry_id
                    yield sse_frame(
                        entry_id,
                        fields.get("type", "message"),
                        fields.get("data", "{}"),
                    )
    finally:
        await presence.leave(client, user_id, conn_id)
        await client.aclose()


_can_read = require_permission("events:read")


def _authorize(request: Request, token: str) -> uuid.UUID:
    """Authenticate and check ``events:read`` on a session closed before the
    stream starts. A ``SessionDep`` would stay checked out (idle in
    transaction) for the life of the stream, so every open app pinned one
    pooled connection until the pool ran dry for every other route."""
    with Session(engine) as session:
        user = get_current_user(request, session, token)
        return _can_read(user, session).id


@router.get("/stream", response_class=StreamingResponse)
def stream(
    request: Request,
    token: TokenDep,
    last_event_id: str | None = Header(default=None, alias="Last-Event-ID"),
) -> StreamingResponse:
    user_id = _authorize(request, token)
    # "$" = only new events; a known id resumes after it (within the window).
    start = last_event_id if last_event_id else "$"
    return StreamingResponse(
        _tail(request, user_id, start),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
