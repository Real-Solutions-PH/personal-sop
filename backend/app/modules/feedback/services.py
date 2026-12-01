"""Beta feedback: reports from the "Send feedback" sheet and the day-7
product-market-fit survey. See ``models`` for what each row holds."""

import uuid
from datetime import timedelta

from sqlalchemy import ColumnElement, func
from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, col, select

from app.modules.feedback.models import MAX_DISMISSALS, Feedback, PmfSurvey
from app.modules.feedback.schema import (
    FeedbackAdmin,
    FeedbackIn,
    FeedbackKind,
    FeedbackPage,
    FeedbackStatus,
    PmfAnswer,
    SurveyResults,
)
from app.modules.iam.users.models import User
from app.modules.media import public as media
from app.shared import owned_repo
from app.shared.context import Ctx
from app.shared.domain import domain_error, not_found
from app.shared.ids import derived_id

# The survey asks once the person has had a week with the app.
SURVEY_AFTER = timedelta(days=7)

# ------------------------------------------------------------------ reports


def send(ctx: Ctx, data: FeedbackIn) -> tuple[Feedback, bool]:
    """Store one report; ``(row, created)``. The id is the phone's, so a
    retry of a send that did land returns the stored row instead of a
    second copy. An id already used by someone else is refused."""
    existing = owned_repo.get(ctx, Feedback, data.id)
    if existing is not None:
        return existing, False
    if data.screenshot_id is not None:
        media.require_ready(ctx, data.screenshot_id)
    try:
        row, created = owned_repo.insert_once(
            ctx, Feedback, data.model_dump(exclude={"id"}), row_id=data.id
        )
    except IntegrityError:
        # The id is someone else's (row-level security hides their row).
        raise domain_error(409, "feedback_id_taken", "Try sending that again") from None
    ctx.commit()
    return row, created


def admin_list(
    session: Session,
    *,
    status: FeedbackStatus | None,
    kind: FeedbackKind | None,
    skip: int,
    limit: int,
) -> FeedbackPage:
    """Every tester's reports, newest first. Platform admins only: the
    session is the owner engine's, which row-level security does not clamp."""
    where: list[ColumnElement[bool]] = [col(Feedback.deleted_at).is_(None)]
    if status is not None:
        where.append(col(Feedback.status) == status)
    if kind is not None:
        where.append(col(Feedback.kind) == kind)
    count = int(
        session.exec(select(func.count()).select_from(Feedback).where(*where)).one()
    )
    rows = session.exec(
        select(Feedback, User.email)
        .join(User, col(User.id) == col(Feedback.owner_id))
        .where(*where)
        .order_by(col(Feedback.created_at).desc(), col(Feedback.id))
        .offset(skip)
        .limit(limit)
    ).all()
    urls = media.admin_download_urls(
        session, (f.screenshot_id for f, _ in rows if f.screenshot_id)
    )
    return FeedbackPage(
        count=count,
        data=[
            FeedbackAdmin(
                id=f.id,
                kind=f.kind,  # type: ignore[arg-type]
                status=f.status,  # type: ignore[arg-type]
                text=f.text,
                created_at=f.created_at,
                user_id=f.owner_id,
                user_email=str(email),
                app_version=f.app_version,
                build_number=f.build_number,
                platform=f.platform,  # type: ignore[arg-type]
                os_version=f.os_version,
                route=f.route,
                screenshot_url=urls.get(f.screenshot_id) if f.screenshot_id else None,
            )
            for f, email in rows
        ],
    )


def admin_set_status(
    session: Session, feedback_id: uuid.UUID, status: FeedbackStatus
) -> Feedback:
    row = session.get(Feedback, feedback_id)
    if row is None or row.deleted_at is not None:
        raise not_found("feedback")
    row.status = status
    session.add(row)
    session.commit()
    session.refresh(row)
    return row


# ------------------------------------------------------------------ survey


def _survey_id(ctx: Ctx) -> uuid.UUID:
    return derived_id("pmf_survey", ctx.user_id, "day7")


def _survey(ctx: Ctx) -> PmfSurvey | None:
    return owned_repo.get(ctx, PmfSurvey, _survey_id(ctx))


def _survey_row(ctx: Ctx) -> PmfSurvey:
    found = _survey(ctx)
    if found is not None:
        return found
    row, _ = owned_repo.insert_once(ctx, PmfSurvey, {}, row_id=_survey_id(ctx))
    return row


def survey_due(ctx: Ctx) -> bool:
    """Show the card on this open? Only a week or more after sign-up, never
    once answered or put away ``MAX_DISMISSALS`` times, and not again on the
    business day it was last put away. An account older than the
    ``created_at`` column has no date and has had its week."""
    joined = ctx.user.created_at
    if joined is not None and ctx.now - joined < SURVEY_AFTER:
        return False
    row = _survey(ctx)
    if row is None:
        return True
    if row.answer is not None or row.dismissals >= MAX_DISMISSALS:
        return False
    return (
        row.last_dismissed_at is None
        or ctx.clock.day_of(row.last_dismissed_at) < ctx.today
    )


def answer(ctx: Ctx, choice: PmfAnswer, alternative: str | None) -> None:
    """Keep the answer. A second answer (a retried send) replaces the first."""
    row = _survey_row(ctx)
    row.answer = choice
    text = (alternative or "").strip()
    row.alternative = text or None
    row.answered_at = ctx.now
    ctx.session.add(row)
    ctx.commit()


def dismiss(ctx: Ctx) -> None:
    """The card was put away unanswered. Counts once per business day, so a
    retried request does not use up the second chance."""
    row = _survey_row(ctx)
    if row.answer is not None:
        return
    if (
        row.last_dismissed_at is not None
        and ctx.clock.day_of(row.last_dismissed_at) == ctx.today
    ):
        return
    row.dismissals += 1
    row.last_dismissed_at = ctx.now
    ctx.session.add(row)
    ctx.commit()


def results(session: Session) -> SurveyResults:
    """Answers by option across every tester (platform admins only)."""
    rows = session.exec(
        select(PmfSurvey.answer, func.count())
        .where(col(PmfSurvey.deleted_at).is_(None))
        .group_by(col(PmfSurvey.answer))
    ).all()
    by = {a: int(n) for a, n in rows}
    very, somewhat, nope = by.get("very", 0), by.get("somewhat", 0), by.get("not", 0)
    total = very + somewhat + nope
    return SurveyResults(
        very=very,
        somewhat=somewhat,
        not_disappointed=nope,
        total=total,
        very_share=round(very / total, 4) if total else 0.0,
        dismissed_only=by.get(None, 0),
    )
