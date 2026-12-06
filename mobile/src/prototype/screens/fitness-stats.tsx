import * as C from "@domain/fitness/calc"
import * as S from "@domain/fitness/stats"
import { fitStore } from "@domain/fitness/store"
import { dayKey } from "@domain/lib/day"
import type { LucideIcon } from "lucide-react-native"
import {
  ChevronRight,
  Dumbbell,
  PersonStanding,
  Scale,
  Share2,
  Sprout,
  Timer,
  Trophy,
} from "lucide-react-native"
import { useState } from "react"
import { View } from "react-native"
import { lastWeekShort } from "../body-rewards"
import { Sparkline } from "../chart"
import { alpha, GrowBar } from "../motion"
import {
  border,
  Copy,
  Frame,
  IconTap,
  Line,
  SectionHeading,
  Segmented,
  Tap,
} from "../native-kit"
import { go } from "../navigation"
import { useTheme } from "../theme"
import { LockedPreview } from "./locked-preview"
import { StatsShell } from "./stats-shell"

/** Bar height of the weekly chart, and the scale's floor for the muscle
 * bars (so a 10 to 20 band is always on the bar). */
const BAR_H = 84
/** "Nov 9": a week's first day, short enough for four across. */
const shortDay = (key: string) =>
  new Date(`${key}T12:00:00`).toLocaleDateString("en-PH", {
    month: "short",
    day: "numeric",
  })
const SETS_SCALE = 24

