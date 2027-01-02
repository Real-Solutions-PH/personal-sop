"""Request and response schemas of the companion (Fern by default)."""

import uuid
from datetime import date, datetime
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.modules.companion.models import MEMORY_KINDS, METRICS
from app.modules.sync.schema import SyncChange

Metric = Literal[
    "life",
    "habits",
    "tasks",
    "spend",
    "spendCats",
    "netWorth",
    "workouts",
    "weight",
    "nutrition",
]
assert set(METRICS) == set(Metric.__args__)  # type: ignore[attr-defined]


class AskIn(BaseModel):
    dictated: bool = False
    text: Annotated[str, Field(max_length=4000)] = ""
    # The device mints the user message's id: a replayed ask answers once.
    id: uuid.UUID | None = None
    hint: Annotated[str, Field(max_length=20)] | None = None
    # Photos sent with the message (uploaded to media first).
    media_ids: list[uuid.UUID] = Field(default_factory=list, max_length=10)
    # The chat it belongs to; the device mints a new chat's id. Omitted: the
    # most recent chat (an app from before chats).
    thread_id: uuid.UUID | None = None
    # The person tapped Retry on this message: one that failed runs again.
    # Any other resend of a failed message (a reconnect, a network retry)
    # leaves it failed, since running it again could record something twice.
    retry: bool = False
    # Send now promotes this question and stops only the reply it replaces.
    interrupt_id: uuid.UUID | None = None

    @model_validator(mode="after")
    def _something(self) -> "AskIn":
        if not self.text.strip() and not self.media_ids:
            raise ValueError("Type a message or attach a photo")
        return self


class AskQueued(BaseModel):
    """A message the server keeps until Fern has answered it."""

    id: uuid.UUID
    status: Literal["queued", "running", "done", "failed"]


