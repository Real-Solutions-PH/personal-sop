import type { CalendarItem, ModuleKey } from "@domain/contract"
import { AREA, MODULE_KEYS } from "@domain/dash/data"
import { useAllTimeline, useEnabled } from "@domain/dash/hooks"
import * as FA from "@domain/finance/actions"
import * as N from "@domain/finance/calc"
import { finStore } from "@domain/finance/store"
import * as H from "@domain/habits/logic"
import {
  habitOccurrences,
  occurrenceDone,
  occurrenceId,
} from "@domain/habits/slots"
import { habitsStore } from "@domain/habits/store"
import { dayKey } from "@domain/lib/day"
import { dayMinutes } from "@domain/schedule/logic"
import { tickOf } from "@domain/schedule/ticks"
import * as A from "@domain/tasks/actions"
import type { Task } from "@domain/tasks/data"
import { useStats, useTodayData } from "@domain/tasks/hooks"
import * as T from "@domain/tasks/logic"
import { tasksStore } from "@domain/tasks/store"
import { useLocalSearchParams } from "expo-router"
import {
  ArrowLeftRight,
  ChartColumn,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  CircleDashed,
  Clock,
  CloudSun,
  Flame,
  History,
  ListChecks,
  ListTodo,
  Minus,
  Moon,
  Plus,
  Rows3,
  Search,
  Settings2,
  Star,
  Sun,
  Sunrise,
  TriangleAlert,
} from "lucide-react-native"
import { type ReactNode, useEffect, useRef, useState } from "react"
import { View } from "react-native"
import { ScrollView as GHScrollView } from "react-native-gesture-handler"
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from "react-native-reanimated"
import { FernCelebrates } from "../companion/fern-celebrates"
import {
  Burst,
  feel,
  MOTION,
  SwipeSegments,
  SwipeStep,
  TickRow,
  useDayMoment,
  usePopIn,
} from "../motion"
import {
  Copy,
  chosen,
  Frame,
  IconTap,
  Line,
  LinkRow,
  SectionHeading,
  Segmented,
  SmallButton,
  Tap,
} from "../native-kit"
import { go } from "../navigation"
import { usePauseBanners } from "../overlay-busy"
import { usePrivateText } from "../private-money"
import { useTheme } from "../theme"
import { useTourTarget } from "../tour/targets"
import { Button, confirm, Screen, Sheet, useNow } from "../ui"
import { Ring } from "../visual"
import { useMoney } from "./finance"
import { DueSheet } from "./finance-planned"
import { LockedPreview } from "./locked-preview"
import { BillRow, PlanCheck } from "./plan-day"
import {
  DayGrid,
  DragToGrid,
  GridAnchor,
  type GridRef,
  MovedMark,
} from "./plan-grid"
import { FreshIn, PlanQuickAdd, type QuickBlock } from "./plan-quick-add"
import { StarterLists } from "./task-lists"
import { TaskStats } from "./task-stats"
import { TaskRow } from "./tasks"