// The page answers, in this order, the three questions it is opened with:
// am I showing up (sessions against the weekly target), am I getting
// stronger (my own most-trained lifts, PRs), and am I training everything
// enough (hard sets per muscle group a week, against 10 to 20). Volume,
// time and body weight support those and sit below, smaller.
export function FitnessStats({ embedded = false }: { embedded?: boolean }) {
  const s = fitStore.use((s) => s),
    t = useTheme(),
    [range, setRange] = useState("28"),
    days = Number(range),
    weeks = C.sessionsByWeek(s, days / 7),
    finished = C.finished(s),
    cur = C.periodSummary(s, days),
    prev = C.periodSummary(s, days, -days),
    // Said on Monday, while last week can still be learned from.
    short = lastWeekShort(s),
    latest = finished.at(-1),
    streak = C.consistencyStreak(s),
    target = s.settings.weeklyTarget,
    top = Math.max(target, 1, ...weeks.map((w) => w.count)),
    lifts = S.liftTrends(s, days),
    moving = Math.round(C.overloadRate(s, days) * 100),
    regions = S.setsByRegion(s, days),
    setsMax = Math.max(SETS_SCALE, ...regions.map((r) => r.perWeek)),
    thin = regions.filter((r) => r.state === "low" || r.state === "none"),
    time = S.trainedSeconds(s, days),
    timePrev = S.trainedSeconds(s, days, -days),
    rate = C.weeklyRate(s),
    weight = C.weightTrend(s, days),
    volume = weeks.map((w) =>
      finished
        .filter((x) => C.weekStart(dayKey(new Date(x.startedAt))) === w.start)
        .reduce((a, x) => a + C.workoutTotals(s, x).volume, 0),
    )
  /** A change beside its figure: green up, amber down, never a bare grey
   * number. Down is amber, not red: a lighter month is not a failure. */
  const delta = (n: number, unit = "") =>
    n === 0 ? null : (
      <Copy
        size={12}
        weight="medium"
        style={{ color: n > 0 ? t.good : t.warn }}
      >
        {n > 0 ? "▲" : "▼"} {Math.abs(n).toLocaleString("en-US")}
        {unit}
      </Copy>
    )
  const heading = (title: string, icon: LucideIcon) => (
    <View style={{ marginTop: -12, marginBottom: -12 }}>
      <SectionHeading icon={icon}>{title}</SectionHeading>
    </View>
  )
  return (
    <StatsShell
      embedded={embedded}
      title="Fitness stats"
      actions={
        latest ? (
          <IconTap
            size={40}
            icon={Share2}
            label="Share"
            onPress={() => go(`/fitness/share/${latest.id}`)}
          />
        ) : undefined
      }
    >
      <Segmented
        value={range}
        onChange={setRange}
        options={[
          { value: "28", label: "4 weeks" },
          { value: "84", label: "12 weeks" },
        ]}
      />
      <LockedPreview
        gap={8}
        locked={!latest}
        color={t.fit}
        title="No workouts yet"
        detail="Finish your first workout. Sessions, your lifts and your muscle balance fill in below."
        action={{ label: "Start a workout", href: "/fitness?start=1" }}
      >
        {/* 1. Showing up: sessions against the target, week by week. */}
        <Frame testID="stats-consistency" style={{ padding: 16, gap: 12 }}>
          <Line style={{ alignItems: "flex-end", gap: 8, flexWrap: "wrap" }}>
            <Copy size={36} weight="displayMedium" style={{ lineHeight: 40 }}>
              {cur.sessions}
            </Copy>
            <View style={{ paddingBottom: 6, flex: 1, minWidth: 120 }}>
              <Line style={{ gap: 6, flexWrap: "wrap" }}>
                <Copy size={14}>of {Math.round(cur.target)} sessions</Copy>
                {delta(cur.sessions - prev.sessions)}
              </Line>
            </View>
            {streak > 0 && (
              <View
                style={{
                  marginBottom: 6,
                  paddingHorizontal: 8,
                  paddingVertical: 2,
                  borderRadius: 999,
                  backgroundColor: alpha(t.fit, 0.16),
                }}
              >
                <Copy size={12} weight="medium" style={{ color: t.fit }}>
                  {streak} wk on target
                </Copy>
              </View>
            )}
          </Line>
          <View>
            <View style={{ height: BAR_H }}>
              {/* The weekly target, drawn where a bar has to reach. */}
              <View
                style={{
                  position: "absolute",
                  left: 0,
                  right: 0,
                  bottom: (target / top) * BAR_H,
                  borderTopWidth: 1,
                  borderStyle: "dashed",
                  borderColor: border(t.fit, 0.6),
                }}
              />
              <Line style={{ height: BAR_H, alignItems: "flex-end", gap: 4 }}>
                {weeks.map((w) => (
                  <View
                    key={w.start}
                    accessibilityLabel={`Week of ${C.fmtDay(w.start)}: ${w.count} of ${target} sessions`}
                    style={{
                      flex: 1,
                      height: "100%",
                      justifyContent: "flex-end",
                    }}
                  >
                    <GrowBar
                      height={Math.max(2, (w.count / top) * BAR_H)}
                      style={{
                        backgroundColor:
                          w.count >= target ? t.fit : border(t.fit, 0.4),
                        borderTopLeftRadius: 6,
                        borderTopRightRadius: 6,
                      }}
                    />
                  </View>
                ))}
              </Line>
            </View>
            <Line style={{ gap: 4, marginTop: 4 }}>
              {weeks.map((w, i) => (
                <Copy
                  key={w.start}
                  size={12}
                  muted
                  style={{ flex: 1, textAlign: "center" }}
                >
                  {weeks.length > 6 && i !== 0 && i !== weeks.length - 1
                    ? ""
                    : shortDay(w.start)}
                </Copy>
              ))}
            </Line>
          </View>
          <Copy size={12} muted>
            Dashed line: your target of {target} a week
          </Copy>
          {short && (
            <View
              testID="last-week-short"
              style={{
                flexDirection: "row",
                alignItems: "flex-start",
                gap: 6,
                paddingHorizontal: 10,
                paddingVertical: 8,
                borderRadius: 10,
                backgroundColor: alpha(t.fit, 0.1),
              }}
            >
              <Sprout size={14} color={t.fit} />
              <Copy size={12} style={{ flex: 1 }}>
                {`Last week was ${short.count} of ${short.target}. This week starts clean: one session today puts you back on pace.`}
              </Copy>
            </View>
          )}
        </Frame>

        {/* 2. Getting stronger: the person's own most-trained lifts. */}
        {heading("Strength", Trophy)}
        <Frame testID="stats-strength">
          <Line
            style={{
              paddingHorizontal: 16,
              paddingTop: 14,
              paddingBottom: 10,
              gap: 16,
            }}
          >
            <View style={{ flex: 1 }}>
              <Line style={{ gap: 6, alignItems: "flex-end" }}>
                <Copy size={24} weight="displayMedium">
                  {cur.prs}
                </Copy>
                <View style={{ paddingBottom: 3 }}>
                  {delta(cur.prs - prev.prs)}
                </View>
              </Line>
              <Copy size={12} muted>
                PRs
              </Copy>
            </View>
            <View
              style={{
                width: 1,
                alignSelf: "stretch",
                backgroundColor: t.line,
              }}
            />
            <View style={{ flex: 1 }}>
              <Copy
                size={24}
                weight="displayMedium"
                style={{ color: moving >= 50 ? t.good : t.text }}
              >
                {moving}%
              </Copy>
              <Copy size={12} muted>
                of your lifts went up
              </Copy>
            </View>
          </Line>
          {lifts.map((l) => (
            <Tap
              key={l.id}
              label={`${l.name}, estimated max ${Math.round(l.last)} kg${l.stalled ? ", no gain in 3 weeks" : ""}`}
              onPress={() => go(`/fitness/exercises/${l.id}`)}
              style={{
                paddingHorizontal: 16,
                paddingVertical: 12,
                borderTopWidth: 1,
                borderColor: border(t.line, 0.6),
              }}
            >
              <Line style={{ gap: 10, alignItems: "flex-start" }}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Copy size={14} weight="medium">
                    {l.name}
                  </Copy>
                  <Line style={{ gap: 6, flexWrap: "wrap" }}>
                    <Copy
                      size={12}
                      weight="medium"
                      style={{
                        color:
                          l.delta > 0 ? t.good : l.delta < 0 ? t.warn : t.muted,
                      }}
                    >
                      {l.delta > 0 ? "▲" : l.delta < 0 ? "▼" : "•"}{" "}
                      {C.kgShort(Math.round(Math.abs(l.delta) * 10) / 10)} kg
                    </Copy>
                    {l.stalled && (
                      <Copy size={12} style={{ color: t.warn }}>
                        no gain in 3 wks
                      </Copy>
                    )}
                  </Line>
                </View>
                <View style={{ width: 72, paddingTop: 4 }}>
                  <Sparkline
                    values={l.series}
                    color={t.fit}
                    height={28}
                    area={false}
                    label={`${l.name} strength`}
                  />
                </View>
                <View style={{ alignItems: "flex-end", minWidth: 52 }}>
                  <Copy weight="semibold">{C.kgShort(Math.round(l.last))}</Copy>
                  <Copy size={12} muted>
                    est. max
                  </Copy>
                </View>
                <View style={{ paddingTop: 4 }}>
                  <ChevronRight size={16} color={t.muted} />
                </View>
              </Line>
            </Tap>
          ))}
        </Frame>

        {/* 3. Training everything enough: hard sets a week per region,
            with the usual 10 to 20 drawn on every bar. */}
        {heading("Muscle balance · sets a week", PersonStanding)}
        <Frame testID="stats-muscles" style={{ padding: 16, gap: 10 }}>
          {regions.map((r) => (
            <View
              accessible
              key={r.region}
              accessibilityLabel={`${r.region}: ${r.perWeek} sets a week${r.state === "low" || r.state === "none" ? ", under the usual 10" : ""}`}
              style={{ flexDirection: "row", alignItems: "center", gap: 10 }}
            >
              <Copy size={14} style={{ width: 76 }}>
                {r.region}
              </Copy>
              <View
                style={{
                  flex: 1,
                  height: 10,
                  borderRadius: 5,
                  backgroundColor: t.soft,
                  overflow: "hidden",
                }}
              >
                {/* The usual range, behind the bar. */}
                <View
                  style={{
                    position: "absolute",
                    top: 0,
                    bottom: 0,
                    left: `${(S.SETS_LOW / setsMax) * 100}%`,
                    width: `${((S.SETS_HIGH - S.SETS_LOW) / setsMax) * 100}%`,
                    backgroundColor: alpha(t.good, 0.22),
                  }}
                />
                <View
                  style={{
                    height: 10,
                    borderRadius: 5,
                    width: `${Math.min(100, (r.perWeek / setsMax) * 100)}%`,
                    backgroundColor:
                      r.state === "ok" || r.state === "high"
                        ? t.fit
                        : border(t.fit, 0.5),
                  }}
                />
              </View>
              <Copy
                size={14}
                weight="semibold"
                style={{
                  width: 36,
                  textAlign: "right",
                  color:
                    r.state === "low" || r.state === "none" ? t.warn : t.text,
                }}
              >
                {r.perWeek}
              </Copy>
            </View>
          ))}
          <Copy size={12} muted>
            {thin.length
              ? `Green band: 10 to 20 hard sets a week, the usual range for growth. ${thin.map((r) => r.region).join(", ")} ${thin.length === 1 ? "is" : "are"} under it. One more exercise a week closes the gap.`
              : "Green band: 10 to 20 hard sets a week, the usual range for growth. Every group is in it or above."}
          </Copy>
        </Frame>

        {/* Supporting: how much work, and how long it took. */}
        {heading("Work done", Dumbbell)}
        <Frame testID="stats-work" style={{ padding: 16, gap: 10 }}>
          <Line style={{ gap: 16 }}>
            <View style={{ flex: 1 }}>
              <Line
                style={{ gap: 6, alignItems: "flex-end", flexWrap: "wrap" }}
              >
                <Copy size={20} weight="semibold">
                  {C.fmtVolume(cur.volume)}
                </Copy>
                <View style={{ paddingBottom: 2 }}>
                  {prev.volume > 0 &&
                    delta(
                      Math.round(
                        ((cur.volume - prev.volume) / prev.volume) * 100,
                      ),
                      "%",
                    )}
                </View>
              </Line>
              <Copy size={12} muted>
                lifted
              </Copy>
            </View>
            <View
              style={{
                width: 1,
                alignSelf: "stretch",
                backgroundColor: t.line,
              }}
            />
            <View style={{ flex: 1 }}>
              <Line style={{ gap: 6 }}>
                <Timer size={16} color={t.muted} />
                <Copy size={20} weight="semibold">
                  {S.fmtHours(time)}
                </Copy>
              </Line>
              <Copy size={12} muted>
                {timePrev > 0
                  ? `training · ${S.fmtHours(timePrev)} before`
                  : "training"}
              </Copy>
            </View>
          </Line>
          <Sparkline
            values={volume}
            color={t.fit}
            height={48}
            label="Weekly volume"
          />
        </Frame>

        {heading("Body weight", Scale)}
        <Tap label="Body weight" onPress={() => go("/fitness/body")}>
          <Frame style={{ padding: 16 }}>
            <Line style={{ justifyContent: "space-between" }}>
              <Copy size={20} weight="semibold">
                {rate?.avg.toFixed(1) ?? "—"} kg
              </Copy>
              <Line style={{ gap: 6 }}>
                {rate && (
                  <Copy
                    size={14}
                    weight="medium"
                    style={{
                      color: (
                        s.settings.goalDirection === "cut"
                          ? rate.kg <= 0
                          : rate.kg >= 0
                      )
                        ? t.good
                        : t.warn,
                    }}
                  >
                    {rate.kg > 0 ? "▲" : "▼"} {Math.abs(rate.kg).toFixed(2)}{" "}
                    kg/wk
                  </Copy>
                )}
                <ChevronRight size={16} color={t.muted} />
              </Line>
            </Line>
            <View style={{ marginTop: 8 }}>
              <Sparkline
                values={weight
                  .map((p) => p.avg)
                  .filter((v): v is number => v !== undefined)}
                color={t.fit}
                height={48}
                label="Body weight"
              />
            </View>
          </Frame>
        </Tap>
      </LockedPreview>
    </StatsShell>
  )
}
