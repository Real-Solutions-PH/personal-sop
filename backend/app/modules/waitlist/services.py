"""Waitlist sign-up, double opt-in, approval and invite.

The public sign-up never says whether an address was already on the list:
the response is the same, and the confirm email goes out after the
response (a background task), so its time doesn't tell either.

Every email goes through ``_send`` (the one seam tests substitute). With
email off (``settings.emails_enabled`` false) nothing is sent and every
report says so; approval still records ``approved``. The confirm email
also needs ``BETA_CONFIRM_EMAIL`` (off while SES is in its sandbox).
"""

import hashlib
import re
import secrets
import uuid
from datetime import timedelta
from typing import Any

import httpx
from fastapi import HTTPException
from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, col, func, select

from app.core import supabase_auth
from app.core.config import settings
from app.core.db import engine
from app.logger import app_logger
from app.modules.waitlist.models import InterviewSubmission, WaitlistEntry
from app.modules.waitlist.schema import (
    ApproveOut,
    ApproveResult,
    InterviewIn,
    WaitlistAccepted,
    WaitlistEntryOut,
    WaitlistJoin,
    WaitlistPage,
)
from app.shared.owned import utcnow
from app.shared.utils.email import render_email_template, send_email

# A second confirm email for the same address waits this long, so the form
# cannot be used to flood someone's inbox.
CONFIRM_RESEND_AFTER = timedelta(minutes=10)
# A confirm link stops working after this.
CONFIRM_TTL = timedelta(days=14)
# Who can sign in while the allowlist is on.
ADMITTED = ("approved", "invited", "joined")

CONFIRM_PATH = "/beta/confirm"
WELCOME_PATH = "/beta/welcome"


def new_token() -> str:
    return secrets.token_urlsafe(24)


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _send(*, to: str, subject: str, html: str) -> None:
    """Send one email. Raises when it did not go (``EmailSendError`` or a
    connection error). The one seam tests substitute."""
    send_email(email_to=to, subject=subject, html_content=html)


def _invite_token(email: str) -> str | None:
    """GoTrue's hashed invite token for ``email`` (None: already has an
    account). Raises ``httpx.HTTPError``. The seam tests substitute to
    simulate an auth-server failure."""
    return supabase_auth.admin_invite_token(email)


def _footer() -> dict[str, Any]:
    return {
        "company": "Real Solutions PH",
        "postal_address": settings.EMAILS_POSTAL_ADDRESS,
    }


def _by_email(session: Session, email: str) -> WaitlistEntry | None:
    return session.exec(
        select(WaitlistEntry).where(WaitlistEntry.email == email.strip().lower())
    ).first()


# --- sign-up ---------------------------------------------------------------


def confirm_emails_on() -> bool:
    """Whether sign-ups get the confirm email: email configured AND switched
    on for the waitlist (``BETA_CONFIRM_EMAIL``)."""
    return settings.emails_enabled and settings.BETA_CONFIRM_EMAIL


def join(session: Session, body: WaitlistJoin) -> tuple[WaitlistAccepted, str | None]:
    """Add ``body.email`` to the list, or leave an existing entry as it is.

    Returns the public answer and, when a confirm email should go out, the
    fresh confirm token (the caller sends it after responding). An existing
    entry's fields are not changed: an anonymous caller must not be able to
    rewrite someone else's platform or consent.
    """
    now = utcnow()
    entry = _by_email(session, body.email)
    send = False
    if entry is None:
        entry = WaitlistEntry(
            email=body.email,
            platform=body.platform,
            src=body.src,
            browser_version=body.browser_version,
            marketing_consent=body.marketing_consent,
            marketing_consent_at=now if body.marketing_consent else None,
        )
        session.add(entry)
        try:
            session.flush()
            send = True
        except IntegrityError:
            # The same address in a concurrent request: theirs won.
            session.rollback()
            entry = _by_email(session, body.email)
    elif entry.status == "waiting" and (
        entry.confirm_sent_at is None
        or now - entry.confirm_sent_at > CONFIRM_RESEND_AFTER
    ):
        send = True

    token: str | None = None
    if send and entry is not None and confirm_emails_on():
        token = new_token()
        entry.confirm_token_hash = token_hash(token)
        entry.confirm_sent_at = now
    session.commit()
    answer = WaitlistAccepted(confirmation="email" if confirm_emails_on() else "off")
    return answer, token


