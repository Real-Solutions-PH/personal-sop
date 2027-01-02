import { dashStore } from "@domain/dash/store"
import * as A from "@domain/habits/actions"
import type { Habit, HabitLog as LogRow } from "@domain/habits/data"
import * as L from "@domain/habits/logic"
import { habitsStore } from "@domain/habits/store"
import { dayKey, dayOffset } from "@domain/lib/day"
import { useScreen } from "@domain/screen/store"
import { useLocalSearchParams } from "expo-router"
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Ellipsis,
  Flame,
  NotebookPen,
  Pencil,
  Play,
  Plus,
} from "lucide-react-native"
import { useState } from "react"
import { useWindowDimensions, View } from "react-native"
import { FocusTimeCard } from "../focus-kit"
import { Cheer, feel, markCompletion, StreakChip } from "../motion"
import {
  border,
  Copy,
  Frame,
  IconTap,
  Line,
  SectionHeading,
  Tap,
  ToolButton,
} from "../native-kit"
import { go } from "../navigation"
import { streakMiss, streakNote } from "../rewards"
import { useTheme } from "../theme"
import { Button, confirm, DateField, Empty, Field, Screen, Sheet } from "../ui"
import { HabitLog } from "./habit-log"
import {
  AutoMark,
  RuleRing,
  RuleText,
  ScreenOffMark,
  useRuleState,
} from "./screen-card"

const DAY_COL = "14.2857%"
/** How many columns the stats grid gets: as many as fit the widest value at
 * the phone's text size, from 1 to 3, so a figure never breaks mid-number
 * or runs into its neighbour. `chars` is the longest value's length. */
export function statColumns(width: number, chars: number, fontScale = 1) {
  if (width <= 0) return 2
  // Every cell, the last included, keeps 12pt clear on its right. Figures
  // stop growing at 2x text size (maxScale), labels wrap by word.
  const gap = 12,
    // 24pt display digits run about 0.62em wide; a label needs ~72pt.
    need = Math.max(chars * 24 * 0.62, 72) * Math.min(fontScale, 2)
  return Math.max(1, Math.min(3, Math.floor(width / (need + gap))))
}
function fmt(day: string) {
  return new Date(`${day}T12:00:00`).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
  })
}
/** `onDay` opens that day's entry for this habit (to log, fix or reset it);
 * without it a day opens the all-habits day page. */
