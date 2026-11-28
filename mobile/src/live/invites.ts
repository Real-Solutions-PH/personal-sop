// Invite links for any shareable thing (the server's `invites` module):
// make, list and cancel the links to one thing (`kind` + `objectId`), and
// preview and accept one by its token. Joint accounts and shared workouts
// both use these.
import { http as authHttp } from "./auth"
import { ApiError, type Http } from "./http"
import { syncNow } from "./runtime"

export type InviteState =
  | "open"
  | "used"
  | "expired"
  | "revoked"
  | "member"
  | "own"
  | "declined"

export interface InviteLink {
  id: string
  createdAt: string
  expiresAt: string
}

export interface CreatedLink extends InviteLink {
  url: string
}

export interface InviteSection {
  title: string
  lines: string[]
}

export interface InvitePreview {
  state: InviteState
  kind: string
  /** Absent: it does not expire (a share sent straight to one person). */
  expiresAt?: string
  inviter: { id: string; name: string; handle?: string }
  subject?: {
    title: string
    label: string
    points: string[]
    sections: InviteSection[]
    href: string
  }
}

export interface InviteAccepted {
  kind: string
  href: string
  joined: boolean
  /** What the kind's accept made (a shared routine's days), if anything. */
  result?: Record<string, unknown>
}

/** Why an accept failed, in words the screen shows. */
export type InviteError = "used" | "expired" | "revoked" | "own" | "missing"

interface WLink {
  id: string
  created_at: string
  expires_at: string
  url?: string
}

export interface WPreview {
  state: InviteState
  kind: string
  expires_at: string | null
  inviter: { id: string; name: string; handle: string | null }
  subject:
    | (Omit<NonNullable<InvitePreview["subject"]>, "sections"> & {
        sections?: InviteSection[]
      })
    | null
}

export interface WAccepted {
  kind: string
  href: string
  joined: boolean
  result?: Record<string, unknown> | null
}

const link = (w: WLink): InviteLink => ({
  id: w.id,
  createdAt: w.created_at,
  expiresAt: w.expires_at,
})

const defaults = (): { http: Http } => ({ http: authHttp })

export function previewFrom(w: WPreview): InvitePreview {
  return {
    state: w.state,
    kind: w.kind,
    ...(w.expires_at ? { expiresAt: w.expires_at } : {}),
    inviter: {
      id: w.inviter.id,
      name: w.inviter.name,
      handle: w.inviter.handle ?? undefined,
    },
    subject: w.subject
      ? { ...w.subject, sections: w.subject.sections ?? [] }
      : undefined,
  }
}

export function acceptedFrom(w: WAccepted): InviteAccepted {
  return {
    kind: w.kind,
    href: w.href,
    joined: w.joined,
    ...(w.result ? { result: w.result } : {}),
  }
}

export async function createLink(
  kind: string,
  objectId: string,
  deps: Partial<{ http: Http }> = {},
): Promise<CreatedLink> {
  const { http } = { ...defaults(), ...deps }
  const w = await http.request<WLink & { url: string }>("POST", "/invites", {
    kind,
    object_id: objectId,
  })
  return { ...link(w), url: w.url }
}

/** Links to this thing nobody has used yet. */
export async function pendingLinks(
  kind: string,
  objectId: string,
  deps: Partial<{ http: Http }> = {},
): Promise<InviteLink[]> {
  const { http } = { ...defaults(), ...deps }
  const out = await http.request<{ data: WLink[] }>(
    "GET",
    `/invites?kind=${encodeURIComponent(kind)}&object_id=${objectId}`,
  )
  return out.data.map(link)
}

export async function revokeLink(
  inviteId: string,
  deps: Partial<{ http: Http }> = {},
): Promise<void> {
  const { http } = { ...defaults(), ...deps }
  await http.request("POST", `/invites/${inviteId}/revoke`)
}

export async function previewInvite(
  token: string,
  deps: Partial<{ http: Http }> = {},
): Promise<InvitePreview> {
  const { http } = { ...defaults(), ...deps }
  const w = await http.request<WPreview>(
    "GET",
    `/invites/token/${encodeURIComponent(token)}`,
  )
  return previewFrom(w)
}

export async function acceptInvite(
  token: string,
  deps: Partial<{ http: Http }> = {},
): Promise<InviteAccepted> {
  const { http } = { ...defaults(), ...deps }
  const w = await http.request<WAccepted>(
    "POST",
    `/invites/token/${encodeURIComponent(token)}/accept`,
  )
  syncNow()
  return acceptedFrom(w)
}

/** The error code of a refused accept, if it is one the screen explains. */
export function inviteError(e: unknown): InviteError | null {
  const code = e instanceof ApiError ? e.code : ""
  return (
    (
      {
        invite_used: "used",
        invite_expired: "expired",
        invite_revoked: "revoked",
        own_invite: "own",
        invite_not_found: "missing",
        share_not_found: "missing",
      } as Record<string, InviteError>
    )[code] ?? null
  )
}
