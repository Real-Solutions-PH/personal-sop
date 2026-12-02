"use client"
// Editing a finished workout where it is shown: its sets, its lifts, its
// name and its time. Everything derived from it (totals, PRs, progression,
// the week's sessions) is read from the store by calc.ts, so an edit here
// shows up everywhere with no second calculation; the active-kcal estimate
// is stored, so each edit re-runs the same estimate finishing ran.
import { uid } from "../lib/store"
import * as A from "./actions"
import { setSeconds } from "./calc"
import type { Workout, WorkoutExercise, WorkoutSet } from "./data"
import { workoutKcal } from "./runs"
import { fitStore } from "./store"

/** The longest a workout can run once moved: a typo, not a session. */
export const MAX_WORKOUT_HOURS = 12

const find = (id: string) => fitStore.get().workouts.find((w) => w.id === id)
const exerciseOf = (workoutId: string, weId: string) =>
  find(workoutId)?.exercises.find((e) => e.id === weId)

/** Only a finished workout is edited here; the one in progress has the
 * live logger. */
export const editable = (w: Workout | undefined): w is Workout =>
  w?.status === "finished"

/** Re-run the estimate finishing made: the sets and the length changed. */
function reestimate(id: string) {
  fitStore.set((s) => ({
    ...s,
    workouts: s.workouts.map((w) =>
      w.id === id ? { ...w, kcal: workoutKcal(s, w) } : w,
    ),
  }))
}

// ------------------------------------------------------------------- time

