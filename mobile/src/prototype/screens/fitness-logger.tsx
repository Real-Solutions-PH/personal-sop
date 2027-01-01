import * as A from "@domain/fitness/actions"
import * as C from "@domain/fitness/calc"
import {
  type Exercise,
  muscleLabel,
  type WorkoutSet,
} from "@domain/fitness/data"
import { fitStore } from "@domain/fitness/store"
import { fmtDuration } from "@domain/lib/day"
import { liveStore } from "@domain/lib/live"
import { createStore } from "@domain/lib/store"
import { router, useLocalSearchParams } from "expo-router"
import {
  ArrowLeftRight,
  ArrowUpDown,
  ArrowUpToLine,
  Check,
  ClockArrowDown,
  ClockArrowUp,
  Dumbbell,
  Ellipsis,
  Flag,
  History,
  Minus,
  NotebookPen,
  Plus,
  Replace,
  SkipForward,
  Sparkles,
  Timer,
  Trash2,
  TrendingDown,
  TrendingUp,
} from "lucide-react-native"
import { useEffect, useState } from "react"
import { TextInput, useWindowDimensions, View } from "react-native"
import Animated from "react-native-reanimated"
import { toast } from "sonner-native"
import { LiveNotice } from "@/surfaces/live-notice"
import { newSetPr } from "../body-rewards"
import {
  AnimatedCheck,
  Cheer,
  feel,
  rowEnter,
  rowExit,
  TickRow,
} from "../motion"
import {
  Bar,
  border,
  Copy,
  Countdown,
  Frame,
  IconTap,
  Line,
  Segmented,
  Tap,
  ToolButton,
} from "../native-kit"
import { go, replace } from "../navigation"
import { ReorderList } from "../reorder-list"
import { finishingHere } from "../routine-done"
import { goalHitBy, type SetProgress, setProgress } from "../set-progress"
import { fonts, useTheme } from "../theme"
import {
  Button,
  confirm,
  Empty,
  Field,
  PinnedFooter,
  Screen,
  Sheet,
  SwipeRow,
  useNow,
} from "../ui"
import { displayMass } from "../units"
import { CreateExerciseRow, ExerciseEditor } from "./fitness"
import { parseStart, StartWorkoutSheet } from "./fitness-start"

/** The sets that beat a record as they were ticked, by set id, while the
 * app runs: the badge stays on the row for the rest of the workout. */
export const setPrStore = createStore(
  "set-prs",
  () => ({ sets: {} as Record<string, { kind: C.PrKind; at: number }> }),
  { persist: false },
)

/** Ticks a set, and when the tick beat the exercise's record (heaviest,
 * estimated 1-rep max or volume, against every finished workout and the
 * sets before it today) badges the row and adds a firm tap after the
 * check's own. Returns the record. */
export function tickSet(workoutId: string, weId: string, setId: string) {
  const before = fitStore.get().workouts.find((x) => x.id === workoutId)
  const done = A.toggleSet(workoutId, weId, setId)
  if (!done || !before) {
    setPrStore.set((p) => {
      const { [setId]: _gone, ...sets } = p.sets
      return { sets }
    })
    return undefined
  }
  const s = fitStore.get(),
    after = s.workouts.find((x) => x.id === workoutId)
  const pr = after && newSetPr(s, before, after, weId)
  if (!pr) return undefined
  setPrStore.set((p) => ({
    sets: { ...p.sets, [setId]: { kind: pr.kind, at: Date.now() } },
  }))
  setTimeout(() => feel.impact(), 120)
  return pr
}

/** "PR" on a set that beat the record; it pops with a burst the moment it
 * lands and sits still after. */
function PrBadge({ kind, at }: { kind: C.PrKind; at: number }) {
  const t = useTheme(),
    [fire, setFire] = useState(0)
  // Only a fresh record cheers; one from earlier in the workout just sits.
  useEffect(() => {
    if (Date.now() - at < 1500) setFire(at)
  }, [at])
  return (
    <Cheer fire={fire} color={t.good} size={36}>
      <View
        testID="set-pr"
        accessible
        accessibilityLabel={`Personal record: ${C.prLabel[kind]}`}
        style={{
          alignSelf: "flex-start",
          flexDirection: "row",
          alignItems: "center",
          gap: 3,
          paddingHorizontal: 6,
          paddingVertical: 1,
          borderRadius: 99,
          backgroundColor: border(t.good, 0.18),
        }}
      >
        <TrendingUp size={11} color={t.good} />
        <Copy size={12} weight="semibold" style={{ color: t.good }}>
          PR
        </Copy>
      </View>
    </Cheer>
  )
}

/** A fresh beat cheers once; one from earlier in the workout just sits. */
const fresh = (at?: string) =>
  !!at && Date.now() - new Date(at).getTime() < 1500

/** A ticked set against the same set last time: green for more weight or
 * reps, "New set" for one with no last time, plain when the same, muted
 * when lower. A fresh gain pops once and never blocks the next tap. */
function ProgressChip({ p, at }: { p: SetProgress; at?: string }) {
  const t = useTheme(),
    [fire, setFire] = useState(0)
  const up = p.kind === "up" || p.kind === "new"
  useEffect(() => {
    if (up && fresh(at)) setFire(Date.now())
  }, [up, at])
  const color = p.kind === "up" ? t.good : p.kind === "new" ? t.fit : t.muted
  const Icon =
    p.kind === "up"
      ? TrendingUp
      : p.kind === "new"
        ? Sparkles
        : p.kind === "down"
          ? TrendingDown
          : Check
  return (
    <Cheer fire={fire} color={color} size={36}>
      <View
        testID={`set-progress-${p.kind}`}
        accessible
        accessibilityLabel={
          p.kind === "new"
            ? "New set: none last time"
            : p.kind === "same"
              ? "Same as last time"
              : `${p.label} on last time`
        }
        style={{
          alignSelf: "flex-start",
          flexDirection: "row",
          alignItems: "center",
          gap: 3,
          paddingHorizontal: 6,
          paddingVertical: 1,
          borderRadius: 99,
          backgroundColor: up ? border(color, 0.18) : border(t.soft, 0.8),
        }}
      >
        <Icon size={11} color={color} />
        <Copy
          size={11}
          weight={up ? "semibold" : "medium"}
          lines={2}
          style={{ color, flexShrink: 1 }}
        >
          {p.label}
        </Copy>
      </View>
    </Cheer>
  )
}

