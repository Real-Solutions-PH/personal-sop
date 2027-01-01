import { AREA, MODULE_KEYS } from "@domain/dash/data"
import { useFacets } from "@domain/dash/facets"
import * as D from "@domain/dash/hooks"
import { dashStore, resetWeights, setWeight } from "@domain/dash/store"
import { dayKey, dayOffset } from "@domain/lib/day"
import { absNum } from "@domain/lib/num"
import { module as SCR } from "@domain/screen"
import {
  CalendarRange,
  ChevronRight,
  Flame,
  Info,
  Pencil,
  Settings,
  Share2,
  Target,
  TrendingDown,
  TrendingUp,
  X,
} from "lucide-react-native"
import { useEffect, useState } from "react"
import { useWindowDimensions, View } from "react-native"
import Svg, { Circle, G } from "react-native-svg"
import { BigMoment } from "../big-moment"
import { TrophyBadge } from "../brand/badge"
import { petalsOf, Rosette } from "../brand/rosette"
import { TROPHY_COLOR } from "../brand/trophy"
import { Deferred, FrameSkeleton } from "../deferred"
import { useNoteGoals } from "../goal-ledger"
import { dismissDrop, momentsSeen, noteLevel } from "../moments-seen"
import { ArcCircle, CountUp } from "../motion"
import {
  Bar,
  border,
  Copy,
  Frame,
  IconTap,
  Line,
  LinkRow,
  SectionHeading,
  Tap,
} from "../native-kit"
import { go } from "../navigation"
import { ProfileAvatar } from "../profile-avatar"
import { fonts, useTheme } from "../theme"
import { TourTarget } from "../tour/target-view"
import { Button, Field, Screen, Sheet } from "../ui"
import { LockedPreview } from "./locked-preview"
import { PatternsCard } from "./patterns-card"
import { ScreenTimeCard, useScreenTimeShown } from "./screen-card"

/**
 * Dynamic Type ceiling for text in the side-by-side cells on this screen
 * (tiles, stat cards, area bars). Past ~1.4× a single word no longer fits a
 * third of a 375pt phone and iOS breaks it mid-word.
 */
const CELL_SCALE = 1.4
function Delta({
  value,
  down = false,
}: {
  value?: number | null
  down?: boolean
}) {
  const t = useTheme()
  if (value == null) return null
  return (
    <Copy
      size={12}
      maxScale={CELL_SCALE}
      style={{
        color: value === 0 ? t.muted : value > 0 !== down ? t.good : t.bad,
      }}
    >
      {value > 0 ? "▲" : value < 0 ? "▼" : "—"}
      {absNum(value)}
    </Copy>
  )
}
const LEVEL_NAMES = [
  "Getting started",
  "Building",
  "Steady",
  "Strong",
  "Excellent",
  "Peak",
]
const LEVEL_FLOORS = [0, 40, 55, 65, 75, 85]
/** Level changes, judged on the last 7 days, and
 * only once the score has settled (the server's answer when signed in), so
 * the device's own estimate never fakes a change. A level reached for the
 * first time gets the big pop-up; a drop leaves a note in the bad colour
 * until it is dismissed. */
