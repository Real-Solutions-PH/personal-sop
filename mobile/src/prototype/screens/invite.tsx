// The accept screen for anything shared with you: an invite link
// (/social/invite/<token>; /finance/invite/<token> for links opened before
// it moved) or a workout share sent straight to you (/fitness/shared/<id>).
// It renders only what the server's preview says (`subject`: title, label,
// points, sections), so any kind shows; a kind adds its celebration, its
// way home and, for a weekly routine, the "Replace my week" choice.
import { hasRoutine } from "@domain/fitness/actions"
import { fitStore } from "@domain/fitness/store"
import { getConnectivity } from "@domain/lib/platform"
import {
  CalendarCheck,
  CalendarSync,
  Check,
  Clock,
  LayoutList,
  ListPlus,
  ShieldX,
  TimerOff,
  UserCheck,
  X,
} from "lucide-react-native"
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react"
import { View } from "react-native"
import { liveMode } from "@/live/config"
import type { InviteAccepted, InvitePreview } from "@/live/invites"
import { BigMoment, useMomentTimer } from "../big-moment"
import { FrameSkeleton } from "../deferred"
import { Copy, Frame, Line } from "../native-kit"
import { go } from "../navigation"
import { useTheme } from "../theme"
import { Button, Empty, Screen } from "../ui"
import { Faces, Points, until } from "./people-kit"

const invites = () =>
  require("@/live/invites") as typeof import("@/live/invites")
const shares = () =>
  require("@/live/workout-shares") as typeof import("@/live/workout-shares")

type Source = { token: string; finance?: boolean } | { shareId: string }
type WeekMode = "replace" | "add"

interface Kind {
  home: string
  homeLabel: string
  busy: string
  /** The celebration once accepted. */
  moment: (title: string, who: string) => { label: string; detail: string }
  badge: (color: string) => ReactNode
  tint: "fin" | "fit"
  /** Where to go after (and anything left to do on the phone). */
  finish: (r: InviteAccepted, mode: WeekMode) => string
}

const FINANCE: Kind = {
  home: "/finance",
  homeLabel: "Go to Finance",
  busy: "Joining…",
  moment: (_title, who) => ({
    label: "You're in",
    detail: `You and ${who} now run this account together.`,
  }),
  badge: (c) => <UserCheck size={34} color={c} />,
  tint: "fin",
  finish: (r) => r.href,
}

const workout = (routine: boolean): Kind => ({
  home: "/fitness",
  homeLabel: "Go to Fitness",
  busy: "Adding…",
  moment: (_title, who) => ({
    label: routine ? "Week added" : "Workout added",
    detail: routine
      ? `${who}'s workouts are in your Templates. Train them your way.`
      : `It's in your Templates, from ${who}. Train it your way.`,
  }),
  badge: (c) =>
    routine ? (
      <CalendarCheck size={34} color={c} />
    ) : (
      <LayoutList size={34} color={c} />
    ),
  tint: "fit",
  finish: (r, mode) => shares().applyAccepted(r, mode),
})

const KINDS: Record<string, Kind> = {
  finance_account: FINANCE,
  fitness_template: workout(false),
  fitness_routine: workout(true),
}

type Dead = "used" | "expired" | "revoked" | "missing" | "declined"

const DEAD: Record<
  Dead,
  { icon: typeof X; title: string; detail: (who: string) => string }
> = {
  used: {
    icon: UserCheck,
    title: "This invite was already used",
    detail: (who) => `Each link works once. Ask ${who} to send you a new one.`,
  },
  expired: {
    icon: TimerOff,
    title: "This invite has expired",
    detail: (who) => `Links last 7 days. Ask ${who} for a new one.`,
  },
  revoked: {
    icon: ShieldX,
    title: "This invite was cancelled",
    detail: (who) => `${who} cancelled this link. Ask them for a new one.`,
  },
  missing: {
    icon: ShieldX,
    title: "This invite doesn't work",
    detail: () =>
      "It may be incomplete, or what was shared is gone. Ask for a new one.",
  },
  declined: {
    icon: X,
    title: "You declined this",
    detail: (who) => `Ask ${who} to share it again if you change your mind.`,
  },
}

/** What the thing holds (a workout's exercises, a week's days). Every line
 * wraps: names are never cut. */
