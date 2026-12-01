"""What beta testers tell us from inside the app.

``feedback``: one report sent from the "Send feedback" sheet (Settings, or a
shake anywhere): a bug, an idea or anything else, in the tester's own words,
with the screen it was sent from and the build it was sent on, and an
optional screenshot (a ``media_object`` the tester uploaded first). The
weekly triage moves it from ``new`` to ``ticketed`` or ``wont_do``.

``pmf_survey``: one row per person for the day-7 product-market-fit
question ("How would you feel if you could no longer use Unfurl?"). It holds
the answer, the free-text "what would you use instead", and how many times
the card was put away unanswered: the card is never shown again once
answered or after ``MAX_DISMISSALS`` dismissals.

Both are owned rows (tenant row-level security, sync-version trigger) but
are not in the sync registry: the phone writes them through the REST routes
and never reads them back as data.
"""

import uuid
from datetime import datetime

from sqlalchemy import CheckConstraint, String, UniqueConstraint
from sqlmodel import Field

from app.shared.owned import OwnedRow, enum_check, tstz

KINDS = ("bug", "idea", "other")
STATUSES = ("new", "ticketed", "wont_do")
PLATFORMS = ("ios", "android", "web")
ANSWERS = ("very", "somewhat", "not")
TEXT_MAX = 4000
ALTERNATIVE_MAX = 1000
MAX_DISMISSALS = 2


class Feedback(OwnedRow, table=True):
    __tablename__ = "feedback"
    __table_args__ = (
        enum_check("kind", KINDS, name="ck_feedback_kind"),
        enum_check("status", STATUSES, name="ck_feedback_status"),
        enum_check("platform", PLATFORMS, name="ck_feedback_platform"),
        CheckConstraint(
            f"char_length(text) BETWEEN 1 AND {TEXT_MAX}", name="ck_feedback_text"
        ),
    )

    kind: str = Field(sa_type=String(8))  # type: ignore
    text: str = Field(max_length=TEXT_MAX)
    # A ready image upload of the tester's; kept if the media row goes.
    screenshot_id: uuid.UUID | None = Field(
        default=None, foreign_key="media_object.id", ondelete="SET NULL"
    )
    app_version: str = Field(max_length=32)
    build_number: str | None = Field(default=None, max_length=32)
    platform: str = Field(sa_type=String(8))  # type: ignore
    os_version: str | None = Field(default=None, max_length=32)
    # The route the sheet was opened over, e.g. "/(tabs)/today".
    route: str | None = Field(default=None, max_length=200)
    status: str = Field(
        default="new",
        sa_type=String(8),  # type: ignore
        sa_column_kwargs={"server_default": "new"},
        index=True,
    )


class PmfSurvey(OwnedRow, table=True):
    __tablename__ = "pmf_survey"
    __table_args__ = (
        UniqueConstraint("owner_id", name="uq_pmf_survey_owner"),
        CheckConstraint(
            "answer IS NULL OR answer IN ('very', 'somewhat', 'not')",
            name="ck_pmf_survey_answer",
        ),
        CheckConstraint(
            "(answer IS NULL) = (answered_at IS NULL)", name="ck_pmf_survey_answered"
        ),
        CheckConstraint("dismissals >= 0", name="ck_pmf_survey_dismissals"),
    )

    answer: str | None = Field(default=None, sa_type=String(8))  # type: ignore
    alternative: str | None = Field(default=None, max_length=ALTERNATIVE_MAX)
    answered_at: datetime | None = Field(default=None, sa_type=tstz())  # type: ignore
    dismissals: int = Field(default=0, sa_column_kwargs={"server_default": "0"})
    last_dismissed_at: datetime | None = Field(default=None, sa_type=tstz())  # type: ignore
