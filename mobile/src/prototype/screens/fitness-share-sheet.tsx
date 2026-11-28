// "Share" on a workout template and on the Weekly routine: a sheet with
// "Add a friend" (pick people you follow or who follow you; they accept it
// from Activity) and "Invite with a link" (copy it or use the share sheet;
// the links still waiting are listed and can be cancelled). Whoever
// accepts gets a copy of their own (live/workout-shares.ts).
import { getConnectivity } from "@domain/lib/platform"
import * as Clipboard from "expo-clipboard"
import {
  Check,
  Clock,
  Copy as CopyIcon,
  Link2,
  LinkIcon,
  Share2,
  UserPlus,
  X,
} from "lucide-react-native"
import { useCallback, useEffect, useState } from "react"
import { Share, View } from "react-native"
import { liveMode } from "@/live/config"
import type { InviteLink } from "@/live/invites"
import type { ShareWhat } from "@/live/workout-shares"
import { FrameSkeleton } from "../deferred"
import { Copy, IconTap, Line, SmallButton } from "../native-kit"
import { useTheme } from "../theme"
import { Button, Sheet } from "../ui"
import { PeoplePicker } from "./finance-shared-groups"
import { until } from "./people-kit"

const invites = () =>
  require("@/live/invites") as typeof import("@/live/invites")
const shares = () =>
  require("@/live/workout-shares") as typeof import("@/live/workout-shares")

type Note = { ok: boolean; text: string }

/** Why a share call failed, in words. */
function failure(e: unknown): string {
  const code =
    e && typeof e === "object" && "code" in e ? String(e.code) : undefined
  if (code === "routine_empty")
    return "Pick a workout for at least one day first."
  if (code === "template_not_found")
    return "It hasn't synced yet. Try again in a moment."
  if (code === "not_connected")
    return "You can only add people you follow or who follow you."
  return getConnectivity()
    ? "That didn't go through. Try again."
    : "You're offline. Sharing needs a connection."
}

/** The header's Share button and its sheet. Off the live app (the demo),
 * there is no one to share with, so nothing shows. */
export function ShareWorkout({
  what,
  name,
}: {
  /** Read when the sheet opens (the routine's week as it is then). */
  what: () => ShareWhat
  /** What's shared, as people read it ("Push day", "your week"). */
  name: string
}) {
  const [open, setOpen] = useState(false)
  if (!liveMode) return null
  return (
    <>
      <IconTap
        size={40}
        icon={Share2}
        label={`Share ${name}`}
        onPress={() => setOpen(true)}
      />
      {open && (
        <ShareSheet what={what} name={name} onClose={() => setOpen(false)} />
      )}
    </>
  )
}

