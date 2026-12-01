import uuid
from datetime import datetime
from typing import Annotated, Literal

from pydantic import (
    BaseModel,
    BeforeValidator,
    ConfigDict,
    EmailStr,
    Field,
    StringConstraints,
    field_validator,
)

Platform = Literal["ios", "android", "browser"]
Status = Literal["waiting", "confirmed", "approved", "invited", "joined"]
# A ``?src=`` tag as the posts write it (``x-beta``, ``reddit-productivity``).
Src = Annotated[
    str,
    StringConstraints(pattern=r"^[a-z0-9][a-z0-9_.-]{0,63}$"),
    # Lower-cased before the pattern is checked (``?src=X-Beta`` is x-beta).
    BeforeValidator(lambda v: v.strip().lower() if isinstance(v, str) else v),
]


class WaitlistJoin(BaseModel):
    model_config = ConfigDict(populate_by_name=True, extra="ignore")

    email: EmailStr = Field(max_length=320)
    platform: Platform
    src: Src | None = None
    browser_version: bool = Field(default=False, alias="browserVersion")
    marketing_consent: bool = Field(default=False, alias="marketingConsent")

    @field_validator("email")
    @classmethod
    def _lower(cls, v: str) -> str:
        return v.strip().lower()


class WaitlistAccepted(BaseModel):
    """The same answer for a new address and one already on the list, so the
    endpoint never says whether an address is known.

    ``confirmation`` is a property of the server, not of the address:
    ``email`` means a confirm email goes to new and unconfirmed sign-ups;
    ``off`` means no confirm email is sent by this server right now.
    """

    received: Literal[True] = True
    confirmation: Literal["email", "off"]


# --- interview -------------------------------------------------------------

_Key = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_.-]{1,40}$")]
_Short = Annotated[str, StringConstraints(max_length=500)]
_Long = Annotated[str, StringConstraints(max_length=4000)]


class InterviewClose(BaseModel):
    model_config = ConfigDict(populate_by_name=True, extra="forbid")

    Z1: _Long | None = None
    Z2: _Long | None = None
    # Free text on the form: a typo must not lose the whole interview, so it
    # is kept as typed; only an address-shaped value fills ``email``.
    email: (
        Annotated[str, StringConstraints(strip_whitespace=True, max_length=320)] | None
    ) = None
    test_flight: bool = Field(alias="testFlight")
    browser_list: bool = Field(alias="browserList")
    follow_up_call: bool = Field(alias="followUpCall")


class InterviewIn(BaseModel):
    """``InterviewPayload`` from ``marketing/src/lib/submitInterview.ts``."""

    model_config = ConfigDict(populate_by_name=True, extra="forbid")

    kit: Literal["2026-11-09"]
    submitted_at: datetime = Field(alias="submittedAt")
    persona: Literal["A", "B", "C", "D", "E"]
    tag: Annotated[str, StringConstraints(max_length=64)] | None = None
    relation: Literal["website"]
    screener: dict[_Key, _Short | list[_Short] | None] = Field(max_length=40)
    answers: dict[_Key, _Long] = Field(max_length=80)
    close: InterviewClose

    @field_validator("screener")
    @classmethod
    def _short_lists(
        cls, v: dict[str, str | list[str] | None]
    ) -> dict[str, str | list[str] | None]:
        for value in v.values():
            if isinstance(value, list) and len(value) > 20:
                raise ValueError("too many choices in one screener answer")
        return v


class InterviewReceived(BaseModel):
    received: Literal[True] = True


# --- admin -----------------------------------------------------------------


class WaitlistEntryOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    email: str
    platform: Platform
    src: str | None
    browser_version: bool
    marketing_consent: bool
    marketing_consent_at: datetime | None
    status: Status
    created_at: datetime
    confirmed_at: datetime | None
    approved_at: datetime | None
    invited_at: datetime | None
    joined_at: datetime | None


class WaitlistPage(BaseModel):
    data: list[WaitlistEntryOut]
    # Rows matching the filters, not just this page.
    count: int


class ApproveIn(BaseModel):
    ids: list[uuid.UUID] = Field(min_length=1, max_length=100)


# What happened to one entry. ``invited``/``invited_existing_account``: the
# invite email went out. Every other outcome means no email reached them.
Outcome = Literal[
    "invited",
    "invited_existing_account",
    "email_off",
    "invite_failed",
    "email_failed",
    "already_joined",
    "not_found",
]


class ApproveResult(BaseModel):
    id: uuid.UUID
    email: str | None
    status: Status | None
    outcome: Outcome
    # One plain sentence for the admin, e.g. why no email went out.
    message: str


class ApproveOut(BaseModel):
    results: list[ApproveResult]
    # How many invite emails actually went out in this call.
    emails_sent: int
    # Whether this server sends email at all (SMTP configured).
    email_enabled: bool