function Month({
  habit,
  onDay,
}: {
  habit: Habit
  onDay?: (day: string) => void
}) {
  const t = useTheme(),
    s = habitsStore.use((s) => s),
    [offset, setOffset] = useState(0),
    today = dayKey(),
    base = new Date(`${today}T12:00:00`)
  base.setDate(1)
  base.setMonth(base.getMonth() + offset)
  const y = base.getFullYear(),
    m = base.getMonth(),
    n = new Date(y, m + 1, 0).getDate(),
    lead = (base.getDay() - s.settings.weekStart + 7) % 7,
    idx = L.logIndex(s.logs)
  return (
    <View>
      <Line style={{ justifyContent: "space-between", marginBottom: 8 }}>
        <IconTap
          size={32}
          icon={ChevronLeft}
          label="Previous month"
          onPress={() => setOffset(Math.max(-3, offset - 1))}
        />
        <Copy size={14} weight="medium">
          {base.toLocaleDateString("en-US", { month: "long", year: "numeric" })}
        </Copy>
        <IconTap
          size={32}
          icon={ChevronRight}
          label="Next month"
          onPress={() => setOffset(Math.min(0, offset + 1))}
        />
      </Line>
      {/* Seven percentage columns, each padded, so a week is always one
          row: fixed cell widths plus gaps wrapped the seventh day onto its
          own line on a 320pt phone. */}
      <View
        style={{
          width: "100%",
          maxWidth: 320,
          alignSelf: "center",
          flexDirection: "row",
          flexWrap: "wrap",
        }}
      >
        {Array.from({ length: 7 }, (_, i) => (
          <Copy
            key={`h${i}`}
            size={12}
            muted
            maxScale={1.3}
            style={{ width: DAY_COL, textAlign: "center", marginBottom: 4 }}
          >
            {
              ["S", "M", "T", "W", "T", "F", "S"][
                (i + s.settings.weekStart) % 7
              ]
            }
          </Copy>
        ))}
        {Array.from({ length: lead }, (_, i) => (
          <View key={`l${i}`} style={{ width: DAY_COL }} />
        ))}
        {Array.from({ length: n }, (_, i) => {
          const d = `${y}-${String(m + 1).padStart(2, "0")}-${String(i + 1).padStart(2, "0")}`,
            c = L.cellFor(habit, d, idx, today),
            bg =
              c === "done"
                ? t.hab
                : c === "partial"
                  ? `${t.hab}73`
                  : c === "skipped"
                    ? `${t.warn}59`
                    : c === "missed"
                      ? `${t.bad}66`
                      : c === "none"
                        ? `${t.soft}40`
                        : "transparent"
          return (
            <View key={d} style={{ width: DAY_COL, padding: 3 }}>
              <Tap
                label={`${d}: ${c}`}
                onPress={() => {
                  if (d > today || d < habit.createdAt) return
                  if (onDay) onDay(d)
                  else go(`/habits/day/${d}`)
                }}
                style={{
                  width: "100%",
                  aspectRatio: 1,
                  borderRadius: 8,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: bg,
                  borderWidth:
                    d === today || c === "bonus" || c === "pending"
                      ? 2
                      : c === "future"
                        ? 1
                        : 0,
                  borderColor:
                    d === today ? t.text : c === "future" ? t.line : t.hab,
                  borderStyle: c === "pending" ? "dashed" : "solid",
                  opacity: d > today ? 0.6 : 1,
                }}
              >
                <Copy
                  size={12}
                  maxScale={1.3}
                  style={{ color: c === "done" ? t.bg : t.text }}
                >
                  {i + 1}
                </Copy>
              </Tap>
            </View>
          )
        })}
      </View>
      <Line style={{ flexWrap: "wrap", gap: 12, marginTop: 12 }}>
        {[
          ["done", t.hab],
          ["partial", `${t.hab}73`],
          ["skipped", `${t.warn}59`],
          ["missed", `${t.bad}66`],
          ["paused", t.soft],
          ["bonus", "transparent"],
        ].map(([label, color]) => (
          <Line key={label} style={{ gap: 4 }}>
            <View
              style={{
                width: 10,
                height: 10,
                borderRadius: 2,
                backgroundColor: color,
                borderWidth: label === "bonus" ? 1 : 0,
                borderColor: t.hab,
              }}
            />
            <Copy size={12} muted>
              {label}
            </Copy>
          </Line>
        ))}
      </Line>
    </View>
  )
}
/** Today for a habit screen time completes: the ring and what's used. */
function RuleToday({ habit, log }: { habit: Habit; log?: LogRow }) {
  const state = useRuleState(habit),
    group = useScreen().groups.find((g) => g.id === habit.rule?.groupId),
    max = habit.rule?.maxMin ?? 0
  return (
    <Frame style={{ padding: 12 }}>
      <Line style={{ gap: 12 }}>
        <RuleRing habit={habit} log={log} state={state} size={37} ring={3} />
        <View style={{ flex: 1, gap: 2 }}>
          <Copy size={14} weight="medium">
            {max === 0
              ? `No ${group?.name ?? "screen time"} today`
              : `At most ${max} min of ${group?.name ?? "screen time"}`}
          </Copy>
          <Line style={{ gap: 6 }}>
            <RuleText
              state={state}
              maxMin={max}
              done={log?.status === "done"}
            />
            <AutoMark />
          </Line>
          <Copy size={12} muted>
            Completes itself when the day ends within the limit.
          </Copy>
        </View>
      </Line>
    </Frame>
  )
}

