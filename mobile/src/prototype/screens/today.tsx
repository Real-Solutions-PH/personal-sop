import type { CalendarItem, Miss, ModuleKey } from "@domain/contract"
import { AREA, MODULE_KEYS } from "@domain/dash/data"
import * as D from "@domain/dash/hooks"
import {
  dashStore,
  setInstallDismissed,
  setSetupHidden,
} from "@domain/dash/store"
import * as FA from "@domain/finance/actions"
import * as N from "@domain/finance/calc"
import { finStore } from "@domain/finance/store"
import { startWorkout } from "@domain/fitness/actions"
import * as F from "@domain/fitness/calc"
import { fitStore } from "@domain/fitness/store"
import { liveTimeline, startFocus } from "@domain/focus/actions"
import * as C from "@domain/focus/calc"
import * as FL from "@domain/focus/logic"
import { focusStore } from "@domain/focus/store"
import * as HA from "@domain/habits/actions"
import type { Habit } from "@domain/habits/data"
import * as H from "@domain/habits/logic"
import { habitsStore } from "@domain/habits/store"
import { openCapture } from "@domain/lib/capture"
import { dayKey, dayOffset, fmtDuration, isEvening } from "@domain/lib/day"
import { useSharedMemo } from "@domain/lib/memo"
import { habitIdOf, tickItem } from "@domain/schedule/ticks"
import { completeTask } from "@domain/tasks/actions"
import { useStats, useTodayData } from "@domain/tasks/hooks"
import { fmtInstant, isDueNow } from "@domain/tasks/logic"
import { tasksStore } from "@domain/tasks/store"
import { useLocalSearchParams } from "expo-router"
import {
  AlarmClock,
  ArrowRight,
  Bell,
  CalendarClock,
  CalendarDays,
  Camera,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  Dumbbell,
  Flame,
  ListChecks,
  type LucideIcon,
  Moon,
  MoreHorizontal,
  Pencil,
  PiggyBank,
  Play,
  Plus,
  Scale,
  ShoppingCart,
  Smartphone,
  Sparkles,
  Target,
  Timer,
  TriangleAlert,
  Utensils,
  Wallet,
  X,
} from "lucide-react-native"
import {
  type ComponentType,
  Fragment,
  memo,
  type ReactNode,
  useEffect,
  useMemo,
  useState,
} from "react"
import { Platform, Text, View } from "react-native"
import Animated from "react-native-reanimated"
import { toast } from "sonner-native"
import { AppLauncher } from "../app-launcher"
import { TrophyBadge } from "../brand/badge"
import { CornerMotif } from "../brand/corner"
import { TROPHY_COLOR } from "../brand/trophy"
import { Sparkline } from "../chart"
import { FernCelebrates } from "../companion/fern-celebrates"
import { FirstWeekStrip, LeafRow, YesterdayStrip } from "../daily-strips"
import { CardSkeleton, Deferred, FrameSkeleton } from "../deferred"
import { extrasStore } from "../extras"
import { GoalVine, goalLeft, missCost } from "../goal-vine"
import { homeSection, useHomeLayout } from "../home-layout"
import {
  AnimatedCheck,
  CountUp,
  feel,
  markCompletion,
  rowEnter,
  rowExit,
  Shimmer,
  StreakChip,
  TickRow,
  useDayMoment,
  useEnter,
  useSwipeComplete,
} from "../motion"
import {
  Bar,
  border,
  Copy,
  Frame,
  Group,
  IconTap,
  Line,
  Part,
  SmallButton,
  Tap,
} from "../native-kit"
import { go } from "../navigation"
import { PmfSurveyCard } from "../pmf-survey-card"
import { PrivacyEye } from "../privacy-eye"
import { streakMiss, streakNote } from "../rewards"
import { useScreenSetUp } from "../screen-sync"
import { CommunityButton, CommunityCard } from "../social/today-card"
import { type Accent, fonts, radius, useTheme } from "../theme"
import { TourTarget } from "../tour/target-view"
import { useTourTarget } from "../tour/targets"
import { Button, Screen, SwipeRow, undo, useNow } from "../ui"
import { Ring } from "../visual"
import { maybeOpenWayBack } from "../way-back-open"
import { refreshWeather } from "../weather"
import { WeatherCard } from "../weather-card"
import { WeeklyReviewCard } from "../weekly-review-card"
import { CalendarCard } from "./calendar-card"
import { RecordEditor, useMoney } from "./finance"
import { DueSheet } from "./finance-planned"
import { TodayBudgets } from "./finance-today-budgets"
import { afterStart } from "./fitness-start"
import { HabitActions } from "./habit-actions"
import { ModuleIntroCard } from "./module-intro-card"
import { MoodCheckIn } from "./mood-check-in"
import { NutritionDay } from "./nutrition-day"
import { ClearRing } from "./plan"
import {
  AutoMark,
  RuleRing,
  RuleText,
  ScreenOffMark,
  useAutoRule,
  useRuleState,
} from "./screen-card"
import { SleepPart } from "./sleep-card"
import { StepsTodayPart } from "./steps-card"
import { TaskRow } from "./tasks"
import {
  FinanceStats,
  FitnessStats,
  FocusStats,
  HabitsStats,
  TasksStats,
} from "./today-stats"

// Native counterparts of dash/today, day-hero and the module Today cards.
// Keep composition and dimensions aligned with the deployed prototype.
export function DayHero() {
  const t = useTheme(),
    s = dashStore.use((s) => s),
    ring = D.useTodayRing(),
    streak = D.useOnTarget(7),
    ls = D.useLifeScore(7),
    order = D.useModuleOrder()
  const pct = ring.due ? ring.done / ring.due : 1,
    need = Math.max(0, Math.ceil(ring.due * s.targetThreshold) - ring.done)
  const headline = !ring.due
    ? "Free day"
    : ring.done >= ring.due
      ? "Day complete"
      : !need
        ? "Target hit"
        : `${need} to target`
  const accents = {
    habits: "hab",
    tasks: "tsk",
    fitness: "fit",
    nutrition: "nut",
    focus: "foc",
    finance: "fin",
    screen: "scr",
  } as const
  return (
    <Frame style={{ borderRadius: 24 }}>
      <View style={{ padding: 16 }}>
        <Line style={{ gap: 16 }}>
          <Ring
            size={112}
            strokeWidth={11}
            value={pct}
            target={s.targetThreshold}
            color={pct >= s.targetThreshold ? t.life : t.primary}
          >
            <CountUp
              value={Math.round(pct * 100)}
              suffix={<Text style={{ fontSize: 20, color: t.muted }}>%</Text>}
              style={{
                fontFamily: fonts.mono,
                fontSize: 36,
                fontVariant: ["tabular-nums"],
                lineHeight: 36,
                color: t.text,
              }}
            />
            <Copy size={11} muted style={{ letterSpacing: 1, marginTop: 4 }}>
              DONE
            </Copy>
          </Ring>
          <View style={{ flex: 1 }}>
            <Copy size={12} muted style={{ letterSpacing: 1 }}>
              TODAY
            </Copy>
            <Line style={{ gap: 4 }}>
              {ring.due > 0 && !need && <Check size={20} color={t.life} />}
              <Copy weight="display" size={24} style={{ lineHeight: 30 }}>
                {headline}
              </Copy>
            </Line>
            <Copy size={14} muted style={{ marginTop: 2 }}>
              {!ring.due
                ? "Nothing due — your streak is safe."
                : `${ring.done} of ${ring.due} done · target ${Math.round(s.targetThreshold * 100)}%${s.wrapups[dayKey()] ? " · wrapped up" : ""}`}
            </Copy>
            <Line style={{ gap: 8, marginTop: 12 }}>
              <Tap
                label={`On-target streak ${streak.current} days, best ${streak.best}`}
                onPress={() => go("/stats")}
                style={{
                  height: 36,
                  borderRadius: 18,
                  paddingHorizontal: 10,
                  backgroundColor: `${t.life}26`,
                  justifyContent: "center",
                }}
              >
                <Line style={{ gap: 4 }}>
                  <Flame size={16} color={t.life} fill={t.life} />
                  <Copy size={14} weight="semibold" style={{ color: t.life }}>
                    {streak.current}
                    <Text style={{ fontFamily: fonts.body, fontSize: 12 }}>
                      {" "}
                      streak
                    </Text>
                  </Copy>
                </Line>
              </Tap>
              <Tap
                label={`Life Score ${ls.score ?? "not available yet"}`}
                onPress={() => go("/stats")}
                style={{
                  height: 36,
                  borderRadius: 18,
                  paddingHorizontal: 10,
                  backgroundColor: t.soft,
                  justifyContent: "center",
                }}
              >
                <Line style={{ gap: 4 }}>
                  <Sparkles size={16} color={t.life} />
                  <Copy size={14} weight="semibold">
                    {ls.score ?? "—"}
                    <Text
                      style={{
                        fontFamily: fonts.body,
                        fontSize: 12,
                        color: t.muted,
                      }}
                    >
                      {" "}
                      score
                    </Text>
                  </Copy>
                </Line>
              </Tap>
            </Line>
          </View>
        </Line>
      </View>
      {order
        .filter((k) => s.enabled[k] && ring.per[k].due > 0)
        .map((k) => (
          <Tap
            key={k}
            onPress={() => go(`/${k}`)}
            style={{
              borderTopWidth: 1,
              borderColor: border(t.line, 0.6),
              paddingHorizontal: 16,
              paddingVertical: 8,
              minHeight: 49,
            }}
          >
            <Line>
              <Copy size={14} weight="medium" style={{ width: 72 }} lines={1}>
                {AREA[k].label}
              </Copy>
              <Bar
                value={ring.per[k].done / ring.per[k].due}
                target={s.targetThreshold}
                color={t[accents[k]]}
              />
              <Copy size={14} muted style={{ width: 40, textAlign: "right" }}>
                {Math.min(ring.per[k].done, ring.per[k].due)}/{ring.per[k].due}
              </Copy>
              <ChevronRight size={16} color={t.muted} />
            </Line>
          </Tap>
        ))}
    </Frame>
  )
}
const PLAN_ROWS = 5
/** The day's plan first, without scrolling: everything dated today across
 * the areas (timed items in order, then anytime ones), what is open before
 * what is done, read from this phone's own stores so a check-off shows at
 * once. Taps open the item; More opens the full calendar on Plan. */