class MessagePublic(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    role: str
    text: str | None
    blocks: list[dict[str, Any]]
    created_at: datetime
    version: int
    deleted_at: datetime | None = None
    thread_id: uuid.UUID | None = None


class ThreadSync(BaseModel):
    """A chat as the app writes it: its title (renaming); a new id makes it."""

    title: Annotated[str, Field(max_length=80)] | None = None


class ThreadPublic(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    title: str | None
    last_at: datetime | None
    created_at: datetime
    version: int
    deleted_at: datetime | None = None


class MessagesPublic(BaseModel):
    data: list[MessagePublic]
    count: int


class AskOut(BaseModel):
    """A reply (``me`` + ``sol`` messages) or, for a log, the capture it
    became (the chat shows captures in line with messages)."""

    kind: Literal["reply", "capture"]
    engine: Literal["ai", "rules"]
    messages: list[MessagePublic] = Field(default_factory=list)
    capture: dict[str, Any] | None = None
    # The synced rows the turn wrote (a meal, a task, a card), as a pull
    # hands them out: the app shows them at once (sync ``written``).
    changes: list[SyncChange] = Field(default_factory=list)


class AllowanceOut(BaseModel):
    """Where today's Fern messages stand. ``applies`` is false when a new
    message would not count (the person's own provider key, or the AI off
    and the router answering); the other figures are then still today's."""

    applies: bool
    plan: Literal["free", "plus"]
    # Messages a day: the free allowance, or Plus's hard stop.
    limit: int
    used: int
    remaining: int
    # When today's count starts again: the next business-day start.
    resets_at: datetime
    # Plus at its monthly hard stop: no messages until ``month_resets_at``.
    month_stopped: bool
    month_resets_at: datetime | None


class ReplyOut(BaseModel):
    """Where the reply to a question stands, for an app that lost its
    stream: ``queued`` while it waits its turn on the server, ``running``
    while the turn is being written, ``done`` with the stored question and
    reply (or the capture a log became), or ``failed`` when it ended without
    a reply (``error`` says why: ``interrupted`` when it stopped after
    recording something, so it is never run again unasked)."""

    status: Literal["queued", "running", "done", "failed"]
    error: str | None = None
    messages: list[MessagePublic] = Field(default_factory=list)
    capture: dict[str, Any] | None = None


class TrackerIn(BaseModel):
    label: Annotated[str, Field(min_length=1, max_length=80)] | None = None
    goal: Annotated[float, Field(gt=0, le=1e12)] | None = None
    direction: Literal["below", "above"] | None = None


class TrackerPublic(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    metric: str
    label: str
    goal: float | None
    direction: str | None
    created_at: datetime
    version: int
    deleted_at: datetime | None = None


class MemoryIn(BaseModel):
    id: uuid.UUID | None = None
    text: Annotated[str, Field(min_length=1, max_length=500)]


class MemoryPublic(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    text: str
    kind: str = "fact"
    tags: list[str] = []
    importance: int = 3
    always_on: bool = False
    source: str = "said"
    created_at: datetime
    version: int
    deleted_at: datetime | None = None


class CompanionPublic(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    name: str
    version: int
    deleted_at: datetime | None = None


class CompanionState(BaseModel):
    name: str
    trackers: list[TrackerPublic]
    memories: list[MemoryPublic]


class RenameIn(BaseModel):
    name: Annotated[str, Field(max_length=40)]


class Point(BaseModel):
    day: date
    value: float | None


class SeriesOut(BaseModel):
    metric: str
    label: str
    days: int
    points: list[Point]


class Insight(BaseModel):
    accent: str
    title: str
    body: str
    track: str | None = None
    href: str | None = None


class InsightsOut(BaseModel):
    data: list[Insight]


# Sync payloads: every field optional (field-level last-writer-wins).
class CompanionSync(BaseModel):
    name: Annotated[str, Field(max_length=40)] | None = None


class TrackerSync(BaseModel):
    metric: Metric | None = None
    label: Annotated[str, Field(min_length=1, max_length=80)] | None = None
    goal: Annotated[float, Field(gt=0, le=1e12)] | None = None
    direction: Literal["below", "above"] | None = None


MemoryKind = Literal[
    "response_style",
    "preference",
    "profile",
    "fact",
    "goal",
    "relationship",
    "health",
    "routine",
    "event",
]
assert set(MEMORY_KINDS) == set(MemoryKind.__args__)  # type: ignore[attr-defined]


class MemorySync(BaseModel):
    text: Annotated[str, Field(min_length=1, max_length=500)] | None = None
    kind: MemoryKind | None = None
    tags: (
        Annotated[
            list[Annotated[str, Field(max_length=30)]],
            Field(max_length=8),
        ]
        | None
    ) = None
    importance: Annotated[int, Field(ge=1, le=5)] | None = None
    always_on: bool | None = None


# ---------------------------------------------------------------- feedback

FeedbackRating = Literal["up", "down"]
FeedbackReason = Literal["wrong", "too_long", "missed", "slow", "other"]
RuleStatus = Literal["proposed", "approved", "rejected"]


class FeedbackIn(BaseModel):
    """A thumb on a Fern reply; ``rating: null`` takes it back. ``reason``
    and ``note`` are kept only with a thumbs-down."""

    rating: FeedbackRating | None
    reason: FeedbackReason | None = None
    note: Annotated[str, Field(max_length=280)] | None = None


class FeedbackPublic(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    message_id: uuid.UUID
    rating: FeedbackRating
    reason: FeedbackReason | None
    note: str | None


class FernRulePublic(BaseModel):
    """A rule learned for every Fern: its text and how much stands behind
    it (signals, distinct people). Holds no personal data."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    text: str
    status: RuleStatus
    evidence: int
    users: int
    created_at: datetime
    updated_at: datetime
    decided_at: datetime | None


class FernRuleDecision(BaseModel):
    status: RuleStatus
    text: Annotated[str, Field(min_length=10, max_length=200)] | None = None


# ---------------------------------------------------------------- review

REVIEW_MAX_DAYS = 31


class ReviewIn(BaseModel):
    """``POST /companion/review``: Fern's wins-first review of a range."""

    kind: Literal["way_back", "weekly"]
    from_day: date
    to_day: date
    # Suggestion titles the person dismissed lately; never offered again.
    dismissed: list[Annotated[str, Field(max_length=60)]] = Field(
        default_factory=list, max_length=50
    )

    @model_validator(mode="after")
    def _range(self) -> "ReviewIn":
        if self.to_day < self.from_day:
            raise ValueError("to_day is before from_day")
        if (self.to_day - self.from_day).days >= REVIEW_MAX_DAYS:
            raise ValueError(f"a review covers at most {REVIEW_MAX_DAYS} days")
        return self


class ReviewSuggestion(BaseModel):
    kind: Literal["habit", "task"]
    title: Annotated[str, Field(max_length=60)]
    days_per_week: Annotated[int, Field(ge=1, le=7)] | None = None


class ReviewPoint(BaseModel):
    text: str


class ReviewGap(BaseModel):
    text: str
    how: str
    suggestion: ReviewSuggestion


class ReviewOut(BaseModel):
    wins: list[ReviewPoint]
    gaps: list[ReviewGap]
    source: Literal["ai", "rules"]
