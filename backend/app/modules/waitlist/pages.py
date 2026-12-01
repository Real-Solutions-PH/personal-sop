"""The two pages the beta emails link to, on the API host.

- ``/beta/confirm?t=…`` (E1): shows a Confirm button; only the button's
  ``POST`` confirms. Mail scanners open links with ``GET``, and a ``GET``
  that confirmed would make double opt-in prove nothing.
- ``/beta/welcome?t=…`` (E2): set your password. ``t`` is GoTrue's hashed
  invite token. Nothing is spent on load (scanners again): on submit the
  page exchanges it (``POST /auth/v1/verify``) and sets the password
  (``PUT /auth/v1/user``) against GoTrue's public URL, the same origin in
  production. The session it gets lives only in the page's memory and is
  signed out after. It never sees or sends anything else.

Kept out of the OpenAPI schema: pages, not API.
"""

import html
import json
import re
import secrets
from urllib.parse import urlsplit

from fastapi import APIRouter, Query
from fastapi.responses import HTMLResponse

from app.core.config import settings
from app.modules.waitlist import services
from app.shared.deps import SessionDep

router = APIRouter(tags=["waitlist"], include_in_schema=False)

# Confirm tokens (``services.new_token``) and GoTrue hashed tokens (hex).
TOKEN = re.compile(r"[A-Za-z0-9_-]{16,128}")

_STYLE = """
body{margin:0;font-family:-apple-system,system-ui,sans-serif;background:#f6f4ee;color:#1d2b22}
main{max-width:480px;margin:0 auto;padding:48px 16px;display:flex;flex-direction:column;gap:16px}
h1{font-size:22px;margin:0}
p{font-size:16px;line-height:1.5;margin:0}
.muted{opacity:.7;font-size:14px}
.btn{display:flex;align-items:center;justify-content:center;gap:8px;padding:14px;border:0;border-radius:12px;background:#2f6b4f;color:#fff;font:inherit;font-weight:600;text-decoration:none;cursor:pointer;width:100%}
.btn[disabled]{opacity:.6}
label{display:flex;flex-direction:column;gap:6px;font-size:14px;font-weight:600}
input{font:inherit;padding:12px;border-radius:10px;border:1px solid #b9c4bc;background:#fff;color:#1d2b22}
form{display:flex;flex-direction:column;gap:14px}
.msg{font-size:15px;padding:10px 12px;border-radius:10px;background:#fbe9e7;color:#7a2318}
.msg:empty{display:none}
ul{margin:0;padding-left:20px;line-height:1.7}
@media (prefers-color-scheme:dark){body{background:#121a15;color:#e8efe9}input{background:#1b251f;color:#e8efe9;border-color:#3a4a40}.msg{background:#3a1d19;color:#f6c9c1}}
"""


def _page(
    *, title: str, body: str, status: int = 200, csp: str | None = None
) -> HTMLResponse:
    doc = f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<meta name="referrer" content="no-referrer">