/** Today's tasks cleared: the ring pulses once with a burst around it. */
export function ClearRing({
  play,
  children,
}: {
  play: boolean
  children: ReactNode
}) {
  const t = useTheme()
  const reduced = useReducedMotion()
  const scale = useSharedValue(1)
  useEffect(() => {
    if (!play) return
    feel.success()
    if (!reduced)
      scale.value = withSequence(
        ReduceMotion.Never,
        withTiming(1.08, { duration: 160, reduceMotion: ReduceMotion.Never }),
        withSpring(1, { ...MOTION.spring, reduceMotion: ReduceMotion.Never }),
      )
  }, [play, reduced, scale])
  const pulse = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }))
  return (
    <Animated.View testID={play ? "tasks-clear" : undefined} style={pulse}>
      {children}
      <Burst fire={play ? 1 : 0} color={t.tsk} size={52} />
      {/* Fern celebrates the cleared day on the ring's corner. */}
      {play && (
        <View
          pointerEvents="none"
          style={{ position: "absolute", right: -14, bottom: -12 }}
        >
          <FernCelebrates size={30} />
        </View>
      )}
    </Animated.View>
  )
}
/** Undated tasks shown in the Today view before a link to the rest. */
const ANYTIME_ROWS = 5
export function TaskPlanPanel({
  statsInline = false,
}: {
  /** The stats follow on this page, so no links to them. */
  statsInline?: boolean
}) {
  const t = useTheme(),
    d = useTodayData(),
    stats = useStats(7),
    s = tasksStore.use((s) => s),
    params = useLocalSearchParams<{ filter?: string }>(),
    popIn = usePopIn(),
    [view, setView] = useState(
      params.filter === "overdue" ? "overdue" : "today",
    ),
    [done, setDone] = useState(false),
    [allAnytime, setAllAnytime] = useState(false),
    [triage, setTriage] = useState(false)
  const count = d.due.length + d.doneDueToday.length + d.overdue.length
  const clear = useDayMoment(
    "sop:celebrated:tasks",
    d.everHadTasks && count > 0 && d.due.length === 0,
  )
  const row = (task: (typeof d.due)[number], showDay = true) => (
    <TaskRow key={task.id} task={task} compact showActions showDay={showDay} />
  )
  return (
    <View>
      <Line>
        <ClearRing play={clear === "new"}>
          <Ring
            size={52}
            strokeWidth={5}
            value={count ? d.doneDueToday.length / count : 1}
            color={t.tsk}
          >
            <Copy size={12} weight="semibold">
              {d.doneDueToday.length}/{count}
            </Copy>
          </Ring>
        </ClearRing>
        <View style={{ flex: 1 }}>
          {clear === "new" ? (
            <Animated.View entering={popIn()}>
              <Copy weight="semibold">Today's clear</Copy>
            </Animated.View>
          ) : (
            <Copy weight="semibold">
              {!d.everHadTasks
                ? "No tasks yet"
                : d.due.length
                  ? `${d.due.length} left today`
                  : "Today's clear"}
            </Copy>
          )}
        </View>
        <Line style={{ gap: 0 }}>
          <IconTap
            size={40}
            icon={Search}
            label="Search and sort tasks"
            onPress={() => go("/tasks/search")}
          />
          {!statsInline && (
            <IconTap
              size={40}
              icon={ChartColumn}
              label="Task stats"
              onPress={() => go("/tasks/stats")}
            />
          )}
          <IconTap
            size={40}
            icon={Plus}
            label="Add task"
            color={t.onPrimary}
            background={t.primary}
            onPress={() => go("/tasks/new")}
          />
        </Line>
      </Line>
      <Line style={{ gap: 16, flexWrap: "wrap", minHeight: 44 }}>
        {d.overdue.length > 0 && (
          <Tap
            style={{ minHeight: 44, justifyContent: "center" }}
            onPress={() => setTriage(true)}
          >
            <Copy size={12} weight="medium" style={{ color: t.bad }}>
              {d.overdue.length} overdue
            </Copy>
          </Tap>
        )}
        <Line style={{ gap: 4 }}>
          <Flame size={14} color={t.warn} />
          <Copy size={12} muted>
            {stats.streak}-day streak
          </Copy>
        </Line>
      </Line>
      <View style={{ marginTop: 4 }}>
        <Segmented
          value={view}
          onChange={setView}
          options={[
            // Five short labels fit a 320pt phone; "late" is the rows' word.
            { value: "today", label: "Today" },
            { value: "upcoming", label: "Next" },
            { value: "overdue", label: "Late" },
            { value: "done", label: "Done" },
            { value: "lists", label: "Lists" },
          ]}
        />
      </View>
      {!d.everHadTasks ? (
        <View style={{ alignItems: "center", paddingVertical: 40, gap: 12 }}>
          <Copy size={22} weight="display">
            Dump everything on your mind
          </Copy>
          <Copy size={14} muted>
            One line per thought, or tell Fern. Pick a list or leave it in the
            Inbox.
          </Copy>
          <SmallButton accent="tsk" onPress={() => go("/tasks/new")}>
            Add your first tasks
          </SmallButton>
        </View>
      ) : view === "today" ? (
        <View>
          {d.overdue.length > 0 && (
            <>
              <SectionHeading
                action={
                  <Tap onPress={() => setTriage(true)}>
                    <Copy size={12} weight="medium" style={{ color: t.warn }}>
                      Triage
                    </Copy>
                  </Tap>
                }
              >
                <Copy size={13} weight="medium" style={{ color: t.bad }}>
                  Overdue · {d.overdue.length}
                </Copy>
              </SectionHeading>
              {d.overdue.slice(0, 3).map((task) => row(task))}
              {d.overdue.length > 3 && (
                <Tap
                  onPress={() => setView("overdue")}
                  style={{ paddingHorizontal: 4, paddingVertical: 8 }}
                >
                  <Copy size={14} muted>
                    +{d.overdue.length - 3} more overdue
                  </Copy>
                </Tap>
              )}
            </>
          )}
          <SectionHeading>Due today · {d.due.length}</SectionHeading>
          {d.due.length ? (
            d.due.map((task) => row(task, false))
          ) : (
            <Copy muted style={{ padding: 20, textAlign: "center" }}>
              All clear for today
            </Copy>
          )}
          {d.anytime.length > 0 && (
            <>
              <SectionHeading>Anytime · {d.anytime.length}</SectionHeading>
              {d.anytime
                .slice(0, allAnytime ? undefined : ANYTIME_ROWS)
                .map((task) => row(task, false))}
              {!allAnytime && d.anytime.length > ANYTIME_ROWS && (
                <Tap
                  onPress={() => setAllAnytime(true)}
                  style={{ paddingHorizontal: 4, paddingVertical: 8 }}
                >
                  <Copy size={14} muted>
                    +{d.anytime.length - ANYTIME_ROWS} more with no date
                  </Copy>
                </Tap>
              )}
            </>
          )}
          {d.doneToday.length > 0 && (
            <>
              <Tap
                onPress={() => setDone(!done)}
                style={{ marginTop: 16, paddingHorizontal: 4 }}
              >
                <Line style={{ gap: 4 }}>
                  <ChevronDown size={16} color={t.muted} />
                  <Copy size={12} weight="medium" muted>
                    Done today · {d.doneToday.length}
                  </Copy>
                </Line>
              </Tap>
              {done && d.doneToday.map((task) => row(task, false))}
            </>
          )}
        </View>
      ) : view === "upcoming" ? (
        <View>
          {d.upcoming.map((g) => (
            <View key={g.day}>
              <SectionHeading
                action={
                  <IconTap
                    icon={Plus}
                    size={24}
                    label={`Add task on ${T.fmtDayLong(g.day)}`}
                    onPress={() => go(`/tasks/new?day=${g.day}`)}
                  />
                }
              >
                {T.fmtDayLong(g.day)}
              </SectionHeading>
              {g.tasks.length ? (
                g.tasks.map((task) => row(task, false))
              ) : (
                <Copy size={14} muted style={{ paddingHorizontal: 4 }}>
                  Nothing planned
                </Copy>
              )}
            </View>
          ))}
          {d.later.length > 0 && (
            <>
              <SectionHeading>Later · {d.later.length}</SectionHeading>
              {d.later.map((task) => row(task))}
            </>
          )}
        </View>
      ) : view === "done" ? (
        <DoneView onToday={() => setView("today")} />
      ) : view === "overdue" ? (
        <View style={{ marginTop: 12 }}>
          {d.overdue.length ? (
            <>
              <Frame
                style={{
                  padding: 16,
                  backgroundColor: `${t.warn}0d`,
                  borderColor: `${t.warn}4d`,
                }}
              >
                <Line>
                  <TriangleAlert size={20} color={t.warn} />
                  <View style={{ flex: 1 }}>
                    <Copy size={14} weight="medium">
                      {d.overdue.length} slipped
                    </Copy>
                    <Copy size={12} muted>
                      {stats.reschedules} reschedules this week
                    </Copy>
                  </View>
                  <SmallButton accent="tsk" onPress={() => setTriage(true)}>
                    Triage
                  </SmallButton>
                </Line>
              </Frame>
              <View style={{ marginTop: 8 }}>
                {d.overdue.map((task) => row(task))}
              </View>
            </>
          ) : (
            <Copy muted style={{ padding: 24 }}>
              Nothing overdue
            </Copy>
          )}
        </View>
      ) : (
        <>
          <SectionHeading>Smart views</SectionHeading>
          <LinkRow
            title="Inbox"
            detail="No list yet"
            icon={ListTodo}
            accent="tsk"
            href="/tasks/list/inbox"
            right={
              <Copy size={14} muted>
                {d.inbox.length}
              </Copy>
            }
          />
          <LinkRow
            title="Starred"
            icon={Star}
            accent="life"
            href="/tasks/list/starred"
            right={
              <Copy size={14} muted>
                {d.starred.length}
              </Copy>
            }
          />
          <SectionHeading
            action={
              <Tap onPress={() => go("/tasks/lists")}>
                <Copy size={12} style={{ color: t.tsk }}>
                  Edit lists
                </Copy>
              </Tap>
            }
          >
            Lists
          </SectionHeading>
          {!s.lists.some((l) => !l.archivedAt) && <StarterLists />}
          {s.lists
            .filter((l) => !l.archivedAt)
            .sort((a, b) => a.sortOrder - b.sortOrder)
            .map((l) => (
              <LinkRow
                key={l.id}
                title={l.name}
                detail={l.kind === "shopping" ? "Shopping list" : undefined}
                icon={ListTodo}
                accent={l.color === "warn" ? "life" : l.color}
                href={`/tasks/list/${l.id}`}
                right={
                  <Copy size={14} muted>
                    {s.tasks.filter(
                      (task) => task.listId === l.id && task.status === "open",
                    ).length || ""}
                  </Copy>
                }
              />
            ))}
          <SectionHeading>More</SectionHeading>
          {[
            { title: "Search & filter", icon: Search, href: "/tasks/search" },
            {
              title: "Completed & deleted",
              icon: History,
              href: "/tasks/completed",
            },
            ...(statsInline
              ? []
              : [
                  {
                    title: "Task stats",
                    icon: ListChecks,
                    href: "/tasks/stats",
                  },
                ]),
            {
              title: "Tasks settings",
              icon: Settings2,
              href: "/tasks/settings",
            },
          ].map((l) => (
            <LinkRow key={l.href} {...l} />
          ))}
        </>
      )}
      <Sheet
        title="Triage overdue tasks"
        open={triage}
        onClose={() => setTriage(false)}
      >
        <Copy size={14} muted>
          Finish each one or move it on. More has the rest.
        </Copy>
        {d.overdue.map((task) => (
          <TaskRow key={task.id} task={task} compact showDay quick />
        ))}
        <Button
          onPress={() =>
            confirm(
              "Move all overdue tasks to today?",
              "The current dates will be replaced.",
              () => {
                A.moveAllOverdueToToday()
                setTriage(false)
              },
            )
          }
        >
          Move all to today
        </Button>
      </Sheet>
    </View>
  )
}
/** How far back the Done view reaches; older ones are in Completed. */
const DONE_DAYS = 14
const DONE_SAMPLE = [
  { id: "sample-1", title: "Pay the electric bill", h: 9 },
  { id: "sample-2", title: "Take vitamins", h: 8 },
].map(
  ({ id, title, h }) =>
    ({
      id,
      title,
      listId: null,
      dueDate: dayKey(),
      dueTime: null,
      remindAt: null,
      recurrence: null,
      notes: null,
      starred: false,
      status: "done",
      completedAt: new Date(new Date().setHours(h, 5, 0, 0)).toISOString(),
      deletedAt: null,
      clearedAt: null,
      createdAt: new Date().toISOString(),
      source: "manual",
      parseState: "parsed",
      originalDue: null,
      rescheduleCount: 0,
      order: 0,
    }) as Task,
)
/** What got done, newest first, grouped by the day it was done. Ticking a
 * row reopens it (with Undo). */