export function HabitDetail({ id }: { id: string }) {
  const t = useTheme(),
    s = habitsStore.use((s) => s),
    h = s.habits.find((h) => h.id === id),
    [logDay, setLogDay] = useState<string | null>(null),
    [more, setMore] = useState(false),
    // `?pause=1`: arrived from a row's actions sheet to pause this habit.
    params = useLocalSearchParams<{ pause?: string }>(),
    [marked, setMarked] = useState(0),
    [pausing, setPausing] = useState(params.pause === "1"),
    [until, setUntil] = useState(dayOffset(7)),
    [reason, setReason] = useState(""),
    screenOn = dashStore.use((s) => s.enabled.screen),
    [gridW, setGridW] = useState(0),
    { fontScale } = useWindowDimensions()
  if (!h)
    return (
      <Screen prototypeLayout title="Habit">
        <Empty title="Habit not found" />
      </Screen>
    )
  // Screen time drives it only while Screen time is on; off, it is a
  // habit logged by hand.
  const auto = !!h.rule && screenOn
  const today = dayKey(),
    idx = L.logIndex(s.logs),
    a = L.habitStats(h, idx, dayOffset(-29), today, today),
    prev = L.habitStats(h, idx, dayOffset(-59), dayOffset(-30), today),
    long = L.habitStats(h, idx, dayOffset(-89), today, today),
    st = L.streaks(h, idx, today),
    miss = streakMiss(h, idx, st, today),
    note = streakNote(h, idx, st, today),
    log = idx.get(L.lk(id, today)),
    pause = L.currentPause(h, today),
    routines = s.routines.filter(
      (r) => r.status === "active" && r.steps.some((x) => x.habitId === id),
    ),
    recent = s.logs
      .filter((l) => l.habitId === id)
      .sort((a, b) => b.day.localeCompare(a.day))
      .slice(0, 10),
    weekly = Array.from({ length: 12 }, (_, i) => {
      const to = dayOffset(-(11 - i) * 7)
      return L.habitStats(h, idx, L.addDays(to, -6), to, today).rate
    })
  const cells: {
    label: string
    value: string
    unit?: string
    delta?: number
  }[] = [
    {
      label: "Best streak",
      value: st.best.toLocaleString(),
      unit: st.best === 1 ? "day" : "days",
    },
    {
      label: "30-day rate",
      value: L.pct(a.rate),
      delta: Math.round((a.rate - prev.rate) * 100),
    },
    { label: "Skip rate", value: L.pct(a.skipRate) },
    { label: "Missed (30d)", value: a.missed.toLocaleString() },
    {
      label: h.schedule.some((s) => s.time) ? "On time" : "Done (30d)",
      value: h.schedule.some((s) => s.time)
        ? L.pct(a.onTime)
        : a.done.toLocaleString(),
    },
    ...(h.type === "duration"
      ? [{ label: "Time (90d)", value: L.fmtMinutes(long.minutes) }]
      : h.type === "count"
        ? [
            {
              label: `${h.unit ?? "total"} (90d)`,
              value: long.countTotal.toLocaleString(),
            },
          ]
        : []),
  ]
  const cols = statColumns(
    gridW,
    // A 12pt unit or delta is about half a 24pt digit, plus its gap.
    Math.max(
      ...cells.map(
        (x) =>
          x.value.length +
          (x.unit ? x.unit.length / 2 + 1 : 0) +
          (x.delta !== undefined
            ? (String(Math.abs(x.delta)).length + 1) / 2 + 1
            : 0),
      ),
    ),
    fontScale,
  )
  return (
    <Screen
      prototypeLayout
      title={h.name}
      actions={
        <Line style={{ gap: 0 }}>
          <IconTap
            size={40}
            icon={Pencil}
            label="Edit habit"
            color={t.text}
            onPress={() => go(`/habits/${id}/edit`)}
          />
          <IconTap
            size={40}
            icon={Ellipsis}
            label="More"
            color={t.text}
            onPress={() => setMore(true)}
          />
        </Line>
      }
    >
      <View style={{ gap: 12, paddingTop: 4 }}>
        <Line style={{ gap: 16 }}>
          <View
            style={{
              width: 56,
              height: 56,
              borderRadius: 16,
              backgroundColor: `${t.hab}1f`,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Copy size={28}>{h.icon}</Copy>
          </View>
          <View style={{ flex: 1 }}>
            <Copy size={14} muted>
              {L.scheduleLabel(h.schedule)}
            </Copy>
            {!auto && (
              <Copy size={14} muted>
                Target · {L.targetLabel(h)}
              </Copy>
            )}
            {h.rule && !auto && <ScreenOffMark />}
            {h.linkWorkout && (
              <Copy size={12} muted>
                Auto-checks when a workout is logged
              </Copy>
            )}
          </View>
        </Line>
        {pause ? (
          <Frame style={{ padding: 16, backgroundColor: `${t.warn}1a` }}>
            <Copy size={14}>
              Paused{pause.to ? ` until ${fmt(L.addDays(pause.to, 1))}` : ""}
              {pause.reason ? ` · ${pause.reason}` : ""}
            </Copy>
            <Button tone="quiet" onPress={() => A.resumeHabit(id)}>
              Resume
            </Button>
          </Frame>
        ) : auto ? (
          <RuleToday habit={h} log={log} />
        ) : (
          <Line style={{ gap: 8, alignItems: "stretch" }}>
            <Cheer fire={marked} color={t.hab} style={{ flex: 2 }}>
              <Button
                label={
                  h.type === "count"
                    ? `Add ${h.step ?? 1}${h.unit ? ` ${h.unit}` : ""}${log?.value !== undefined ? `, ${log.value.toLocaleString()} of ${(h.target ?? 0).toLocaleString()}` : ""}`
                    : h.type === "check" && log?.status === "done"
                      ? "Done today, undo"
                      : undefined
                }
                icon={
                  h.type === "duration"
                    ? Play
                    : h.type === "count"
                      ? Plus
                      : Check
                }
                tone={
                  h.type === "check" && log?.status === "done"
                    ? "quiet"
                    : "primary"
                }
                onPress={() => {
                  if (h.type === "duration") return go(`/habits/${id}/timer`)
                  if (h.type === "check" && log?.status === "done")
                    return A.clearLog(id)
                  if (h.type === "count") A.incrementCount(id)
                  else A.checkHabit(id)
                  const now = L.logIndex(habitsStore.get().logs).get(
                    L.lk(id, today),
                  )
                  // Done, or a count that just reached its target.
                  if (
                    now?.status === "done" &&
                    (h.type === "check" || L.progressOf(h, log) < 1)
                  ) {
                    feel.success()
                    markCompletion()
                    setMarked((n) => n + 1)
                  }
                }}
              >
                {h.type === "duration"
                  ? "Start timer"
                  : h.type === "count"
                    ? `${h.step ?? 1}${h.unit ? ` ${h.unit}` : ""}${log?.value !== undefined ? ` · ${log.value.toLocaleString()}/${(h.target ?? 0).toLocaleString()}` : ""}`
                    : log?.status === "done"
                      ? "Done · undo"
                      : "Mark done"}
              </Button>
            </Cheer>
            {/* Log keeps its icon and drops its word when the row is tight,
                never a clipped label. */}
            <ToolButton
              icon={NotebookPen}
              label="Log"
              name="Log a day"
              keepIcon
              onPress={() => setLogDay(today)}
              style={{
                flex: 1,
                backgroundColor: t.card,
                borderWidth: 1,
                borderColor: t.input,
              }}
            />
          </Line>
        )}
        <Frame style={{ padding: 16, gap: 16 }}>
          {/* The current streak leads: flame, the number, its unit. */}
          <View
            testID="current-streak"
            accessible
            accessibilityLabel={`Current streak, ${st.current} ${st.current === 1 ? "day" : "days"}`}
          >
            <Line style={{ gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <Flame size={28} color={t.warn} />
              <Line
                style={{ gap: 6, alignItems: "baseline", flexWrap: "wrap" }}
              >
                <Copy
                  size={36}
                  weight="displayMedium"
                  maxScale={2}
                  style={{ color: t.hab }}
                >
                  {st.current.toLocaleString()}
                </Copy>
                <Copy size={16} muted>
                  {st.current === 1 ? "day" : "days"}
                </Copy>
              </Line>
            </Line>
            <Copy size={12} muted>
              Current streak
            </Copy>
          </View>
          <View
            testID="habit-stats"
            onLayout={(e) => setGridW(e.nativeEvent.layout.width)}
            style={{ flexDirection: "row", flexWrap: "wrap", rowGap: 16 }}
          >
            {cells.map((c) => (
              <View
                key={c.label}
                style={{
                  width: `${100 / cols}%`,
                  paddingRight: 12,
                }}
              >
                <Line
                  style={{ gap: 4, alignItems: "baseline", flexWrap: "wrap" }}
                >
                  <Copy size={24} weight="displayMedium" maxScale={2}>
                    {c.value}
                  </Copy>
                  {c.unit && (
                    <Copy size={12} muted>
                      {c.unit}
                    </Copy>
                  )}
                  {c.delta !== undefined && (
                    <Copy
                      size={12}
                      style={{ color: c.delta >= 0 ? t.good : t.bad }}
                    >
                      {c.delta >= 0 ? "▲" : "▼"}
                      {Math.abs(c.delta)}
                    </Copy>
                  )}
                </Line>
                <Copy size={12} muted>
                  {c.label}
                </Copy>
              </View>
            ))}
          </View>
        </Frame>
        {st.current > 0 && st.current >= st.best && (
          <Copy
            size={14}
            style={{
              color: t.good,
              backgroundColor: border(t.good, 0.12),
              padding: 12,
              borderRadius: 12,
            }}
          >
            🏆 New best — this is your longest streak yet.
          </Copy>
        )}
        {(miss || note || log?.status === "skipped") && (
          <Line style={{ gap: 8, flexWrap: "wrap" }}>
            <StreakChip streak={st.current} miss={miss} note={note} />
            {log?.status === "skipped" && (
              <Copy size={13} muted>
                Skipped today — streak kept
              </Copy>
            )}
          </Line>
        )}
      </View>
      <FocusTimeCard
        item={{ kind: "habit", id: h.id, title: h.name }}
        estimateMin={h.type === "duration" ? h.target : undefined}
        estimateLabel="daily target"
        against="today"
      />
      <View style={{ marginTop: -12 }}>
        <SectionHeading>Calendar</SectionHeading>
        <Frame style={{ padding: 16 }}>
          <Month habit={h} onDay={auto ? undefined : setLogDay} />
        </Frame>
      </View>
      <View style={{ marginTop: -12 }}>
        <SectionHeading>Weekly completion · 12 weeks</SectionHeading>
        <Frame style={{ padding: 16 }}>
          <Line style={{ height: 72, gap: 4, alignItems: "flex-end" }}>
            {weekly.map((v, i) => (
              <View
                key={i}
                style={{
                  flex: 1,
                  height: Math.max(2, v * 72),
                  borderRadius: 4,
                  backgroundColor: t.hab,
                  opacity: i === 11 ? 1 : 0.45,
                }}
              />
            ))}
          </Line>
          <Line style={{ justifyContent: "space-between", marginTop: 4 }}>
            <Copy size={12} muted>
              12w ago
            </Copy>
            <Copy size={12} muted>
              this week
            </Copy>
          </Line>
        </Frame>
      </View>
      {!!st.broken.length && (
        <View style={{ marginTop: -12 }}>
          <SectionHeading>Runs that ended</SectionHeading>
          <Frame style={{ padding: 16, gap: 4 }}>
            {st.broken
              .slice(-3)
              .reverse()
              .map((b) => (
                <Line key={b.day} style={{ justifyContent: "space-between" }}>
                  <Copy size={14}>{b.length}-day run ended</Copy>
                  <Copy size={14} muted>
                    {fmt(b.day)}
                  </Copy>
                </Line>
              ))}
          </Frame>
        </View>
      )}
      {!!routines.length && (
        <View style={{ marginTop: -12 }}>
          <SectionHeading>In routines</SectionHeading>
          <Line style={{ flexWrap: "wrap", gap: 8 }}>
            {routines.map((r) => (
              <Tap
                key={r.id}
                onPress={() => go(`/habits/routines/${r.id}`)}
                style={{
                  paddingHorizontal: 12,
                  paddingVertical: 6,
                  borderWidth: 1,
                  borderColor: t.line,
                  borderRadius: 99,
                }}
              >
                <Copy size={14}>
                  {r.icon} {r.name}
                </Copy>
              </Tap>
            ))}
          </Line>
        </View>
      )}
      <View style={{ marginTop: -12 }}>
        <SectionHeading>Recent logs</SectionHeading>
        <Frame style={{ padding: 4 }}>
          {recent.map((l) => (
            <Tap
              key={l.id}
              onPress={() => {
                if (!auto) setLogDay(l.day)
              }}
              style={{ paddingHorizontal: 12, paddingVertical: 10 }}
            >
              <Line>
                <Copy
                  style={{
                    color:
                      l.status === "done"
                        ? t.hab
                        : l.status === "skipped"
                          ? t.warn
                          : t.muted,
                  }}
                >
                  {l.status === "done"
                    ? "✓"
                    : l.status === "skipped"
                      ? "–"
                      : "◐"}
                </Copy>
                <View style={{ flex: 1 }}>
                  <Copy size={14}>
                    {fmt(l.day)}
                    {l.value !== undefined && (
                      <Copy size={14} muted>
                        {" "}
                        · {L.valueLabel(h, l.value)}
                      </Copy>
                    )}
                  </Copy>
                  <Copy size={12} muted lines={1}>
                    {new Date(l.loggedAt).toLocaleTimeString("en-PH", {
                      hour: "numeric",
                      minute: "2-digit",
                    })}{" "}
                    · via {l.source}
                    {l.note ? ` · “${l.note}”` : ""}
                  </Copy>
                </View>
                <Copy size={12} muted style={{ textTransform: "capitalize" }}>
                  {l.status}
                </Copy>
              </Line>
            </Tap>
          ))}
          {!recent.length && (
            <Copy size={14} muted style={{ padding: 24 }}>
              No logs yet — check it off from Today or tell Capture.
            </Copy>
          )}
        </Frame>
      </View>
      <Sheet title="Habit actions" open={more} onClose={() => setMore(false)}>
        <Button tone="quiet" href={`/habits/share?t=streak&habit=${id}`}>
          Share
        </Button>
        <Button
          tone="quiet"
          onPress={() => {
            setMore(false)
            if (pause) A.resumeHabit(id)
            else setPausing(true)
          }}
        >
          {pause ? "Resume now" : "Pause…"}
        </Button>
        <Button
          tone="danger"
          onPress={() => {
            setMore(false)
            confirm(
              `Archive ${h.name}?`,
              "History and stats are kept, and you can restore it from Archived.",
              () => {
                A.archiveHabit(id)
                go("/habits/manage")
              },
            )
          }}
        >
          Archive
        </Button>
      </Sheet>
      <Sheet
        title={`Pause ${h.name}`}
        open={pausing}
        onClose={() => setPausing(false)}
      >
        <Copy size={14} muted>
          Paused days leave Today and never count against your rate or streak.
        </Copy>
        <Line style={{ flexWrap: "wrap" }}>
          {[
            ["3 days", 3],
            ["1 week", 7],
            ["2 weeks", 14],
            ["Until I resume", 0],
          ].map(([label, n]) => (
            <Tap
              key={label}
              onPress={() => setUntil(n ? dayOffset(Number(n)) : "")}
            >
              <Copy size={14} style={{ color: t.primary }}>
                {label}
              </Copy>
            </Tap>
          ))}
        </Line>
        <DateField
          label="Resume on"
          value={until}
          onChangeText={setUntil}
          minimumDate={dayOffset(1)}
          defaultValue={dayOffset(7)}
          clearable
          placeholder="When I resume it"
        />
        <Field
          label="Reason (optional)"
          value={reason}
          onChangeText={setReason}
        />
        <Button
          onPress={() => {
            A.pauseHabit(id, until || undefined, reason || undefined)
            setPausing(false)
          }}
        >
          {until ? `Pause until ${fmt(until)}` : "Pause until I resume"}
        </Button>
      </Sheet>
      <HabitLog
        key={logDay ?? "closed"}
        habit={h}
        day={logDay ?? today}
        open={!!logDay}
        onClose={() => setLogDay(null)}
      />
    </Screen>
  )
}
