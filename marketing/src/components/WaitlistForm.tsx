"use client"

import {
  ArrowRight,
  Check,
  CircleAlert,
  CircleCheck,
  Info,
  Lock,
  MailCheck,
} from "lucide-react"
import { type FormEvent, useEffect, useState } from "react"
import { BROWSER_VERSION, CTA, SITE, WAITLIST } from "@/config/site"

type Platform = "ios" | "android" | "browser"

type State =
  | { kind: "idle" }
  | { kind: "sending" }
  | {
      kind: "done"
      email: string
      browser: boolean
      // "email": a confirm link is on its way (to a new or unconfirmed
      // address); "off": the server sends no confirm email right now.
      confirmation: "email" | "off"
    }
  | { kind: "error"; message: string; field?: "email" | "platform" }
  | { kind: "stub" }

const PLATFORMS: { value: Platform; label: string }[] = [
  { value: "ios", label: "iPhone" },
  { value: "android", label: "Android" },
  { value: "browser", label: "Neither, a browser" },
]

// The ?src= tag a post's link carries (x-beta, reddit-productivity), as the
// API accepts it. Anything else is dropped rather than failing the sign-up.
function pageSrc(): string | undefined {
  const raw = new URLSearchParams(window.location.search).get("src")
  const src = raw?.trim().toLowerCase()
  return src && /^[a-z0-9][a-z0-9_.-]{0,63}$/.test(src) ? src : undefined
}