function DoneView({ onToday }: { onToday: () => void }) {
  const tasks = tasksStore.use((s) => s.tasks),
    lists = tasksStore.use((s) => s.lists),
    today = dayKey(),
    from = T.addDays(today, -(DONE_DAYS - 1)),
    shop = new Set(lists.filter((l) => l.kind === "shopping").map((l) => l.id)),
    done = tasks
      .filter(
        (task) =>
          task.status === "done" &&
          !task.clearedAt &&
          !(task.listId && shop.has(task.listId)) &&
          (T.doneDay(task) ?? "") >= from,
      )
      .sort((a, b) => (b.completedAt ?? "").localeCompare(a.completedAt ?? "")),
    days = [...new Set(done.map((task) => T.doneDay(task) ?? ""))]
  const label = (day: string) =>
    day === today
      ? "Today"
      : day === T.addDays(today, -1)
        ? "Yesterday"
        : T.fmtDayLong(day)
  return (
    <View>
      {done.length ? (
        days.map((day) => {
          const rows = done.filter((task) => T.doneDay(task) === day)
          return (
            <View key={day}>
              <SectionHeading>
                {label(day)} · {rows.length}
              </SectionHeading>
              {rows.map((task) => (
                <TaskRow key={task.id} task={task} compact showActions />
              ))}
            </View>
          )
        })
      ) : (
        <View style={{ marginTop: 12 }}>
          <LockedPreview
            locked
            icon={CircleCheck}
            title="Nothing done in the last two weeks"
            detail="Tick a task and it lands here with the time you finished it. Tap its tick again to reopen it."
            action={{ label: "See today's tasks", onPress: onToday }}
          >
            {DONE_SAMPLE.map((task) => (
              <TaskRow key={task.id} task={task} compact />
            ))}
          </LockedPreview>
        </View>
      )}
      <LinkRow
        title="Older and deleted tasks"
        icon={History}
        accent="tsk"
        href="/tasks/completed"
      />
    </View>
  )
}
export function TasksHome() {
  return (
    <Screen title="Tasks" prototypeLayout>
      <TaskPlanPanel statsInline />
      <TaskStats embedded />
    </Screen>
  )
}
export function Plan() {
  const enabled = useEnabled(),
    params = useLocalSearchParams<{ seg?: string }>(),
    [seg, setSeg] = useState(params.seg ?? "tasks")
  const options = [
      ...(enabled.tasks ? [{ value: "tasks", label: "Tasks" }] : []),
      ...(enabled.habits ? [{ value: "habits", label: "Habits" }] : []),
      { value: "calendar", label: "Calendar" },
    ],
    active = options.some((o) => o.value === seg) ? seg : "calendar"
  return (
    <Screen
      root
      prototypeLayout
      scrollKey={active}
      floatingFooter={
        options.length > 1 && (
          <Segmented
            floating
            value={active}
            onChange={setSeg}
            options={options}
          />
        )
      }
    >
      <SwipeSegments
        value={active}
        options={options.map((o) => o.value)}
        onChange={setSeg}
      >
        {active === "tasks" ? (
          <TaskPlanPanel />
        ) : active === "habits" ? (
          <HabitPlanPanel />
        ) : (
          <CalendarPanel />
        )}
      </SwipeSegments>
    </Screen>
  )
}
export function HabitPlanPanel() {
  const t = useTheme(),
    s = habitsStore.use((s) => s),
    today = dayKey(),
    [week, setWeek] = useState(0),
    [sel, setSel] = useState(today),
    start = H.addDays(H.weekStartOf(today, s.settings.weekStart), week * 7),
    days = Array.from({ length: 7 }, (_, i) => H.addDays(start, i)),
    idx = H.logIndex(s.logs),
    habits = H.sortedHabits(s.habits.filter((h) => h.status !== "archived"))
  const items = [
    ...s.routines
      .filter(
        (r) =>
          r.status === "active" &&
          sel >= r.createdAt &&
          H.slotFor(r.schedule, sel),
      )
      .map((r) => ({
        id: r.id,
        key: r.id,
        calId: `routine-${r.id}-${sel}`,
        time: H.slotFor(r.schedule, sel)?.time,
        done: false,
        habit: null,
        routine: r,
      })),
    // A habit with several times that day: one row at each, each done by
    // its own share of the count (habits/slots).
    ...habits
      .filter((h) => H.cellFor(h, sel, idx, today) !== "none")
      .flatMap((h) => {
        const log = idx.get(H.lk(h.id, sel)),
          occ = habitOccurrences(h, sel)
        const one = {
          id: h.id,
          key: h.id,
          calId: `habit-${h.id}-${sel}`,
          time: H.slotFor(h.schedule, sel)?.time,
          done: log?.status === "done",
          habit: h,
          routine: null,
        }
        return occ.length < 2
          ? [one]
          : occ.map((o) => {
              const calId = occurrenceId(h.id, sel, o)
              return {
                ...one,
                key: calId,
                calId,
                time: o.time,
                done: occurrenceDone(h, o, log),
              }
            })
      }),
  ].sort((a, b) => H.toMin(a.time ?? "99:99") - H.toMin(b.time ?? "99:99"))
  return (
    <View>
      <Line style={{ justifyContent: "space-between", marginBottom: 8 }}>
        <IconTap
          icon={ChevronLeft}
          label="Previous week"
          onPress={() => setWeek(week - 1)}
        />
        <Tap
          onPress={() => {
            setWeek(0)
            setSel(today)
          }}
        >
          <Copy size={14} weight="medium">
            {week === 0
              ? "This week"
              : `${dateLabel(days[0])} – ${dateLabel(days[6])}`}
          </Copy>
        </Tap>
        <IconTap
          icon={ChevronRight}
          label="Next week"
          onPress={() => setWeek(week + 1)}
        />
      </Line>
      <SwipeStep stepKey={week} onStep={(d) => setWeek(week + d)}>
        <Line style={{ gap: 4 }}>
          {days.map((d) => {
            const due = habits.filter((h) => H.isDue(h, d)),
              done = due.filter(
                (h) => idx.get(H.lk(h.id, d))?.status === "done",
              ).length
            return (
              <Tap
                key={d}
                label={`Select ${d}`}
                onPress={() => setSel(d)}
                style={{
                  flex: 1,
                  gap: 4,
                  alignItems: "center",
                  paddingVertical: 8,
                  borderRadius: 16,
                  ...chosen(t, sel === d),
                }}
              >
                <Copy size={12} muted>
                  {
                    new Date(`${d}T12:00:00`).toLocaleDateString("en", {
                      weekday: "short",
                    })[0]
                  }
                </Copy>
                <Ring
                  size={34}
                  strokeWidth={3}
                  color={t.hab}
                  value={d <= today && due.length ? done / due.length : 0}
                >
                  <Copy
                    size={12}
                    weight="semibold"
                    style={{ color: d === today ? t.hab : t.text }}
                  >
                    {Number(d.slice(8))}
                  </Copy>
                </Ring>
                <Copy size={12} muted>
                  {d <= today ? `${done}/${due.length}` : due.length}
                </Copy>
              </Tap>
            )
          })}
        </Line>
      </SwipeStep>
      <SectionHeading
        action={
          <Tap onPress={() => go(`/habits/day/${sel}`)}>
            <Copy size={12} style={{ color: t.hab }}>
              Edit day
            </Copy>
          </Tap>
        }
      >
        {sel === today ? "Today" : dateLabel(sel)}
      </SectionHeading>
      <Frame style={{ padding: 4 }}>
        {items.length ? (
          items.map((item, i) => {
            const open = (
              <Tap
                onPress={() =>
                  go(
                    item.routine
                      ? `/habits/routines/${item.id}`
                      : `/habits/${item.id}`,
                  )
                }
                style={{
                  flex: 1,
                  paddingHorizontal: item.routine ? 12 : 4,
                  paddingVertical: item.routine ? 10 : 8,
                  borderRadius: 12,
                  backgroundColor: item.routine ? t.soft : "transparent",
                }}
              >
                <Line>
                  <Copy>{item.habit?.icon ?? item.routine?.icon}</Copy>
                  <View style={{ flex: 1 }}>
                    <Copy
                      size={item.routine ? 16 : 14}
                      weight={item.routine ? "medium" : "body"}
                      style={
                        item.done
                          ? {
                              color: t.muted,
                              textDecorationLine: "line-through",
                            }
                          : undefined
                      }
                    >
                      {item.habit?.name ?? item.routine?.name}
                    </Copy>
                    {item.routine && (
                      <Copy size={12} muted>
                        Routine · {item.routine.steps.length} steps ·{" "}
                        {H.plannedMin(item.routine)}m
                      </Copy>
                    )}
                  </View>
                </Line>
              </Tap>
            )
            return (
              <View key={item.key}>
                {i === 0 || item.time !== items[i - 1].time ? (
                  <Copy size={12} muted style={{ padding: 8 }}>
                    {H.fmtTime(item.time)}
                  </Copy>
                ) : null}
                <TickRow>
                  {/* The check sits beside the row's button, never in it. */}
                  {item.habit ? (
                    <PlanCheck
                      color={t.hab}
                      size={24}
                      item={{
                        id: item.calId,
                        day: sel,
                        title: item.habit.name,
                        module: "habits",
                        href: `/habits/${item.id}`,
                        done: item.done,
                      }}
                    >
                      {(check, step) => (
                        <Line style={{ gap: 4 }}>
                          <View style={{ minWidth: 44, alignItems: "center" }}>
                            {check}
                          </View>
                          {open}
                          {step && (
                            <View style={{ paddingRight: 8 }}>{step}</View>
                          )}
                        </Line>
                      )}
                    </PlanCheck>
                  ) : (
                    open
                  )}
                </TickRow>
              </View>
            )
          })
        ) : (
          <Copy muted style={{ padding: 24, textAlign: "center" }}>
            Nothing scheduled — rest day.
          </Copy>
        )}
      </Frame>
      <SectionHeading>Manage</SectionHeading>
      <LinkRow
        title="Habits"
        icon={ListChecks}
        accent="hab"
        href="/habits/manage"
      />
      <LinkRow
        title="Routines"
        icon={History}
        accent="hab"
        href="/habits/routines"
      />
    </View>
  )
}
const dateLabel = (d: string) =>
  new Date(`${d}T12:00:00`).toLocaleDateString("en-PH", {
    month: "short",
    day: "numeric",
  })
