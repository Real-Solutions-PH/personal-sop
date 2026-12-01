"""Waitlist and interview REST routes.

The two ``POST``s are public: the marketing site calls them before any
account exists. They are limited per client address. The admin routes are
superuser-only.
"""

from typing import Annotated

from fastapi import APIRouter, BackgroundTasks, Depends, Query, Request

from app.modules.iam.deps import get_current_active_superuser
from app.modules.social.share import public_origin
from app.modules.waitlist import services
from app.modules.waitlist.schema import (
    ApproveIn,
    ApproveOut,
    InterviewIn,
    InterviewReceived,
    Platform,
    Src,
    Status,
    WaitlistAccepted,
    WaitlistJoin,
    WaitlistPage,
)
from app.shared.deps import SessionDep
from app.shared.rate_limit import rate_limited_by_client

router = APIRouter(prefix="/waitlist", tags=["waitlist"])

# Each public call costs five of the client address's per-minute budget.
PUBLIC_COST = 5


@router.post(
    "/",
    response_model=WaitlistAccepted,
    status_code=202,
    dependencies=[rate_limited_by_client("waitlist", cost=PUBLIC_COST)],
)
def join_waitlist(
    session: SessionDep,
    body: WaitlistJoin,
    request: Request,
    background: BackgroundTasks,
) -> WaitlistAccepted:
    answer, token = services.join(session, body)
    if token is not None:
        background.add_task(
            services.send_confirm_email,
            email=body.email,
            token=token,
            origin=public_origin(request),
        )
    return answer


@router.post(
    "/interviews",
    response_model=InterviewReceived,
    status_code=201,
    dependencies=[rate_limited_by_client("interview", cost=PUBLIC_COST)],
)
def submit_interview(session: SessionDep, body: InterviewIn) -> InterviewReceived:
    services.record_interview(session, body)
    return InterviewReceived()


ADMIN = [Depends(get_current_active_superuser)]


@router.get("/entries", response_model=WaitlistPage, dependencies=ADMIN)
def list_waitlist(
    session: SessionDep,
    status: Status | None = None,
    platform: Platform | None = None,
    src: Annotated[Src | None, Query()] = None,
    limit: Annotated[int, Query(ge=1, le=500)] = 100,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> WaitlistPage:
    return services.list_entries(
        session, status=status, platform=platform, src=src, limit=limit, offset=offset
    )


@router.post("/approve", response_model=ApproveOut, dependencies=ADMIN)
def approve_waitlist(
    session: SessionDep, body: ApproveIn, request: Request
) -> ApproveOut:
    return services.approve(session, body.ids, origin=public_origin(request))