// The waitlist form. It POSTs {email, platform, src, browserVersion,
// marketingConsent} to WAITLIST.endpoint and only says "you're on the list"
// once the API accepted it. With the endpoint set to null it says sign-ups
// aren't connected and offers email instead; it never shows a success it did
// not earn. browserVersion is the demand signal for the unbuilt browser
// version. Marketing consent starts unticked and is optional: joining the
// beta never depends on it.
export function WaitlistForm() {
  const [state, setState] = useState<State>({ kind: "idle" })
  const [browser, setBrowser] = useState(false)
  const [platform, setPlatform] = useState<Platform | null>(null)
  const [consent, setConsent] = useState(false)

  // The "join that list" link under every primary button lands on
  // #browser-list and arrives with the box already ticked.
  useEffect(() => {
    const sync = () => {
      if (window.location.hash === "#browser-list") setBrowser(true)
    }
    sync()
    window.addEventListener("hashchange", sync)
    return () => window.removeEventListener("hashchange", sync)
  }, [])

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const email = String(new FormData(e.currentTarget).get("email") ?? "")
      .trim()
      .toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setState({
        kind: "error",
        field: "email",
        message: "That email looks incomplete. Check it and try again.",
      })
      return
    }
    if (!platform) {
      setState({
        kind: "error",
        field: "platform",
        message:
          "Pick what you'd use it on, so your invite has the right link.",
      })
      return
    }
    if (!WAITLIST.endpoint) {
      setState({ kind: "stub" })
      return
    }
    const wantsBrowser = browser || platform === "browser"
    setState({ kind: "sending" })
    try {
      const res = await fetch(WAITLIST.endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email,
          platform,
          src: pageSrc(),
          browserVersion: wantsBrowser,
          marketingConsent: consent,
        }),
      })
      if (res.status === 429) {
        setState({
          kind: "error",
          message:
            "Too many tries from this connection. Wait a minute, then try again.",
        })
        return
      }
      if (res.status === 422) {
        setState({
          kind: "error",
          field: "email",
          message: "That email doesn't look right. Check it and try again.",
        })
        return
      }
      if (!res.ok) throw new Error(String(res.status))
      const body = (await res.json()) as { confirmation?: string }
      setState({
        kind: "done",
        email,
        browser: wantsBrowser,
        confirmation: body.confirmation === "email" ? "email" : "off",
      })
    } catch {
      setState({
        kind: "error",
        message:
          "Couldn't add you just now. Check your connection and try again.",
      })
    }
  }

  const done = state.kind === "done"

  return (
    <form className="waitlist" onSubmit={onSubmit} noValidate>
      <label htmlFor="email">Your email</label>
      <div className="field-row">
        <input
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          inputMode="email"
          placeholder="e.g. alex@example.com"
          required
          aria-describedby="waitlist-msg"
          aria-invalid={
            state.kind === "error" && state.field === "email" ? true : undefined
          }
        />
        <button
          type="submit"
          className="btn btn-primary"
          disabled={state.kind === "sending" || done}
        >
          {state.kind === "sending"
            ? "Adding you…"
            : done
              ? "Added"
              : CTA.primaryLabel}
          {done ? <Check aria-hidden /> : <ArrowRight aria-hidden />}
        </button>
      </div>
      <fieldset
        className={`iv-q waitlist-platform ${
          state.kind === "error" && state.field === "platform" ? "miss" : ""
        }`}
        aria-describedby="waitlist-msg"
      >
        <legend>What would you use it on?</legend>
        <div className="iv-choices">
          {PLATFORMS.map((p) => (
            <label key={p.value} className="iv-choice">
              <input
                className="sr-only"
                type="radio"
                name="platform"
                value={p.value}
                checked={platform === p.value}
                onChange={() => setPlatform(p.value)}
              />
              {platform === p.value && <Check aria-hidden />}
              {p.label}
            </label>
          ))}
        </div>
      </fieldset>
      {BROWSER_VERSION.listed && platform !== "browser" && (
        <label className="iv-check browser-check" id="browser-list">
          <input
            className="sr-only"
            type="checkbox"
            name="browserVersion"
            checked={browser}
            onChange={(e) => setBrowser(e.target.checked)}
          />
          <span className="box" aria-hidden="true">
            {browser && <Check />}
          </span>
          Also tell me about a browser version for any computer. It isn't built
          yet.
        </label>
      )}
      <label className="iv-check consent-check">
        <input
          className="sr-only"
          type="checkbox"
          name="marketingConsent"
          checked={consent}
          onChange={(e) => setConsent(e.target.checked)}
        />
        <span className="box" aria-hidden="true">
          {consent && <Check />}
        </span>
        Also send me Unfurl news, about once a month. Unsubscribe any time.
      </label>
      <div id="waitlist-msg" aria-live="polite">
        {state.kind === "done" && state.confirmation === "email" && (
          <p className="form-msg" data-tone="good">
            <MailCheck aria-hidden />
            <span>
              Check {state.email} for a confirm link from Unfurl (it can take a
              few minutes; look in spam too). Tap it to hold your spot
              {state.browser ? " for the app and the browser version" : ""}.{" "}
              <a href="/research/">Got 10 minutes? Help shape Unfurl.</a>
            </span>
          </p>
        )}
        {state.kind === "done" && state.confirmation === "off" && (
          <p className="form-msg" data-tone="good">
            <CircleCheck aria-hidden />
            <span>
              You're on the list as {state.email}
              {state.browser ? ", for the app and the browser version" : ""}.
              One email when your invite is ready.{" "}
              <a href="/research/">Got 10 minutes? Help shape Unfurl.</a>
            </span>
          </p>
        )}
        {state.kind === "error" && (
          <p className="form-msg" data-tone="bad">
            <CircleAlert aria-hidden /> {state.message}
          </p>
        )}
        {state.kind === "stub" && (
          <p className="form-msg" data-tone="info" data-stub="waitlist">
            <Info aria-hidden />
            <span>
              {SITE.contactEmailLive ? (
                <>
                  Sign-ups aren't connected yet. Email{" "}
                  <a
                    href={`mailto:${SITE.contactEmail}?subject=Unfurl%20waitlist`}
                  >
                    {SITE.contactEmail}
                  </a>{" "}
                  to ask for an invite.
                </>
              ) : (
                <>Sign-ups open soon; nothing was saved. Please check back.</>
              )}{" "}
              Meanwhile, <a href="/research/">help shape Unfurl</a> in 10
              minutes.
            </span>
          </p>
        )}
      </div>
      <p className="reassure">
        <Lock aria-hidden /> One email when your invite is ready. No spam, no
        sharing; news only if you tick the box.
      </p>
    </form>
  )
}