const monday = (d: string) =>
  N.addDays(d, -((new Date(`${d}T12:00:00`).getDay() + 6) % 7))
// `at`: the hour something quick-added to the part gets.
const PARTS = [
  {
    label: "Early morning",
    range: "4–8 AM",
    from: 4,
    to: 8,
    at: 6,
    icon: Sunrise,
  },
  { label: "Morning", range: "8 AM–12 PM", from: 8, to: 12, at: 9, icon: Sun },
  {
    label: "Afternoon",
    range: "12–6 PM",
    from: 12,
    to: 18,
    at: 14,
    icon: CloudSun,
  },
  { label: "Night", range: "6 PM–4 AM", from: 18, to: 28, at: 20, icon: Moon },
]
const ANYTIME: QuickBlock = { key: "anytime", label: "Anytime", time: null }
/** A part's quick-add time: its usual hour, or the coming hour when the
 * part is under way today and that is later. */
export function partTime(
  part: { from: number; to: number; at: number },
  now?: { hour: number; min: number },
) {
  const next = now ? now.hour + (now.min > 0 ? 1 : 0) : null,
    h =
      now && now.hour >= part.from && now.hour < part.to && next !== null
        ? next < part.to && next > part.at
          ? next
          : part.at
        : part.at
  return `${String(h % 24).padStart(2, "0")}:00`
}
// How scheduled money reads on the calendar: money in, money out, moved.
const MONEY_MARK = {
  income: { icon: Plus, tone: "good", label: "Income", sign: "+" },
  expense: { icon: Minus, tone: "bad", label: "Bill", sign: "−" },
  transfer: { icon: ArrowLeftRight, tone: "fin", label: "Transfer", sign: "" },
} as const