function TodayPlan() {
  const t = useTheme(),
    today = dayKey(),
    // A habit with several times today shows once at each.
    items = D.useLocalTimeline(today, today),
    now = useMinuteNow(),
    hm = new Date(now).toTimeString().slice(0, 5)
  const open = items.filter((i) => !i.done),
    done = items.length - open.length,
    // The item happening now or next among the timed ones.
    nextId = (
      open.find((i) => i.time && i.time >= hm) ?? open.find((i) => !i.time)
    )?.id,
    shown = open.slice(0, PLAN_ROWS),
    more = open.length - shown.length
  // Habits and tasks can be ticked right here; anything else opens.
  const habitOf = (i: CalendarItem) =>
    i.module === "habits" ? habitIdOf(i) : null
  const taskOf = (i: CalendarItem) =>
    i.module === "tasks" && i.id.startsWith("task:") ? i.id.slice(5) : null
  const habitList = habitsStore.use((s) => s.habits),
    screenOn = dashStore.use((s) => s.enabled.screen),
    auto = new Set(habitList.filter((h) => h.rule && screenOn).map((h) => h.id))
  const doneable = (i: CalendarItem) => {
    const h = habitOf(i)
    return Boolean((h && !auto.has(h)) || taskOf(i))
  }
  // The tour's "tick it off" step points here while there is a tick to do.
  const tourTarget = useTourTarget("today-plan", shown.some(doneable))
  const markDone = (i: CalendarItem) => {
    const h = habitOf(i)
    const k = taskOf(i)
    // One of a habit's several times ticks its own share of the count.
    if (h) tickItem(i)
    if (k) completeTask(k)
  }
  const accent = (m: string) =>
    m === "habits"
      ? t.hab
      : m === "tasks"
        ? t.tsk
        : m === "fitness"
          ? t.fit
          : m === "nutrition"
            ? t.nut
            : t.fin
  return (
    <Frame ref={tourTarget} style={{ padding: 16, gap: 8 }}>
      <Line style={{ justifyContent: "space-between" }}>
        <Copy size={13} weight="medium" muted>
          Today's plan
        </Copy>
        <Tap onPress={() => go("/plan?seg=calendar")} label="Open the calendar">
          <Copy size={12} style={{ color: t.primary }}>
            {items.length ? `${done}/${items.length} done` : "Plan"}
          </Copy>
        </Tap>
      </Line>
      {!open.length ? (
        <Tap onPress={() => go(items.length ? "/stats" : "/tasks")}>
          <Copy weight="semibold">
            {items.length ? "All done for today" : "Nothing planned today"}
          </Copy>
          <Copy size={14} muted>
            {items.length
              ? "Everything on today's plan is checked off."
              : "Add a task or a habit with a time and it shows here."}
          </Copy>
        </Tap>
      ) : (
        shown.map((i) => {
          const isNext = i.id === nextId
          const past = Boolean(i.time && i.time < hm)
          return (
            <TickRow key={i.id}>
              <Line
                style={{
                  minHeight: 44,
                  justifyContent: "center",
                  borderRadius: 12,
                }}
              >
                <Tap
                  onPress={() => go(i.href)}
                  label={`${i.time ?? "Anytime"}, ${i.title}`}
                  style={{ flex: 1, minHeight: 44, justifyContent: "center" }}
                >
                  <Line style={{ gap: 12, alignItems: "flex-start" }}>
                    <Copy
                      size={13}
                      muted={!isNext}
                      weight={isNext ? "semibold" : undefined}
                      style={{
                        width: 48,
                        marginTop: 3,
                        fontVariant: ["tabular-nums"],
                        color: isNext
                          ? accent(i.module)
                          : past
                            ? t.bad
                            : undefined,
                      }}
                    >
                      {i.time ?? "Any"}
                    </Copy>
                    <View
                      style={{
                        width: 8,
                        height: 8,
                        marginTop: 8,
                        borderRadius: 4,
                        backgroundColor: accent(i.module),
                      }}
                    />
                    <Copy
                      weight={isNext ? "semibold" : "medium"}
                      style={{ flex: 1 }}
                    >
                      {i.title}
                    </Copy>
                    {isNext && (
                      <Copy
                        size={11}
                        weight="semibold"
                        style={{ color: accent(i.module) }}
                      >
                        {i.time && i.time < hm ? "NOW" : "NEXT"}
                      </Copy>
                    )}
                  </Line>
                </Tap>
                {doneable(i) && (
                  <AnimatedCheck
                    checked={false}
                    onToggle={() => markDone(i)}
                    label={`Mark ${i.title.replace(/^\p{Extended_Pictographic}\s*/u, "")} done`}
                    color={accent(i.module)}
                    idle={border(t.muted, 0.3)}
                    size={28}
                    checkColor={t.onPrimary}
                  />
                )}
              </Line>
            </TickRow>
          )
        })
      )}
      {more > 0 && (
        <Tap
          onPress={() => go("/plan?seg=calendar")}
          style={{ minHeight: 36, justifyContent: "center" }}
        >
          <Copy size={13} style={{ color: t.primary }}>
            {more} more today
          </Copy>
        </Tap>
      )}
    </Frame>
  )
}
function TodayHabit({ habit }: { habit: Habit }) {
  return useAutoRule(habit) ? (
    <RuleTodayHabit habit={habit} />
  ) : (
    <ManualTodayHabit habit={habit} />
  )
}
/** A habit screen time completes: its ring fills through the day and the
 * row says how much is used, with nothing to tick, swipe or log by hand. */