/** The exercise's goal for today ("+1 rep", "+2.5 kg"): a target until
 * every working set meets it, then a green check that pops once when it lands. */
function GoalChip({
  badge,
  isNew,
  hitAt,
}: {
  badge: string
  isNew: boolean
  /** When the set that landed it was ticked; absent: not met yet. */
  hitAt?: string | null
}) {
  const t = useTheme(),
    hit = hitAt !== undefined,
    [fire, setFire] = useState(0)
  useEffect(() => {
    if (hitAt && fresh(hitAt)) setFire(Date.now())
  }, [hitAt])
  return (
    <Cheer fire={fire} color={t.good} size={36}>
      <View
        testID={hit ? "goal-hit" : "goal"}
        accessible
        accessibilityLabel={hit ? `Goal ${badge}: hit` : `Goal ${badge}`}
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 3,
          paddingHorizontal: 6,
          paddingVertical: 2,
          borderRadius: 99,
          backgroundColor: hit ? border(t.good, 0.18) : `${t.fit}1a`,
        }}
      >
        {hit ? (
          <Check size={12} strokeWidth={3} color={t.good} />
        ) : (
          !isNew && <TrendingUp size={12} color={t.fit} />
        )}
        <Copy
          size={12}
          weight={hit ? "semibold" : undefined}
          style={hit ? { color: t.good } : undefined}
        >
          {hit ? `${badge} · hit` : badge}
        </Copy>
      </View>
    </Cheer>
  )
}

/** The rest countdown, pinned under the header so it never scrolls away.
 * ``rest`` is the seconds left (negative once rest is over). */
function RestBar({
  rest,
  durationSec,
  defaultSec,
}: {
  rest: number
  durationSec: number
  defaultSec: number
}) {
  const t = useTheme(),
    narrow = useWindowDimensions().width < 360,
    over = rest <= 0
  return (
    <Animated.View entering={rowEnter} exiting={rowExit}>
      <Frame
        style={{
          paddingVertical: 6,
          paddingHorizontal: 8,
          borderColor: over ? `${t.good}66` : `${t.fit}66`,
          backgroundColor: over ? `${t.good}26` : t.card,
        }}
      >
        <Line style={{ gap: narrow ? 4 : 8 }}>
          <Timer size={18} color={over ? t.good : t.fit} />
          {/* The readout keeps its width; the buttons give way. */}
          <View style={{ flex: 1, minWidth: narrow ? 68 : 96 }}>
            <Countdown size={20} style={{ textAlign: "left" }}>
              {over ? `+${fmtDuration(-rest)}` : fmtDuration(rest)}
            </Countdown>
            <Line style={{ columnGap: 8, rowGap: 2, flexWrap: "wrap" }}>
              <Copy size={12} muted style={{ flexShrink: 1 }}>
                {over ? "Rest over — next set" : `Rest · ${durationSec}s`}
              </Copy>
              {!over && durationSec !== defaultSec && (
                <Tap
                  onPress={() => A.updateSettings({ restSec: durationSec })}
                  style={{ marginLeft: "auto" }}
                >
                  <Copy size={12} style={{ color: t.fit }}>
                    Make {durationSec}s my default
                  </Copy>
                </Tap>
              )}
            </Line>
          </View>
          {!over && (
            <>
              <ToolButton
                icon={ClockArrowDown}
                label="−15"
                name="Rest 15 seconds less"
                max={56}
                onPress={() => A.adjustRest(-15)}
              />
              <ToolButton
                icon={ClockArrowUp}
                label="+15"
                name="Rest 15 seconds more"
                max={56}
                onPress={() => A.adjustRest(15)}
              />
            </>
          )}
          <ToolButton
            icon={over ? Check : SkipForward}
            label={over ? "OK" : "Skip"}
            name={over ? "Dismiss rest timer" : "Skip rest"}
            max={56}
            onPress={A.skipRest}
          />
        </Line>
        {!over && (
          <View style={{ marginTop: 4 }}>
            <Bar
              value={rest / Math.max(1, durationSec)}
              color={t.fit}
              height={4}
            />
          </View>
        )}
      </Frame>
    </Animated.View>
  )
}