export function CalendarPanel() {
  const t = useTheme(),
    enabled = useEnabled(),
    now = useNow(60_000),
    today = dayKey(new Date(now)),
    [mode, setMode] = useState("month"),
    [offset, setOffset] = useState(0),
    [sel, setSel] = useState(today),
    [hidden, setHidden] = useState<ModuleKey[]>([]),
    fin = finStore.use((s) => s)
  const anchor = new Date(`${today}T12:00:00`)
  anchor.setDate(1)
  anchor.setMonth(anchor.getMonth() + offset)
  const first = `${anchor.getFullYear()}-${String(anchor.getMonth() + 1).padStart(2, "0")}-01`,
    start =
      mode === "week" ? N.addDays(monday(today), offset * 7) : monday(first),
    days = Array.from({ length: mode === "week" ? 7 : 42 }, (_, i) =>
      N.addDays(start, i),
    ),
    // A habit with several times a day shows once at each (habits/slots).
    all = useAllTimeline(days[0], days.at(-1)!),
    items = all.filter((i) => !hidden.includes(i.module)),
    // Scheduled money across the visible days: marked on each cell, and the
    // selected day's list under the calendar.
    occ = N.occurrencesIn(fin, days[0], days.at(-1)!).filter(
      (o) => o.status !== "skipped",
    ),
    showFin = enabled.finance && !hidden.includes("finance")
  return (
    <View>
      <Line style={{ gap: 8, marginBottom: 12 }}>
        <IconTap
          size={44}
          icon={ChevronLeft}
          label="Previous"
          onPress={() => setOffset(offset - 1)}
        />
        <Tap
          style={{ flex: 1 }}
          onPress={() => {
            setOffset(0)
            setSel(today)
          }}
        >
          <Copy weight="semibold" style={{ textAlign: "center" }}>
            {mode === "week"
              ? `${dateLabel(days[0])} – ${dateLabel(days[6])}`
              : anchor.toLocaleDateString("en-PH", {
                  month: "long",
                  year: "numeric",
                })}
          </Copy>
        </Tap>
        <IconTap
          size={44}
          icon={ChevronRight}
          label="Next"
          onPress={() => setOffset(offset + 1)}
        />
      </Line>
      <View style={{ marginBottom: 12 }}>
        <Segmented
          value={mode}
          options={[
            { value: "month", label: "Month" },
            { value: "week", label: "Week" },
          ]}
          onChange={(v) => {
            setMode(v)
            setOffset(0)
          }}
        />
      </View>
      <SwipeStep
        stepKey={`${mode}-${offset}`}
        onStep={(d) => setOffset(offset + d)}
      >
        <Frame style={{ padding: 8 }}>
          <Line style={{ gap: 2, paddingBottom: 4 }}>
            {["M", "T", "W", "T", "F", "S", "S"].map((d, i) => (
              <Copy
                key={`${d}-${i}`}
                size={12}
                muted
                style={{ flex: 1, textAlign: "center" }}
              >
                {d}
              </Copy>
            ))}
          </Line>
          <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
            {days.map((d) => {
              const list = items.filter((i) => i.day === d)
              // Scheduled income, expense and transfer that day, each marked once.
              const flows = showFin
                ? (["income", "expense", "transfer"] as const).filter((k) =>
                    occ.some((o) => o.day === d && o.item.type === k),
                  )
                : []
              return (
                <Tap
                  key={d}
                  label={`Select ${d}`}
                  onPress={() => setSel(d)}
                  style={{
                    width: "14.2857%",
                    height: mode === "week" ? 80 : 56,
                    paddingVertical: 6,
                    gap: 4,
                    alignItems: "center",
                    borderRadius: 12,
                    backgroundColor:
                      sel === d ? `${t.primary}26` : "transparent",
                    opacity:
                      mode === "month" && !d.startsWith(first.slice(0, 7))
                        ? 0.35
                        : 1,
                  }}
                >
                  <View
                    style={{
                      width: 28,
                      height: 28,
                      borderRadius: 14,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: d === today ? t.primary : "transparent",
                    }}
                  >
                    <Copy
                      size={14}
                      style={{ color: d === today ? t.onPrimary : t.text }}
                    >
                      {Number(d.slice(8))}
                    </Copy>
                  </View>
                  <Line style={{ gap: 2, height: 10 }}>
                    {MODULE_KEYS.filter(
                      (k) =>
                        list.some((i) => i.module === k) &&
                        !(k === "finance" && flows.length),
                    ).map((k) => (
                      <View
                        key={k}
                        style={{
                          width: 6,
                          height: 6,
                          borderRadius: 3,
                          backgroundColor: t[AREA[k].accent],
                        }}
                      />
                    ))}
                    {flows.map((kind) => {
                      const m = MONEY_MARK[kind]
                      return (
                        <m.icon
                          key={kind}
                          size={10}
                          strokeWidth={3}
                          color={t[m.tone]}
                        />
                      )
                    })}
                  </Line>
                  {mode === "week" && (
                    <Copy size={12} muted>
                      {list.length || ""}
                    </Copy>
                  )}
                </Tap>
              )
            })}
          </View>
        </Frame>
      </SwipeStep>
      <GHScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={{ marginTop: 12 }}
        contentContainerStyle={{ gap: 8 }}
      >
        {MODULE_KEYS.filter((k) => enabled[k]).map((k) => (
          <Tap
            key={k}
            onPress={() =>
              setHidden(
                hidden.includes(k)
                  ? hidden.filter((x) => x !== k)
                  : [...hidden, k],
              )
            }
            style={{
              height: 44,
              paddingHorizontal: 14,
              justifyContent: "center",
              borderRadius: 22,
              backgroundColor: hidden.includes(k)
                ? t.soft
                : `${t[AREA[k].accent]}26`,
            }}
          >
            <Copy
              size={12}
              style={{
                color: hidden.includes(k) ? t.muted : t[AREA[k].accent],
              }}
            >
              {AREA[k].label}
            </Copy>
          </Tap>
        ))}
      </GHScrollView>
      {showFin && (
        <Line style={{ gap: 16, marginTop: 12, paddingHorizontal: 4 }}>
          {(["income", "expense", "transfer"] as const).map((k) => {
            const m = MONEY_MARK[k]
            return (
              <Line key={k} style={{ gap: 4 }}>
                <m.icon size={12} strokeWidth={3} color={t[m.tone]} />
                <Copy size={12} muted>
                  {m.label}
                </Copy>
              </Line>
            )
          })}
        </Line>
      )}
      <CalendarDay now={now} sel={sel} items={items} showFin={showFin} />
    </View>
  )
}