function RuleTodayHabit({ habit }: { habit: Habit }) {
  const t = useTheme(),
    logs = habitsStore.use((s) => s.logs),
    today = dayKey(),
    idx = H.logIndex(logs),
    log = idx.get(H.lk(habit.id, today)),
    st = H.streaks(habit, idx, today),
    streak = st.current,
    miss = streakMiss(habit, idx, st, today),
    note = streakNote(habit, idx, st, today),
    done = log?.status === "done",
    state = useRuleState(habit, today),
    [actions, setActions] = useState(false)
  return (
    <>
      <Animated.View entering={rowEnter} exiting={rowExit}>
        <Line style={{ gap: 8, paddingVertical: 4 }}>
          <View
            style={{
              minWidth: 44,
              minHeight: 44,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <RuleRing
              habit={habit}
              log={log}
              state={state}
              size={37}
              ring={3}
            />
          </View>
          <Tap
            onPress={() => go(`/habits/${habit.id}`)}
            onLongPress={() => {
              feel.tap()
              setActions(true)
            }}
            hint="Long press for actions"
            longPressLabel="Habit actions"
            style={{ flex: 1, paddingVertical: 6 }}
          >
            <Copy
              weight="medium"
              style={
                done
                  ? { color: t.muted, textDecorationLine: "line-through" }
                  : {}
              }
            >
              {habit.icon} {habit.name}
            </Copy>
            <Line style={{ gap: 6 }}>
              <RuleText
                state={state}
                maxMin={habit.rule?.maxMin ?? 0}
                done={done}
              />
              <AutoMark />
              <StreakChip streak={streak} miss={miss} note={note} />
            </Line>
          </Tap>
        </Line>
      </Animated.View>
      <HabitActions
        habit={habit}
        open={actions}
        onClose={() => setActions(false)}
      />
    </>
  )
}
function ManualTodayHabit({ habit }: { habit: Habit }) {
  const t = useTheme(),
    logs = habitsStore.use((s) => s.logs),
    [actions, setActions] = useState(false),
    today = dayKey(),
    idx = H.logIndex(logs),
    log = idx.get(H.lk(habit.id, today)),
    st = H.streaks(habit, idx, today),
    streak = st.current,
    miss = streakMiss(habit, idx, st, today),
    note = streakNote(habit, idx, st, today),
    done = log?.status === "done"
  const toggle = () => {
    if (done) {
      HA.clearLog(habit.id, today)
      return
    }
    HA.checkHabit(habit.id, today)
    undo("Habit checked", () => {
      HA.clearLog(habit.id, today)
      if (log) HA.restoreLog(log)
    })
  }
  const swipe = useSwipeComplete(done, toggle)
  // A count that reaches its target by a step is a completion too.
  const [stepped, setStepped] = useState(0)
  const step = () => {
    HA.incrementCount(habit.id)
    const next = H.logIndex(habitsStore.get().logs).get(H.lk(habit.id, today))
    // Only the step that reaches the target ticks the habit off.
    if (H.progressOf(habit, next) < 1) return
    markCompletion()
    setStepped((n) => n + 1)
    undo(`${habit.name} done`, () => {
      HA.clearLog(habit.id, today)
      if (log) HA.restoreLog(log)
    })
  }
  return (
    <>
      {/* Fades in and out only: a layout transition here, with the group
          around it not animating, left the checked row's space empty on
          iOS while (or after) it moved to Done. */}
      <Animated.View entering={rowEnter} exiting={rowExit}>
        <SwipeRow
          onComplete={swipe.onComplete}
          onMore={() => setActions(true)}
          background={t.card}
        >
          <TickRow>
            <Line style={{ gap: 8, paddingVertical: 4 }}>
              <AnimatedCheck
                checked={done}
                onToggle={toggle}
                label={`${done ? "Reopen" : "Complete"} ${habit.name}`}
                color={t.hab}
                idle={border(t.muted, 0.3)}
                size={37}
                ring={3}
                checkColor={t.onPrimary}
                progress={H.progressOf(habit, log)}
                celebrate={swipe.celebrate + stepped}
              />
              <Tap
                onPress={() => go(`/habits/${habit.id}`)}
                onLongPress={() => {
                  feel.tap()
                  setActions(true)
                }}
                hint="Long press for actions"
                longPressLabel="Habit actions"
                style={{ flex: 1, paddingVertical: 6 }}
              >
                <Copy
                  weight="medium"
                  style={
                    done
                      ? { color: t.muted, textDecorationLine: "line-through" }
                      : {}
                  }
                >
                  {habit.icon} {habit.name}
                </Copy>
                <Line style={{ gap: 6 }}>
                  <Copy size={12} muted>
                    {H.fmtTime(H.slotFor(habit.schedule, today)?.time)}
                    {log?.value !== undefined
                      ? ` · ${H.valueLabel(habit, log.value)}`
                      : ""}
                    {log?.status === "skipped" ? " · skipped, streak kept" : ""}
                  </Copy>
                  {habit.rule && <ScreenOffMark />}
                  <StreakChip streak={streak} miss={miss} note={note} />
                </Line>
              </Tap>
              {habit.type === "count" && !done && (
                <Tap
                  label={`Add ${habit.step ?? 1} ${habit.unit ?? ""}`}
                  onPress={step}
                  style={{
                    minWidth: 36,
                    height: 36,
                    borderRadius: 18,
                    borderWidth: 1,
                    borderColor: t.input,
                    backgroundColor: t.card,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Copy size={12} weight="semibold">
                    +{habit.step ?? 1}
                  </Copy>
                </Tap>
              )}
              {habit.type === "duration" && !done && (
                <IconTap
                  icon={Play}
                  label={`Start ${habit.name} timer`}
                  color={t.text}
                  background={t.soft}
                  onPress={() => go(HA.timerHref(habit.id))}
                />
              )}
              <IconTap
                icon={MoreHorizontal}
                label={`More actions for ${habit.name}`}
                onPress={() => setActions(true)}
              />
            </Line>
          </TickRow>
        </SwipeRow>
      </Animated.View>
      {/* The ⋯ button, a swipe's More and a long press all open the one
          actions menu; logging by hand is its first item. */}
      <HabitActions
        habit={habit}
        day={today}
        open={actions}
        onClose={() => setActions(false)}
      />
    </>
  )
}
/** The time, refreshed each minute (enough for routine windows). */
const useMinuteNow = () => useNow(60_000)

/** Every habit done today: slides in once with a shimmer and a double
 * haptic, then stays put for the rest of the day while it holds. */
function AllHabitsDone({ play }: { play: boolean }) {
  const t = useTheme()
  const enter = useEnter()
  useEffect(() => {
    if (!play) return
    feel.success()
    const id = setTimeout(feel.impact, 120)
    return () => clearTimeout(id)
  }, [play])
  return (
    <Animated.View
      entering={play ? enter() : undefined}
      accessibilityRole="text"
      accessibilityLiveRegion="polite"
      style={{
        marginHorizontal: 16,
        marginTop: 4,
        borderRadius: 14,
        overflow: "hidden",
        backgroundColor: border(t.good, 0.14),
      }}
    >
      <Line style={{ gap: 8, paddingHorizontal: 12, paddingVertical: 10 }}>
        <FernCelebrates size={32} />
        <Copy weight="semibold" style={{ flex: 1 }}>
          All habits done today
        </Copy>
      </Line>
      {play && <Shimmer />}
    </Animated.View>
  )
}
export function HabitsCard() {
  return (
    <Group title="Habits" icon={Target} accent="hab" href="/habits">
      <HabitsToday />
    </Group>
  )
}
/** Today's routines and due habits, ticked and started in place. Home's
 * Habits card and the Habits page both draw this, so a tick behaves the
 * same in either place. On the Habits page (`page`) every routine due
 * today shows, not only the one whose part of the day it is, and Home's
 * stats strip is left out (the page has its own statistics above). */
export function HabitsToday({ page = false }: { page?: boolean }) {
  const now = useMinuteNow()
  const t = useTheme(),
    s = habitsStore.use((s) => s),
    [showDone, setShowDone] = useState(false),
    today = dayKey(),
    idx = H.logIndex(s.logs)
  const due = H.sortedHabits(
      s.habits.filter((h) => h.status !== "archived" && H.isDue(h, today)),
    ),
    done = due.filter(
      (h) => idx.get(H.lk(h.id, today))?.status === "done",
    ).length,
    skipped = due.filter(
      (h) => idx.get(H.lk(h.id, today))?.status === "skipped",
    ).length,
    count = due.length - skipped
  const allDone = useDayMoment(
    "sop:celebrated:habits",
    count > 0 && done >= count,
  )
  const minute = H.businessMinute(new Date(now))
  const dueToday = s.routines.filter(
    (r) =>
      r.status === "active" &&
      r.steps.length &&
      H.slotFor(r.schedule, today) &&
      r.createdAt <= today,
  )
  const running = (id: string) =>
    s.runs.some(
      (x) => x.routineId === id && x.day === today && x.state === "in_progress",
    )
  // Only the routines whose part of the day it is (or one already started):
  // a morning and an evening routine no longer show side by side.
  const routines = page
    ? dueToday
    : dueToday.filter(
        (r) => running(r.id) || H.routineShowsAt(r, today, minute),
      )
  const next = dueToday
    .filter((r) => !routines.includes(r))
    .map((r) => ({ r, w: H.routineWindow(r, today) }))
    .filter((x) => x.w && x.w[0] > minute)
    .sort((a, b) => (a.w?.[0] ?? 0) - (b.w?.[0] ?? 0))[0]?.r
  return (
    <>
      {allDone && <AllHabitsDone play={allDone === "new"} />}
      {!page && <HabitsStats />}
      {routines.map((r) => {
        const run = [...s.runs]
            .reverse()
            .find((x) => x.routineId === r.id && x.day === today),
          completed = run?.state === "completed",
          active = run?.state === "in_progress"
        return (
          <View key={r.id}>
            <Part>
              <Line>
                <View
                  style={{
                    height: 56,
                    width: 56,
                    borderRadius: 16,
                    backgroundColor: `${t.hab}1f`,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Copy size={28}>{r.icon}</Copy>
                </View>
                <Tap
                  onPress={() => go(`/habits/routines/${r.id}`)}
                  style={{ flex: 1 }}
                >
                  <Copy weight="semibold">{r.name}</Copy>
                  <Copy size={12} muted>
                    {completed
                      ? `✓ Done in ${fmtDuration(H.runActualSec(run))} · planned ${H.plannedMin(r)}m`
                      : active
                        ? `Step ${Math.min(run.current + 1, run.steps.length)} of ${run.steps.length} · paused`
                        : `${r.steps.length} steps · ${H.plannedMin(r)}m${H.slotFor(r.schedule, today)?.time ? ` · ${H.slotFor(r.schedule, today)?.time}` : ""}`}
                  </Copy>
                </Tap>
                {completed ? (
                  <Check color={t.good} size={20} />
                ) : (
                  <Tap
                    label={`${active ? "Resume" : "Start"} ${r.name}`}
                    onPress={() => go(`/habits/routines/${r.id}/play`)}
                    style={{
                      backgroundColor: t.hab,
                      borderRadius: 22,
                      height: 44,
                      paddingHorizontal: 16,
                      justifyContent: "center",
                    }}
                  >
                    <Line style={{ gap: 6 }}>
                      <Play size={16} color={t.onPrimary} fill={t.onPrimary} />
                      <Copy
                        size={14}
                        weight="medium"
                        style={{ color: t.onPrimary }}
                      >
                        {active
                          ? `Resume ${run.current}/${run.steps.length}`
                          : "Start"}
                      </Copy>
                    </Line>
                  </Tap>
                )}
              </Line>
            </Part>
          </View>
        )
      })}
      {next && (
        <Part>
          <Tap onPress={() => go(`/habits/routines/${next.id}`)}>
            <Line style={{ gap: 10 }}>
              <Copy size={20}>{next.icon}</Copy>
              <Copy size={14} muted style={{ flex: 1 }}>
                Next:{" "}
                <Copy size={14} weight="medium">
                  {next.name}
                </Copy>
                {H.slotFor(next.schedule, today)?.time
                  ? ` · ${H.slotFor(next.schedule, today)?.time}`
                  : ""}
              </Copy>
              <ChevronRight size={16} color={t.muted} />
            </Line>
          </Tap>
        </Part>
      )}
      <Part style={{ paddingBottom: 8 }}>
        <Line style={{ marginBottom: 4 }}>
          <Ring
            size={44}
            strokeWidth={5}
            value={count ? done / count : 0}
            color={t.hab}
          >
            <Copy size={11} weight="semibold">
              {done}/{count}
            </Copy>
          </Ring>
          <Copy weight="medium" style={{ flex: 1 }}>
            {count > 0 && done >= count
              ? "Perfect day ✓"
              : count === 0
                ? "Nothing scheduled — rest day"
                : `${count - done} left today${skipped ? ` · ${skipped} skipped` : ""}`}
          </Copy>
          <Tap onPress={() => go("/habits/manage")}>
            <Line style={{ gap: 4 }}>
              <ListChecks size={14} color={t.hab} />
              <Copy size={14} weight="medium" style={{ color: t.hab }}>
                Manage
              </Copy>
            </Line>
          </Tap>
        </Line>
        {(["now", "later", "anytime", "done"] as const).map((group) => {
          const items = due
            .filter(
              (h) =>
                H.todayGroup(h, idx.get(H.lk(h.id, today)), today) === group,
            )
            .sort(
              (a, b) =>
                H.toMin(H.slotFor(a.schedule, today)?.time ?? "99:99") -
                H.toMin(H.slotFor(b.schedule, today)?.time ?? "99:99"),
            )
          if (!items.length) return null
          return (
            <View key={group} style={{ marginTop: 8 }}>
              {group === "done" ? (
                <Tap
                  onPress={() => setShowDone(!showDone)}
                  label={`${showDone ? "Hide" : "Show"} completed habits`}
                  style={{ padding: 4 }}
                >
                  <Line style={{ gap: 4 }}>
                    <Copy size={13} weight="medium" muted>
                      Done · {items.length}
                    </Copy>
                    <ChevronDown size={14} color={t.muted} />
                  </Line>
                </Tap>
              ) : (
                <Copy
                  size={13}
                  weight="medium"
                  muted
                  style={{ paddingHorizontal: 4 }}
                >
                  {group === "now"
                    ? "Now"
                    : group === "later"
                      ? "Later today"
                      : "Anytime"}
                </Copy>
              )}
              {(group !== "done" || showDone) &&
                items.map((h) => <TodayHabit key={h.id} habit={h} />)}
            </View>
          )
        })}
      </Part>
    </>
  )
}
function TasksCard() {
  const t = useTheme(),
    d = useTodayData(),
    stats = useStats(7),
    lists = tasksStore.use((s) => s.lists),
    grocery = lists.find((l) => l.kind === "shopping" && !l.archivedAt),
    dueNow = d.due.filter((task) => isDueNow(task)).length,
    count = d.due.length + d.doneDueToday.length + d.overdue.length,
    // The same once-a-day moment as the Plan tab's ring: whichever is on
    // screen when the last task goes plays it; the other shows it settled.
    clear = useDayMoment(
      "sop:celebrated:tasks",
      d.everHadTasks && count > 0 && d.due.length === 0,
    )
  return (
    <Group title="Tasks" icon={CheckSquare} accent="tsk" href="/tasks">
      <TasksStats />
      <Part style={{ paddingHorizontal: 12, paddingBottom: 8 }}>
        <Line style={{ gap: 8, paddingHorizontal: 4 }}>
          <ClearRing play={clear === "new"}>
            <Copy size={14} weight="medium">
              {d.doneDueToday.length}/{count}
            </Copy>
          </ClearRing>
          {clear && (
            <Line style={{ gap: 2 }}>
              <CircleCheck size={14} color={t.tsk} />
              <Copy size={12} weight="medium" style={{ color: t.tsk }}>
                Today's tasks cleared
              </Copy>
            </Line>
          )}
          {stats.streak > 1 && (
            <Line style={{ gap: 2 }}>
              <Flame size={14} color={t.warn} />
              <Copy size={12} muted>
                {stats.streak}-day streak
              </Copy>
            </Line>
          )}
          {dueNow > 0 && (
            <Copy
              size={11}
              weight="medium"
              style={{
                color: t.tsk,
                backgroundColor: `${t.tsk}26`,
                borderRadius: radius.pill,
                paddingHorizontal: 8,
                paddingVertical: 2,
                overflow: "hidden",
              }}
            >
              {dueNow} due now
            </Copy>
          )}
          <View style={{ flex: 1 }} />
          <IconTap
            size={32}
            icon={Plus}
            label="Add task"
            color={t.text}
            background={t.soft}
            onPress={() => go("/tasks/new")}
          />
        </Line>
        {d.overdue.length > 0 && (
          <Tap
            onPress={() => go("/tasks?filter=overdue")}
            style={{
              marginTop: 8,
              borderRadius: 12,
              paddingHorizontal: 12,
              paddingVertical: 8,
              backgroundColor: `${t.warn}1a`,
            }}
          >
            <Line style={{ gap: 8 }}>
              <TriangleAlert size={16} color={t.warn} />
              <Copy
                size={14}
                weight="medium"
                style={{ color: t.warn, flex: 1 }}
              >
                {d.overdue.length} overdue
              </Copy>
              <Copy size={12} style={{ color: t.warn }}>
                Triage
              </Copy>
              <ChevronRight size={16} color={t.warn} />
            </Line>
          </Tap>
        )}
        <View style={{ marginTop: 4 }}>
          {d.due.slice(0, 5).map((task) => (
            <TaskRow key={task.id} task={task} compact surface={t.card} />
          ))}
          {!d.due.length && (
            <Copy muted style={{ textAlign: "center", paddingVertical: 20 }}>
              All clear for today
            </Copy>
          )}
        </View>
        {d.due.length > 5 && (
          <Tap onPress={() => go("/tasks")}>
            <Copy size={14} muted>
              +{d.due.length - 5} more
            </Copy>
          </Tap>
        )}
        <Line
          style={{
            flexWrap: "wrap",
            gap: 8,
            marginTop: 4,
            paddingHorizontal: 4,
            paddingTop: 8,
            borderTopWidth: 1,
            borderColor: border(t.line, 0.5),
          }}
        >
          {grocery && d.shoppingOpen > 0 && (
            <Tap
              onPress={() => go(`/tasks/list/${grocery.id}`)}
              style={{
                backgroundColor: `${t.fit}26`,
                borderRadius: 20,
                paddingHorizontal: 10,
                paddingVertical: 4,
              }}
            >
              <Line style={{ gap: 4 }}>
                <ShoppingCart size={14} color={t.fit} />
                <Copy size={12} weight="medium" style={{ color: t.fit }}>
                  {grocery.name} · {d.shoppingOpen}
                </Copy>
              </Line>
            </Tap>
          )}
          {d.nextReminder?.remindAt && (
            <Line style={{ gap: 4 }}>
              <AlarmClock size={14} color={t.muted} />
              <Copy size={12} muted>
                Next ping {fmtInstant(d.nextReminder.remindAt)}
              </Copy>
            </Line>
          )}
          <Tap onPress={() => go("/tasks")} style={{ marginLeft: "auto" }}>
            <Copy size={12} weight="medium" style={{ color: t.tsk }}>
              See all ›
            </Copy>
          </Tap>
        </Line>
      </Part>
    </Group>
  )
}
// A gentle downward line drawn dimmed until there are two weigh-ins, so the
// card shows the chart it will hold instead of an empty gap.
const SAMPLE_TREND = [70, 69.8, 69.9, 69.6, 69.5, 69.6, 69.3, 69.2]
function FitnessCards() {
  const t = useTheme(),
    s = fitStore.use((s) => s),
    next = F.nextTemplate(s),
    last = next ? F.lastOfTemplate(s, next.id) : undefined,
    first = next?.items[0],
    sug = first ? F.suggestion(s, first.exerciseId) : undefined,
    ex = s.exercises.find((e) => e.id === first?.exerciseId),
    active = s.workouts.find(
      (w) => w.id === s.activeId && w.status === "in_progress",
    ),
    completed = F.finished(s)
      .filter((w) => dayKey(new Date(w.startedAt)) === dayKey())
      .at(-1),
    weight = F.dailyWeights(s).get(dayKey()),
    rate = F.weeklyRate(s),
    latest = [...s.weighIns]
      .sort((a, b) => a.measuredAt.localeCompare(b.measuredAt))
      .at(-1),
    avg7 = F.avgOver(s, -6, 0),
    trend = F.weightTrend(s, 30)
      .map((p) => p.avg)
      .filter((v): v is number => v !== undefined)
  const badge = (Icon: LucideIcon) => (
    <View
      style={{
        width: 44,
        height: 44,
        backgroundColor: `${t.fit}26`,
        borderRadius: 16,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Icon size={20} color={t.fit} />
    </View>
  )
  return (
    <Group title="Fitness" icon={Dumbbell} accent="fit" href="/fitness">
      <FitnessStats />
      <StepsTodayPart />
      {active ? (
        <Part>
          <Tap onPress={() => go("/fitness/workout")}>
            <Copy weight="semibold">● {active.name} · Resume</Copy>
          </Tap>
        </Part>
      ) : completed ? (
        <Part>
          <Tap onPress={() => go(`/fitness/workouts/${completed.id}`)}>
            <Line>
              {badge(Check)}
              <Copy weight="semibold" style={{ flex: 1 }}>
                {completed.name} done
              </Copy>
              <ChevronRight size={16} color={t.muted} />
            </Line>
          </Tap>
        </Part>
      ) : next &&
        (F.sessionsByWeek(s, 1)[0]?.count ?? 0) < s.settings.weeklyTarget ? (
        <Part>
          <Line>
            {badge(Dumbbell)}
            <Tap onPress={() => go("/fitness")} style={{ flex: 1 }}>
              <Copy weight="semibold">
                {next.name}
                <Text style={{ fontFamily: fonts.body, color: t.muted }}>
                  {last ? ` · last ${F.relDay(last.startedAt)}` : ""}
                </Text>
              </Copy>
              <Copy size={14} muted lines={1}>
                {sug?.kind === "weight"
                  ? `Suggested ${sug.badge} ${ex?.name.split(" ").slice(-2).join(" ").toLowerCase()}`
                  : `${F.sessionsByWeek(s, 1)[0]?.count ?? 0} of ${s.settings.weeklyTarget} sessions this week`}
              </Copy>
            </Tap>
            <SmallButton
              accent="fit"
              onPress={() => {
                const o = { from: "template", templateId: next.id } as const,
                  result = startWorkout(o)
                if (result.ok) go(afterStart(result, o))
                else toast.error(result.reason)
              }}
            >
              Start
            </SmallButton>
          </Line>
        </Part>
      ) : null}
      <Part style={{ gap: 10 }}>
        <Line>
          {badge(Scale)}
          <Tap onPress={() => go("/fitness/body")} style={{ flex: 1 }}>
            <Copy weight="semibold">
              {latest === undefined
                ? "Weigh in"
                : `${latest.weightKg.toFixed(1)} kg`}
              {latest && (
                <Text style={{ fontFamily: fonts.body, color: t.muted }}>
                  {weight === undefined
                    ? ` · ${F.relDay(latest.measuredAt).toLowerCase()}`
                    : " · today"}
                </Text>
              )}
            </Copy>
            <Copy size={14} muted>
              {latest === undefined
                ? "Morning weight keeps the trend honest"
                : [
                    avg7 !== undefined && `7-day avg ${avg7.toFixed(1)} kg`,
                    rate &&
                      `${rate.kg <= 0 ? "↓" : "↑"} ${Math.abs(rate.kg).toFixed(1)} kg/wk`,
                    latest.bodyFatPct != null &&
                      `${latest.bodyFatPct.toFixed(1)}% body fat`,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
            </Copy>
          </Tap>
          {weight === undefined && (
            <SmallButton accent="fit" onPress={() => go("/fitness/body?log=1")}>
              Log
            </SmallButton>
          )}
        </Line>
        <Tap
          onPress={() => go("/fitness/body")}
          style={{ opacity: trend.length >= 2 ? 1 : 0.35 }}
        >
          <Sparkline
            label={
              trend.length >= 2
                ? `Weight, 7-day average over the last 30 days, ${trend[0]?.toFixed(1)} to ${trend.at(-1)?.toFixed(1)} kg`
                : "Weight trend appears after two weigh-ins"
            }
            values={trend.length >= 2 ? trend : SAMPLE_TREND}
            color={t.fit}
            height={40}
          />
        </Tap>
      </Part>
      <SleepPart />
    </Group>
  )
}
/** Nutrition's own card (ADR-0024): today's rings and the two ways to log. */
function NutritionCard() {
  return (
    <Group title="Nutrition" icon={Utensils} accent="nut" href="/nutrition">
      <Part style={{ gap: 16 }}>
        <Tap onPress={() => go("/nutrition")}>
          <NutritionDay day={dayKey()} />
        </Tap>
        <Line style={{ gap: 8 }}>
          <View style={{ flex: 1 }}>
            <Button
              small
              icon={Camera}
              tone="quiet"
              onPress={() => openCapture({ mode: "photo", hint: "meal" })}
            >
              Snap a meal
            </Button>
          </View>
          <View style={{ flex: 1 }}>
            <Button
              small
              icon={Pencil}
              tone="quiet"
              onPress={() => go("/nutrition/new")}
            >
              Add by hand
            </Button>
          </View>
        </Line>
      </Part>
    </Group>
  )
}
/** Today's focus against the goal, what is running, and a way to start. */
function FocusCard() {
  const t = useTheme(),
    f = focusStore.use((x) => x),
    // Seconds only while a session runs; the card otherwise shows minutes.
    now = useNow(liveTimeline(f, Date.now()) ? 1000 : 60_000),
    today = dayKey(new Date(now)),
    sec = C.rangeStats(f, today, today, now).byDay[today] ?? 0,
    goal = C.goalSec(f),
    tl = liveTimeline(f, now),
    p = tl ? FL.phase(tl, now) : null
  return (
    <Group title="Focus" icon={Timer} accent="foc" href="/focus">
      <Part style={{ gap: 12 }}>
        <Line>
          <View style={{ flex: 1 }}>
            <Copy size={24} style={{ fontFamily: fonts.mono, lineHeight: 30 }}>
              {FL.fmtHm(sec)}
              {goal ? (
                <Copy size={14} muted>
                  {" "}
                  / {FL.fmtHm(goal)}
                </Copy>
              ) : null}
            </Copy>
            <Copy size={12} muted lines={1}>
              {p
                ? `${p.status === "paused" ? "Paused" : p.kind === "break" ? "On a break" : "Focusing"}${p.remaining !== null ? ` · ${FL.fmtClock(p.remaining)} left` : ""}${p.item?.title ? ` · ${p.item.title}` : ""}`
                : goal && sec < goal
                  ? `${FL.fmtHm(goal - sec)} to today's goal`
                  : goal
                    ? "Daily goal reached"
                    : "Focused today"}
            </Copy>
          </View>
          <View style={{ width: 120 }}>
            <Button
              small
              icon={p ? ArrowRight : Play}
              onPress={() => {
                if (!p) startFocus()
                go("/focus")
              }}
            >
              {p ? "Open" : "Start"}
            </Button>
          </View>
        </Line>
        {goal > 0 && (
          <Bar value={sec / goal} color={sec >= goal ? t.good : t.foc} />
        )}
      </Part>
      <FocusStats />
    </Group>
  )
}
/** What the finance card shows, from the whole finance state. */
function financeToday(s: ReturnType<typeof finStore.get>, today: string) {
  const overall = s.budgets.find((b) => !b.archived && b.categoryIds === null),
    lastMonth = N.addMonths(N.monthOf(today, s.settings.monthStartDay), -1),
    proj = N.project(s, {
      horizon: 12,
      includeUnplanned: s.settings.includeUnplanned,
      excludedPlanned: s.settings.projExcludedPlanned,
    })
  return {
    lastMonth,
    budget: overall ? N.budgetView(s, overall) : null,
    due: N.occurrencesIn(s, N.addDays(today, -14), N.addDays(today, 1)).filter(
      (o) => o.status === "overdue" || o.status === "due",
    ),
    pending: s.records.filter((r) => r.status === "pending").length,
    spentToday: N.flowIn(s, today, today).spend,
    reviewReady:
      Number(today.slice(8, 10)) <= 7 &&
      !s.lookbacks.some((l) => l.period === lastMonth),
    // Shown only with income to project from.
    last: proj.hasIncome ? proj.months.at(-1) : undefined,
    // What the projection is made of, for its Manage line: the plans it
    // counts and the what-if drafts beside it.
    plans: s.planned.filter(
      (p) =>
        !p.archived &&
        !p.isWhatIf &&
        p.inProjection &&
        !s.settings.projExcludedPlanned.includes(p.id) &&
        !N.hasEnded(p, today) &&
        (p.schedule.kind !== "once" || p.schedule.date >= today),
    ).length,
    drafts: s.planned.filter((p) => p.isWhatIf && !N.hasEnded(p, today)).length,
  }
}
function FinanceCard() {
  const t = useTheme(),
    s = finStore.use((s) => s),
    money = useMoney(),
    [projection, setProjection] = useState(true),
    [adding, setAdding] = useState(false),
    // The occurrence being recorded: the editor opens prefilled and records
    // nothing until Save.
    [settling, setSettling] = useState<{ id: string; day: string } | null>(
      null,
    ),
    today = dayKey(),
    // Projection, budgets and occurrences walk every record: worked out
    // once per change to the finance data (or day), never per render.
    {
      budget,
      due,
      pending,
      spentToday,
      lastMonth,
      reviewReady,
      last,
      plans,
      drafts,
    } = useSharedMemo("today.finance", () => financeToday(s, today), [s, today])
  const info = (
    Icon: LucideIcon,
    title: string,
    href: string,
    color: string,
  ) => (
    <Tap key={title} onPress={() => go(href)}>
      <Line style={{ gap: 8 }}>
        <Icon size={16} color={color} />
        <Copy size={14} style={{ flex: 1 }}>
          {title}
        </Copy>
        <ChevronRight size={16} color={t.muted} />
      </Line>
    </Tap>
  )
  return (
    <>
      <Group title="Finance" icon={Wallet} accent="fin" href="/finance">
        <FinanceStats />
        <Part style={{ gap: 12 }}>
          <Line>
            <Tap
              onPress={() =>
                go(s.accounts.length ? "/finance" : "/finance/setup")
              }
              style={{ flex: 1 }}
            >
              <Line>
                <View
                  style={{
                    width: 40,
                    height: 40,
                    borderRadius: 16,
                    backgroundColor: `${t.fin}26`,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Wallet size={20} color={t.fin} />
                </View>
                <View>
                  <Copy size={12} muted>
                    Spent today
                  </Copy>
                  <Copy size={20} weight="semibold">
                    {money(spentToday)}
                  </Copy>
                </View>
              </Line>
            </Tap>
            {budget && (
              <View style={{ alignItems: "flex-end" }}>
                <Copy size={12} muted>
                  Safe to spend / day
                </Copy>
                <Copy size={12} weight="semibold" style={{ color: t.fin }}>
                  {money(budget.safePerDay)}
                </Copy>
              </View>
            )}
            <IconTap
              size={40}
              icon={Plus}
              label="Quick add expense"
              background={t.primary}
              color={t.onPrimary}
              onPress={() => setAdding(true)}
            />
          </Line>
          {due.length > 0 && (
            <View
              style={{
                borderTopWidth: 1,
                borderColor: border(t.line, 0.5),
                paddingTop: 8,
              }}
            >
              {due.slice(0, 3).map((o) => (
                <Line
                  key={`${o.item.id}-${o.orig}`}
                  style={{ gap: 8, paddingVertical: 6 }}
                >
                  <Tap
                    onPress={() => go(`/finance/planned/${o.item.id}`)}
                    style={{ flex: 1 }}
                  >
                    <Line style={{ gap: 8 }}>
                      <Copy>
                        {s.categories.find((c) => c.id === o.item.categoryId)
                          ?.icon ?? "⇄"}
                      </Copy>
                      <View style={{ flex: 1 }}>
                        <Copy size={14} weight="medium" lines={1}>
                          {o.item.name}
                        </Copy>
                        <Copy size={11} muted>
                          {o.status === "overdue" ? "Overdue · " : ""}
                          {N.dayLabel(o.day)} · {money(o.amount)}
                        </Copy>
                      </View>
                    </Line>
                  </Tap>
                  <SmallButton
                    small
                    quiet
                    accent="fin"
                    onPress={() => {
                      FA.skipOccurrence(o.item.id, o.orig)
                    }}
                  >
                    Skip
                  </SmallButton>
                  <SmallButton
                    small
                    accent="fin"
                    onPress={() => setSettling({ id: o.item.id, day: o.orig })}
                  >
                    {o.item.type === "income" ? "Got it" : "Paid"}
                  </SmallButton>
                </Line>
              ))}
            </View>
          )}
          {/* Every budget, coloured by how it stands: what used to be a
              "budget at 85%" line here. */}
          <TodayBudgets />
          {(reviewReady || pending > 0) && (
            <View
              style={{
                borderTopWidth: 1,
                borderColor: border(t.line, 0.5),
                paddingTop: 8,
                gap: 6,
              }}
            >
              {reviewReady &&
                info(
                  CalendarClock,
                  `${N.monthLabel(lastMonth, true)} review ready`,
                  `/finance/review?period=${lastMonth}`,
                  t.life,
                )}
              {pending > 0 &&
                info(
                  Sparkles,
                  `${pending} AI-drafted transactions to confirm`,
                  "/finance/records?pending=1",
                  t.warn,
                )}
            </View>
          )}
          {last && (
            <View
              style={{
                borderTopWidth: 1,
                borderColor: border(t.line, 0.5),
                paddingTop: 8,
              }}
            >
              <Tap onPress={() => setProjection(!projection)}>
                <Line style={{ gap: 8 }}>
                  <PiggyBank size={16} color={t.fin} />
                  <Copy size={14} style={{ flex: 1 }}>
                    Projection
                  </Copy>
                  <Copy size={12} muted>
                    {projection ? "hide" : "show"}
                  </Copy>
                </Line>
              </Tap>
              {projection && (
                <Tap
                  onPress={() => go("/finance/projection")}
                  style={{
                    marginTop: 4,
                    paddingHorizontal: 12,
                    paddingVertical: 8,
                    backgroundColor: `${t.fin}0d`,
                    borderRadius: 12,
                  }}
                >
                  <Line style={{ justifyContent: "space-between" }}>
                    <Copy size={14}>
                      <Text
                        style={{
                          fontFamily: fonts.semibold,
                          color: last.end < 0 ? t.bad : undefined,
                        }}
                      >
                        {last.end < 0
                          ? `−${money(-last.end)}`
                          : money(last.end)}
                      </Text>{" "}
                      by {N.monthLabel(last.key)} {last.key.slice(2, 4)}
                    </Copy>
                    <Copy size={12} weight="medium" style={{ color: t.fin }}>
                      What if? ›
                    </Copy>
                  </Line>
                </Tap>
              )}
              {projection && (
                // Every plan the projection is built from, each one opened
                // to change, skip or delete its dates, or the whole plan.
                <Tap
                  label={`Manage the ${plans} plans in the projection${drafts ? ` and ${drafts} what-if drafts` : ""}`}
                  onPress={() => go("/finance/planned")}
                  style={{ marginTop: 6 }}
                >
                  <Line style={{ gap: 8 }}>
                    <ListChecks size={16} color={t.muted} />
                    <Copy size={12} muted style={{ flex: 1 }}>
                      {plans} {plans === 1 ? "plan" : "plans"}
                      {drafts
                        ? ` · ${drafts} ${drafts === 1 ? "draft" : "drafts"}`
                        : ""}
                    </Copy>
                    <Copy size={12} weight="medium" style={{ color: t.fin }}>
                      Manage ›
                    </Copy>
                  </Line>
                </Tap>
              )}
            </View>
          )}
        </Part>
      </Group>
      <RecordEditor open={adding} onClose={() => setAdding(false)} />
      {settling && (
        <DueSheet
          id={settling.id}
          day={settling.day}
          record
          onClose={() => setSettling(null)}
        />
      )}
    </>
  )
}
// Goals in play, the morning's news (a new trophy, else yesterday's misses)
// and, in the evening, tomorrow: three Home sections the person places apart.
function GoalsCard() {
  const t = useTheme(),
    goals = D.useGoals()
      .filter((g) => g.goal.status === "active" && g.goal.period === "week")
      .slice(0, 2)
  if (!goals.length) return null
  return (
    <Frame style={{ padding: 16 }}>
      <CornerMotif kind="sprig" seed={9} />
      <Tap onPress={() => go("/stats/goals")}>
        <Line style={{ gap: 8 }}>
          <Target size={16} color={t.primary} />
          <Copy weight="semibold" style={{ flex: 1 }}>
            Goals in play
          </Copy>
          <Copy size={12} muted>
            this week
          </Copy>
        </Line>
      </Tap>
      <View style={{ gap: 10 }}>
        {goals.map(({ goal, entry, pct, hit, current }) => {
          const mod = goal.metric.split(":")[0]
          const accent = mod in AREA ? AREA[mod as ModuleKey].accent : "life"
          const left = goalLeft(goal, current, hit)
          return (
            <Tap
              key={goal.id}
              label={`${goal.label}: ${entry?.value ?? "no value yet"} of ${D.fmtGoal(goal)}${hit ? ", hit" : ""}`}
              onPress={() =>
                go(
                  goal.metric.includes(":")
                    ? `/stats/metric/${encodeURIComponent(goal.metric)}`
                    : "/stats/goals",
                )
              }
            >
              <Line style={{ justifyContent: "space-between" }}>
                <Copy size={14} style={{ flex: 1 }}>
                  {goal.label}
                </Copy>
                <Copy
                  size={14}
                  weight="medium"
                  style={{ color: hit ? t.good : t.text }}
                >
                  {entry?.value ?? "—"}
                  <Text style={{ color: t.muted, fontSize: 12 }}>
                    {" "}
                    / {goal.target.toLocaleString("en-US")}
                    {goal.unit}
                  </Text>
                </Copy>
              </Line>
              <GoalVine
                pct={pct}
                hit={hit}
                color={t[accent]}
                seed={goal.label.length}
              />
              {left && (
                <Copy
                  size={12}
                  muted={!hit}
                  style={hit ? { color: t.good } : undefined}
                >
                  {left}
                </Copy>
              )}
            </Tap>
          )
        })}
      </View>
    </Frame>
  )
}
function RecapCard({ evening }: { evening: boolean }) {
  const t = useTheme(),
    s = dashStore.use((s) => s),
    trophies = D.useTrophies(),
    misses = D.useAllMisses(dayOffset(-1), dayOffset(-1)),
    fresh = trophies.find((x) => !s.seenTrophies.includes(x.id)),
    ended = useEndedRuns(misses)
  // The weekly review has its own card at the top of Today.
  const context = evening ? null : fresh ? (
    <Tap onPress={() => go("/stats/trophies")}>
      <Line style={{ gap: 10 }}>
        <TrophyBadge
          type={fresh.type}
          size={44}
          color={t[TROPHY_COLOR[fresh.type]]}
        />
        <View style={{ flex: 1 }}>
          <Copy weight="semibold">New: {fresh.title}</Copy>
          <Copy size={12} muted>
            {fresh.detail}
          </Copy>
        </View>
        <ChevronRight size={16} color={t.muted} />
      </Line>
    </Tap>
  ) : misses.length ? (
    <Tap onPress={() => go("/today/yesterday")} style={{ gap: 8 }}>
      <Line style={{ justifyContent: "space-between" }}>
        <Copy weight="semibold" style={{ color: t.bad }}>
          {misses.length.toLocaleString("en-US")}{" "}
          {misses.length === 1 ? "miss" : "misses"} yesterday
        </Copy>
        <ChevronRight size={16} color={t.muted} />
      </Line>
      {misses.slice(0, 3).map((m) => {
        const { name, cost } = missCost(m, ended.get(m.id))
        const accent = AREA[m.module].accent
        return (
          <Line
            key={m.id}
            testID="miss-row"
            style={{ gap: 8, alignItems: "flex-start" }}
          >
            <X size={14} color={t[accent]} style={{ marginTop: 3 }} />
            <Copy size={14} style={{ flex: 1 }}>
              <Text style={{ fontFamily: fonts.medium }}>{name}</Text>
              <Text style={{ color: t.bad, fontSize: 12 }}> {cost}</Text>
            </Copy>
          </Line>
        )
      })}
      {misses.length > 3 && (
        <Copy size={12} muted>
          +{(misses.length - 3).toLocaleString("en-US")} more
        </Copy>
      )}
      <Copy size={12} muted>
        Look, note, move on.
      </Copy>
    </Tap>
  ) : null
  if (!context) return null
  return (
    <Frame style={{ padding: 16 }}>
      <CornerMotif kind="sprig" seed={9} />
      {context}
    </Frame>
  )
}
function TomorrowCard({ evening }: { evening: boolean }) {
  const t = useTheme(),
    tomorrow = D.useAllTimeline(dayOffset(1), dayOffset(1))
  if (!evening) return null
  return (
    <Frame style={{ padding: 16 }}>
      <CornerMotif kind="sprig" seed={9} />
      <Tap onPress={() => go("/plan?seg=calendar")}>
        <Line style={{ gap: 8 }}>
          <CalendarDays size={16} color={t.primary} />
          <Copy weight="semibold">Tomorrow</Copy>
        </Line>
        {tomorrow.length ? (
          tomorrow.slice(0, 3).map((i) => (
            <Copy key={i.id} size={14} style={{ paddingVertical: 6 }}>
              {i.time ?? "—"}　{i.title}
            </Copy>
          ))
        ) : (
          <>
            <View style={{ opacity: 0.32, marginVertical: 4 }}>
              <LeafRow cells={Array(7).fill("ahead")} />
            </View>
            <Copy size={14} muted>
              Nothing scheduled yet — a clean slate.
            </Copy>
          </>
        )}
      </Tap>
    </Frame>
  )
}
/** For yesterday's habit misses, the streak each one ended (3 days or more,
 * as the habit screen counts a run), keyed by the miss id. */
export function useEndedRuns(misses: Miss[]) {
  const hs = habitsStore.use((x) => x)
  return useMemo(() => {
    const out = new Map<string, number>()
    const habitMisses = misses.filter((m) => m.module === "habits")
    if (!habitMisses.length) return out
    const idx = H.logIndex(hs.logs),
      today = dayKey(),
      yesterday = dayOffset(-1)
    for (const h of hs.habits) {
      const id = `miss-${h.id}-${yesterday}`
      if (!habitMisses.some((m) => m.id === id)) continue
      const run = H.streaks(h, idx, today).broken.find(
        (b) => b.day === yesterday,
      )
      if (run) out.set(id, run.length)
    }
    return out
  }, [misses, hs])
}
/** Today's card for each module, placed in the person's order (Settings →
 * Sections). Screen time has no Today card. */
// Each section is memoised: Today re-renders when its own inputs change (the
// minute, the dashboard, the plan's ring) and a section only re-renders for
// the stores it reads, so ticking a habit does not rebuild the finance card.
const MODULE_CARDS: Partial<Record<ModuleKey, ComponentType>> = {
  habits: memo(HabitsCard),
  tasks: memo(TasksCard),
  fitness: memo(FitnessCards),
  nutrition: memo(NutritionCard),
  focus: memo(FocusCard),
  finance: memo(FinanceCard),
}
// Read-only summaries: they update just after a change instead of with it.
// Habits, tasks and focus hold controls a person taps, so they stay in step.
const LAGGING_CARDS = new Set<ModuleKey>(["finance", "fitness", "nutrition"])
// What a module card shows while it renders (its own header, dimmed body).
const CARD_SKELETON: Record<
  ModuleKey,
  { title: string; icon: LucideIcon; accent: Accent; href: string }
> = {
  habits: { title: "Habits", icon: Target, accent: "hab", href: "/habits" },
  tasks: { title: "Tasks", icon: CheckSquare, accent: "tsk", href: "/tasks" },
  fitness: {
    title: "Fitness",
    icon: Dumbbell,
    accent: "fit",
    href: "/fitness",
  },
  nutrition: {
    title: "Nutrition",
    icon: Utensils,
    accent: "nut",
    href: "/nutrition",
  },
  focus: { title: "Focus", icon: Timer, accent: "foc", href: "/focus" },
  finance: {
    title: "Finance",
    icon: Wallet,
    accent: "fin",
    href: "/finance",
  },
  screen: {
    title: "Screen time",
    icon: Smartphone,
    accent: "scr",
    href: "/screen",
  },
}
const WeeklyReview = memo(WeeklyReviewCard)
const Yesterday = memo(YesterdayStrip)
const FirstWeek = memo(FirstWeekStrip)
const Plan = memo(TodayPlan)
const Weather = memo(WeatherCard)
const Calendar = memo(CalendarCard)
const Launcher = memo(AppLauncher)
const Mood = memo(MoodCheckIn)
const Community = memo(CommunityCard)
const Goals = memo(GoalsCard)
const Recap = memo(RecapCard)
const Tomorrow = memo(TomorrowCard)
export function Today() {
  const t = useTheme(),
    s = dashStore.use((s) => s),
    // A minute is enough for the greeting, the date and evening mode; a
    // per-second clock here re-rendered the whole page every second.
    now = useMinuteNow(),
    date = new Date(now),
    { mode } = useLocalSearchParams<{ mode?: string }>(),
    evening =
      mode === "evening" ||
      (mode !== "morning" && isEvening(date, s.eveningStart)),
    unread = s.notifs.filter((n) => !n.read).length,
    ring = D.useTodayRing(),
    habits = habitsStore.use((s) => s.habits.length),
    tasks = tasksStore.use((s) => s.tasks.length),
    fin = finStore.use((s) => s.accounts.length),
    fit = fitStore.use(
      (s) => s.templates.length + s.workouts.length + s.weighIns.length,
    ),
    nut = fitStore.use((s) => s.targets.length + s.meals.length),
    foc = focusStore.use((s) => s.sessions.length + (s.settingsSaved ? 1 : 0)),
    scr = useScreenSetUp(),
    shown = extrasStore.use((s) => s),
    layout = useHomeLayout()
  const has = {
      habits,
      tasks,
      finance: fin,
      fitness: fit,
      nutrition: nut,
      focus: foc,
      screen: scr,
    },
    pending = MODULE_KEYS.filter((k) => s.enabled[k] && !has[k]),
    greeting =
      date.getHours() >= 4 && date.getHours() < 12
        ? "Good morning"
        : date.getHours() >= 12 && date.getHours() < 18
          ? "Good afternoon"
          : "Good evening"
  // Back after two or more empty days: Fern's catch-up opens first, once.
  useEffect(() => maybeOpenWayBack(go), [])
  // Each Home section by id (module cards are drawn from MODULE_CARDS).
  // Their place and Home-only hiding come from the layout (home-layout.ts).
  const SECTIONS: Record<string, () => ReactNode> = {
    weekly_review: () => (
      <Deferred lag fallback={<FrameSkeleton height={150} />}>
        <WeeklyReview now={now} />
      </Deferred>
    ),
    yesterday: () => <Yesterday />,
    first_week: () => <FirstWeek />,
    plan: () => <Plan />,
    weather: () => <Weather />,
    calendar: () => <Calendar />,
    setup: () =>
      !s.setupHidden && pending.length > 0 ? (
        <Frame style={{ padding: 16 }}>
          <CornerMotif kind="sprig" seed={4} size={110} />
          <Line style={{ gap: 12 }}>
            <Sparkles size={20} color={t.primary} />
            <Tap onPress={() => go("/setup")} style={{ flex: 1 }}>
              <Copy weight="semibold">Finish setting up</Copy>
              <Copy size={14} muted>
                {MODULE_KEYS.filter((k) => s.enabled[k]).length -
                  pending.length}{" "}
                steps done · next: {pending[0]}
              </Copy>
            </Tap>
            <IconTap
              icon={X}
              label="Hide setup reminder"
              onPress={() => setSetupHidden(true)}
            />
          </Line>
        </Frame>
      ) : null,
    launcher: () => <Launcher />,
    wrap_up: () =>
      evening ? (
        <Frame style={{ padding: 16 }}>
          <CornerMotif kind="sprig" seed={11} size={110} />
          <Tap onPress={() => go("/today/wrap-up")}>
            <Line style={{ gap: 12 }}>
              <Moon color={t.life} size={20} />
              <View style={{ flex: 1 }}>
                <Copy weight="semibold">
                  {s.wrapups[dayKey()]
                    ? "Day sealed · Tap to review"
                    : ring.due > ring.done
                      ? `${ring.due - ring.done} items open — wrap up`
                      : "All done — seal the day"}
                </Copy>
                <Copy size={12} muted>
                  30 seconds: tick, push, reflect
                </Copy>
              </View>
              <ChevronRight size={20} color={t.muted} />
            </Line>
          </Tap>
        </Frame>
      ) : null,
    install: () =>
      Platform.OS === "web" && !s.installDismissed ? (
        <Frame
          style={{
            padding: 16,
          }}
        >
          <Line>
            <Smartphone size={20} color={t.primary} />
            <Tap
              onPress={() => go("/onboarding?step=install")}
              style={{ flex: 1 }}
            >
              <Copy size={14} weight="medium">
                Install the app
              </Copy>
              <Copy size={12} muted>
                Needed for reminders on iPhone
              </Copy>
            </Tap>
            <IconTap
              size={44}
              icon={X}
              label="Dismiss install nudge"
              onPress={() => setInstallDismissed(true)}
            />
          </Line>
        </Frame>
      ) : null,
    mood: () => <Mood />,
    intro: () => <ModuleIntroCard cards={MODULE_CARDS} />,
    community: () => <Community />,
    goals: () => (
      <Deferred lag fallback={<FrameSkeleton height={90} />}>
        <Goals />
      </Deferred>
    ),
    recap: () => (
      <Deferred lag fallback={<FrameSkeleton height={90} />}>
        <Recap evening={evening} />
      </Deferred>
    ),
    tomorrow: () => <Tomorrow evening={evening} />,
  }
  return (
    <Screen
      root
      prototypeLayout
      onRefresh={() => refreshWeather(true)}
      title={`${greeting}, ${s.profile.name.split(" ")[0]}`}
      eyebrow={date.toLocaleDateString("en-GB", {
        weekday: "long",
        day: "numeric",
        month: "short",
      })}
      actions={
        <Line style={{ gap: 4 }}>
          <TourTarget id="edit-home">
            <IconTap
              size={44}
              icon={Pencil}
              label="Edit Home"
              color={t.text}
              onPress={() => go("/today/edit")}
            />
          </TourTarget>
          <PrivacyEye />
          {shown.social && <CommunityButton />}
          <View>
            <IconTap
              size={44}
              icon={Bell}
              label={`Notifications${unread ? `, ${unread} unread` : ""}`}
              color={t.text}
              onPress={() => go("/today/inbox")}
            />
            {unread > 0 && (
              <View
                pointerEvents="none"
                style={{
                  position: "absolute",
                  top: 6,
                  right: 6,
                  borderRadius: 8,
                  minWidth: 16,
                  backgroundColor: t.bad,
                  paddingHorizontal: 4,
                }}
              >
                <Copy
                  size={10}
                  weight="semibold"
                  style={{ color: t.bg, textAlign: "center" }}
                >
                  {unread}
                </Copy>
              </View>
            )}
          </View>
        </Line>
      }
    >
      {/* The day-7 beta question, above every section until answered or
          put away. */}
      <PmfSurveyCard />
      {layout.ids.map((id) => {
        if (layout.hidden.has(id)) return null
        const section = homeSection(id)
        // A module or extra switched off stays hidden whatever the layout
        // says; an id this release does not know has nothing to draw.
        if (!section) return null
        if (section.module && !s.enabled[section.module]) return null
        if (section.extra && !shown[section.extra]) return null
        const Card = section.module ? MODULE_CARDS[section.module] : null
        if (section.module)
          return Card ? (
            <Deferred
              key={id}
              lag={LAGGING_CARDS.has(section.module)}
              fallback={<CardSkeleton {...CARD_SKELETON[section.module]} />}
            >
              <Card />
            </Deferred>
          ) : null
        const draw = SECTIONS[id]
        return draw ? <Fragment key={id}>{draw()}</Fragment> : null
      })}
    </Screen>
  )
}
