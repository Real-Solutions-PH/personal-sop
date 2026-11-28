// Sharing a workout template or the weekly routine (backend
// app/modules/fitness/sharing.py). What it gives is a copy: the server
// makes the recipient's own templates on accept. The week itself lives on
// the phone, so a routine's accept returns its seven days mapped to the
// copies, and the app applies them (`applyAccepted`).
//
// Two ways to send: straight to friends (`sendShare`, an Activity
// notification, accepted at /fitness/shared/<id>), or an invite link
// (`linkTarget` gives what links point at; then invites.ts).
import { applySharedWeek } from "@domain/fitness/actions"
import { http as authHttp } from "./auth"
import type { Http } from "./http"
import {
  acceptedFrom,
  type InviteAccepted,
  type InvitePreview,
  previewFrom,
  type WAccepted,
  type WPreview,
} from "./invites"
import { syncNow } from "./runtime"

export const TEMPLATE_INVITE_KIND = "fitness_template"
export const ROUTINE_INVITE_KIND = "fitness_routine"
export const WORKOUT_INVITE_KINDS = [TEMPLATE_INVITE_KIND, ROUTINE_INVITE_KIND]

/** What is shared: one template, or the week (Monday first, a template id
 * or null for rest, as the phone holds it now). */
export type ShareWhat =
  | { kind: "template"; templateId: string }
  | { kind: "routine"; week: (string | null)[] }

const defaults = (): { http: Http } => ({ http: authHttp })

const body = (w: ShareWhat) =>
  w.kind === "template"
    ? { kind: "template", template_id: w.templateId }
    : { kind: "routine", week: w.week }

/** What this share's invite links point at (`invites.createLink(kind, id)`).
 * For the routine, it also refreshes the week its open links hand over. */
export async function linkTarget(
  what: ShareWhat,
  deps: Partial<{ http: Http }> = {},
): Promise<{ id: string; inviteKind: string }> {
  const { http } = { ...defaults(), ...deps }
  const w = await http.request<{ id: string; invite_kind: string }>(
    "POST",
    "/fitness/shares/package",
    body(what),
  )
  return { id: w.id, inviteKind: w.invite_kind }
}

/** Send it straight to friends. Returns how many got a new share (one
 * still waiting on theirs isn't sent twice). */
export async function sendShare(
  what: ShareWhat,
  memberIds: string[],
  deps: Partial<{ http: Http }> = {},
): Promise<number> {
  const { http } = { ...defaults(), ...deps }
  const w = await http.request<{ sent: number }>(
    "POST",
    "/fitness/shares/send",
    { ...body(what), member_ids: memberIds },
  )
  return w.sent
}

export async function previewShare(
  shareId: string,
  deps: Partial<{ http: Http }> = {},
): Promise<InvitePreview> {
  const { http } = { ...defaults(), ...deps }
  return previewFrom(
    await http.request<WPreview>("GET", `/fitness/shares/${shareId}`),
  )
}

export async function acceptShare(
  shareId: string,
  deps: Partial<{ http: Http }> = {},
): Promise<InviteAccepted> {
  const { http } = { ...defaults(), ...deps }
  const w = await http.request<WAccepted>(
    "POST",
    `/fitness/shares/${shareId}/accept`,
  )
  syncNow()
  return acceptedFrom(w)
}

export async function declineShare(
  shareId: string,
  deps: Partial<{ http: Http }> = {},
): Promise<void> {
  const { http } = { ...defaults(), ...deps }
  await http.request("POST", `/fitness/shares/${shareId}/decline`)
}

/** The accepted share's days, as the server mapped them to the copies. */
export function acceptedWeek(r: InviteAccepted): (string | null)[] | null {
  const week = r.result?.week
  if (!Array.isArray(week) || week.length !== 7) return null
  return week.map((d) => (typeof d === "string" ? d : null))
}

/** The accepted templates (the copies, or a built-in one's own id). */
export function acceptedTemplates(r: InviteAccepted): string[] {
  const ids = r.result?.template_ids
  return Array.isArray(ids) ? ids.filter((x) => typeof x === "string") : []
}

/** Finish an accept on the phone: a routine's week replaces the person's
 * own when they chose so (or had none). Returns where to go next. */
export function applyAccepted(
  r: InviteAccepted,
  mode: "replace" | "add",
): string {
  const week = acceptedWeek(r)
  if (week) {
    applySharedWeek(week, mode)
    return "/fitness/routine"
  }
  // The list, not the copy itself: the copy arrives with the next pull.
  return acceptedTemplates(r).length ? "/fitness/templates" : r.href
}