export function WorkoutLogger() {
  const p = useLocalSearchParams<{
      edit?: string
      resume?: string
      /** "1": just started empty, so open on the exercise picker. */
      add?: string
      /** A start asked for while this workout ran (startCode): ask
       * whether to switch it. */
      switch?: string
    }>(),
    s = fitStore.use((s) => s),
    t = useTheme(),
    now = useNow(),
    prs = setPrStore.use((x) => x.sets),
    w = s.workouts.find((w) =>
      p.edit
        ? w.id === p.edit
        : w.id === s.activeId && w.status === "in_progress",
    ),
    [picker, setPicker] = useState<null | string>(null),
    // A new exercise made from the picker: its name, and what the picker
    // was for ("add", or the workout exercise it replaces).
    [creating, setCreating] = useState<{ name: string; mode: string } | null>(
      null,
    ),
    // "Create" in the picker: held until the picker is gone, then opened
    // (iOS will not present the editor while the picker is still leaving).
    [handoff, setHandoff] = useState<{ name: string; mode: string } | null>(
      null,
    ),
    [query, setQuery] = useState(""),
    [picked, setPicked] = useState<string[]>([]),
    [editing, setEditing] = useState<{ we: string; set: string } | null>(null),
    [menu, setMenu] = useState<string | null>(null),
    // "Replace" in the options: the workout exercise to replace, held until
    // the options sheet is gone. The picker sheet comes first in the tree,
    // so opened in the same tap it was presented over the leaving options
    // and iOS dismissed it with them: Replace did nothing.
    [replacing, setReplacing] = useState<string | null>(null),
    // The drag-to-reorder sheet, and "open it once the options sheet has
    // gone" (iOS refuses a second sheet while the first is leaving).
    [reorder, setReorder] = useState(false),
    [reordering, setReordering] = useState(false),
    [note, setNote] = useState<string | null>(null),
    [finish, setFinish] = useState(false),
    [start, setStart] = useState(false),
    // "Switch routine": the chooser, then (with sets logged) whether to keep
    // them, then a line saying what the switch did.
    [switchPick, setSwitchPick] = useState(false),
    [switchTo, setSwitchTo] = useState<A.StartFrom | null>(null),
    [switched, setSwitched] = useState<{ text: string; cost: boolean } | null>(
      null,
    ),
    [rename, setRename] = useState(false),
    [nameDraft, setNameDraft] = useState<string | null>(null),
    [resume, setResume] = useState(
      () =>
        !!w &&
        !p.edit &&
        (p.resume === "1" ||
          Date.now() - new Date(A.lastActivity(w)).getTime() > 3 * 3600000),
    )
  const openPicker = (id = "add") => {
    setPicked([])
    setQuery("")
    setPicker(id)
  }
  const emptyStart = p.add === "1" && !!w && !w.exercises.length
  // Runs when the param arrives only: the picker opens once, not again
  // after the person closes it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: see above
  useEffect(() => {
    if (p.add !== "1") return
    router.setParams({ add: undefined })
    if (emptyStart) openPicker()
  }, [p.add])
  // biome-ignore lint/correctness/useExhaustiveDependencies: once per param
  useEffect(() => {
    if (!p.switch) return
    router.setParams({ switch: undefined })
    const o = parseStart(p.switch)
    if (o && w && !p.edit) requestSwitch(o)
  }, [p.switch])
  // The line saying what a switch did stays long enough to read.
  useEffect(() => {
    if (!switched) return
    const id = setTimeout(() => setSwitched(null), 6000)
    return () => clearTimeout(id)
  }, [switched])
  /** What a switch would start, in words: "Leg Day", "an empty workout". */
  const startLabel = (o: A.StartFrom) =>
    o.from === "empty"
      ? "an empty workout"
      : o.from === "template"
        ? (s.templates.find((x) => x.id === o.templateId)?.name ??
          "the routine")
        : (s.workouts.find((x) => x.id === o.workoutId)?.name ?? "that workout")
  const applySwitch = (o: A.StartFrom, keep: boolean) => {
    if (!w) return
    const logged = A.loggedSets(w)
    setSwitchTo(null)
    const next = A.switchWorkout(w.id, o, keep)
    if (!next) {
      toast.error("Couldn't switch — the workout already ended")
      return
    }
    setSwitched(
      !logged
        ? { text: `Switched to ${startLabel(o)}`, cost: false }
        : keep
          ? {
              text: `Switched to ${startLabel(o)} · kept your ${logged} logged ${logged === 1 ? "set" : "sets"}`,
              cost: false,
            }
          : {
              text: `Switched to ${startLabel(o)} · ${logged} logged ${logged === 1 ? "set" : "sets"} discarded`,
              cost: true,
            },
    )
    if (!next.exercises.length) openPicker()
  }
  /** Nothing logged yet: switch at once. Sets logged: ask first. */
  const requestSwitch = (o: A.StartFrom) => {
    if (!w) return
    if (A.loggedSets(w)) setSwitchTo(o)
    else applySwitch(o, false)
  }

  const exerciseName = (weId: string) =>
    s.exercises.find(
      (e) => e.id === w?.exercises.find((x) => x.id === weId)?.exerciseId,
    )?.name ?? "Unknown exercise"

  if (!w)
    return (
      <Screen title="Workout">
        <Empty
          icon={Dumbbell}
          title="No workout running"
          detail="Start from a template, repeat your last session, or go empty."
          action={<Button onPress={() => setStart(true)}>Start workout</Button>}
        />
        {liveStore.get().live && (
          <Button tone="quiet" href={liveStore.get().live!.href}>
            Return to running activity
          </Button>
        )}
        {start && (
          <StartWorkoutSheet
            onClose={() => setStart(false)}
            onStarted={(empty) => empty && openPicker()}
          />
        )}
      </Screen>
    )
  // Each set shows its weight in its own unit (stored in kg either way);
  // a set with none follows the settings unit.
  const mass = (x: WorkoutSet) => {
    const u = x.unit ?? s.settings.units
    return `${C.kgShort(displayMass(x.weight, u))} ${u}`
  }
  const totals = C.workoutTotals(s, w),
    finishedExercises = new Set(
      w.exercises.filter(
        (e) => e.sets.some(C.isWorking) && e.sets.every(C.isDone),
      ),
    ),
    unfinished = w.exercises.flatMap((e) =>
      e.sets.filter((x) => !C.isDone(x)),
    ).length,
    logged = A.loggedSets(w),
    rest = s.rest ? (new Date(s.rest.endsAt).getTime() - now) / 1000 : 0,
    we = w.exercises.find((x) => x.id === menu),
    target = editing
      ? w.exercises
          .find((x) => x.id === editing.we)
          ?.sets.find((x) => x.id === editing.set)
      : undefined
  const finishWorkout = (mode: "remove" | "done", endAt?: string) => {
    // Its summary celebrates it; the off-screen card stays out of the way.
    finishingHere(w.id)
    if (A.finishWorkout(w.id, { unfinished: mode, endAt })) {
      setFinish(false)
      setResume(false)
      // The celebration summary, which leads with Share, Post and Done.
      replace(`/fitness/workouts/${w.id}/summary`)
    }
  }
  const discard = () =>
    confirm(
      "Discard this workout?",
      "Nothing from this session will be saved.",
      () => {
        A.discardWorkout(w.id)
        replace("/fitness")
      },
    )
  const deleteSet = (weId: string, setId: string) => {
    A.removeSet(w.id, weId, setId)
  }
  /** "Create" named an exercise the catalog already has: use that one. */
  const pickExisting = (e: Exercise) => {
    if (picker === "add")
      A.addExercises(w.id, [...picked.filter((x) => x !== e.id), e.id])
    else if (picker) A.replaceExercise(w.id, picker, e.id)
    setPicker(null)
  }
  return (
    <Screen
      title={p.edit ? `Edit · ${w.name}` : w.name}
      onTitlePress={() => setRename(!rename)}
      actions={
        <ToolButton
          tone="primary"
          icon={p.edit ? Check : Flag}
          label={p.edit ? "Done" : "Finish"}
          name={p.edit ? "Done editing" : "Finish workout"}
          max={96}
          onPress={() => {
            if (p.edit) replace(`/fitness/workouts/${w.id}`)
            else if (unfinished) setFinish(true)
            else finishWorkout("remove")
          }}
        />
      }
      pinned={
        !p.edit && (
          <View style={{ gap: 6 }}>
            <View
              style={{
                paddingHorizontal: 8,
                paddingVertical: 4,
                borderRadius: 12,
                backgroundColor: t.card,
              }}
            >
              <Line style={{ gap: 4 }}>
                {[
                  {
                    label: "Elapsed",
                    value: fmtDuration(
                      (now - new Date(w.startedAt).getTime()) / 1000,
                    ),
                  },
                  {
                    label: "Exercises",
                    value: `${finishedExercises.size}/${w.exercises.length}`,
                  },
                  { label: "Volume", value: C.fmtVolume(totals.volume) },
                ].map((v, i) => (
                  <View
                    key={v.label}
                    accessible
                    accessibilityLabel={`${v.label}: ${v.value}`}
                    style={{ flex: 1, alignItems: "center" }}
                  >
                    <Copy
                      fit
                      size={18}
                      weight="semibold"
                      style={{
                        lineHeight: 22,
                        color: i === 0 ? t.fit : t.text,
                      }}
                    >
                      {v.value}
                    </Copy>
                    <Copy size={12} muted>
                      {v.label}
                    </Copy>
                  </View>
                ))}
              </Line>
            </View>
            <Line style={{ gap: 8 }}>
              <View style={{ flex: 1.25 }}>
                <Button
                  tone="quiet"
                  small
                  fullTarget
                  icon={ArrowLeftRight}
                  onPress={() => setSwitchPick(true)}
                >
                  Switch routine
                </Button>
              </View>
              <View style={{ flex: 1 }}>
                <Button
                  tone="quiet"
                  small
                  fullTarget
                  icon={ArrowUpDown}
                  label="Reorder exercises"
                  disabled={w.exercises.length < 2}
                  onPress={() => setReorder(true)}
                >
                  Reorder
                </Button>
              </View>
            </Line>
            {s.rest && (
              <RestBar
                rest={rest}
                durationSec={s.rest.durationSec}
                defaultSec={s.settings.restSec}
              />
            )}
          </View>
        )
      }
    >
      <LiveNotice active={!p.edit} accent="fit" inset={false} />
      {rename && (
        <Field
          label="Workout name"
          value={nameDraft ?? w.name}
          onChangeText={(name) => {
            // A blank name is never stored: live sync would push it, the
            // server refuses it, and the old name snaps back mid-typing.
            setNameDraft(name)
            if (name.trim()) A.updateWorkoutMeta(w.id, { name })
          }}
          onBlur={() => setNameDraft(null)}
        />
      )}
      {!p.edit && switched && (
        <Frame
          testID="switched"
          style={{
            padding: 10,
            borderColor: border(switched.cost ? t.warn : t.fit, 0.4),
            backgroundColor: border(switched.cost ? t.warn : t.fit, 0.12),
          }}
        >
          <Line>
            <ArrowLeftRight size={16} color={switched.cost ? t.warn : t.fit} />
            <Copy size={14} style={{ flex: 1 }}>
              {switched.text}
            </Copy>
          </Line>
        </Frame>
      )}
      {!w.exercises.length && (
        <Empty
          title="No exercises yet"
          detail="Add your first exercise — recents are on top."
          action={
            <Button icon={Plus} onPress={() => openPicker()}>
              Add exercises
            </Button>
          }
        />
      )}
      {w.exercises.map((we) => {
        const ex = s.exercises.find((e) => e.id === we.exerciseId),
          other = { ...s, workouts: s.workouts.filter((x) => x.id !== w.id) },
          prev = C.exerciseHistory(other, we.exerciseId).at(-1),
          timed = C.isTimed(ex),
          // A timed exercise's goal comes from the workout's template.
          goalSec = timed
            ? s.templates
                .find((x) => x.id === w.templateId)
                ?.items.find((it) => it.exerciseId === we.exerciseId)?.targetSec
            : undefined,
          doneSec = timed
            ? we.sets.filter(C.isDone).reduce((a, x) => a + C.setSeconds(x), 0)
            : 0,
          suggestion = C.suggestion(other, we.exerciseId, goalSec),
          prevWorking = prev?.we.sets.filter(C.isWorking) ?? [],
          prevWarm = prev?.we.sets.filter((x) => !C.isWorking(x)) ?? [],
          allDone = finishedExercises.has(we),
          // The goal is hit only once every working set meets it with no
          // set below its own last time (see goalHitBy); only a "+weight"
          // or "+rep" goal can be.
          goalSet =
            suggestion.kind === "weight" || suggestion.kind === "reps"
              ? goalHitBy(we.sets.filter(C.isWorking), prevWorking, {
                  kind: suggestion.kind,
                  weight: suggestion.weight,
                  reps: suggestion.reps,
                })
              : undefined
        let working = 0,
          warm = 0
        return (
          <Frame
            key={we.id}
            style={{
              padding: 12,
              borderColor: allDone ? `${t.fit}66` : border(t.line, 0.6),
            }}
          >
            <Line style={{ alignItems: "flex-start", gap: 8 }}>
              <View style={{ flex: 1 }}>
                <Tap
                  onPress={() => go(`/fitness/exercises/${we.exerciseId}`)}
                  onLongPress={
                    w.exercises.length > 1 ? () => setReorder(true) : undefined
                  }
                  longPressLabel="Reorder exercises"
                >
                  <Copy weight="semibold" lines={1}>
                    {ex?.name ?? "Unknown exercise"}
                  </Copy>
                </Tap>
                <Line style={{ marginTop: 2, gap: 6 }}>
                  <GoalChip
                    badge={suggestion.kind === "new" ? "New" : suggestion.badge}
                    isNew={suggestion.kind === "new"}
                    hitAt={goalSet ? (goalSet.completedAt ?? null) : undefined}
                  />
                  <Copy size={12} muted lines={1} style={{ flex: 1 }}>
                    {suggestion.detail}
                  </Copy>
                </Line>
              </View>
              <IconTap
                icon={Ellipsis}
                label={`Options for ${ex?.name}`}
                onPress={() => setMenu(we.id)}
              />
            </Line>
            {(note === we.id || we.note) && (
              <TextInput
                accessibilityLabel="Exercise note"
                value={we.note ?? ""}
                onChangeText={(value) => A.setExerciseNote(w.id, we.id, value)}
                placeholder="Note (seat 4, grip width…)"
                placeholderTextColor={t.muted}
                style={{
                  marginTop: 8,
                  height: 36,
                  borderRadius: 8,
                  borderWidth: 1,
                  borderColor: t.line,
                  paddingHorizontal: 12,
                  fontFamily: fonts.body,
                  fontSize: 14,
                  color: t.text,
                }}
              />
            )}
            <Line style={{ marginTop: 12, paddingHorizontal: 4, gap: 8 }}>
              {[
                "Set",
                "Last",
                timed
                  ? ex?.track === "speed"
                    ? "km/h"
                    : ex?.track === "weight"
                      ? "+weight"
                      : ""
                  : ex?.loadType === "bodyweight"
                    ? "+weight"
                    : "weight",
                timed ? "time" : "reps",
                "",
              ].map((x, i) => (
                <Copy
                  key={`${i}-${x}`}
                  size={12}
                  muted
                  style={{
                    width: i === 0 ? 32 : i === 4 ? 44 : undefined,
                    flex: i > 0 && i < 4 ? 1 : undefined,
                    textAlign: i > 1 ? "center" : "left",
                  }}
                >
                  {x}
                </Copy>
              ))}
            </Line>
            <View style={{ marginTop: 4, gap: 4 }}>
              {we.sets.map((set) => {
                const isWarm = !C.isWorking(set),
                  ghost = isWarm ? prevWarm[warm++] : prevWorking[working++],
                  label = isWarm
                    ? "W"
                    : set.kind === "drop"
                      ? "D"
                      : set.kind === "failure"
                        ? "F"
                        : String(working),
                  needsWeight =
                    !C.isDone(set) &&
                    set.weight === 0 &&
                    ex?.loadType === "weight"
                return (
                  <SwipeRow
                    key={set.id}
                    onDismiss={() => deleteSet(we.id, set.id)}
                    dismissLabel="Delete set"
                    background={t.card}
                  >
                    <TickRow
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 8,
                        paddingHorizontal: 4,
                        paddingVertical: 4,
                        borderRadius: 12,
                        backgroundColor: C.isDone(set)
                          ? border(t.good, 0.12)
                          : "transparent",
                      }}
                    >
                      <Copy
                        size={14}
                        weight="semibold"
                        style={{
                          width: 32,
                          textAlign: "center",
                          color: isWarm ? t.warn : t.muted,
                        }}
                      >
                        {label}
                      </Copy>
                      {C.isDone(set) && prs[set.id] ? (
                        <View style={{ flex: 1 }}>
                          <PrBadge {...prs[set.id]} />
                        </View>
                      ) : C.isDone(set) && !timed && !isWarm ? (
                        // Ticked: how it went against the same set last time.
                        <View style={{ flex: 1 }}>
                          <ProgressChip
                            p={setProgress(set, ghost, s.settings.units)}
                            at={set.completedAt}
                          />
                        </View>
                      ) : (
                        <Copy size={12} muted lines={1} style={{ flex: 1 }}>
                          {ghost
                            ? timed
                              ? C.fmtSpan(C.setSeconds(ghost))
                              : `${mass(ghost)}×${ghost.reps}`
                            : "—"}
                        </Copy>
                      )}
                      {[
                        timed
                          ? ex?.track === "speed"
                            ? set.speedKmh
                              ? C.kgShort(set.speedKmh)
                              : "—"
                            : ex?.track === "weight"
                              ? mass(set)
                              : ""
                          : needsWeight
                            ? "—"
                            : mass(set),
                        timed ? C.fmtSpan(C.setSeconds(set)) : String(set.reps),
                      ].map((value, i) => (
                        <Tap
                          key={`${i}-${set.id}`}
                          label={`${ex?.name} set ${label} ${i ? (timed ? "time" : "reps") : timed ? (ex?.track ?? "detail") : "weight"}`}
                          onPress={() => setEditing({ we: we.id, set: set.id })}
                          style={{
                            flex: 1,
                            minHeight: 40,
                            paddingVertical: 4,
                            borderRadius: 8,
                            backgroundColor: border(t.soft, 0.6),
                            alignItems: "center",
                            justifyContent: "center",
                          }}
                        >
                          <Copy
                            weight="semibold"
                            style={{
                              textAlign: "center",
                              width: "100%",
                              color: !i && needsWeight ? t.muted : t.text,
                            }}
                          >
                            {value}
                          </Copy>
                        </Tap>
                      ))}
                      <View style={{ width: 44 }}>
                        {needsWeight ? (
                          // No weight yet: the check asks for one first.
                          <Tap
                            label="Complete set"
                            onPress={() =>
                              setEditing({ we: we.id, set: set.id })
                            }
                            style={{
                              width: 40,
                              height: 40,
                              borderRadius: 12,
                              borderWidth: 2,
                              borderColor: t.line,
                              alignItems: "center",
                              justifyContent: "center",
                            }}
                          >
                            <Check size={20} strokeWidth={3} color={t.muted} />
                          </Tap>
                        ) : (
                          // A set stays where it is, so it commits at once
                          // and the tick plays on.
                          <AnimatedCheck
                            checked={C.isDone(set)}
                            onToggle={() => tickSet(w.id, we.id, set.id)}
                            label={C.isDone(set) ? "Undo set" : "Complete set"}
                            color={t.fit}
                            idle={t.line}
                            size={40}
                            square
                            checkColor={t.bg}
                            beat={0}
                          />
                        )}
                      </View>
                    </TickRow>
                  </SwipeRow>
                )
              })}
            </View>
            <Line style={{ marginTop: 8 }}>
              {/* Swipe-to-delete is hidden; this says it out loud. */}
              {we.sets.length > 0 && (
                <Tap
                  label={`Remove last set of ${ex?.name}`}
                  onPress={() => deleteSet(we.id, we.sets.at(-1)!.id)}
                  style={{
                    flex: 1,
                    height: 36,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Line style={{ gap: 4 }}>
                    <Minus size={16} color={t.muted} />
                    <Copy size={14} muted>
                      Remove set
                    </Copy>
                  </Line>
                </Tap>
              )}
              <Tap
                onPress={() => A.addSet(w.id, we.id)}
                style={{
                  flex: 1,
                  height: 36,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Line style={{ gap: 4 }}>
                  <Plus size={16} color={t.muted} />
                  <Copy size={14} muted>
                    Add set
                  </Copy>
                </Line>
              </Tap>
            </Line>
            {goalSec ? (
              <View style={{ gap: 6, marginTop: 4 }}>
                <Line style={{ justifyContent: "space-between" }}>
                  <Copy size={12} muted>
                    Goal {C.fmtSpan(goalSec)}
                  </Copy>
                  <Copy
                    size={12}
                    weight="semibold"
                    style={{ color: doneSec >= goalSec ? t.good : t.text }}
                  >
                    {doneSec >= goalSec
                      ? "Goal reached"
                      : `${C.fmtSpan(doneSec)} of ${C.fmtSpan(goalSec)}`}
                  </Copy>
                </Line>
                <Bar value={Math.min(1, doneSec / goalSec)} color={t.fit} />
              </View>
            ) : null}
          </Frame>
        )
      })}
      <Button tone="quiet" icon={Plus} onPress={() => openPicker()}>
        Add exercise
      </Button>
      {!p.edit && (
        <Tap
          onPress={discard}
          style={{ paddingVertical: 12, alignItems: "center" }}
        >
          <Copy size={14} style={{ color: t.bad }}>
            Discard workout
          </Copy>
        </Tap>
      )}
      <Sheet
        title={picker === "add" ? "Add exercises" : "Replace exercise"}
        open={picker !== null}
        onClose={() => setPicker(null)}
        onClosed={() => {
          if (!handoff) return
          setCreating(handoff)
          setHandoff(null)
        }}
      >
        <Field label="Search exercises" value={query} onChangeText={setQuery} />
        {C.liveExercises(s)
          .filter((e) => !e.archived && C.exerciseMatches(e, query))
          .map((e) => (
            <Tap
              key={e.id}
              onPress={() => {
                if (picker !== "add") {
                  A.replaceExercise(w.id, picker!, e.id)
                  setPicker(null)
                } else
                  setPicked(
                    picked.includes(e.id)
                      ? picked.filter((x) => x !== e.id)
                      : [...picked, e.id],
                  )
              }}
              style={{ paddingVertical: 8 }}
            >
              <Line>
                <View
                  style={{
                    width: 24,
                    height: 24,
                    borderRadius: 6,
                    borderWidth: 1,
                    borderColor: picked.includes(e.id) ? t.fit : t.line,
                    backgroundColor: picked.includes(e.id)
                      ? t.fit
                      : "transparent",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  {picked.includes(e.id) && <Check size={16} color={t.bg} />}
                </View>
                <View>
                  <Copy weight="medium">{e.name}</Copy>
                  <Copy size={12} muted>
                    {muscleLabel(e.muscle)} · {e.equipment}
                  </Copy>
                </View>
              </Line>
            </Tap>
          ))}
        <CreateExerciseRow
          query={query}
          onExisting={pickExisting}
          onPress={(name) => {
            // The catalog is shared: a name it already has is that exercise.
            const hit = name ? C.exerciseNamed(fitStore.get(), name) : undefined
            if (hit) return pickExisting(hit)
            setHandoff({ name, mode: picker ?? "add" })
            setPicker(null)
          }}
        />
        {picker === "add" && (
          <Button
            disabled={!picked.length}
            onPress={() => {
              A.addExercises(w.id, picked)
              setPicker(null)
            }}
          >{`Add ${picked.length || ""} exercises`}</Button>
        )}
      </Sheet>
      <Sheet
        title="Exercise options"
        open={menu !== null}
        onClose={() => setMenu(null)}
        onClosed={() => {
          if (reordering) {
            setReordering(false)
            setReorder(true)
          }
          if (!replacing) return
          openPicker(replacing)
          setReplacing(null)
        }}
      >
        {we && (
          <>
            <Button
              tone="quiet"
              icon={History}
              onPress={() => {
                go(`/fitness/exercises/${we.exerciseId}`)
                setMenu(null)
              }}
            >
              History
            </Button>
            <Button
              tone="quiet"
              icon={Replace}
              onPress={() => {
                setReplacing(we.id)
                setMenu(null)
              }}
            >
              Replace
            </Button>
            <Button
              tone="quiet"
              icon={NotebookPen}
              onPress={() => {
                setNote(we.id)
                setMenu(null)
              }}
            >
              Note
            </Button>
            {w.exercises.length > 1 && (
              <Button
                tone="quiet"
                icon={ArrowUpDown}
                onPress={() => {
                  setReordering(true)
                  setMenu(null)
                }}
              >
                Reorder
              </Button>
            )}
            <Button
              tone="danger"
              icon={Trash2}
              onPress={() => {
                A.removeExercise(w.id, we.id)
                setMenu(null)
              }}
            >
              Remove
            </Button>
          </>
        )}
      </Sheet>
      {/* The whole workout as one short list: drag an exercise by its grip
          to where it belongs, however far, instead of a step at a time. */}
      <Sheet
        title="Reorder exercises"
        open={reorder}
        onClose={() => setReorder(false)}
      >
        <Copy size={12} muted style={{ textAlign: "right", paddingRight: 52 }}>
          Sets
        </Copy>
        <ReorderList
          keys={w.exercises.map((x) => x.id)}
          label={(id) => exerciseName(id)}
          onMove={(id, to) => A.moveExerciseTo(w.id, id, to)}
          renderRow={(id, grip) => {
            const x = w.exercises.find((e) => e.id === id)
            if (!x) return null
            const done = x.sets.filter(C.isDone).length
            return (
              <Line
                testID={`reorder-${id}`}
                style={{
                  gap: 8,
                  paddingVertical: 6,
                  borderBottomWidth: id === w.exercises.at(-1)?.id ? 0 : 1,
                  borderBottomColor: border(t.line, 0.5),
                }}
              >
                {grip}
                <Copy weight="medium" style={{ flex: 1 }}>
                  {exerciseName(id)}
                </Copy>
                <Copy
                  size={12}
                  style={{
                    color: done === x.sets.length && done ? t.fit : t.muted,
                    fontVariant: ["tabular-nums"],
                  }}
                >
                  {done}/{x.sets.length}
                </Copy>
                {/* Straight to first: the move people make most (the next
                    exercise to do), without a long drag. */}
                <IconTap
                  icon={ArrowUpToLine}
                  label={`Move ${exerciseName(id)} to the top`}
                  color={w.exercises[0]?.id === id ? t.line : t.muted}
                  onPress={() => {
                    if (w.exercises[0]?.id === id) return
                    feel.select()
                    A.moveExerciseTo(w.id, id, 0)
                  }}
                />
              </Line>
            )
          }}
        />
      </Sheet>
      {creating && (
        <ExerciseEditor
          key="new-exercise"
          open
          initialName={creating.name}
          onClose={() => setCreating(null)}
          onSaved={(e) => {
            if (creating.mode === "add") A.addExercises(w.id, [...picked, e.id])
            else A.replaceExercise(w.id, creating.mode, e.id)
          }}
        />
      )}
      {target && editing && (
        <SetEditor
          key={target.id}
          set={target}
          exercise={s.exercises.find(
            (e) =>
              e.id === w.exercises.find((x) => x.id === editing.we)?.exerciseId,
          )}
          open
          onClose={() => setEditing(null)}
          onSave={(patch) => A.updateSet(w.id, editing.we, editing.set, patch)}
          onDelete={() => deleteSet(editing.we, editing.set)}
        />
      )}
      <Sheet
        title={
          logged
            ? `${unfinished} set${unfinished === 1 ? "" : "s"} not done`
            : "No sets logged yet"
        }
        open={finish}
        onClose={() => setFinish(false)}
      >
        {logged ? (
          <>
            <Copy size={14} muted>
              Finish and save keeps the {logged} {logged === 1 ? "set" : "sets"}{" "}
              you logged; the {unfinished} unticked{" "}
              {unfinished === 1 ? "one is" : "ones are"} left out and shown as
              skipped.
            </Copy>
            <Button icon={Flag} onPress={() => finishWorkout("remove")}>
              Finish and save
            </Button>
          </>
        ) : (
          <Copy size={14} muted>
            Tick the sets you did, or mark every planned set done.
          </Copy>
        )}
        <Button tone="quiet" icon={Check} onPress={() => finishWorkout("done")}>
          Mark all done & finish
        </Button>
        <Button tone="quiet" onPress={() => setFinish(false)}>
          Keep logging
        </Button>
        {!logged && (
          <Button tone="danger" icon={Trash2} onPress={discard}>
            Discard workout
          </Button>
        )}
      </Sheet>
      {switchPick && (
        <StartWorkoutSheet
          onClose={() => setSwitchPick(false)}
          onPick={requestSwitch}
        />
      )}
      <Sheet
        title={switchTo ? `Switch to ${startLabel(switchTo)}?` : "Switch"}
        open={switchTo !== null}
        onClose={() => setSwitchTo(null)}
      >
        <Copy size={14} muted>
          You've logged {logged} {logged === 1 ? "set" : "sets"} in {w.name}.
          Kept sets stay in this workout; an exercise the new plan also has
          carries on from them.
        </Copy>
        <Button
          icon={Check}
          onPress={() => switchTo && applySwitch(switchTo, true)}
        >
          {`Keep ${logged} ${logged === 1 ? "set" : "sets"} & switch`}
        </Button>
        <Button
          tone="danger"
          icon={Trash2}
          onPress={() => switchTo && applySwitch(switchTo, false)}
        >
          {`Discard ${logged === 1 ? "it" : "them"} & switch`}
        </Button>
        <Button tone="quiet" onPress={() => setSwitchTo(null)}>
          Cancel
        </Button>
      </Sheet>
      <Sheet
        title={`${w.name} is still running`}
        open={resume}
        onClose={() => setResume(false)}
      >
        <Copy size={14} muted>
          Started {C.relDay(w.startedAt).toLowerCase()} · last set{" "}
          {C.fmtMin(
            (Date.now() - new Date(A.lastActivity(w)).getTime()) / 1000,
          )}{" "}
          ago
        </Copy>
        <Button onPress={() => finishWorkout("remove", A.lastActivity(w))}>
          Finish at last set time
        </Button>
        <Button tone="quiet" onPress={() => setResume(false)}>
          Resume
        </Button>
        <Button tone="danger" onPress={discard}>
          Discard
        </Button>
      </Sheet>
    </Screen>
  )
}
export function SetEditor({
  set,
  exercise,
  open,
  onClose,
  onSave,
  onDelete,
}: {
  set: WorkoutSet
  /** A timed exercise edits minutes and seconds, and speed or added weight. */
  exercise?: Exercise
  open: boolean
  onClose: () => void
  onSave: (patch: Partial<WorkoutSet>) => void
  onDelete: () => void
}) {
  // Weight is entered in this set's own unit (the settings unit until it is
  // switched here) and always stored in kg.
  const fallback = fitStore.use((s) => s.settings.units)
  const [unit, setUnit] = useState(set.unit ?? fallback)
  const t = useTheme(),
    [weight, setWeight] = useState(
      String(unit === "lb" ? A.kgToLb(set.weight) : set.weight),
    ),
    [reps, setReps] = useState(String(set.reps)),
    [kind, setKind] = useState(set.kind),
    timed = C.isTimed(exercise),
    secs = C.setSeconds(set),
    [mins, setMins] = useState(String(Math.floor(secs / 60))),
    [rest, setRest] = useState(String(secs % 60)),
    [speed, setSpeed] = useState(set.speedKmh ? String(set.speedKmh) : "")
  // The stored weight as the editor shows it in a unit. While the field
  // still shows exactly that, the stored kg is kept: flipping kg/lb back and
  // forth never drifts it (20 kg → 44.1 lb → 20.003 kg).
  const shown = (u: "kg" | "lb") =>
    String(u === "lb" ? A.kgToLb(set.weight) : set.weight)
  const kg = (v: string) =>
    v === shown(unit)
      ? set.weight
      : unit === "lb"
        ? A.lbToKg(Number(v))
        : Number(v)
  const switchUnit = (next: "kg" | "lb") => {
    if (next === unit) return
    const n = Number(weight)
    if (weight === shown(unit)) setWeight(shown(next))
    else if (Number.isFinite(n))
      setWeight(String(next === "lb" ? A.kgToLb(n) : A.lbToKg(n)))
    setUnit(next)
  }
  return (
    <Sheet title="Edit set" open={open} onClose={onClose}>
      <Segmented
        value={kind}
        onChange={setKind}
        options={(["working", "warmup", "drop", "failure"] as const).map(
          (value) => ({
            value,
            label: {
              working: "Working",
              warmup: "Warm-up",
              drop: "Drop",
              failure: "Failure",
            }[value],
          }),
        )}
      />
      {(timed
        ? [
            { label: "Minutes", value: mins, set: setMins, step: 1 },
            { label: "Seconds", value: rest, set: setRest, step: 15 },
            ...(exercise?.track === "speed"
              ? [
                  {
                    label: "Speed (km/h)",
                    value: speed,
                    set: setSpeed,
                    step: 0.5,
                  },
                ]
              : []),
            ...(exercise?.track === "weight"
              ? [
                  {
                    label: `Weight (${unit})`,
                    value: weight,
                    set: setWeight,
                    step: unit === "lb" ? 5 : 2.5,
                  },
                ]
              : []),
          ]
        : [
            {
              label: `Weight (${unit})`,
              value: weight,
              set: setWeight,
              step: unit === "lb" ? 5 : 2.5,
            },
            { label: "Reps", value: reps, set: setReps, step: 1 },
          ]
      ).map((row) => (
        <View key={row.label} style={{ gap: 8 }}>
          <Copy size={14} muted>
            {row.label}
          </Copy>
          <Line style={{ justifyContent: "center", gap: 16 }}>
            <IconTap
              size={44}
              icon={Minus}
              background={t.soft}
              label={`Less ${row.label}`}
              onPress={() =>
                row.set(String(Math.max(0, Number(row.value) - row.step)))
              }
            />
            <TextInput
              accessibilityLabel={row.label}
              value={row.value}
              onChangeText={row.set}
              keyboardType="decimal-pad"
              style={{
                width: 100,
                height: 56,
                fontFamily: fonts.semibold,
                fontSize: 30,
                textAlign: "center",
                color: t.text,
              }}
            />
            <IconTap
              size={44}
              icon={Plus}
              background={t.soft}
              label={`More ${row.label}`}
              onPress={() => row.set(String(Number(row.value) + row.step))}
            />
          </Line>
          {row.label.startsWith("Weight") && (
            <View style={{ alignItems: "center", gap: 8 }}>
              <View style={{ width: 160 }}>
                <Segmented
                  value={unit}
                  onChange={switchUnit}
                  options={[
                    { value: "kg", label: "kg" },
                    { value: "lb", label: "lb" },
                  ]}
                />
              </View>
              {unit === "lb" && Number.isFinite(Number(weight)) && (
                <Copy size={12} muted>
                  = {C.kgShort(Math.round(kg(weight) * 10) / 10)} kg, saved in
                  kg
                </Copy>
              )}
            </View>
          )}
        </View>
      ))}
      <PinnedFooter>
        <Button
          onPress={() => {
            if (timed) {
              const m = Number(mins || 0),
                sec = Number(rest || 0),
                total = Math.round(m * 60 + sec),
                kmh = speed === "" ? undefined : Number(speed)
              if (
                !Number.isFinite(total) ||
                total <= 0 ||
                total > 86400 ||
                sec >= 60 ||
                (kmh !== undefined && !(kmh >= 0 && kmh <= 60)) ||
                !Number.isFinite(Number(weight))
              ) {
                toast.error("Enter a time, and seconds under 60")
                return
              }
              onSave({
                kind,
                reps: 0,
                durationSec: total,
                weight: exercise?.track === "weight" ? kg(weight) : set.weight,
                ...(exercise?.track === "weight" ? { unit } : {}),
                ...(exercise?.track === "speed" ? { speedKmh: kmh } : {}),
              })
              onClose()
              return
            }
            if (
              !Number.isFinite(Number(weight)) ||
              Number(weight) < 0 ||
              !Number.isInteger(Number(reps)) ||
              Number(reps) < 0
            ) {
              toast.error("Enter valid weight and reps")
              return
            }
            onSave({ weight: kg(weight), reps: Number(reps), kind, unit })
            onClose()
          }}
        >
          Save
        </Button>
      </PinnedFooter>
      <Button
        tone="danger"
        onPress={() => {
          onDelete()
          onClose()
        }}
      >
        Delete set
      </Button>
    </Sheet>
  )
}
