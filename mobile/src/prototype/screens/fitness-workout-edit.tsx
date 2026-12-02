// Editing a finished workout where it is shown (view and edit are one
// display): a pencil on the "when" line opens its day and times (and name)
// in place; a pencil on the Exercises heading turns the set chips into
// steppers, with a missed set, a wrong set and whole lifts added or taken
// out. Each edit saves as it is made and the header's mark says so; a
// removed set can be put back from the line that says it went, and a lift
// with all its sets asks first. Toasts stay for habit and task ticks.
import * as A from "@domain/fitness/actions"
import * as C from "@domain/fitness/calc"
import { muscleLabel, type Workout } from "@domain/fitness/data"
import * as E from "@domain/fitness/edit"
import { fitStore } from "@domain/fitness/store"
import {
  CalendarClock,
  Check,
  Pencil,
  Plus,
  Trash2,
  X,
} from "lucide-react-native"
import { useEffect, useState } from "react"
import { useWindowDimensions, View } from "react-native"
import type { AutosaveState } from "../autosave"
import { Stepper } from "../fitness-controls"
import { feel } from "../motion"
import { Copy, Frame, IconTap, Line, SmallButton, Tap } from "../native-kit"
import { useTheme } from "../theme"
import { TimeInput } from "../time-input"
import { Button, confirm, DateField, Field, Sheet } from "../ui"

/** How long a removed set can still be put back. */
export const UNDO_MS = 8000

/** The header's mark for this page's edits: "Saved" after each one, or why
 * the last one could not be saved. */
export function useEditMark() {
  const [count, setCount] = useState(0),
    [reason, setReason] = useState<string | null>(null)
  const state: AutosaveState = reason
    ? { kind: "invalid", reason }
    : count
      ? { kind: "saved", count }
      : { kind: "idle" }
  return {
    state,
    saved: () => {
      setReason(null)
      setCount((n) => n + 1)
    },
    refused: (why: string) => setReason(why),
    clear: () => setReason(null),
  }
}
export type EditMark = ReturnType<typeof useEditMark>

const fmtWhen = (w: Workout) => {
  const start = new Date(w.startedAt)
  const day = start.toLocaleDateString("en-PH", {
    weekday: "long",
    month: "short",
    day: "numeric",
  })
  const time = (iso: string) =>
    new Date(iso).toLocaleTimeString("en-PH", {
      hour: "numeric",
      minute: "2-digit",
    })
  return w.endedAt
    ? `${day} · ${time(w.startedAt)} – ${time(w.endedAt)}`
    : `${day} · ${time(w.startedAt)}`
}

/** The workout's day and times, with the pencil that edits them (and its
 * name, where the page has no name field of its own) in place. */
export function WhenLine({
  w,
  mark,
  withName,
  suffix,
  onMoved,
}: {
  w: Workout
  mark: EditMark
  withName: boolean
  /** Said after the times ("logged from chat"). */
  suffix?: string
  /** It moved: the page refreshes what it read for the old window. */
  onMoved?: (w: Workout) => void
}) {
  const t = useTheme(),
    [open, setOpen] = useState(false),
    [when, setWhen] = useState(() => E.whenOf(w)),
    [name, setName] = useState(w.name)
  // Reopened: start from what is stored, not a refused draft.
  // biome-ignore lint/correctness/useExhaustiveDependencies: on opening only
  useEffect(() => {
    if (!open) return
    setWhen(E.whenOf(w))
    setName(w.name)
    mark.clear()
  }, [open])
  const check = E.timing(when)
  const move = (next: E.When) => {
    setWhen(next)
    const r = E.retimeWorkout(w.id, next)
    if (!r.ok) return mark.refused(r.reason)
    const moved = fitStore.get().workouts.find((x) => x.id === w.id)
    if (moved && moved.startedAt !== w.startedAt) onMoved?.(moved)
    mark.saved()
  }
  if (!open)
    return (
      <Line style={{ gap: 8 }}>
        <CalendarClock size={16} color={t.muted} />
        <Copy size={14} muted style={{ flex: 1 }}>
          {fmtWhen(w)}
          {suffix ?? ""}
        </Copy>
        <IconTap
          size={36}
          icon={Pencil}
          label={withName ? "Edit name, day and time" : "Edit day and time"}
          onPress={() => setOpen(true)}
        />
      </Line>
    )
  return (
    <Frame style={{ padding: 16, gap: 4 }}>
      <Line style={{ justifyContent: "space-between" }}>
        <Line style={{ gap: 8, flexShrink: 1 }}>
          <CalendarClock size={16} color={t.fit} />
          <Copy weight="semibold">
            {withName ? "Name, day and time" : "Day and time"}
          </Copy>
        </Line>
        <IconTap
          size={40}
          icon={Check}
          color={t.fit}
          label="Done editing the day and time"
          onPress={() => setOpen(false)}
        />
      </Line>
      {withName && (
        <Field
          label="Workout name"
          value={name}
          maxLength={80}
          onChangeText={(v) => {
            setName(v)
            // A blank name is never stored; the old one stays.
            if (E.renameWorkout(w.id, v)) mark.saved()
          }}
          onBlur={() =>
            setName(
              fitStore.get().workouts.find((x) => x.id === w.id)?.name ??
                w.name,
            )
          }
        />
      )}
      <DateField
        label="Day"
        value={when.day}
        maximumDate={E.today()}
        onChangeText={(day) => move({ ...when, day })}
      />
      <Line style={{ gap: 12, alignItems: "flex-end" }}>
        <View style={{ flex: 1, gap: 6 }}>
          <Copy size={12} weight="medium" muted>
            Started
          </Copy>
          <TimeInput
            field
            label="Start time"
            value={when.start}
            onChange={(start) => move({ ...when, start })}
          />
        </View>
        <View style={{ flex: 1, gap: 6 }}>
          <Copy size={12} weight="medium" muted>
            Ended
          </Copy>
          <TimeInput
            field
            label="End time"
            value={when.end}
            onChange={(end) => move({ ...when, end })}
          />
        </View>
      </Line>
      <View accessibilityLiveRegion="polite" style={{ marginTop: 8 }}>
        <Copy size={12} style={{ color: check.ok ? t.muted : t.warn }}>
          {check.ok
            ? `${C.fmtMin((Date.parse(check.endedAt) - Date.parse(check.startedAt)) / 1000)} long${
                when.end < when.start ? " · ends the next day" : ""
              }`
            : `${check.reason} — not saved`}
        </Copy>
      </View>
    </Frame>
  )
}

