"""Beta waitlist: public sign-up without enumeration, double opt-in, admin
approval with a GoTrue invite, the email-off path, and the allowlist."""

import re
import uuid
from collections.abc import Generator
from typing import Any

import httpx
import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from sqlmodel import Session, select

from app.core import supabase_auth
from app.core.config import settings
from app.modules.iam.users import services as user_service
from app.modules.waitlist import services
from app.modules.waitlist.models import InterviewSubmission, WaitlistEntry
from app.shared import rate_limit

API = f"{settings.API_V1_STR}/waitlist"


def _email() -> str:
    return f"wl-{uuid.uuid4().hex[:12]}@example.com"


def _entry(db: Session, email: str) -> WaitlistEntry | None:
    db.expire_all()
    return db.exec(select(WaitlistEntry).where(WaitlistEntry.email == email)).first()


@pytest.fixture
def email_off(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "SMTP_HOST", None)
    assert not settings.emails_enabled


@pytest.fixture
def outbox(monkeypatch: pytest.MonkeyPatch) -> list[dict[str, str]]:
    """Email on, every send captured instead of delivered."""
    monkeypatch.setattr(settings, "SMTP_HOST", "smtp.invalid")
    monkeypatch.setattr(settings, "EMAILS_FROM_EMAIL", "beta@example.com")
    monkeypatch.setattr(settings, "BETA_CONFIRM_EMAIL", True)
    assert settings.emails_enabled
    sent: list[dict[str, str]] = []

    def capture(*, to: str, subject: str, html: str) -> None:
        sent.append({"to": to, "subject": subject, "html": html})

    monkeypatch.setattr(services, "_send", capture)
    return sent


@pytest.fixture
def auth_cleanup() -> Generator[list[str], None, None]:
    """Emails whose GoTrue accounts a test may have created."""
    emails: list[str] = []
    yield emails
    for email in emails:
        uid = supabase_auth.admin_get_user_id_by_email(email)
        if uid is not None:
            supabase_auth.admin_delete_user(uid)


def _join(client: TestClient, email: str, **extra: Any) -> httpx.Response:
    return client.post(f"{API}/", json={"email": email, "platform": "ios", **extra})


# --- sign-up -----------------------------------------------------------------


@pytest.mark.usefixtures("email_off")
def test_sign_up_is_stored_without_credentials(client: TestClient, db: Session) -> None:
    email = _email()
    r = client.post(
        f"{API}/",
        json={
            "email": email.upper(),
            "platform": "android",
            "src": "Reddit-Productivity",
            "browserVersion": True,
            "marketingConsent": True,
        },
    )
    assert r.status_code == 202, r.text
    assert r.json() == {"received": True, "confirmation": "off"}
    row = _entry(db, email)
    assert row is not None
    assert (row.platform, row.src, row.browser_version, row.status) == (
        "android",
        "reddit-productivity",
        True,
        "waiting",
    )
    assert row.marketing_consent is True and row.marketing_consent_at is not None


@pytest.mark.usefixtures("email_off")
def test_consent_is_off_unless_ticked(client: TestClient, db: Session) -> None:
    email = _email()
    assert _join(client, email).status_code == 202
    row = _entry(db, email)
    assert row is not None
    assert row.marketing_consent is False and row.marketing_consent_at is None


def test_a_known_address_gets_the_same_answer_and_changes_nothing(
    client: TestClient, db: Session, outbox: list[dict[str, str]]
) -> None:
    known = _email()
    first = _join(client, known)
    again = client.post(
        f"{API}/",
        json={"email": known, "platform": "android", "marketingConsent": True},
    )
    fresh = _join(client, _email())
    # Same status, same body, for the second sign-up of an address and for
    # an address never seen: the endpoint says nothing about who is listed.
    assert first.status_code == again.status_code == fresh.status_code == 202
    assert first.json() == again.json() == fresh.json()
    assert first.json() == {"received": True, "confirmation": "email"}
    row = _entry(db, known)
    assert row is not None
    # An anonymous caller cannot rewrite someone's platform or consent.
    assert row.platform == "ios" and row.marketing_consent is False
    # One confirm email for the known address: the repeat is inside the
    # resend window.
    assert [m["to"] for m in outbox].count(known) == 1


