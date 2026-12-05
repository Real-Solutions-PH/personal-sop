// Two strips at the top of Today. Yesterday's recap meets a missed day
// kindly: what was done, what slipped by name, what is still the person's
// (see yesterdayLines), with Fern consoling beside it, and leads to the Yesterday page
// (Fern's read of the day, then each miss); it
// shows on the day after and goes once dismissed. The first-week strip keeps the promise onboarding makes
// ("log one thing today to light up day 1"): days 1–7 from the first log,
// lit as they are logged, until the first week is over.
import * as D from "@domain/dash/hooks"
import { dashStore } from "@domain/dash/store"
import { addDays } from "@domain/habits/logic"
import { dayKey } from "@domain/lib/day"
import { ChevronRight, X } from "lucide-react-native"
import { View } from "react-native"
import Svg, { Path } from "react-native-svg"
import { CornerMotif } from "./brand/corner"
import { jitter, leaf, rng, smooth } from "./brand/scribble"
import { FernSprite } from "./companion/fern-sprite"
import { Copy, Frame, Line, Tap } from "./native-kit"
import { go } from "./navigation"
import { claimDay, firstWeek, rewardStore, yesterdayRecap } from "./rewards"
import { useTheme } from "./theme"
import { missesOn, missParts } from "./yesterday"

/** "Read, Gym and 2 more": the first two things that slipped, by name. */
function slippedNames(names: string[]): string {
  if (!names.length) return ""
  const [a, b] = names
  const more = names.length - 2
  if (names.length === 1) return a
  if (names.length === 2) return `${a} and ${b}`
  return `${a}, ${b} and ${more.toLocaleString("en-US")} more`
}

/**
 * The strip's two lines. Kai, 2026-12-05: forgiving and understanding, and
 * about this person. So the headline is what they did (done of due), not a
 * verdict; Fern's line starts by excusing the day, names what slipped by
 * its own name, says what is still theirs (the rest day, the days already
 * built), and ends on today. The cost is still said, once, plainly.
 */
export function yesterdayLines(x: {
  offTarget: boolean
  grace: boolean
  ended: number
  /** How many things slipped, and the names known for them. */
  missed: number
  names: string[]
  done?: number
  due?: number
  firstName?: string
}): { headline: string; detail: string } {
  const counted = x.due !== undefined && x.due > 0 && x.done !== undefined
  const headline = counted
    ? `Yesterday: ${x.done?.toLocaleString("en-US")} of ${x.due?.toLocaleString("en-US")} done`
    : x.missed
      ? `Yesterday: ${x.missed.toLocaleString("en-US")} slipped`
      : "Yesterday was a lighter day"
  const who = x.firstName ? `, ${x.firstName}` : ""
  const what = slippedNames(x.names)
  const slipped = what
    ? `${what} slipped. `
    : x.missed
      ? `${x.missed.toLocaleString("en-US")} ${x.missed === 1 ? "thing" : "things"} slipped. `
      : ""
  const detail = !x.offTarget
    ? `You still hit your target${who}. ${slipped}That's fine; today starts fresh.`
    : x.grace
      ? `Some days are like that${who}. ${slipped}Your rest day covered it, so your run is safe.`
      : x.ended > 1
        ? `Some days are like that${who}. ${slipped}The ${x.ended.toLocaleString("en-US")} days you built still count, and a new run starts today.`
        : `Some days are like that${who}. ${slipped}Today starts fresh.`
  return { headline, detail }
}

export function YesterdayStrip() {
  const today = dayKey()
  const yesterday = addDays(today, -1)
  const series = D.useOnTarget(7).series
  const misses = missesOn(D.useAllMisses(yesterday, yesterday), yesterday)
  const missed = misses.length
  const firstName = dashStore.use((s) => s.profile.name.split(" ")[0])
  const dismissed = rewardStore.use((s) => s.days["yesterday-strip"] === today)
  const recap = yesterdayRecap(series, today)
  if (dismissed || (!recap.offTarget && !missed)) return null
  const ring = series.find((d) => d.day === yesterday) as
    | { done?: number; due?: number }
    | undefined
  const { headline, detail } = yesterdayLines({
    ...recap,
    missed,
    names: misses.filter((m) => m.title).map((m) => missParts(m).name),
    done: ring?.done,
    due: ring?.due,
    firstName,
  })
  return (
    <YesterdayStripView
      headline={headline}
      detail={detail}
      onDismiss={() => claimDay("yesterday-strip", today)}
    />
  )
}