<title>{html.escape(title)} · Unfurl</title>
<style>{_STYLE}</style>
</head>
<body>
<main>
{body}
</main>
</body>
</html>
"""
    return HTMLResponse(
        doc,
        status_code=status,
        headers={
            "Content-Security-Policy": csp
            or (
                "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; "
                "form-action 'self'; frame-ancestors 'none'"
            ),
            "Cache-Control": "no-store",
            "Referrer-Policy": "no-referrer",
        },
    )


_DEAD_CONFIRM = (
    "<h1>This link doesn't work</h1>"
    "<p>It was already used, or it's older than two weeks. If you signed up, "
    "you're still on the list. Sign up again on the Unfurl website to get a "
    "new link.</p>"
)


@router.get("/beta/confirm", response_class=HTMLResponse)
def confirm_page(t: str = Query(default="")) -> HTMLResponse:
    if not TOKEN.fullmatch(t):
        return _page(title="Confirm", body=_DEAD_CONFIRM, status=404)
    action = html.escape(f"{services.CONFIRM_PATH}?t={t}")
    return _page(
        title="Confirm",
        body=(
            "<h1>Confirm your spot</h1>"
            "<p>One tap and you're on the Unfurl beta list. We let people in "
            "in small batches and email you when it's your turn.</p>"
            f'<form method="post" action="{action}">'
            '<button class="btn" type="submit">Confirm my email</button></form>'
        ),
    )


@router.post("/beta/confirm", response_class=HTMLResponse)
def confirm_submit(session: SessionDep, t: str = Query(default="")) -> HTMLResponse:
    if not TOKEN.fullmatch(t) or not services.confirm(session, t):
        return _page(title="Confirm", body=_DEAD_CONFIRM, status=404)
    return _page(
        title="Confirmed",
        body=(
            "<h1>You're confirmed</h1>"
            "<p>You're on the Unfurl beta list. We'll email you when it's your "
            "turn. Nothing else until then.</p>"
        ),
    )


def _app_links() -> str:
    def item(label: str, url: str | None) -> str:
        if url:
            return f'<li><a href="{html.escape(url)}">{html.escape(label)}</a></li>'
        return f"<li>{html.escape(label)}: the link is on its way by email.</li>"

    return (
        "<ul>"
        + item("iPhone, via TestFlight", settings.BETA_TESTFLIGHT_URL)
        + item("Android", settings.BETA_ANDROID_URL)
        + "</ul>"
    )


_WELCOME_JS = """
const AUTH = %(auth)s, KEY = %(key)s;
const t = new URLSearchParams(location.search).get("t") || "";
const form = document.getElementById("f"), msg = document.getElementById("msg");
const btn = document.getElementById("go");
let session = null;
function headers(token) {
  const h = {"Content-Type": "application/json"};
  if (KEY) h.apikey = KEY;
  if (token) h.Authorization = "Bearer " + token;
  return h;
}
async function body(r) { try { return await r.json(); } catch { return {}; } }
form.addEventListener("submit", async (e) => {
  e.preventDefault();
  msg.textContent = "";
  const p1 = form.p1.value, p2 = form.p2.value;
  if (p1.length < 8) { msg.textContent = "Use at least 8 characters."; return; }
  if (p1 !== p2) { msg.textContent = "The two passwords don't match."; return; }
  btn.disabled = true; btn.textContent = "Setting up your account…";
  try {
    if (!session) {
      const r = await fetch(AUTH + "/verify", {method: "POST", headers: headers(),
        body: JSON.stringify({type: "invite", token_hash: t})});
      if (!r.ok) {
        const d = await body(r);
        msg.textContent = d.error_code === "otp_expired"
          ? "This link has expired. Reply to the invite email and we'll send a new one."
          : "This link doesn't work any more. It may have been used already. Reply to the invite email and we'll send a new one.";
        btn.textContent = "Create my account"; return;
      }
      session = await r.json();
    }
    const r2 = await fetch(AUTH + "/user", {method: "PUT", headers: headers(session.access_token),
      body: JSON.stringify({password: p1})});
    if (!r2.ok) {
      const d = await body(r2);
      msg.textContent = d.error_code === "weak_password" && typeof d.msg === "string"
        ? d.msg : "Couldn't save your password. Try again.";
      btn.disabled = false; btn.textContent = "Create my account"; return;
    }
    fetch(AUTH + "/logout?scope=local", {method: "POST", headers: headers(session.access_token)}).catch(() => {});
    document.getElementById("who").textContent = (session.user && session.user.email) || "your email";
    form.hidden = true;
    document.getElementById("done").hidden = false;
  } catch {
    msg.textContent = "Couldn't reach Unfurl. Check your connection and try again.";
    btn.disabled = false; btn.textContent = "Create my account";
  }
});
"""


def _js_literal(value: str) -> str:
    return json.dumps(value).replace("<", "\\u003c")


@router.get("/beta/welcome", response_class=HTMLResponse)
def welcome_page(t: str = Query(default="")) -> HTMLResponse:
    if not TOKEN.fullmatch(t):
        return _page(
            title="Welcome",
            status=404,
            body=(
                "<h1>This link isn't complete</h1>"
                "<p>Open the link from your invite email again, or reply to "
                "it and we'll send a new one.</p>"
            ),
        )
    auth = settings.supabase_issuer.rstrip("/")
    parts = urlsplit(auth)
    auth_origin = f"{parts.scheme}://{parts.netloc}"
    nonce = secrets.token_urlsafe(16)
    script = _WELCOME_JS % {
        "auth": _js_literal(auth),
        "key": _js_literal(settings.SUPABASE_ANON_KEY),
    }
    body = f"""<h1>Welcome to the Unfurl beta</h1>
<form id="f" novalidate>
<p>Choose a password for your account. You'll use it to sign in on the app.</p>
<label>Password<input name="p1" type="password" autocomplete="new-password" minlength="8" required placeholder="At least 8 characters"></label>
<label>Password again<input name="p2" type="password" autocomplete="new-password" minlength="8" required placeholder="Same as above"></label>
<p id="msg" class="msg" role="alert" aria-live="polite"></p>
<button id="go" class="btn" type="submit">Create my account</button>
</form>
<section id="done" hidden>
<p><strong>Your account is ready.</strong> Sign in on the app with <strong id="who"></strong> and the password you just chose.</p>
<p>Get the app:</p>
{_app_links()}
<p class="muted">Then open Fern and say your day in one sentence.</p>
</section>
<script nonce="{nonce}">{script}</script>"""
    csp = (
        f"default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-{nonce}'; "
        f"connect-src {auth_origin}; base-uri 'none'; form-action 'none'; "
        "frame-ancestors 'none'"
    )
    return _page(title="Welcome", body=body, csp=csp)