function ShareSheet({
  what,
  name,
  onClose,
}: {
  what: () => ShareWhat
  name: string
  onClose: () => void
}) {
  const t = useTheme(),
    // What links point at; read once per opening.
    [shared] = useState(what),
    [target, setTarget] = useState<{ id: string; inviteKind: string } | null>(
      null,
    ),
    [links, setLinks] = useState<InviteLink[] | null>(null),
    [linksFailed, setLinksFailed] = useState<string | null>(null),
    [picking, setPicking] = useState(false),
    [who, setWho] = useState<string[]>([]),
    [link, setLink] = useState<{ id: string; url: string } | null>(null),
    [busy, setBusy] = useState(false),
    [note, setNote] = useState<Note | null>(null)
  const routine = shared.kind === "routine"
  const load = useCallback(() => {
    setLinksFailed(null)
    setLinks(null)
    shares()
      .linkTarget(shared)
      .then(async (tg) => {
        setTarget(tg)
        setLinks(await invites().pendingLinks(tg.inviteKind, tg.id))
      })
      .catch((e) => setLinksFailed(failure(e)))
  }, [shared])
  useEffect(() => load(), [load])
  const run = async (what: () => Promise<string>) => {
    setBusy(true)
    setNote(null)
    try {
      setNote({ ok: true, text: await what() })
    } catch (e) {
      setNote({ ok: false, text: failure(e) })
    } finally {
      setBusy(false)
    }
  }
  const makeLink = () =>
    run(async () => {
      const tg = target ?? (await shares().linkTarget(shared))
      setTarget(tg)
      const l = await invites().createLink(tg.inviteKind, tg.id)
      setLink({ id: l.id, url: l.url })
      setLinks(await invites().pendingLinks(tg.inviteKind, tg.id))
      return "Link ready. It works once, for 7 days."
    })
  const send = () =>
    run(async () => {
      setPicking(false)
      const n = await shares().sendShare(shared, who)
      const people = who.length === 1 ? "them" : `all ${who.length}`
      return n === who.length
        ? `Sent. They'll find it in Activity.`
        : n === 0
          ? `Already waiting for ${people} to accept.`
          : `Sent to ${n}. The others already have it waiting.`
    })
  return (
    <Sheet
      title={picking ? "Add a friend" : `Share ${name}`}
      open
      onClose={onClose}
      onBack={picking ? () => setPicking(false) : undefined}
    >
      {picking ? (
        <View style={{ gap: 12 }} testID="workout-share-pick">
          <Copy size={13} muted>
            They'll get it in Activity, to accept or decline.
          </Copy>
          <PeoplePicker open={picking} picked={who} onChange={setWho} />
          <Button icon={UserPlus} disabled={!who.length || busy} onPress={send}>
            {who.length ? `Send to ${who.length}` : "Pick who to send it to"}
          </Button>
        </View>
      ) : (
        <View style={{ gap: 12 }} testID="workout-share-sheet">
          <Copy size={13} muted>
            {routine
              ? "They get their own copy of each workout in your week, and choose whether it replaces their week. They log their own workouts; your weights stay yours."
              : "They get their own copy: the exercises, sets and rep ranges. They log their own workouts; your weights stay yours."}
          </Copy>
          <Line style={{ gap: 8 }}>
            <View style={{ flex: 1 }}>
              <Button
                small
                icon={UserPlus}
                disabled={busy}
                onPress={() => {
                  setWho([])
                  setNote(null)
                  setPicking(true)
                }}
              >
                Add a friend
              </Button>
            </View>
            <View style={{ flex: 1 }}>
              <Button
                small
                tone="quiet"
                icon={Link2}
                disabled={busy}
                onPress={makeLink}
              >
                Invite with a link
              </Button>
            </View>
          </Line>
          {link && (
            <View
              testID="workout-share-link"
              style={{
                padding: 12,
                borderRadius: 12,
                backgroundColor: t.soft,
                gap: 8,
              }}
            >
              <Copy size={12} style={{ color: t.text }}>
                {link.url}
              </Copy>
              <Line style={{ gap: 8 }}>
                <SmallButton
                  icon={CopyIcon}
                  onPress={() => {
                    void Clipboard.setStringAsync(link.url)
                    setNote({ ok: true, text: "Link copied" })
                  }}
                >
                  Copy link
                </SmallButton>
                <SmallButton
                  quiet
                  icon={Share2}
                  onPress={() =>
                    void Share.share({
                      message: routine
                        ? `Train my weekly routine with me on Unfurl: ${link.url}`
                        : `Try my workout "${name}" on Unfurl: ${link.url}`,
                    }).catch(() => {})
                  }
                >
                  Share
                </SmallButton>
              </Line>
            </View>
          )}
          {note && (
            <Line style={{ gap: 6 }} testID="workout-share-note">
              {note.ok ? (
                <Check size={14} color={t.good} />
              ) : (
                <X size={14} color={t.bad} />
              )}
              <Copy
                size={13}
                style={{ color: note.ok ? t.good : t.bad, flex: 1 }}
              >
                {note.text}
              </Copy>
            </Line>
          )}
          <View style={{ gap: 4 }} testID="workout-share-links">
            <Copy size={12} muted>
              Links waiting to be used
            </Copy>
            {linksFailed ? (
              <View style={{ gap: 8, paddingVertical: 4 }}>
                <Copy size={13} style={{ color: t.bad }}>
                  {linksFailed}
                </Copy>
                <SmallButton icon={Clock} onPress={load}>
                  Try again
                </SmallButton>
              </View>
            ) : links === null ? (
              <FrameSkeleton height={40} />
            ) : links.length ? (
              links.map((l) => (
                <Line key={l.id} style={{ paddingVertical: 6, gap: 8 }}>
                  <LinkIcon size={16} color={t.muted} />
                  <Copy size={13} style={{ flex: 1 }}>
                    {until(l.expiresAt)}
                  </Copy>
                  <IconTap
                    icon={X}
                    label="Cancel this link"
                    onPress={() =>
                      run(async () => {
                        await invites().revokeLink(l.id)
                        setLinks((now) =>
                          (now ?? []).filter((x) => x.id !== l.id),
                        )
                        setLink((now) => (now?.id === l.id ? null : now))
                        return "Link cancelled"
                      })
                    }
                  />
                </Line>
              ))
            ) : (
              <Line style={{ gap: 8, paddingVertical: 6 }}>
                <LinkIcon size={16} color={t.muted} />
                <Copy size={13} muted style={{ flex: 1 }}>
                  None. A link works once, for 7 days.
                </Copy>
              </Line>
            )}
          </View>
        </View>
      )}
    </Sheet>
  )
}