/** "Removed set 2 · Undo", where the set was (never a toast). */
function UndoLine({ text, onUndo }: { text: string; onUndo: () => void }) {
  const t = useTheme()
  return (
    <View accessibilityLiveRegion="polite">
      <Line
        style={{
          gap: 8,
          paddingLeft: 12,
          paddingRight: 4,
          minHeight: 44,
          borderRadius: 12,
          backgroundColor: t.soft,
        }}
      >
        <Copy size={14} style={{ flex: 1 }}>
          {text}
        </Copy>
        <Tap
          label={`Undo: ${text}`}
          onPress={onUndo}
          style={{ paddingHorizontal: 12, paddingVertical: 10 }}
        >
          <Copy size={14} weight="semibold" style={{ color: t.fit }}>
            Undo
          </Copy>
        </Tap>
      </Line>
    </View>
  )
}

/** The exercises with every set's numbers as steppers. */
export function EditableSets({ w, mark }: { w: Workout; mark: EditMark }) {
  const s = fitStore.use((s) => s),
    t = useTheme(),
    [removed, setRemoved] = useState<(E.RemovedSet & { text: string }) | null>(
      null,
    ),
    [picking, setPicking] = useState(false),
    // Two steppers side by side clip a weight like 182.5 on the narrowest
    // phones: there they stack.
    narrow = useWindowDimensions().width < 360
  useEffect(() => {
    if (!removed) return
    const id = setTimeout(() => setRemoved(null), UNDO_MS)
    return () => clearTimeout(id)
  }, [removed])
  const changed = (ok: boolean) => {
    if (ok) mark.saved()
  }
  return (
    <View style={{ gap: 12 }}>
      {w.exercises.map((we) => {
        const ex = s.exercises.find((e) => e.id === we.exerciseId),
          timed = C.isTimed(ex)
        let n = 0
        return (
          <Frame key={we.id} style={{ padding: 16, gap: 12 }}>
            <Line style={{ justifyContent: "space-between", gap: 8 }}>
              <Copy weight="semibold" style={{ flex: 1 }}>
                {ex?.name}
              </Copy>
              <IconTap
                size={40}
                icon={Trash2}
                color={t.bad}
                label={`Remove ${ex?.name ?? "exercise"} from this workout`}
                onPress={() =>
                  confirm(
                    `Remove ${ex?.name ?? "this exercise"}?`,
                    `Its ${we.sets.length} set${we.sets.length === 1 ? "" : "s"} leave this workout; totals and PRs are recomputed.`,
                    () => changed(E.removeDoneExercise(w.id, we.id)),
                    "Remove",
                  )
                }
              />
            </Line>
            {we.sets.map((x) => {
              const working = C.isWorking(x),
                label = working ? `Set ${++n}` : "Warm-up",
                unit = x.unit ?? s.settings.units,
                shown = unit === "lb" ? A.kgToLb(x.weight) : x.weight
              return (
                <View
                  key={x.id}
                  style={{
                    gap: 8,
                    paddingTop: 12,
                    borderTopWidth: 1,
                    borderColor: t.line,
                  }}
                >
                  <Line style={{ justifyContent: "space-between" }}>
                    <Copy
                      size={13}
                      weight="medium"
                      style={{ color: working ? t.text : t.warn }}
                    >
                      {label}
                    </Copy>
                    <IconTap
                      size={36}
                      icon={X}
                      label={`Remove ${label.toLowerCase()} of ${ex?.name ?? "this exercise"}`}
                      onPress={() => {
                        const r = E.removeDoneSet(w.id, we.id, x.id)
                        if (!r) return
                        feel.tap()
                        setRemoved({
                          ...r,
                          text: `Removed ${label.toLowerCase()} · ${E.setLabel(x, timed, s.settings.units)}`,
                        })
                        mark.saved()
                      }}
                    />
                  </Line>
                  {timed ? (
                    <Stepper
                      compact
                      label="Time"
                      unit="s"
                      step={15}
                      decimals={0}
                      max={E.SET_LIMITS.durationSec.max}
                      value={C.setSeconds(x)}
                      onChange={(v) =>
                        changed(E.editSet(w.id, we.id, x.id, "durationSec", v))
                      }
                    />
                  ) : (
                    <View
                      style={{
                        flexDirection: narrow ? "column" : "row",
                        gap: 12,
                      }}
                    >
                      <View style={narrow ? undefined : { flex: 1 }}>
                        <Stepper
                          compact
                          label={`Weight (${unit})`}
                          step={unit === "lb" ? 5 : 2.5}
                          max={unit === "lb" ? 4400 : 2000}
                          value={shown}
                          onChange={(v) =>
                            changed(
                              E.editSet(
                                w.id,
                                we.id,
                                x.id,
                                "weight",
                                unit === "lb" ? A.lbToKg(v) : v,
                              ),
                            )
                          }
                        />
                      </View>
                      <View style={narrow ? undefined : { flex: 1 }}>
                        <Stepper
                          compact
                          label="Reps"
                          step={1}
                          decimals={0}
                          max={E.SET_LIMITS.reps.max}
                          value={x.reps}
                          onChange={(v) =>
                            changed(E.editSet(w.id, we.id, x.id, "reps", v))
                          }
                        />
                      </View>
                    </View>
                  )}
                </View>
              )
            })}
            {removed?.weId === we.id && (
              <UndoLine
                text={removed.text}
                onUndo={() => {
                  if (E.restoreRemovedSet(removed)) mark.saved()
                  setRemoved(null)
                }}
              />
            )}
            <View style={{ alignSelf: "flex-start" }}>
              <SmallButton
                quiet
                icon={Plus}
                label={`Add a set to ${ex?.name ?? "this exercise"}`}
                onPress={() => changed(!!E.addDoneSet(w.id, we.id))}
              >
                Add set
              </SmallButton>
            </View>
          </Frame>
        )
      })}
      <Button tone="quiet" icon={Plus} onPress={() => setPicking(true)}>
        Add exercise
      </Button>
      <AddExercisesSheet
        open={picking}
        onClose={() => setPicking(false)}
        onAdd={(ids) => {
          const added = E.addDoneExercises(w.id, ids)
          setPicking(false)
          if (added.length) {
            feel.tap()
            mark.saved()
          }
        }}
        exclude={w.exercises.map((e) => e.exerciseId)}
      />
    </View>
  )
}