def send_confirm_email(*, email: str, token: str, origin: str) -> None:
    """Background task after a sign-up: send E1. On failure, clear the
    send time so the next submit of the form tries again."""
    url = f"{origin}{CONFIRM_PATH}?t={token}"
    html = render_email_template(
        template_name="beta_confirm.html",
        context={"confirm_url": url, **_footer()},
    )
    try:
        _send(to=email, subject="Confirm your spot on the Unfurl beta list", html=html)
    except Exception:  # noqa: BLE001 - any failure means it did not go
        app_logger.warning("waitlist confirm email failed")
        # Detached from the request: its own session.
        with Session(engine) as s:
            entry = _by_email(s, email)
            if entry is not None and entry.confirm_token_hash == token_hash(token):
                entry.confirm_sent_at = None
                s.commit()


def confirm(session: Session, token: str) -> bool:
    """Mark the entry the confirm link belongs to as confirmed. False for an
    unknown, used or expired link. The link is single-use."""
    entry = session.exec(
        select(WaitlistEntry).where(
            WaitlistEntry.confirm_token_hash == token_hash(token)
        )
    ).first()
    if entry is None or entry.confirm_sent_at is None:
        return False
    now = utcnow()
    if now - entry.confirm_sent_at > CONFIRM_TTL:
        return False
    entry.confirm_token_hash = None
    entry.confirmed_at = entry.confirmed_at or now
    if entry.status == "waiting":
        entry.status = "confirmed"
    session.commit()
    return True


# --- interview -------------------------------------------------------------


_ADDRESS = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")


def _address(value: str | None) -> str | None:
    if value and _ADDRESS.fullmatch(value):
        return value.lower()
    return None


def record_interview(session: Session, body: InterviewIn) -> None:
    close = body.close.model_dump(by_alias=True, exclude_none=True)
    session.add(
        InterviewSubmission(
            kit=body.kit,
            persona=body.persona,
            tag=body.tag,
            relation=body.relation,
            screener=dict(body.screener),
            answers=dict(body.answers),
            close=close,
            email=_address(body.close.email),
            submitted_at=body.submitted_at,
        )
    )
    session.commit()


# --- admin -----------------------------------------------------------------


def list_entries(
    session: Session,
    *,
    status: str | None,
    platform: str | None,
    src: str | None,
    limit: int,
    offset: int,
) -> WaitlistPage:
    where = []
    if status:
        where.append(col(WaitlistEntry.status) == status)
    if platform:
        where.append(col(WaitlistEntry.platform) == platform)
    if src:
        where.append(col(WaitlistEntry.src) == src.strip().lower())
    count = session.exec(
        select(func.count()).select_from(WaitlistEntry).where(*where)
    ).one()
    rows = session.exec(
        select(WaitlistEntry)
        .where(*where)
        .order_by(col(WaitlistEntry.created_at), col(WaitlistEntry.id))
        .offset(offset)
        .limit(limit)
    ).all()
    return WaitlistPage(
        data=[WaitlistEntryOut.model_validate(r) for r in rows], count=int(count)
    )


def _result(
    entry: WaitlistEntry | None, entry_id: uuid.UUID, outcome: Any, message: str
) -> ApproveResult:
    return ApproveResult(
        id=entry_id,
        email=entry.email if entry else None,
        status=entry.status if entry else None,  # type: ignore[arg-type]
        outcome=outcome,
        message=message,
    )