export function YesterdayStripView({
  headline,
  detail,
  onDismiss,
}: {
  headline: string
  detail: string
  onDismiss: () => void
}) {
  const t = useTheme()
  return (
    <View testID="yesterday-strip">
      <Frame style={{ flexDirection: "row" }}>
        <Tap
          label={`${headline}. ${detail} See what slipped`}
          onPress={() => go("/today/yesterday")}
          style={{
            flex: 1,
            flexDirection: "row",
            alignItems: "center",
            gap: 12,
            paddingVertical: 12,
            paddingLeft: 16,
          }}
        >
          <FernSprite size={40} state="consoling" decorative />
          <View style={{ flex: 1 }}>
            {/* What was done, in the text colour: not a red verdict. */}
            <Copy size={14} weight="semibold" style={{ color: t.text }}>
              {headline}
            </Copy>
            <Copy size={12} muted>
              {detail}{" "}
              <Copy size={12} weight="medium" style={{ color: t.primary }}>
                See what slipped
              </Copy>
            </Copy>
          </View>
          <ChevronRight size={16} color={t.muted} />
        </Tap>
        <Tap
          label="Dismiss"
          onPress={onDismiss}
          style={{ width: 44, alignItems: "center", justifyContent: "center" }}
        >
          <X size={16} color={t.muted} />
        </Tap>
      </Frame>
    </View>
  )
}

export function FirstWeekStrip() {
  const today = dayKey()
  const series = D.useOnTarget(7).series
  const week = firstWeek(
    series.filter((d) => d.done > 0).map((d) => d.day),
    today,
  )
  return <FirstWeekView week={week} today={today} />
}

export function FirstWeekView({
  week,
  today,
}: {
  week: { day: string; logged: boolean }[]
  today: string
}) {
  const t = useTheme()
  if (!week.length) return null
  const n = week.findIndex((d) => d.day === today) + 1
  const lit = week.filter((d) => d.logged).length
  const todayLit = week[n - 1]?.logged
  return (
    <View testID="first-week">
      <Frame style={{ padding: 16 }}>
        <CornerMotif kind="vine" seed={n + 2} />
        <Line style={{ justifyContent: "space-between", marginBottom: 8 }}>
          <Copy size={14} weight="semibold">
            Your first week
          </Copy>
          <Copy size={12} muted>
            Day {n} of 7 · {lit} lit
          </Copy>
        </Line>
        <LeafRow
          cells={week.map((d) =>
            d.logged ? "lit" : d.day === today ? "today" : "ahead",
          )}
        />
        <Copy
          size={12}
          weight={todayLit && n === 7 ? "medium" : undefined}
          muted={!(todayLit && n === 7)}
          style={{
            marginTop: 8,
            color: todayLit && n === 7 ? t.good : undefined,
          }}
        >
          {todayLit
            ? n < 7
              ? `Day ${n} is lit. Come back tomorrow for day ${n + 1}.`
              : "Your first week is complete."
            : `Log one thing today to light up day ${n}.`}
        </Copy>
      </Frame>
    </View>
  )
}

export type LeafCell = "lit" | "today" | "ahead"
/** A day sequence as leaves on a stem, the share cards' calendar: filled
 * for a lit day, outlined in primary for today, faint for days ahead. */
export function LeafRow({ cells }: { cells: LeafCell[] }) {
  const t = useTheme()
  const lit = cells.filter((c) => c === "lit").length
  const cw = 300 / cells.length
  const stem = smooth(
    jitter(
      Array.from({ length: 8 }, (_, i) => [
        (i * 300) / 7,
        26 + Math.sin(i) * 1.5,
      ]) as [number, number][],
      1,
      rng(4),
    ),
  )
  return (
    <View
      testID="leaf-row"
      accessible
      accessibilityLabel={`${lit} of ${cells.length} days lit`}
    >
      <Svg
        width="100%"
        height={30}
        viewBox="0 0 300 30"
        preserveAspectRatio="xMidYMid meet"
      >
        <Path
          d={stem}
          fill="none"
          stroke={t.line}
          strokeWidth={1.5}
          strokeLinecap="round"
        />
        {cells.map((c, i) => {
          const d = leaf(cw * i + cw / 2 - 6, 22, 18, -0.8, 0.46)
          return (
            <Path
              key={i}
              testID={`leaf-${c}`}
              d={d}
              fill={c === "lit" ? t.primary : "none"}
              stroke={c === "ahead" ? t.muted : t.primary}
              strokeWidth={c === "today" ? 1.6 : 1}
              opacity={c === "ahead" ? 0.45 : 1}
            />
          )
        })}
      </Svg>
    </View>
  )
}