@pytest.mark.usefixtures("db")
def test_a_confirmed_address_gets_no_second_email(
    client: TestClient, outbox: list[dict[str, str]]
) -> None:
    email = _email()
    _join(client, email)
    token = re.search(r"/beta/confirm\?t=([A-Za-z0-9_-]+)", outbox[0]["html"])
    assert token
    assert client.post(f"/beta/confirm?t={token.group(1)}").status_code == 200
    outbox.clear()
    r = _join(client, email)
    assert r.json() == {"received": True, "confirmation": "email"}
    assert outbox == []


@pytest.mark.usefixtures("email_off")
def test_email_off_sends_nothing_and_says_so(
    client: TestClient, db: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    def boom(**_: str) -> None:
        raise AssertionError("no email may be sent with email off")

    monkeypatch.setattr(services, "_send", boom)
    email = _email()
    r = _join(client, email)
    assert r.json()["confirmation"] == "off"
    row = _entry(db, email)
    assert row is not None and row.confirm_token_hash is None
    assert row.confirm_sent_at is None


@pytest.mark.usefixtures("outbox")
def test_a_failed_confirm_email_is_retried_on_the_next_submit(
    client: TestClient,
    db: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def fail(**_: str) -> None:
        raise ConnectionError("smtp down")

    monkeypatch.setattr(services, "_send", fail)
    email = _email()
    assert _join(client, email).status_code == 202
    row = _entry(db, email)
    assert row is not None and row.confirm_sent_at is None
    sent: list[str] = []
    monkeypatch.setattr(services, "_send", lambda **m: sent.append(m["to"]))
    _join(client, email)
    assert sent == [email]


@pytest.mark.parametrize(
    "body",
    [
        {"email": "not-an-email", "platform": "ios"},
        {"email": "a@example.com", "platform": "windows"},
        {"email": "a@example.com", "platform": "ios", "src": "has space"},
        {"email": "a@example.com", "platform": "ios", "src": "x" * 65},
    ],
)
def test_invalid_sign_ups_are_refused(client: TestClient, body: dict[str, Any]) -> None:
    assert client.post(f"{API}/", json=body).status_code == 422


def test_confirm_email_switched_off_sends_nothing_and_says_so(
    client: TestClient,
    db: Session,
    outbox: list[dict[str, str]],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # SMTP is configured (as in production while SES is in its sandbox),
    # but the waitlist's confirm email is switched off.
    monkeypatch.setattr(settings, "BETA_CONFIRM_EMAIL", False)
    email = _email()
    assert _join(client, email).json() == {"received": True, "confirmation": "off"}
    assert outbox == []
    row = _entry(db, email)
    assert row is not None and row.confirm_sent_at is None


def test_sign_up_is_rate_limited_per_address(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    class Deny:
        def allow(self, *_: object) -> bool:
            return False

    # The "account" budget: the one production sets (the general one is off).
    monkeypatch.setitem(rate_limit.guards, "account", Deny())
    assert _join(client, _email()).status_code == 429
    assert client.post(f"{API}/interviews", json=INTERVIEW).status_code == 429


# --- confirm -------------------------------------------------------------------


def test_opening_the_link_does_not_confirm_only_the_button_does(
    client: TestClient, db: Session, outbox: list[dict[str, str]]
) -> None:
    email = _email()
    _join(client, email)
    m = re.search(r"/beta/confirm\?t=([A-Za-z0-9_-]+)", outbox[0]["html"])
    assert m
    token = m.group(1)
    page = client.get(f"/beta/confirm?t={token}")
    assert page.status_code == 200 and 'method="post"' in page.text
    row = _entry(db, email)
    assert row is not None and row.status == "waiting"
    done = client.post(f"/beta/confirm?t={token}")
    assert done.status_code == 200 and "You're confirmed" in done.text
    row = _entry(db, email)
    assert row is not None and row.status == "confirmed" and row.confirmed_at
    # Single use.
    assert client.post(f"/beta/confirm?t={token}").status_code == 404


def test_an_unknown_confirm_token_is_refused(client: TestClient) -> None:
    assert client.post(f"/beta/confirm?t={'A' * 32}").status_code == 404
    assert client.get("/beta/confirm?t=<script>").status_code == 404


# --- interview -----------------------------------------------------------------

INTERVIEW: dict[str, Any] = {
    "kit": "2026-11-09",
    "submittedAt": "2026-12-01T09:00:00Z",
    "persona": "B",
    "tag": "reddit",
    "relation": "website",
    "screener": {"S1": "yes", "S2": ["habits", "money"], "S3": None},
    "answers": {"Q1": "I quit because logging took longer than the thing."},
    "close": {
        "Z1": "phone",
        "email": "Someone@Example.com",
        "testFlight": True,
        "browserList": False,
        "followUpCall": True,
    },
}


def test_an_interview_is_stored(client: TestClient, db: Session) -> None:
    r = client.post(f"{API}/interviews", json=INTERVIEW)
    assert r.status_code == 201, r.text
    assert r.json() == {"received": True}
    db.expire_all()
    row = db.exec(
        select(InterviewSubmission).where(
            InterviewSubmission.email == "someone@example.com"
        )
    ).first()
    assert row is not None
    assert row.persona == "B" and row.answers["Q1"].startswith("I quit")
    assert row.screener["S2"] == ["habits", "money"]
    assert row.close["testFlight"] is True and row.close["followUpCall"] is True


def test_an_interview_with_a_mistyped_email_is_kept(
    client: TestClient, db: Session
) -> None:
    tag = f"typo-{uuid.uuid4().hex[:8]}"
    close = {**INTERVIEW["close"], "email": "someone at example"}
    r = client.post(f"{API}/interviews", json={**INTERVIEW, "tag": tag, "close": close})
    assert r.status_code == 201, r.text
    db.expire_all()
    row = db.exec(
        select(InterviewSubmission).where(InterviewSubmission.tag == tag)
    ).one()
    assert row.email is None and row.close["email"] == "someone at example"


@pytest.mark.parametrize(
    "patch",
    [
        {"persona": "Z"},
        {"kit": "2020-01-01"},
        {"surprise": 1},
        {"answers": {"Q1": "x" * 4001}},
        {"answers": {f"Q{i}": "x" for i in range(81)}},
    ],
)
def test_a_bad_interview_is_refused(client: TestClient, patch: dict[str, Any]) -> None:
    assert (
        client.post(f"{API}/interviews", json={**INTERVIEW, **patch}).status_code == 422
    )


# --- admin -----------------------------------------------------------------------


def test_admin_routes_are_superuser_only(
    client: TestClient, normal_user_token_headers: dict[str, str]
) -> None:
    h = normal_user_token_headers
    assert client.get(f"{API}/entries", headers=h).status_code == 403
    body = {"ids": [str(uuid.uuid4())]}
    assert client.post(f"{API}/approve", headers=h, json=body).status_code == 403
    assert client.get(f"{API}/entries").status_code == 401


@pytest.mark.usefixtures("email_off")
def test_admin_list_filters(
    client: TestClient, superuser_token_headers: dict[str, str]
) -> None:
    src = f"t-{uuid.uuid4().hex[:8]}"
    a, b = _email(), _email()
    _join(client, a, src=src)
    client.post(f"{API}/", json={"email": b, "platform": "android", "src": src})
    r = client.get(
        f"{API}/entries", headers=superuser_token_headers, params={"src": src}
    )
    assert r.status_code == 200
    assert r.json()["count"] == 2
    assert {e["email"] for e in r.json()["data"]} == {a, b}
    r = client.get(
        f"{API}/entries",
        headers=superuser_token_headers,
        params={"src": src, "platform": "android", "status": "waiting"},
    )
    assert [e["email"] for e in r.json()["data"]] == [b]


def _approve(client: TestClient, h: dict[str, str], *ids: uuid.UUID) -> dict[str, Any]:
    r = client.post(f"{API}/approve", headers=h, json={"ids": [str(i) for i in ids]})
    assert r.status_code == 200, r.text
    body: dict[str, Any] = r.json()
    return body


@pytest.mark.usefixtures("email_off")
def test_approve_with_email_off_records_approval_and_says_no_email_went(
    client: TestClient,
    db: Session,
    superuser_token_headers: dict[str, str],
    auth_cleanup: list[str],
) -> None:
    email = _email()
    auth_cleanup.append(email)
    _join(client, email)
    row = _entry(db, email)
    assert row is not None
    missing = uuid.uuid4()
    out = _approve(client, superuser_token_headers, row.id, missing)
    assert out["email_enabled"] is False and out["emails_sent"] == 0
    first, second = out["results"]
    assert first["outcome"] == "email_off" and first["status"] == "approved"
    assert "no email went out" in first["message"]
    assert second == {
        "id": str(missing),
        "email": None,
        "status": None,
        "outcome": "not_found",
        "message": "No such waitlist entry.",
    }
    row = _entry(db, email)
    assert row is not None and row.status == "approved" and row.approved_at
    # No account was made, so no set-password link was lost.
    assert supabase_auth.admin_get_user_id_by_email(email) is None


def test_approve_invites_and_the_link_sets_a_password(
    client: TestClient,
    db: Session,
    superuser_token_headers: dict[str, str],
    outbox: list[dict[str, str]],
    auth_cleanup: list[str],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(
        settings, "BETA_TESTFLIGHT_URL", "https://testflight.apple.com/join/abc"
    )
    email = _email()
    auth_cleanup.append(email)
    _join(client, email)
    row = _entry(db, email)
    assert row is not None
    outbox.clear()
    out = _approve(client, superuser_token_headers, row.id)
    assert out["emails_sent"] == 1
    assert out["results"][0]["outcome"] == "invited"
    assert out["results"][0]["status"] == "invited"
    (mail,) = outbox
    assert mail["to"] == email and mail["subject"].startswith("You're in")
    assert "https://testflight.apple.com/join/abc" in mail["html"]
    assert "Android: your link is on its way" in mail["html"]
    m = re.search(r"/beta/welcome\?t=([0-9a-f]+)", mail["html"])
    assert m, "the invite carries a set-password link"
    row = _entry(db, email)
    assert row is not None and row.status == "invited" and row.invited_at

    # What the welcome page does in the browser: exchange, then set.
    auth = settings.supabase_issuer
    key = {"apikey": settings.SUPABASE_ANON_KEY}
    v = httpx.post(
        f"{auth}/verify", headers=key, json={"type": "invite", "token_hash": m.group(1)}
    )
    assert v.status_code == 200, v.text
    token = v.json()["access_token"]
    p = httpx.put(
        f"{auth}/user",
        headers={**key, "Authorization": f"Bearer {token}"},
        json={"password": "Beta-pass-2026"},
    )
    assert p.status_code == 200, p.text


def test_approve_for_an_existing_account_asks_them_to_sign_in(
    client: TestClient,
    db: Session,
    superuser_token_headers: dict[str, str],
    outbox: list[dict[str, str]],
    auth_cleanup: list[str],
) -> None:
    email = _email()
    auth_cleanup.append(email)
    supabase_auth.admin_get_or_create_user(email, "Existing-pass-1")
    _join(client, email)
    row = _entry(db, email)
    assert row is not None
    outbox.clear()
    out = _approve(client, superuser_token_headers, row.id)
    assert out["results"][0]["outcome"] == "invited_existing_account"
    assert "/beta/welcome" not in outbox[0]["html"]
    assert "already have an Unfurl account" in outbox[0]["html"]


@pytest.mark.usefixtures("outbox")
def test_a_failed_invite_email_leaves_it_approved_and_says_so(
    client: TestClient,
    db: Session,
    superuser_token_headers: dict[str, str],
    auth_cleanup: list[str],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    email = _email()
    auth_cleanup.append(email)
    _join(client, email)
    row = _entry(db, email)
    assert row is not None

    def fail(**_: str) -> None:
        raise ConnectionError("smtp down")

    monkeypatch.setattr(services, "_send", fail)
    out = _approve(client, superuser_token_headers, row.id)
    assert out["emails_sent"] == 0
    assert out["results"][0]["outcome"] == "email_failed"
    row = _entry(db, email)
    assert row is not None and row.status == "approved"


def test_a_gotrue_failure_is_reported_not_swallowed(
    client: TestClient,
    db: Session,
    superuser_token_headers: dict[str, str],
    outbox: list[dict[str, str]],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    email = _email()
    _join(client, email)
    row = _entry(db, email)
    assert row is not None
    outbox.clear()

    def unreachable(_: str) -> str:
        raise httpx.ConnectError("auth server down")

    monkeypatch.setattr(services, "_invite_token", unreachable)
    out = _approve(client, superuser_token_headers, row.id)
    assert out["results"][0]["outcome"] == "invite_failed"
    assert outbox == []


# --- first sign-in -----------------------------------------------------------------


def _gotrue_user(email: str) -> uuid.UUID:
    return supabase_auth.admin_get_or_create_user(email, "Allow-list-pass-1")


def test_allowlist_on_refuses_an_unapproved_email(
    db: Session, monkeypatch: pytest.MonkeyPatch, auth_cleanup: list[str]
) -> None:
    monkeypatch.setattr(settings, "BETA_ALLOWLIST_ENABLED", True)
    email = _email()
    auth_cleanup.append(email)
    uid = _gotrue_user(email)
    with pytest.raises(HTTPException) as err:
        user_service.provision_user_from_claims(session=db, user_id=uid, email=email)
    assert err.value.status_code == 403
    assert "invite-only" in str(err.value.detail)
    db.rollback()


@pytest.mark.usefixtures("email_off")
def test_allowlist_on_admits_an_invited_email_and_marks_it_joined(
    client: TestClient,
    db: Session,
    monkeypatch: pytest.MonkeyPatch,
    auth_cleanup: list[str],
) -> None:
    email = _email()
    auth_cleanup.append(email)
    _join(client, email)
    row = _entry(db, email)
    assert row is not None
    row.status = "invited"
    db.add(row)
    db.commit()
    monkeypatch.setattr(settings, "BETA_ALLOWLIST_ENABLED", True)
    uid = _gotrue_user(email)
    user = user_service.provision_user_from_claims(session=db, user_id=uid, email=email)
    assert user.email == email
    row = _entry(db, email)
    assert row is not None and row.status == "joined"
    assert row.joined_at and row.confirmed_at


def test_allowlist_off_lets_anyone_in(db: Session, auth_cleanup: list[str]) -> None:
    assert settings.BETA_ALLOWLIST_ENABLED is False
    email = _email()
    auth_cleanup.append(email)
    uid = _gotrue_user(email)
    user = user_service.provision_user_from_claims(session=db, user_id=uid, email=email)
    assert user.id == uid


# --- pages and email plumbing ---------------------------------------------------------


def test_welcome_page_runs_only_its_own_script(client: TestClient) -> None:
    r = client.get(f"/beta/welcome?t={'a' * 56}")
    assert r.status_code == 200
    csp = r.headers["content-security-policy"]
    nonce = re.search(r"'nonce-([^']+)'", csp)
    assert nonce and f'nonce="{nonce.group(1)}"' in r.text
    assert "connect-src " in csp and "form-action 'none'" in csp
    assert r.headers["cache-control"] == "no-store"
    assert client.get("/beta/welcome?t=x").status_code == 404


def test_send_email_raises_when_smtp_refuses(monkeypatch: pytest.MonkeyPatch) -> None:
    from app.shared.utils import email as email_utils

    # Nothing listens on port 9: the send fails, and must not pass for sent.
    monkeypatch.setattr(settings, "SMTP_HOST", "127.0.0.1")
    monkeypatch.setattr(settings, "SMTP_PORT", 9)
    monkeypatch.setattr(settings, "SMTP_TLS", False)
    monkeypatch.setattr(settings, "EMAILS_FROM_EMAIL", "beta@example.com")
    with pytest.raises(email_utils.EmailSendError):
        email_utils.send_email(email_to="x@example.com", subject="s", html_content="h")


@pytest.mark.usefixtures("email_off")
def test_cli_lists_and_approves_with_email_off(
    client: TestClient,
    db: Session,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    from app.modules.waitlist import cli

    src = f"cli-{uuid.uuid4().hex[:8]}"
    email = _email()
    _join(client, email, src=src)
    assert cli.main(["list", "--src", src]) == 0
    assert email in capsys.readouterr().out
    row = _entry(db, email)
    assert row is not None
    monkeypatch.setattr(settings, "PUBLIC_API_URL", "https://api.example.com")
    # Exit 1: not every approval sent an email, and the output says why.
    assert cli.main(["approve", str(row.id)]) == 1
    out = capsys.readouterr().out
    assert "email_off" in out and "Email is OFF" in out
    row = _entry(db, email)
    assert row is not None and row.status == "approved"
