// Joint accounts' online-only calls: the owner shares an account with
// people they're connected with, removes people, and hands out invite
// links; anyone opening a link reads what it invites to and accepts it.
// Everything a member does inside a joint account (accept an invite from
// the inbox, log a transaction, leave) goes through sync actions instead
// (mappers/shared.ts). After a call here, a pull brings the new view.
//
// Invite links are the generic ``/invites`` API (backend
// app/modules/invites): ``kind`` + ``object_id`` name what a link is for.

import type { JointRecord, SharedAccount } from "@domain/finance/joint"
import { http as authHttp } from "./auth"
import type { Http } from "./http"
import type { CreatedLink, InviteLink } from "./invites"
import * as invites from "./invites"
import { accountFromRow, jointRecord } from "./mappers/shared"
import { syncNow } from "./runtime"

export const ACCOUNT_INVITE_KIND = "finance_account"

export type {
  CreatedLink,
  InviteAccepted,
  InviteError,
  InviteLink,
  InvitePreview,
  InviteState,
} from "./invites"
export { acceptInvite, inviteError, previewInvite, revokeLink } from "./invites"

const defaults = (): { http: Http } => ({ http: authHttp })

/** One joint account straight from the server: the owner's own (before
 * or after sharing it), or one just joined whose synced view hasn't
 * arrived yet. */
export async function fetchAccount(
  accountId: string,
  deps: Partial<{ http: Http }> = {},
): Promise<SharedAccount> {
  const { http } = { ...defaults(), ...deps }
  const w = await http.request<Record<string, unknown>>(
    "GET",
    `/finance/shared/accounts/${accountId}`,
  )
  const out = accountFromRow({
    kind: "account",
    id: `fetched:${accountId}`,
    object_id: accountId,
    role: w.role,
    status: w.my_status,
    data: w,
  })
  if (!out) throw new Error("not a joint account")
  return out
}

/** Older transactions than the synced view holds, newest first. */
export async function olderRecords(
  accountId: string,
  skip: number,
  deps: Partial<{ http: Http }> = {},
): Promise<{ records: JointRecord[]; total: number }> {
  const { http } = { ...defaults(), ...deps }
  const w = await http.request<{
    data: Record<string, unknown>[]
    count: number
  }>(
    "GET",
    `/finance/shared/accounts/${accountId}/records?skip=${skip}&limit=100`,
  )
  return { records: w.data.map(jointRecord), total: w.count }
}

/** The owner invites people they follow or who follow them. */
export async function shareAccount(
  accountId: string,
  memberIds: string[],
  deps: Partial<{ http: Http }> = {},
): Promise<void> {
  const { http } = { ...defaults(), ...deps }
  await http.request("POST", `/finance/shared/accounts/${accountId}/share`, {
    member_ids: memberIds,
  })
  syncNow()
}

/** The owner takes someone out (an invite still pending, or a member). */
export async function removeMember(
  accountId: string,
  userId: string,
  deps: Partial<{ http: Http }> = {},
): Promise<void> {
  const { http } = { ...defaults(), ...deps }
  await http.request(
    "POST",
    `/finance/shared/accounts/${accountId}/members/${userId}/remove`,
  )
  syncNow()
}

/** A new invite link to this joint account. */
export function createLink(
  accountId: string,
  deps: Partial<{ http: Http }> = {},
): Promise<CreatedLink> {
  return invites.createLink(ACCOUNT_INVITE_KIND, accountId, deps)
}

/** Links to this account nobody has used yet. */
export function pendingLinks(
  accountId: string,
  deps: Partial<{ http: Http }> = {},
): Promise<InviteLink[]> {
  return invites.pendingLinks(ACCOUNT_INVITE_KIND, accountId, deps)
}
