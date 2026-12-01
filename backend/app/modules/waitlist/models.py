"""The beta waitlist and the site's interview submissions.

Both are written by anonymous visitors of the marketing site, before any
account exists, so neither is tenant-scoped (like ``funnel_event``).

``WaitlistEntry`` is one row per email address (stored lower-cased). Its
``status`` only moves forward:

- ``waiting``: signed up; the confirm email (E1) may or may not have gone.
- ``confirmed``: opened E1 and pressed Confirm (double opt-in).
- ``approved``: an admin let them in; the invite email has not gone yet
  (email is off, or sending failed). Approving again retries.
- ``invited``: the beta invite (E2) went out with a set-password link.
- ``joined``: the account signed in to the app for the first time.

Marketing consent is recorded as asked on the form (unticked by default),
with the time it was given. It only counts once the address is proven:
``confirmed_at`` is set (by E1, or by accepting the invite). Anything that
syncs addresses to a marketing tool must filter on both.

The confirm token is never stored: ``confirm_token_hash`` is its SHA-256,
like invite links (``invites.models``).
"""

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import CheckConstraint, Column, String, UniqueConstraint
from sqlalchemy.dialects.postgresql import JSONB
from sqlmodel import Field, SQLModel

from app.shared.owned import enum_check, tstz, utcnow

PLATFORMS = ("ios", "android", "browser")
STATUSES = ("waiting", "confirmed", "approved", "invited", "joined")
PERSONAS = ("A", "B", "C", "D", "E")


class WaitlistEntry(SQLModel, table=True):
    __tablename__ = "waitlist_entry"
    __table_args__ = (
        UniqueConstraint("email", name="uq_waitlist_entry_email"),
        UniqueConstraint(
            "confirm_token_hash", name="uq_waitlist_entry_confirm_token_hash"
        ),
        CheckConstraint("email = lower(email)", name="ck_waitlist_entry_email_lower"),
        enum_check("platform", PLATFORMS, name="ck_waitlist_entry_platform"),
        enum_check("status", STATUSES, name="ck_waitlist_entry_status"),
        # Consent is all or nothing: given, and when.
        CheckConstraint(
            "marketing_consent = (marketing_consent_at IS NOT NULL)",
            name="ck_waitlist_entry_consent_at",
        ),
    )

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    email: str = Field(sa_type=String(320))  # type: ignore
    platform: str = Field(sa_type=String(8))  # type: ignore
    # The ``?src=`` the visitor arrived with (which post or channel).
    src: str | None = Field(default=None, sa_type=String(64), index=True)  # type: ignore
    # Also wants the (unbuilt) browser version: the demand signal.
    browser_version: bool = False
    marketing_consent: bool = False
    marketing_consent_at: datetime | None = Field(default=None, sa_type=tstz())  # type: ignore
    status: str = Field(default="waiting", sa_type=String(10), index=True)  # type: ignore
    confirm_token_hash: str | None = Field(default=None, sa_type=String(64))  # type: ignore
    # When E1 last went out (resends are throttled on it).
    confirm_sent_at: datetime | None = Field(default=None, sa_type=tstz())  # type: ignore
    created_at: datetime = Field(default_factory=utcnow, sa_type=tstz())  # type: ignore
    confirmed_at: datetime | None = Field(default=None, sa_type=tstz())  # type: ignore
    approved_at: datetime | None = Field(default=None, sa_type=tstz())  # type: ignore
    invited_at: datetime | None = Field(default=None, sa_type=tstz())  # type: ignore
    joined_at: datetime | None = Field(default=None, sa_type=tstz())  # type: ignore


class InterviewSubmission(SQLModel, table=True):
    """One answered interview from the site's research page
    (``marketing/src/lib/submitInterview.ts``, ``InterviewPayload``).

    Append-only by convention. The three answer groups are kept as JSON
    because the interview kit owns their keys; ``kit`` says which version
    of the kit the keys refer to.
    """

    __tablename__ = "interview_submission"
    __table_args__ = (
        enum_check("persona", PERSONAS, name="ck_interview_submission_persona"),
    )

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    kit: str = Field(sa_type=String(16))  # type: ignore
    persona: str = Field(sa_type=String(1))  # type: ignore
    tag: str | None = Field(default=None, sa_type=String(64))  # type: ignore
    relation: str = Field(sa_type=String(16))  # type: ignore
    screener: dict[str, Any] = Field(sa_column=Column(JSONB, nullable=False))
    answers: dict[str, Any] = Field(sa_column=Column(JSONB, nullable=False))
    close: dict[str, Any] = Field(sa_column=Column(JSONB, nullable=False))
    # From ``close.email`` (lower-cased), so a follow-up can be found.
    email: str | None = Field(default=None, sa_type=String(320), index=True)  # type: ignore
    # The visitor's clock, then ours.
    submitted_at: datetime = Field(sa_type=tstz())  # type: ignore
    received_at: datetime = Field(default_factory=utcnow, sa_type=tstz())  # type: ignore