/** The complete selected day, shared by Home and the Plan calendar. */
export function CalendarDay({
  now,
  sel,
  items,
  showFin,
  home = false,
}: {
  now: number
  sel: string
  items: CalendarItem[]
  showFin: boolean
  home?: boolean
}) {
  const t = useTheme(),
    date = new Date(now),
    today = dayKey(date),
    nowClock = date.toTimeString().slice(0, 5),
    // The selected day as Morning / Afternoon / Night, or as hour rows to
    // time-block by dragging.
    [dayView, setDayView] = useState<"Day parts" | "Hours">("Day parts"),
    // A bill being recorded, and the dates paid or skipped from here just
    // now: those keep their row with an Undo.
    [settling, setSettling] = useState<{
      id: string
      day: string
      key: string
    } | null>(null),
    [acted, setActed] = useState<string[]>([]),
    // The block whose quick-add field is open, and what it just added (that
    // row fades in).
    [adding, setAdding] = useState<string | null>(null),
    [fresh, setFresh] = useState<string[]>([]),
    grid: GridRef = useRef(null),
    fin = finStore.use((s) => s),
    money = useMoney(),
    // Bills come from their occurrences below, with their actions.
    privateText = usePrivateText(),
    selected = items
      .filter((i) => i.day === sel && i.module !== "finance")
      .map((i) => ({ ...i, title: privateText(i.title) })),
    untimed = selected.filter((i) => !i.time),
    nowMin = dayMinutes(nowClock),
    currentHour = Math.floor(nowMin / 60),
    occKey = (o: N.Occurrence) => `${o.item.id}-${o.orig}`,
    bills = showFin
      ? N.occurrencesIn(fin, sel, sel).filter(
          (o) => o.status !== "skipped" || acted.includes(occKey(o)),
        )
      : [],
    total = selected.length + bills.length
  usePauseBanners(adding !== null)
  const accentOf = (i: CalendarItem) => t[AREA[i.module].accent]
  const isFresh = (i: CalendarItem) =>
    fresh.some((id) => i.id === `task:${id}` || i.id.startsWith(`habit-${id}-`))
  // Point the tour at one actionable row, even on days taller than the screen.
  const target = home ? selected.find((i) => !i.done && tickOf(i)) : null
  const tourTarget = useTourTarget("today-plan", Boolean(target))
  const quickAdd = (block: QuickBlock) => (
    <PlanQuickAdd
      key={`${block.key}-${sel}`}
      day={sel}
      today={today}
      block={block}
      open={adding === block.key}
      onOpen={() => setAdding(block.key)}
      onClose={() => setAdding((a) => (a === block.key ? null : a))}
      onAdded={(id) => setFresh((f) => [...f, id])}
    />
  )
  const itemRow = (i: CalendarItem, anytime = false) => {
    const row = (wasDrag: () => boolean) => (
      <Tap
        onPress={() => {
          if (!wasDrag()) go(i.href)
        }}
        style={{ flex: 1, paddingVertical: 8 }}
      >
        <Line style={{ gap: 8, alignItems: "flex-start" }}>
          {i.time && (
            <Copy size={12} muted style={{ width: 42, marginTop: 2 }}>
              {i.time}
            </Copy>
          )}
          <View
            style={{
              width: 6,
              height: 6,
              marginTop: 7,
              borderRadius: 3,
              backgroundColor: accentOf(i),
            }}
          />
          <Copy
            size={14}
            style={{
              flex: 1,
              color: i.done ? t.muted : t.text,
              textDecorationLine: i.done ? "line-through" : "none",
            }}
          >
            {i.title}
          </Copy>
          {i.done && !tickOf(i) && (
            <Check size={14} color={t.good} style={{ marginTop: 3 }} />
          )}
        </Line>
      </Tap>
    )
    const tick = (
      <TickRow key={i.id}>
        <Line style={{ gap: 8 }}>
          {anytime ? (
            <DragToGrid item={i} today={today}>
              {row}
            </DragToGrid>
          ) : (
            row(() => false)
          )}
          {/* Moved for this day: beside the row, never inside its button. */}
          {i.movedFrom !== undefined && (
            <MovedMark item={i} from={i.movedFrom} />
          )}
          <PlanCheck item={i} color={accentOf(i)} />
        </Line>
      </TickRow>
    )
    const content = isFresh(i) ? <FreshIn key={i.id}>{tick}</FreshIn> : tick
    return target === i ? (
      <View key={i.id} ref={tourTarget} collapsable={false}>
        {content}
      </View>
    ) : (
      content
    )
  }
  const settled = (id: string, day: string) =>
    finStore
      .get()
      .records.filter((r) => r.plannedId === id && r.plannedOn === day)
  const billRow = (o: N.Occurrence) => {
    const key = occKey(o),
      m = MONEY_MARK[o.item.type]
    return (
      <BillRow
        key={key}
        occ={o}
        icon={fin.categories.find((c) => c.id === o.item.categoryId)?.icon}
        amount={`${m.sign}${money(o.amount)}`}
        acted={acted.includes(key)}
        onOpen={() => go(`/finance/planned/${o.item.id}`)}
        onPay={() => setSettling({ id: o.item.id, day: o.orig, key })}
        onSkip={() => {
          FA.skipOccurrence(o.item.id, o.orig)
          feel.select()
          setActed((a) => [...a, key])
        }}
        onUndo={() => {
          if (o.status === "paid")
            FA.deleteRecords(settled(o.item.id, o.orig).map((r) => r.id))
          else FA.unskipOccurrence(o.item.id, o.orig)
          feel.select()
          setActed((a) => a.filter((k) => k !== key))
        }}
      />
    )
  }
  // What has no time comes first in the day: habits and tasks to fit in
  // anywhere, and the day's bills and paydays.
  // Always there, so the day can be filled from here: its "+ Add" row adds
  // a task or habit with no time.
  const anytimeFrame = (
    // Above the grid and unclipped: a row lifted from here is dragged
    // over the hours below.
    <Frame style={{ padding: 12, overflow: "visible", zIndex: 2 }}>
      <Line style={{ gap: 8, marginBottom: 4 }}>
        <CircleDashed size={16} color={t.muted} />
        <Copy size={14} weight="semibold">
          Anytime
        </Copy>
        {untimed.length + bills.length > 0 && (
          <View testID="anytime-count" style={{ marginLeft: "auto" }}>
            <Copy size={12} muted>
              {`${
                untimed.filter((i) => i.done).length +
                bills.filter(
                  (o) => o.status === "paid" || o.status === "skipped",
                ).length
              }/${untimed.length + bills.length}`}
            </Copy>
          </View>
        )}
      </Line>
      {dayView === "Hours" && untimed.some((i) => tickOf(i) || !i.done) && (
        <Copy size={12} muted style={{ marginBottom: 4 }}>
          Hold one and drag it onto the hours to give it a time.
        </Copy>
      )}
      {untimed.map((i) => itemRow(i, true))}
      {bills.map(billRow)}
      {quickAdd(ANYTIME)}
    </Frame>
  )
  return (
    <View>
      <SectionHeading
        action={
          home ? (
            <Tap
              label="Open the calendar"
              style={{ minHeight: 44, justifyContent: "center" }}
              onPress={() => go("/plan?seg=calendar")}
            >
              <Line style={{ gap: 4 }}>
                <Copy size={13} style={{ color: t.primary }}>
                  Calendar
                </Copy>
                <ChevronRight size={14} color={t.primary} />
              </Line>
            </Tap>
          ) : (
            <View style={{ width: 104 }}>
              <Segmented
                value={dayView}
                onChange={setDayView}
                options={[
                  {
                    value: "Day parts",
                    label: <Rows3 size={16} color={t.text} />,
                  },
                  { value: "Hours", label: <Clock size={16} color={t.text} /> },
                ]}
              />
            </View>
          )
        }
      >{`${sel === today ? "Today" : dateLabel(sel)} · ${total}`}</SectionHeading>
      <GridAnchor.Provider value={dayView === "Hours" ? grid : null}>
        <View style={{ gap: 12 }}>
          {dayView === "Hours" ? (
            <>
              {anytimeFrame}
              <Frame style={{ padding: 12 }}>
                <DayGrid
                  items={selected}
                  nowMin={sel === today ? nowMin : undefined}
                />
              </Frame>
            </>
          ) : (
            <>
              {anytimeFrame}
              {PARTS.map((part) => {
                const list = selected
                    .filter((i) => {
                      if (!i.time) return false
                      const min = dayMinutes(i.time)
                      return min >= part.from * 60 && min < part.to * 60
                    })
                    .sort((a, b) => dayMinutes(a.time!) - dayMinutes(b.time!)),
                  current =
                    sel === today &&
                    currentHour >= part.from &&
                    currentHour < part.to
                return (
                  <Frame
                    key={part.label}
                    style={{
                      padding: 12,
                      ...(current && { borderColor: `${t.primary}99` }),
                    }}
                  >
                    <Line style={{ gap: 8, marginBottom: 4, flexWrap: "wrap" }}>
                      <part.icon
                        size={16}
                        color={current ? t.primary : t.muted}
                      />
                      <Copy size={14} weight="semibold">
                        {part.label}
                      </Copy>
                      <Copy size={12} muted>
                        {part.range}
                      </Copy>
                      {current && (
                        <Copy size={12} style={{ color: t.primary }}>
                          NOW
                        </Copy>
                      )}
                      <Copy size={12} muted style={{ marginLeft: "auto" }}>
                        {list.length
                          ? `${list.filter((i) => i.done).length}/${list.length}`
                          : ""}
                      </Copy>
                    </Line>
                    {list.map((i) => itemRow(i))}
                    {quickAdd({
                      key: part.label,
                      label: part.label,
                      time: partTime(
                        part,
                        sel === today
                          ? {
                              hour: currentHour,
                              min: nowMin % 60,
                            }
                          : undefined,
                      ),
                    })}
                  </Frame>
                )
              })}
            </>
          )}
        </View>
      </GridAnchor.Provider>
      {settling && (
        <DueSheet
          id={settling.id}
          day={settling.day}
          record
          onClose={() => {
            const { id, day, key } = settling
            setSettling(null)
            if (settled(id, day).length) setActed((a) => [...a, key])
          }}
        />
      )}
    </View>
  )
}