function ProfilePatterns() {
  const t = useTheme(),
    ls = D.useLifeScore(7),
    settled = ls.status === "off" || ls.source === "server",
    level = D.levelFor(ls.score),
    index = ls.score === null ? -1 : LEVEL_NAMES.indexOf(level.name),
    drop = momentsSeen.use((s) => s.drop),
    [up, setUp] = useState<string | null>(null)
  useEffect(() => {
    if (!settled || index < 0) return
    const step = noteLevel(index, LEVEL_NAMES)
    if (step.kind === "up") setUp(LEVEL_NAMES[index])
  }, [settled, index])
  useEffect(() => {
    if (!up) return
    const id = setTimeout(() => setUp(null), 4200)
    return () => clearTimeout(id)
  }, [up])
  // How far the score is from the level it fell from.
  const floor = LEVEL_FLOORS[LEVEL_NAMES.indexOf(drop.from)],
    back = floor !== undefined && ls.score !== null ? floor - ls.score : 0
  return (
    <>
      <PatternsCard
        levelChange={
          drop.from && drop.to ? (
            <View
              testID="level-down"
              accessibilityLiveRegion="polite"
              style={{
                flexDirection: "row",
                alignItems: "flex-start",
                gap: 10,
              }}
            >
              <TrendingDown size={18} color={t.bad} style={{ marginTop: 1 }} />
              <View style={{ flex: 1, gap: 2 }}>
                <Copy size={14} weight="semibold" style={{ color: t.bad }}>
                  Level down: {drop.from} → {drop.to}
                </Copy>
                <Copy size={12} style={{ color: t.text }}>
                  Your last 7 days scored {ls.score ?? "—"}.
                  {back > 0 ? ` ${back} more gets ${drop.from} back.` : ""}
                </Copy>
              </View>
              <IconTap
                size={40}
                icon={X}
                label="Dismiss"
                color={t.muted}
                onPress={dismissDrop}
              />
            </View>
          ) : null
        }
      />
      {up && (
        <BigMoment
          testID="level-up"
          label="Level up"
          title={up}
          detail={
            <Copy size={14} muted style={{ textAlign: "center" }}>
              Your Life Score over the last 7 days is {ls.score}.
              {level.next
                ? ` ${level.next.floor - (ls.score ?? 0)} more for ${level.next.name}.`
                : " The top level."}
            </Copy>
          }
          badge={<TrendingUp size={34} color="#fff" />}
          tint={t.life}
          say={`Level up: ${up}. Life Score ${ls.score}.`}
          onClose={() => setUp(null)}
        />
      )}
    </>
  )
}
function LifeHero({
  days,
  streak,
  best,
  onWeights,
}: {
  days: number
  streak: number
  best: number
  onWeights: () => void
}) {
  const t = useTheme(),
    ls = D.useLifeScore(days),
    level = D.levelFor(ls.score),
    value = Math.max(0, Math.min(1, (ls.score ?? 0) / 100)),
    toNext =
      level.next && ls.score !== null
        ? (ls.score - level.floor) / (level.next.floor - level.floor)
        : 1,
    trophies = D.useTrophies().slice(0, 3),
    size = useWindowDimensions().width < 365 ? 116 : 136,
    stroke = 11,
    r = (size - stroke) / 2
  return (
    <Frame>
      <View style={{ padding: 16 }}>
        <Line style={{ gap: 16 }}>
          <Tap
            label="How the Life Score is weighted"
            onPress={onWeights}
            style={{
              width: size,
              height: size,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Svg width={size} height={size} style={{ position: "absolute" }}>
              <G transform={`rotate(-90 ${size / 2} ${size / 2})`}>
                <Circle
                  cx={size / 2}
                  cy={size / 2}
                  r={r}
                  fill="none"
                  stroke={border(t.soft, 0.7)}
                  strokeWidth={stroke}
                />
                <ArcCircle
                  cx={size / 2}
                  cy={size / 2}
                  r={r}
                  value={value}
                  stroke={t.life}
                  strokeWidth={stroke}
                  strokeLinecap="round"
                />
              </G>
            </Svg>
            {/* The ring is drawn at a fixed size, so what sits inside it does
                not grow with Dynamic Type. */}
            <CountUp
              value={ls.score}
              maxScale={1}
              style={{
                fontFamily: fonts.mono,
                fontSize: size < 130 ? 38 : 46,
                color: t.text,
                lineHeight: 48,
                letterSpacing: -2.4,
                fontVariant: ["tabular-nums"],
              }}
            />
            <Copy
              size={12}
              maxScale={1}
              style={{ color: t.muted, marginTop: 4 }}
            >
              Life Score
            </Copy>
          </Tap>
          <View style={{ flex: 1 }}>
            <Copy size={12} maxScale={CELL_SCALE} style={{ color: t.muted }}>
              Level
            </Copy>
            <Copy
              size={24}
              weight="display"
              fit
              maxScale={CELL_SCALE}
              style={{
                color: t.text,
                letterSpacing: -0.6,
              }}
            >
              {level.name}
            </Copy>
            {level.next && (
              <View style={{ marginTop: 4 }}>
                <View
                  style={{
                    height: 6,
                    borderRadius: 3,
                    backgroundColor: t.soft,
                  }}
                >
                  <View
                    style={{
                      height: 6,
                      borderRadius: 3,
                      width: `${Math.max(4, toNext * 100)}%`,
                      backgroundColor: t.life,
                    }}
                  />
                </View>
                <Copy
                  size={12}
                  maxScale={CELL_SCALE}
                  style={{ color: t.muted, marginTop: 4 }}
                >
                  {level.next.floor - (ls.score ?? 0)} to {level.next.name}
                </Copy>
              </View>
            )}
            <Line style={{ gap: 6, marginTop: 8, flexWrap: "wrap" }}>
              <Delta value={ls.delta} />
              <Copy size={12} maxScale={CELL_SCALE} style={{ color: t.muted }}>
                vs prior {days}d
              </Copy>
            </Line>
            <Tap onPress={onWeights} style={{ marginTop: 8 }}>
              <Line style={{ gap: 4 }}>
                <Info size={12} color={t.muted} />
                <Copy
                  size={12}
                  maxScale={CELL_SCALE}
                  style={{ color: t.muted }}
                >
                  How it's weighted
                </Copy>
              </Line>
            </Tap>
          </View>
        </Line>
        <Line
          style={{
            marginTop: 12,
            paddingTop: 8,
            borderTopWidth: 1,
            borderColor: t.line,
            gap: 4,
            flexWrap: "wrap",
            justifyContent: "space-between",
          }}
        >
          <Line style={{ gap: 6 }}>
            <Flame size={18} color={t.life} fill={t.life} />
            <View>
              <Copy size={14} weight="semibold">
                {streak} day streak
              </Copy>
              <Copy size={12} muted>
                Best {best}
              </Copy>
            </View>
          </Line>
          {trophies.length > 0 && (
            <Line style={{ gap: 0 }}>
              {trophies.map((tr) => (
                <Tap
                  key={tr.id}
                  label={`Personal best: ${tr.title}, ${tr.value}`}
                  onPress={() =>
                    go(`/stats/trophies?open=${encodeURIComponent(tr.id)}`)
                  }
                  style={{
                    width: 44,
                    height: 44,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <TrophyBadge
                    type={tr.type}
                    color={t[TROPHY_COLOR[tr.type]]}
                    size={38}
                  />
                </Tap>
              ))}
            </Line>
          )}
        </Line>
      </View>
    </Frame>
  )
}
function Areas({ days }: { days: number }) {
  const t = useTheme(),
    raw = useFacets(days),
    // Screen time with nothing recorded reads like an area switched off:
    // its petal empty and dimmed, not a score of 0.
    screenRate = SCR.useAreaRate(days),
    empty = (f: { module: string; value: number }) =>
      f.module === "screen" && screenRate === null && f.value === 0,
    screenOn = useScreenTimeShown(),
    // Screen time off or not connected has no petal at all.
    facets = raw
      .filter((f) => f.module !== "screen" || screenOn)
      .map((f) => (empty(f) ? { ...f, off: true } : f)),
    metrics = D.useAllMetrics(days),
    [sel, setSel] = useState<string | null>(null),
    facet = facets.find((f) => f.key === sel)
  const petals = petalsOf(facets, (a) => t[a])
  return (
    <>
      <SectionHeading>Areas</SectionHeading>
      <Frame style={{ paddingHorizontal: 8, paddingTop: 8, paddingBottom: 16 }}>
        <View style={{ width: "100%", maxWidth: 360, alignSelf: "center" }}>
          <Rosette
            petals={petals}
            height={228}
            ink={{
              ink: t.text,
              muted: t.muted,
              good: t.good,
              bad: t.bad,
              mark: t.dark ? t.sprout : t.frond,
              hub: t.card,
            }}
            selected={sel}
            onSelect={(k) => setSel(sel === k ? null : k)}
          />
        </View>
        {facet ? (
          <View
            style={{
              marginTop: 12,
              paddingTop: 12,
              paddingHorizontal: 8,
              borderTopWidth: 1,
              borderColor: border(t.line, 0.6),
            }}
          >
            <Copy weight="semibold">
              {AREA[facet.module].label}
              {facet.label !== AREA[facet.module].label
                ? ` · ${facet.label}`
                : ""}
            </Copy>
            <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
              {[
                ...metrics[facet.module].filter(
                  (m) => !facet.metricKeys || facet.metricKeys.includes(m.key),
                ),
                ...(facet.extra ?? []),
              ].map((m) => (
                <Tap
                  key={m.key}
                  onPress={() =>
                    go(
                      `/stats/metric/${encodeURIComponent(`${facet.module}:${m.key}`)}?range=${days}`,
                    )
                  }
                  style={{ width: "50%", padding: 8 }}
                >
                  <Copy size={20} weight="display">
                    {m.value}
                  </Copy>
                  <Copy size={12} muted>
                    {m.label}
                  </Copy>
                  <Delta value={m.delta} down={m.goodWhen === "down"} />
                </Tap>
              ))}
            </View>
            <LinkRow title={`Open ${facet.label} details`} href={facet.href} />
          </View>
        ) : (
          <Copy size={12} muted style={{ marginTop: 12, textAlign: "center" }}>
            Tap an area for its stats
          </Copy>
        )}
      </Frame>
    </>
  )
}
/**
 * Per-area miss counts. Six equal tiles in one row left ~40pt each on a 375pt
 * phone, so labels like "Nutrition" broke mid-word and those tiles grew
 * taller than the rest. Rows of at most three give each tile ~95pt; the
 * label stays on one line and Dynamic Type is capped (CELL_SCALE) so the
 * longest label still fits, and a short last row is padded so every tile keeps one width.
 */
export function MissTiles({
  tiles,
}: {
  tiles: { key: (typeof MODULE_KEYS)[number]; count: number }[]
}) {
  const t = useTheme(),
    rows: (typeof tiles)[] = []
  for (let i = 0; i < tiles.length; i += 3) rows.push(tiles.slice(i, i + 3))
  const cols = Math.min(3, tiles.length)
  return (
    <View style={{ gap: 8, marginTop: 8 }}>
      {rows.map((row) => (
        <View
          key={row[0].key}
          testID="miss-row"
          style={{ flexDirection: "row", gap: 8 }}
        >
          {row.map(({ key, count: n }) => (
            <View
              key={key}
              accessible
              accessibilityLabel={`${AREA[key].label}: ${n} ${n === 1 ? "miss" : "misses"}`}
              style={{
                flex: 1,
                paddingVertical: 8,
                paddingHorizontal: 4,
                borderRadius: 12,
                backgroundColor: border(t.soft, 0.5),
                alignItems: "center",
              }}
            >
              <Copy
                weight="semibold"
                maxScale={CELL_SCALE}
                style={{ color: t[AREA[key].accent] }}
              >
                {n}
              </Copy>
              <Copy size={12} muted lines={1} maxScale={CELL_SCALE}>
                {AREA[key].label}
              </Copy>
            </View>
          ))}
          {Array.from({ length: cols - row.length }, (_, i) => (
            <View key={i} testID="miss-spacer" style={{ flex: 1 }} />
          ))}
        </View>
      ))}
    </View>
  )
}
/**
 * Today next to the range, per area: what is done now (today's bar against
 * the on-target line, done of due) beside how the area has gone over the
 * chosen range (its rate and the change on the range before).
 */
function NowAndRange({ days, locked }: { days: number; locked: boolean }) {
  const t = useTheme(),
    s = dashStore.use((s) => s),
    ring = D.useTodayRing(),
    ls = D.useLifeScore(days),
    screenOn = useScreenTimeShown(),
    areas = MODULE_KEYS.filter((k) =>
      k === "screen" ? screenOn && s.enabled[k] : s.enabled[k],
    ),
    range = `${days}d`
  return (
    <Frame style={{ borderRadius: 24, marginTop: 12 }}>
      <Line
        style={{
          paddingHorizontal: 16,
          paddingTop: 8,
          paddingBottom: 4,
        }}
      >
        <View style={{ width: 84 }} />
        <Copy size={12} muted maxScale={CELL_SCALE} style={{ flex: 1 }}>
          Today
        </Copy>
        <Copy
          size={12}
          muted
          maxScale={CELL_SCALE}
          style={{ width: 76, textAlign: "right" }}
        >
          {range}
        </Copy>
        <View style={{ width: 16 }} />
      </Line>
      {areas.map((k) => {
        const per = ring.per[k],
          rate = Math.round(clamp(ls.rates[k]) * 100),
          delta = rate - Math.round(clamp(ls.prevRates[k]) * 100),
          color = t[AREA[k].accent]
        return (
          <Tap
            key={k}
            label={`${AREA[k].label}: today ${per.due ? `${Math.min(per.done, per.due)} of ${per.due}` : "nothing due"}; ${range} ${locked ? "not scored yet" : `${rate}%`}`}
            onPress={() => go(`/${k}`)}
            style={{ paddingHorizontal: 16, paddingVertical: 8, minHeight: 44 }}
          >
            <Line>
              <Copy
                size={14}
                weight="medium"
                maxScale={CELL_SCALE}
                style={{ width: 84 }}
              >
                {AREA[k].label}
              </Copy>
              <Line style={{ flex: 1, gap: 8 }}>
                <View style={{ flex: 1, opacity: per.due ? 1 : 0.35 }}>
                  <Bar
                    value={per.due ? per.done / per.due : 0}
                    target={s.targetThreshold}
                    color={color}
                  />
                </View>
                <Copy
                  size={13}
                  muted
                  maxScale={CELL_SCALE}
                  style={{ minWidth: 28, textAlign: "right" }}
                >
                  {per.due ? `${Math.min(per.done, per.due)}/${per.due}` : "—"}
                </Copy>
              </Line>
              <Line style={{ width: 76, gap: 4, justifyContent: "flex-end" }}>
                <Copy
                  size={15}
                  weight="semibold"
                  maxScale={CELL_SCALE}
                  style={{ color: locked ? t.muted : color }}
                >
                  {locked ? "—" : `${rate}%`}
                </Copy>
                {!locked && delta !== 0 && <Delta value={delta} />}
              </Line>
              <ChevronRight size={16} color={t.muted} />
            </Line>
          </Tap>
        )
      })}
    </Frame>
  )
}
const clamp = (v: number) => Math.max(0, Math.min(1, v || 0))
export function StatsHome() {
  const t = useTheme(),
    p = dashStore.use((s) => s.profile)
  return (
    <Screen
      root
      prototypeLayout
      actions={
        <>
          <IconTap
            size={44}
            icon={Pencil}
            label="Edit profile"
            color={t.text}
            onPress={() => go("/me/profile")}
          />
          <IconTap
            size={44}
            icon={Share2}
            label="Share profile card"
            color={t.text}
            onPress={() => go("/stats/share?t=profile")}
          />
          <TourTarget id="profile-settings">
            <IconTap
              size={44}
              icon={Settings}
              label="Settings"
              color={t.text}
              onPress={() => go("/me")}
            />
          </TourTarget>
        </>
      }
    >
      <View>
        <Line style={{ gap: 16, paddingTop: 4 }}>
          <ProfileAvatar />
          <View style={{ flex: 1 }}>
            <Copy size={20} weight="display" style={{ letterSpacing: -0.5 }}>
              {p.name}
            </Copy>
            <Copy size={14} muted>
              {p.handle} · since{" "}
              {new Date(`${p.since}T12:00:00`).toLocaleDateString("en-PH", {
                month: "short",
                year: "numeric",
              })}
            </Copy>
            <Line style={{ gap: 4, flexWrap: "wrap", marginTop: 6 }}>
              {p.identities.map((i) => (
                <Tap
                  key={i.id}
                  onPress={() => go(i.goalId ? "/stats/goals" : "/me/profile")}
                  style={{
                    borderRadius: 16,
                    backgroundColor: t.soft,
                    paddingHorizontal: 8,
                    paddingVertical: 2,
                  }}
                >
                  <Copy size={12}>{i.text}</Copy>
                </Tap>
              ))}
            </Line>
          </View>
        </Line>
        {/* The figures below summarise every module over the range: they
            render after the page, behind a placeholder, and follow a change
            just after it. */}
        <Deferred
          lag
          fallback={
            <>
              <FrameSkeleton height={160} />
              <FrameSkeleton height={220} />
            </>
          }
        >
          <StatsBody days={7} />
        </Deferred>
      </View>
    </Screen>
  )
}

/** Goals and activity below the profile details. */
function StatsBody({ days }: { days: number }) {
  const t = useTheme(),
    target = D.useOnTarget(days),
    notes = dashStore.use((s) => s.missNotes),
    enabled = D.useEnabled(),
    screenOn = useScreenTimeShown(),
    cur = D.useAllMisses(dayOffset(-(days - 1)), dayKey()),
    prev = D.useAllMisses(dayOffset(-(days * 2 - 1)), dayOffset(-days)),
    allGoals = D.useGoals(),
    goals = allGoals.filter((g) => g.goal.status === "active").slice(0, 3),
    weights = D.useWeights(),
    [weightSheet, setWeightSheet] = useState(false),
    score = D.useLifeScore(days),
    locked = target.logged < 3
  useNoteGoals(allGoals)
  const count = (items: typeof cur, k?: string) =>
    items.filter((m) => (!k || m.module === k) && !notes[m.id]).length
  return (
    <>
      <SectionHeading
        action={
          <Tap onPress={() => go("/stats/goals")}>
            <Copy size={12} style={{ color: t.primary }}>
              All goals
            </Copy>
          </Tap>
        }
      >
        Goals
      </SectionHeading>
      <Frame style={{ paddingHorizontal: 12, paddingVertical: 4 }}>
        {goals.map((g) => (
          <Tap
            key={g.goal.id}
            onPress={() => go("/stats/goals")}
            style={{ paddingVertical: 10 }}
          >
            <Line style={{ gap: 8, marginBottom: 6 }}>
              <Copy
                maxScale={CELL_SCALE}
                size={14}
                weight="medium"
                style={{ flex: 1 }}
              >
                {g.goal.label}
                <Copy size={12} muted>
                  {" "}
                  {D.fmtGoal(g.goal)}
                </Copy>
              </Copy>
              <Copy
                maxScale={CELL_SCALE}
                size={14}
                weight="semibold"
                style={{ color: g.hit ? t.good : t.text }}
              >
                {g.entry?.value ?? "—"}
                {g.hit ? " ✓" : ""}
              </Copy>
            </Line>
            <Bar value={g.pct} color={g.hit ? t.life : t.primary} />
          </Tap>
        ))}
        <Tap
          onPress={() => go("/stats/goals?new=1")}
          style={{
            borderTopWidth: 1,
            borderColor: border(t.line, 0.5),
            paddingVertical: 10,
          }}
        >
          <Line style={{ gap: 6, justifyContent: "center" }}>
            <Target size={16} color={t.primary} />
            <Copy size={14} weight="medium" style={{ color: t.primary }}>
              Set a goal
            </Copy>
          </Line>
        </Tap>
      </Frame>
      {locked ? <PatternsCard /> : <ProfilePatterns />}
      <LockedPreview
        locked={locked}
        title={`${target.logged}/3 logged days`}
        progress={{ now: target.logged, max: 3 }}
        detail="Your score, streaks and trends below unlock after 3 days of logging."
        action={{ label: "Log today", href: "/today" }}
      >
        <View style={{ marginTop: 12 }}>
          <LifeHero
            days={days}
            streak={target.current}
            best={target.best}
            onWeights={() => setWeightSheet(true)}
          />
        </View>
        <Areas days={days} />
        <NowAndRange days={days} locked={locked} />
        {screenOn && <ScreenTimeCard />}
        <SectionHeading
          action={
            <Tap onPress={() => go("/stats/misses")}>
              <Copy size={12} style={{ color: t.primary }}>
                Misses & leaks
              </Copy>
            </Tap>
          }
        >
          Misses & leaks
        </SectionHeading>
        <Frame style={{ padding: 16 }}>
          <Tap onPress={() => go(`/stats/misses?range=${days}`)}>
            <Line style={{ gap: 8 }}>
              <Copy maxScale={CELL_SCALE} size={30} weight="display">
                {count(cur)}
              </Copy>
              <Copy maxScale={CELL_SCALE} size={14} muted style={{ flex: 1 }}>
                misses in {days}d
              </Copy>
              <Delta value={count(cur) - count(prev)} down />
            </Line>
            <MissTiles
              tiles={MODULE_KEYS.filter((k) =>
                k === "screen" ? screenOn : enabled[k],
              ).map((k) => ({
                key: k,
                count: count(cur, k),
              }))}
            />
          </Tap>
        </Frame>
        <Line style={{ marginTop: 24, gap: 8 }}>
          {[
            {
              title: "Reviews",
              href: "/stats/reviews",
              icon: CalendarRange,
            },
            { title: "Share card", href: "/stats/share", icon: Share2 },
          ].map((item) => (
            <Frame key={item.href} style={{ flex: 1, padding: 16 }}>
              <Tap onPress={() => go(item.href)}>
                <Line style={{ gap: 8 }}>
                  <item.icon size={20} color={t.primary} />
                  <Copy
                    maxScale={CELL_SCALE}
                    size={14}
                    weight="medium"
                    style={{ flex: 1 }}
                  >
                    {item.title}
                  </Copy>
                  <ChevronRight size={16} color={t.muted} />
                </Line>
              </Tap>
            </Frame>
          ))}
        </Line>
      </LockedPreview>
      <Sheet
        title="Life Score weights"
        open={weightSheet}
        onClose={() => setWeightSheet(false)}
      >
        <Copy size={14}>
          Life Score is the weighted average of your area scores over the last 7
          days. Weights are relative — only their ratio matters. Now:{" "}
          {score.score ?? "—"}
        </Copy>
        {MODULE_KEYS.map((k) => (
          <View key={k}>
            <Copy weight="medium">
              {AREA[k].label} · rate {Math.round(score.rates[k] * 100)}%
            </Copy>
            <Field
              label={`${AREA[k].label} weight`}
              keyboardType="numeric"
              value={String(weights[k])}
              onChangeText={(v) => {
                // Same 0–5 range as the Settings stepper (the server refuses > 10).
                if (/^\d+$/.test(v)) setWeight(k, Math.min(5, Number(v)))
              }}
            />
          </View>
        ))}
        <Button tone="quiet" onPress={resetWeights}>
          Reset weights
        </Button>
      </Sheet>
    </>
  )
}