function Sections({
  sections,
}: {
  sections: NonNullable<InvitePreview["subject"]>["sections"]
}) {
  const t = useTheme()
  if (!sections.length) return null
  return (
    <View style={{ gap: 12 }} testID="invite-sections">
      {sections.map((s, i) => (
        <View
          key={`${s.title}-${i}`}
          style={{
            gap: 4,
            paddingTop: 10,
            borderTopWidth: 1,
            borderColor: t.line,
          }}
        >
          <Copy size={13} weight="semibold">
            {s.title}
          </Copy>
          {s.lines.map((l, j) => (
            <Copy key={`${j}-${l}`} size={14} muted style={{ flexShrink: 1 }}>
              {l}
            </Copy>
          ))}
        </View>
      ))}
    </View>
  )
}

function useAccept(source: Source) {
  const direct = "shareId" in source
  const key = direct ? source.shareId : source.token
  const load = useCallback(
    () => (direct ? shares().previewShare(key) : invites().previewInvite(key)),
    [direct, key],
  )
  const accept = useCallback(
    () => (direct ? shares().acceptShare(key) : invites().acceptInvite(key)),
    [direct, key],
  )
  const decline = useCallback(() => shares().declineShare(key), [key])
  return { direct, load, accept, decline }
}

export function AcceptScreen({ source }: { source: Source }) {
  const t = useTheme(),
    {
      direct,
      load: fetchPreview,
      accept: send,
      decline: refuse,
    } = useAccept(source),
    [preview, setPreview] = useState<InvitePreview | null>(null),
    [dead, setDead] = useState<Dead | null>(null),
    [offline, setOffline] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [done, setDone] = useState<string | null>(null),
    [moment, closeMoment] = useMomentTimer(!!done),
    hasWeek = fitStore.use((s) => hasRoutine(s.schedule))
  const load = useCallback(() => {
    setOffline(false)
    setDead(null)
    if (!liveMode) {
      setDead("missing")
      return
    }
    fetchPreview()
      .then((p) => {
        setPreview(p)
        if (
          p.state === "used" ||
          p.state === "expired" ||
          p.state === "revoked" ||
          p.state === "declined"
        )
          setDead(p.state)
      })
      .catch((e) => {
        const code = invites().inviteError(e)
        if (code === "missing") setDead("missing")
        else setOffline(true)
      })
  }, [fetchPreview])
  useEffect(() => load(), [load])
  // Leave once the celebration has shown and closed (not in the render
  // before it first appears).
  const shown = useRef(false)
  if (moment) shown.current = true
  useEffect(() => {
    if (done && shown.current && !moment) go(done)
  }, [done, moment])
  const knownKind = KINDS[preview?.kind ?? ""]
  const kind = knownKind ?? FINANCE
  const recovery =
    knownKind ??
    (direct
      ? KINDS.fitness_template
      : "finance" in source && source.finance
        ? FINANCE
        : { home: "/capture", homeLabel: "Go home" })
  const routine = preview?.kind === "fitness_routine"
  // A routine asks only someone who already has a week what to do with it.
  const choose = routine && hasWeek
  const failed = (verb: string) =>
    setError(
      getConnectivity()
        ? "That didn't go through. Try again."
        : `You're offline. ${verb} needs a connection.`,
    )
  const accept = (mode: WeekMode) => {
    setBusy(true)
    setError("")
    send()
      .then((r) => {
        const next = kind.finish(r, mode)
        if (r.joined) setDone(next)
        else go(next)
      })
      .catch((e) => {
        const code = invites().inviteError(e)
        if (code && code !== "own") setDead(code)
        else failed(kind === FINANCE ? "Joining" : "Adding it")
      })
      .finally(() => setBusy(false))
  }
  const decline = () => {
    setBusy(true)
    setError("")
    refuse()
      .then(() => setDead("declined"))
      .catch(() => failed("Declining"))
      .finally(() => setBusy(false))
  }
  const who = preview?.inviter.name ?? "the person who sent it"
  const celebration =
    done && moment && preview?.subject
      ? kind.moment(preview.subject.title, preview.inviter.name)
      : null
  return (
    <Screen prototypeLayout title={direct ? "Shared with you" : "Invite"}>
      {celebration && preview?.subject && (
        <BigMoment
          testID="invite-accepted-moment"
          label={celebration.label}
          title={preview.subject.title}
          detail={
            <Copy size={14} muted style={{ textAlign: "center" }}>
              {celebration.detail}
            </Copy>
          }
          badge={kind.badge("#fff")}
          tint={t[kind.tint]}
          say={`${celebration.label}: ${preview.subject.title}.`}
          onClose={closeMoment}
        />
      )}
      {dead ? (
        <Empty
          icon={DEAD[dead].icon}
          title={DEAD[dead].title}
          detail={DEAD[dead].detail(who)}
          action={
            <Button tone="quiet" href={recovery.home}>
              {recovery.homeLabel}
            </Button>
          }
        />
      ) : offline ? (
        <Empty
          icon={Clock}
          title="Couldn't open this"
          detail="Check your connection and try again."
          action={
            <Button icon={Clock} onPress={load}>
              Try again
            </Button>
          }
        />
      ) : !preview ? (
        <View testID="invite-loading" style={{ gap: 12 }}>
          <FrameSkeleton height={96} />
          <FrameSkeleton height={140} />
        </View>
      ) : (
        <Frame style={{ padding: 16, gap: 14 }} testID="invite-card">
          <Line style={{ gap: 10 }}>
            <Faces people={[preview.inviter]} size={44} />
            <View style={{ flex: 1 }}>
              <Copy size={12} muted>
                {preview.subject?.label ?? "Invite"} · from{" "}
                {preview.inviter.name}
              </Copy>
              <Copy size={22} weight="semibold">
                {preview.subject?.title ?? ""}
              </Copy>
            </View>
          </Line>
          {preview.state === "open" && preview.subject && (
            <>
              <Points points={preview.subject.points} />
              <Sections sections={preview.subject.sections} />
              {!!error && (
                <Line style={{ gap: 6 }}>
                  <X size={14} color={t.bad} />
                  <Copy size={13} style={{ color: t.bad, flex: 1 }}>
                    {error}
                  </Copy>
                </Line>
              )}
              {choose ? (
                <View style={{ gap: 8 }} testID="invite-week-choice">
                  <Copy size={13} muted>
                    You already have a week set up.
                  </Copy>
                  <Button
                    icon={CalendarSync}
                    disabled={busy}
                    onPress={() => accept("replace")}
                  >
                    {busy ? kind.busy : "Replace my week"}
                  </Button>
                  <Button
                    tone="quiet"
                    icon={ListPlus}
                    disabled={busy}
                    onPress={() => accept("add")}
                  >
                    Add the workouts only
                  </Button>
                </View>
              ) : (
                <Button
                  icon={Check}
                  disabled={busy}
                  onPress={() => accept("replace")}
                >
                  {busy ? kind.busy : "Accept"}
                </Button>
              )}
              {direct ? (
                <Button tone="quiet" icon={X} disabled={busy} onPress={decline}>
                  Decline
                </Button>
              ) : (
                <Button tone="quiet" icon={X} href={kind.home}>
                  Not now
                </Button>
              )}
              {preview.expiresAt && (
                <Copy size={12} muted>
                  {until(preview.expiresAt)}
                </Copy>
              )}
            </>
          )}
          {preview.state === "member" && preview.subject && (
            <>
              <Line style={{ gap: 6 }}>
                <UserCheck size={16} color={t.good} />
                <Copy size={14} style={{ color: t.good }}>
                  {kind === FINANCE
                    ? "You're already in it"
                    : "You already added this"}
                </Copy>
              </Line>
              <Button href={preview.subject.href}>Open it</Button>
            </>
          )}
          {preview.state === "own" && preview.subject && (
            <>
              <Copy size={14} muted>
                This is your own invite link. Send it to the person you want to
                share with.
              </Copy>
              <Button tone="quiet" href={preview.subject.href}>
                Open it
              </Button>
            </>
          )}
        </Frame>
      )}
    </Screen>
  )
}

/** What an invite link opens. */
export function InviteScreen({
  token,
  finance,
}: {
  token: string
  finance?: boolean
}) {
  return <AcceptScreen source={{ token, finance }} />
}

/** A workout or routine a friend sent straight to you. */
export function SharedWithMeScreen({ shareId }: { shareId: string }) {
  return <AcceptScreen source={{ shareId }} />
}