/** A workout's day and clock times as the person reads them (local). */
export interface When {
  /** ``YYYY-MM-DD`` */
  day: string
  /** ``HH:mm`` */
  start: string
  /** ``HH:mm``; earlier than the start means it ran past midnight. */
  end: string
}
const pad = (n: number) => String(n).padStart(2, "0")
const localDay = (d: Date) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const localClock = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`

/** Today's local day, the latest a finished workout can be moved to. */
export const today = (now: Date = new Date()) => localDay(now)

export function whenOf(w: Workout): When {
  const start = new Date(w.startedAt),
    end = new Date(w.endedAt ?? w.startedAt)
  return {
    day: localDay(start),
    start: localClock(start),
    end: localClock(end),
  }
}

export type Timing =
  | { ok: true; startedAt: string; endedAt: string }
  | { ok: false; reason: string }

/** The instants a ``When`` names, or why it can't be a finished workout. */
export function timing(when: When, now: Date = new Date()): Timing {
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(when.day),
    s = /^(\d{1,2}):(\d{2})$/.exec(when.start),
    e = /^(\d{1,2}):(\d{2})$/.exec(when.end)
  if (!day || !s || !e) return { ok: false, reason: "Pick a day and times" }
  const [y, m, d] = [Number(day[1]), Number(day[2]) - 1, Number(day[3])]
  const start = new Date(y, m, d, Number(s[1]), Number(s[2]))
  let end = new Date(y, m, d, Number(e[1]), Number(e[2]))
  // An end before the start is the next morning: a late session.
  const overnight = end < start
  if (overnight) end = new Date(y, m, d + 1, Number(e[1]), Number(e[2]))
  const span = end.getTime() - start.getTime()
  if (span === 0) return { ok: false, reason: "It ends when it starts" }
  if (span > MAX_WORKOUT_HOURS * 3_600_000)
    return {
      ok: false,
      reason: overnight
        ? "It ends before it starts"
        : `Longer than ${MAX_WORKOUT_HOURS} hours`,
    }
  if (end > now) return { ok: false, reason: "It can't end in the future" }
  return {
    ok: true,
    startedAt: start.toISOString(),
    endedAt: end.toISOString(),
  }
}

/** Move a finished workout. Its sets' tick times move with its start, so
 * the order they were done in and their offsets into the session hold. */
export function retimeWorkout(id: string, when: When): Timing {
  const t = timing(when)
  const w = find(id)
  if (!t.ok) return t
  if (!editable(w))
    return { ok: false, reason: "Only a finished workout can be moved" }
  if (t.startedAt === w.startedAt && t.endedAt === w.endedAt) return t
  const shift = Date.parse(t.startedAt) - Date.parse(w.startedAt)
  const moved = (iso: string) => new Date(Date.parse(iso) + shift).toISOString()
  fitStore.set((s) => ({
    ...s,
    workouts: s.workouts
      .map((x) =>
        x.id !== id
          ? x
          : {
              ...x,
              startedAt: t.startedAt,
              endedAt: t.endedAt,
              exercises: x.exercises.map((e) => ({
                ...e,
                sets: e.sets.map((st) =>
                  st.completedAt
                    ? { ...st, completedAt: moved(st.completedAt) }
                    : st,
                ),
              })),
            },
      )
      .sort((a, b) => a.startedAt.localeCompare(b.startedAt)),
  }))
  reestimate(id)
  return t
}

/** A new name; blank keeps the old one. Renaming carries its kept
 * template along (``updateWorkoutMeta``). Returns whether it changed. */
export function renameWorkout(id: string, name: string): boolean {
  const w = find(id),
    next = name.trim()
  if (!w || !next || next === w.name) return false
  A.updateWorkoutMeta(id, { name: next })
  return true
}

// ------------------------------------------------------------------- sets

/** What a set's numbers can be changed to. Weight is kilograms. */
export type SetField = "weight" | "reps" | "durationSec"
export const SET_LIMITS: Record<SetField, { min: number; max: number }> = {
  weight: { min: 0, max: 2000 },
  reps: { min: 0, max: 1000 },
  durationSec: { min: 0, max: 86_400 },
}
const clamp = (f: SetField, v: number) =>
  Math.min(SET_LIMITS[f].max, Math.max(SET_LIMITS[f].min, v))

/** Change one number on one set of a finished workout. Only that set
 * changes (the live logger carries a first-set weight to open sets; a
 * finished workout has none open). */
export function editSet(
  workoutId: string,
  weId: string,
  setId: string,
  field: SetField,
  value: number,
): boolean {
  if (!editable(find(workoutId)) || !Number.isFinite(value)) return false
  const st = exerciseOf(workoutId, weId)?.sets.find((x) => x.id === setId)
  if (!st) return false
  const v =
    field === "weight"
      ? Math.round(clamp(field, value) * 1000) / 1000
      : Math.round(clamp(field, value))
  const current = field === "durationSec" ? setSeconds(st) : st[field]
  if (v === current) return false
  A.updateSet(workoutId, weId, setId, { [field]: v })
  reestimate(workoutId)
  return true
}

/** A missed set, logged afterwards: a copy of the last working set, done
 * at the workout's end so every total counts it. */
export function addDoneSet(
  workoutId: string,
  weId: string,
): WorkoutSet | undefined {
  const w = find(workoutId)
  if (!editable(w) || !exerciseOf(workoutId, weId)) return undefined
  const set = A.addSet(workoutId, weId)
  A.updateSet(workoutId, weId, set.id, { completedAt: w.endedAt })
  reestimate(workoutId)
  return { ...set, completedAt: w.endedAt }
}

export interface RemovedSet {
  workoutId: string
  weId: string
  set: WorkoutSet
  index: number
}

/** Remove a set; what comes back puts it back with ``restoreRemovedSet``. */
export function removeDoneSet(
  workoutId: string,
  weId: string,
  setId: string,
): RemovedSet | undefined {
  if (!editable(find(workoutId))) return undefined
  const r = A.removeSet(workoutId, weId, setId)
  if (!r) return undefined
  reestimate(workoutId)
  return { workoutId, weId, ...r }
}

/** Undo a removal: the same numbers in the same place, under a new id (the
 * server keeps the removed row as a tombstone, and a tombstone is never
 * written to again). */
export function restoreRemovedSet(r: RemovedSet): boolean {
  if (!exerciseOf(r.workoutId, r.weId)) return false
  A.restoreSet(r.workoutId, r.weId, {
    set: { ...r.set, id: uid() },
    index: r.index,
  })
  reestimate(r.workoutId)
  return true
}

// -------------------------------------------------------------- exercises

/** Lifts done but not logged: added with their planned sets, all done at
 * the workout's end (left open, nothing would count them). */
export function addDoneExercises(
  workoutId: string,
  exerciseIds: string[],
): WorkoutExercise[] {
  const w = find(workoutId)
  if (!editable(w) || !exerciseIds.length) return []
  const added = A.addExercises(workoutId, exerciseIds)
  for (const we of added)
    for (const st of we.sets)
      A.updateSet(workoutId, we.id, st.id, { completedAt: w.endedAt })
  reestimate(workoutId)
  return added
}

/** Take a lift out of a finished workout, with all its sets. */
export function removeDoneExercise(workoutId: string, weId: string): boolean {
  if (!editable(find(workoutId)) || !exerciseOf(workoutId, weId)) return false
  A.removeExercise(workoutId, weId)
  reestimate(workoutId)
  return true
}

/** What a set says it holds, in its own unit: "60 kg × 8", "135 lb × 5",
 * "1:30" for a timed set. */
export function setLabel(
  st: WorkoutSet,
  timed: boolean,
  fallbackUnit: "kg" | "lb",
): string {
  if (timed) {
    const sec = setSeconds(st)
    const m = Math.floor(sec / 60),
      r = sec % 60
    return m ? `${m}:${pad(r)}` : `${r} s`
  }
  const unit = st.unit ?? fallbackUnit
  const shown = unit === "lb" ? A.kgToLb(st.weight) : st.weight
  return `${shown.toLocaleString("en-US", { maximumFractionDigits: 2 })} ${unit} × ${st.reps}`
}
