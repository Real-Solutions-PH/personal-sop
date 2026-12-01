import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.modules.feedback.models import ALTERNATIVE_MAX, TEXT_MAX

FeedbackKind = Literal["bug", "idea", "other"]
FeedbackStatus = Literal["new", "ticketed", "wont_do"]
Platform = Literal["ios", "android", "web"]
PmfAnswer = Literal["very", "somewhat", "not"]


class FeedbackIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # Minted on the phone, so a send retried from the offline queue lands
    # once.
    id: uuid.UUID
    kind: FeedbackKind
    text: str = Field(min_length=1, max_length=TEXT_MAX)
    screenshot_id: uuid.UUID | None = None
    app_version: str = Field(min_length=1, max_length=32)
    build_number: str | None = Field(default=None, max_length=32)
    platform: Platform
    os_version: str | None = Field(default=None, max_length=32)
    route: str | None = Field(default=None, max_length=200)

    @field_validator("text")
    @classmethod
    def _not_blank(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("text is empty")
        return v


class FeedbackSent(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    kind: FeedbackKind
    status: FeedbackStatus
    created_at: datetime


class FeedbackAdmin(BaseModel):
    """One report as the triage list shows it."""

    id: uuid.UUID
    kind: FeedbackKind
    status: FeedbackStatus
    text: str
    created_at: datetime
    user_id: uuid.UUID
    user_email: str
    app_version: str
    build_number: str | None
    platform: Platform
    os_version: str | None
    route: str | None
    # A short-lived link to the screenshot, when one was attached and is
    # still there.
    screenshot_url: str | None


class FeedbackPage(BaseModel):
    data: list[FeedbackAdmin]
    count: int


class FeedbackStatusIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: FeedbackStatus


class SurveyState(BaseModel):
    """Whether the day-7 card should show on this app open."""

    show: bool


class SurveyAnswerIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    answer: PmfAnswer
    alternative: str | None = Field(default=None, max_length=ALTERNATIVE_MAX)


class SurveyResults(BaseModel):
    """Sean Ellis answers by option. ``very_share`` is ``very / total``
    (0 when nobody has answered); the bar is 40% with at least 30 answers."""

    very: int
    somewhat: int
    not_disappointed: int
    total: int
    very_share: float
    dismissed_only: int
