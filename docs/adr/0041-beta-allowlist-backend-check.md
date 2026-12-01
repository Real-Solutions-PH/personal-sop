# ADR-0041 — Closed-beta allowlist is a backend check at first sign-in, behind a flag

- **Date:** 2026-12-01
- **Status:** accepted
- **Deciders:** Kai (closed-beta plan, 2026-12-01); build session

## Context

The closed beta lets people in from the waitlist in batches (`backend/app/modules/waitlist`). Sign-up in production is open to anyone (`GOTRUE_DISABLE_SIGNUP: "false"` in `infra/lib/prod-stack.ts`). For the beta, an account whose email the waitlist has not approved must not get in. Three ways to enforce that:

1. **`GOTRUE_DISABLE_SIGNUP=true`.** GoTrue refuses every sign-up; admin-created accounts (the invite) still work. But it also blocks a new Apple or Google sign-in for an approved person whose account was created by the invite with a different identity, and it is all-or-nothing: no exceptions without redeploying GoTrue.
2. **GoTrue's before-user-created hook** calling a backend endpoint. The account is never created. It needs a GoTrue version with that hook, a signed webhook between GoTrue and the API, and the API reachable from GoTrue at sign-up time; if the API is down, sign-up fails.
3. **A backend check when an account first uses the API.** The backend already creates its own user row on an account's first request (`provision_user_from_claims`). With the flag on, that step refuses (403) an email the waitlist has not approved.

## Decision

Option 3. `settings.BETA_ALLOWLIST_ENABLED` (default **off**, so deploying this changes nothing in production). When on, `waitlist.services.admit_new_user` runs inside `provision_user_from_claims`, before the user row is written:

- an email whose waitlist entry is `approved`, `invited` or `joined` gets in, and its entry becomes `joined`;
- the bootstrap superuser (`FIRST_SUPERUSER`) gets in;
- anyone else gets 403 with "Unfurl is invite-only during the beta. Join the waitlist…".

Accounts that already have a user row (everyone who used the app before the flag) are never re-checked. With the flag off, the same step still marks an approved or invited entry `joined`.

It works with any GoTrue version, needs no new network path, covers email, Apple and Google sign-ins alike (all reach the backend the same way), and is tested in the backend suite.

## Constitution clause deviated from

None.

## Consequences

**Positive:**
- One switch, off by default, flipped per environment with no GoTrue redeploy.
- Every sign-in method is covered by the same check.

**Negative:**
- A refused person still ends up with a GoTrue account (no backend user row, no data). They can sign in to GoTrue but every API call answers 403. Harmless, but the auth user list will hold them; they can be deleted from GoTrue, or let in later by approving their waitlist entry.
- The mobile app has to show the 403's message on first sign-in rather than a generic error (not changed here).

**Follow-ups:**
- Show the closed-beta 403 message on the app's sign-up and first sign-in screens.
- If refused accounts pile up, revisit option 2 (the GoTrue hook) so they are never created.