function AddExercisesSheet({
  open,
  onClose,
  onAdd,
  exclude,
}: {
  open: boolean
  onClose: () => void
  onAdd: (ids: string[]) => void
  exclude: string[]
}) {
  const s = fitStore.use((s) => s),
    t = useTheme(),
    [query, setQuery] = useState(""),
    [picked, setPicked] = useState<string[]>([])
  useEffect(() => {
    if (open) return
    setQuery("")
    setPicked([])
  }, [open])
  const rows = C.liveExercises(s).filter(
    (e) =>
      !e.archived && !exclude.includes(e.id) && C.exerciseMatches(e, query),
  )
  return (
    <Sheet
      title="Add exercises"
      open={open}
      onClose={onClose}
      footer={
        <Button
          icon={Plus}
          disabled={!picked.length}
          onPress={() => onAdd(picked)}
        >
          {picked.length
            ? `Add ${picked.length} exercise${picked.length === 1 ? "" : "s"}`
            : "Pick exercises to add"}
        </Button>
      }
    >
      <Field
        label="Search exercises"
        value={query}
        onChangeText={setQuery}
        placeholder="Bench, squat, plank…"
        clearButtonMode="while-editing"
      />
      {rows.map((e) => {
        const on = picked.includes(e.id)
        return (
          <Tap
            key={e.id}
            label={`${on ? "Unpick" : "Pick"} ${e.name}`}
            onPress={() =>
              setPicked(
                on ? picked.filter((x) => x !== e.id) : [...picked, e.id],
              )
            }
            style={{ paddingVertical: 8, minHeight: 44 }}
          >
            <Line>
              <View
                style={{
                  width: 24,
                  height: 24,
                  borderRadius: 6,
                  borderWidth: 1,
                  borderColor: on ? t.fit : t.line,
                  backgroundColor: on ? t.fit : "transparent",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                {on && <Check size={16} color={t.bg} />}
              </View>
              <View style={{ flex: 1 }}>
                <Copy weight="medium">{e.name}</Copy>
                <Copy size={12} muted>
                  {muscleLabel(e.muscle)} · {e.equipment}
                </Copy>
              </View>
            </Line>
          </Tap>
        )
      })}
      {!rows.length && (
        <Copy size={14} muted style={{ paddingVertical: 12 }}>
          No exercise matches “{query.trim()}”.
        </Copy>
      )}
    </Sheet>
  )
}
