"""Beta feedback routes: any signed-in person sends reports and answers the
day-7 survey; platform admins (superusers) read and triage them."""

import uuid
from typing import Any

from fastapi import APIRouter, Depends, Response

from app.modules.feedback import services
from app.modules.feedback.schema import (
    FeedbackIn,
    FeedbackKind,
    FeedbackPage,
    FeedbackSent,
    FeedbackStatus,
    FeedbackStatusIn,
    SurveyAnswerIn,
    SurveyResults,
    SurveyState,
)
from app.modules.iam.deps import get_current_active_superuser
from app.shared.context import CtxDep
from app.shared.pagination import PaginationDep
from app.shared.rate_limit import rate_limited

router = APIRouter(prefix="/feedback", tags=["feedback"])

WRITE = [rate_limited("feedback")]
ADMIN = [Depends(get_current_active_superuser)]


@router.post("/", response_model=FeedbackSent, status_code=201, dependencies=WRITE)
def send_feedback(ctx: CtxDep, data: FeedbackIn, response: Response) -> Any:
    """Send a bug, idea or other note. Retrying with the same ``id`` returns
    the stored report (200) instead of a second copy."""
    row, created = services.send(ctx, data)
    if not created:
        response.status_code = 200
    return row


@router.get("/", response_model=FeedbackPage, dependencies=ADMIN)
def list_feedback(
    ctx: CtxDep,
    page: PaginationDep,
    status: FeedbackStatus | None = None,
    kind: FeedbackKind | None = None,
) -> Any:
    """Every tester's reports, newest first (platform admins)."""
    return services.admin_list(
        ctx.session, status=status, kind=kind, skip=page.skip, limit=page.limit
    )


@router.patch("/{feedback_id}", response_model=FeedbackSent, dependencies=ADMIN)
def set_feedback_status(
    ctx: CtxDep, feedback_id: uuid.UUID, data: FeedbackStatusIn
) -> Any:
    """Triage: ``new`` → ``ticketed`` or ``wont_do`` (platform admins)."""
    return services.admin_set_status(ctx.session, feedback_id, data.status)


@router.get("/survey", response_model=SurveyState)
def get_survey(ctx: CtxDep) -> Any:
    """Whether the day-7 card shows on this app open."""
    return SurveyState(show=services.survey_due(ctx))


@router.post("/survey/answer", status_code=204, dependencies=WRITE)
def answer_survey(ctx: CtxDep, data: SurveyAnswerIn) -> None:
    services.answer(ctx, data.answer, data.alternative)


@router.post("/survey/dismiss", status_code=204, dependencies=WRITE)
def dismiss_survey(ctx: CtxDep) -> None:
    services.dismiss(ctx)


@router.get("/survey/results", response_model=SurveyResults, dependencies=ADMIN)
def survey_results(ctx: CtxDep) -> Any:
    """Sean Ellis answers by option (platform admins)."""
    return services.results(ctx.session)