def approve(session: Session, ids: list[uuid.UUID], *, origin: str) -> ApproveOut:
    """Approve each entry, then invite it: a GoTrue account with a one-time
    set-password link, and the beta welcome email (E2) carrying that link
    and the app links.

    ``approved`` is committed before anything is sent, so it is recorded
    whatever happens next. Only a sent E2 moves an entry to ``invited``.
    Approving an ``approved`` or ``invited`` entry again retries / resends
    (a fresh link; the old one stops working).
    """
    email_on = settings.emails_enabled
    results: list[ApproveResult] = []
    sent = 0
    for entry_id in dict.fromkeys(ids):
        entry = session.get(WaitlistEntry, entry_id)
        if entry is None:
            results.append(
                _result(None, entry_id, "not_found", "No such waitlist entry.")
            )
            continue
        if entry.status == "joined":
            results.append(
                _result(
                    entry, entry_id, "already_joined", "Already signed in to the app."
                )
            )
            continue
        if entry.status in ("waiting", "confirmed"):
            entry.status = "approved"
            entry.approved_at = utcnow()
            session.commit()
        if not email_on:
            results.append(
                _result(
                    entry,
                    entry_id,
                    "email_off",
                    "Approved, but no email went out: email is off on this server. "
                    "No account was created. Approve again once email is on.",
                )
            )
            continue
        try:
            hashed = _invite_token(entry.email)
        except httpx.HTTPError:
            app_logger.warning("waitlist invite: GoTrue refused generate_link")
            results.append(
                _result(
                    entry,
                    entry_id,
                    "invite_failed",
                    "Approved, but the account could not be created, so no email "
                    "went out. Approve again to retry.",
                )
            )
            continue
        html = render_email_template(
            template_name="beta_invite.html",
            context={
                "email": entry.email,
                "set_password_url": (
                    f"{origin}{WELCOME_PATH}?t={hashed}" if hashed is not None else None
                ),
                "link_hours": settings.BETA_INVITE_LINK_HOURS,
                "testflight_url": settings.BETA_TESTFLIGHT_URL,
                "android_url": settings.BETA_ANDROID_URL,
                **_footer(),
            },
        )
        try:
            _send(
                to=entry.email, subject="You're in: your Unfurl beta invite", html=html
            )
        except Exception:  # noqa: BLE001 - any failure means it did not go
            app_logger.warning("waitlist invite email failed")
            results.append(
                _result(
                    entry,
                    entry_id,
                    "email_failed",
                    "Approved, but the invite email could not be sent. "
                    "Approve again to retry.",
                )
            )
            continue
        entry.status = "invited"
        entry.invited_at = utcnow()
        session.commit()
        sent += 1
        if hashed is None:
            results.append(
                _result(
                    entry,
                    entry_id,
                    "invited_existing_account",
                    "Invite sent. They already had an account, so the email asks "
                    "them to sign in instead of setting a password.",
                )
            )
        else:
            results.append(_result(entry, entry_id, "invited", "Invite sent."))
    return ApproveOut(results=results, emails_sent=sent, email_enabled=email_on)


# --- first sign-in -----------------------------------------------------------

CLOSED_BETA_DETAIL = (
    "Unfurl is invite-only during the beta. Join the waitlist on the Unfurl "
    "website and we'll email you when it's your turn."
)


def admit_new_user(session: Session, email: str) -> None:
    """Called once, when an account's first request creates its user row.

    With the allowlist on, refuses (403) an email the waitlist has not
    approved; the bootstrap superuser is exempt. Either way, a waitlist
    entry that was approved or invited becomes ``joined`` (and its address
    counts as proven). Flushes nothing: the caller commits it with the user.
    """
    entry = _by_email(session, email)
    if (
        settings.BETA_ALLOWLIST_ENABLED
        and email.strip().lower() != str(settings.FIRST_SUPERUSER).lower()
    ):
        if entry is None or entry.status not in ADMITTED:
            raise HTTPException(status_code=403, detail=CLOSED_BETA_DETAIL)
    if entry is not None and entry.status in ("approved", "invited"):
        now = utcnow()
        entry.status = "joined"
        entry.joined_at = now
        entry.confirmed_at = entry.confirmed_at or now
        session.add(entry)
