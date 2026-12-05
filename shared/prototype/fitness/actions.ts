"use client"
import { dayKey } from "../lib/day"
import { derivedId } from "../lib/ids"
import { liveStore, startLive, stopLive } from "../lib/live"
import { uid } from "../lib/store"
import {
  budgetFor,
  defaultSeconds,
  exerciseHistory,
  exerciseNamed,
  isDone,
  isTimed,
  isWorking,
  labelForTime,
  setSeconds,
  suggestion,
  targetFor,
} from "./calc"
import {
  type Exercise,
  type FitnessSettings,
  FOODS,
  type Food,
  itemFromFood,
  type Macros,
  type MacroTarget,
  type Meal,
  type MealItem,
  type MealLabel,
  type MealSource,
  type NutrientLimits,
  type Recipe,
  type WeighIn,
  type Workout,
  type WorkoutExercise,
  type WorkoutPlace,
  type WorkoutSet,
  type WorkoutTemplate,
} from "./data"
import { workoutKcal } from "./runs"
import { starterRows } from "./starter"
import { fitStore } from "./store"

const now = () => new Date().toISOString()
export const WORKOUT_HREF = "/fitness/workout"
type FinishedListener = (w: Workout) => void
const finishedListeners = new Set<FinishedListener>()
export function onWorkoutFinished(cb: FinishedListener): () => void {
  finishedListeners.add(cb)
  return () => finishedListeners.delete(cb)
}
function patchWorkout(id: string, fn: (w: Workout) => Workout) {
  fitStore.set((s) => ({
    ...s,
    workouts: s.workouts.map((w) => (w.id === id ? slotted(w, fn(w)) : w)),
  }))
}
/** A workout exercise with the server slot it holds (hidden; see the
 * fitness sync mapper's header). */
type Slotted = WorkoutExercise & { position?: number }
/** The server keeps one row per (workout, position), and a removed row's
 * tombstone still holds its slot. So every exercise gets its slot the
 * moment it is added or moved, kept on the phone: a fresh one above the
 * highest this workout ever used. Slots taken when the sync engine first
 * pushed the row (they were left to the mapper before) were derived from
 * the list order, so a move, removal or switch made before the server
 * answered re-derived them onto a slot another row still held, and the
 * server refused the row (integrity_conflict): the exercise never saved. */
export function slotted(
  prev: Workout | undefined,
  next: Workout,
): Workout & { posHigh?: number } {
  const before = prev as (Workout & { posHigh?: number }) | undefined
  let high = before?.posHigh ?? -1
  for (const e of (before?.exercises ?? []) as Slotted[])
    if (e.position !== undefined) high = Math.max(high, e.position)
  for (const e of next.exercises as Slotted[])
    if (e.position !== undefined) high = Math.max(high, e.position)
  let last = Number.NEGATIVE_INFINITY,
    changed = false
  const exercises = (next.exercises as Slotted[]).map((e) => {
    if (e.position !== undefined && e.position > last) {
      last = e.position
      return e
    }
    changed = true
    last = ++high
    return { ...e, position: last }
  })
  const posHigh = Math.max(high, -1)
  if (!changed && (next as { posHigh?: number }).posHigh === posHigh)
    return next
  return { ...next, exercises, posHigh: posHigh < 0 ? undefined : posHigh }
}
function patchExercise(
  workoutId: string,
  weId: string,
  fn: (we: WorkoutExercise) => WorkoutExercise,
) {
  patchWorkout(workoutId, (w) => ({
    ...w,
    exercises: w.exercises.map((e) => (e.id === weId ? fn(e) : e)),
  }))
}
export function plannedSets(
  exerciseId: string,
  count = 3,
  /** A timed exercise's goal from its template, in seconds. */
  targetSec?: number,
): WorkoutSet[] {
  const s = fitStore.get()
  const ex = s.exercises.find((e) => e.id === exerciseId)
  const last = exerciseHistory(s, exerciseId).at(-1)
  if (isTimed(ex)) {
    // One timed set by default (a 20-minute walk), at the goal or last
    // time's length, keeping last time's speed or added weight.
    const prev = last?.we.sets.filter(isDone).at(-1)
    const sec = targetSec ?? (prev ? setSeconds(prev) : defaultSeconds(ex))
    const n = targetSec
      ? 1
      : Math.max(1, Math.min(count, last?.we.sets.length ?? 1))
    return Array.from({ length: n }, () => ({
      id: uid(),
      reps: 0,
      weight: ex?.track === "weight" ? (prev?.weight ?? 0) : 0,
      kind: "working" as const,
      durationSec: sec,
      ...(ex?.track === "speed" && prev?.speedKmh
        ? { speedKmh: prev.speedKmh }
        : {}),
    }))
  }
  const sug = suggestion(s, exerciseId)
  // Never done before: as many sets as planned (a split's 3, not 1).
  if (!ex || !last)
    return Array.from({ length: Math.max(count, 1) }, () => ({
      id: uid(),
      reps: ex?.repMin ?? 8,
      weight: 0,
      kind: "working" as const,
    }))
  const warm = last.we.sets
    .filter((x) => x.kind === "warmup")
    .map((x) => ({
      id: uid(),
      reps: x.reps,
      weight: x.weight,
      kind: x.kind,
      ...(x.unit ? { unit: x.unit } : {}),
    }))
  const work = last.we.sets.filter((x) => isWorking(x) && isDone(x))
  const n = Math.max(count, 1)
  const sets: WorkoutSet[] = Array.from({ length: n }, (_, i) => {
    const prev = work[Math.min(i, work.length - 1)]
    // Last time's unit carries on: a set logged in lb plans the next in lb.
    const unit = prev?.unit ? { unit: prev.unit } : {}
    if (sug.kind === "weight")
      return {
        id: uid(),
        reps: sug.reps,
        weight: sug.weight,
        kind: "working",
        ...unit,
      }
    return {
      id: uid(),
      reps: Math.min(ex.repMax, Math.max(prev?.reps ?? ex.repMin, sug.reps)),
      weight: prev?.weight ?? sug.weight,
      kind: "working",
      ...unit,
    }
  })
  return [...warm, ...sets]
}
export type StartFrom =
  | {
      from: "empty"
    }
  | {
      from: "template"
      templateId: string
    }
  | {
      from: "repeat"
      workoutId: string
    }
export type StartResult =
  | {
      ok: true
      workout: Workout
      /** A workout was already running: this is it, not a new one. The
       * caller offers to switch it to what was asked for (never a silent
       * resume, which left "Empty workout" opening the routine). */
      resumed?: true
    }
  | {
      ok: false
      reason: string
      href?: string
    }
export function startWorkout(opts: StartFrom): StartResult {
  const s = fitStore.get()
  const active = s.workouts.find(
    (w) => w.id === s.activeId && w.status === "in_progress",
  )
  if (active) return { ok: true, workout: active, resumed: true }
  const live = liveStore.get().live
  if (live && live.href !== WORKOUT_HREF)
    return {
      ok: false,
      reason: `“${live.label}” is running — finish it first.`,
      href: live.href,
    }
  const { name, templateId, items } = planOf(opts)
  const workout: Workout = slotted(undefined, {
    id: uid(),
    name,
    templateId,
    startedAt: now(),
    status: "in_progress",
    clientId: uid(),
    source: "live",
    exercises: items.map((it) => ({
      id: uid(),
      exerciseId: it.exerciseId,
      sets: plannedSets(it.exerciseId, it.sets, it.targetSec),
    })),
  })
  fitStore.set((st) => ({
    ...st,
    workouts: [...st.workouts, workout],
    activeId: workout.id,
    rest: null,
  }))
  startLive({ kind: "workout", label: liveLabel(workout), href: WORKOUT_HREF })
  return { ok: true, workout }
}
/** What a start from ``opts`` plans: its name, routine and exercises. */
function planOf(opts: StartFrom) {
  const s = fitStore.get()
  let name = "Workout"
  let templateId: string | undefined
  let items: {
    exerciseId: string
    sets: number
    targetSec?: number
  }[] = []
  if (opts.from === "template") {
    const t = s.templates.find((x) => x.id === opts.templateId)
    if (t) {
      name = t.name
      templateId = t.id
      items = t.items
    }
  } else if (opts.from === "repeat") {
    const src = s.workouts.find((x) => x.id === opts.workoutId)
    if (src) {
      name = src.name
      templateId = src.templateId
      items = src.exercises.map((e) => ({
        exerciseId: e.exerciseId,
        sets: e.sets.filter(isWorking).length || 3,
      }))
    }
  } else {
    const h = new Date().getHours()
    name =
      h < 12
        ? "Morning workout"
        : h < 17
          ? "Afternoon workout"
          : "Evening workout"
  }
  return { name, templateId, items }
}
/** Sets ticked in a workout: working and warm-up alike. */
export const loggedSets = (w: Workout) =>
  w.exercises.reduce((n, e) => n + e.sets.filter(isDone).length, 0)
/** Swap the running workout's plan for another routine, a past workout or
 * nothing, without ending it: the same workout keeps its start time, its
 * Live bar and its place on the server. ``keep`` keeps the sets already
 * ticked: an exercise the new plan also has takes them in place of as
 * many of its planned sets, and one it lacks stays at the top. Without
 * ``keep`` the old plan goes whole, ticked sets included. */
export function switchWorkout(
  workoutId: string,
  opts: StartFrom,
  keep: boolean,
): Workout | undefined {
  const w = fitStore
    .get()
    .workouts.find((x) => x.id === workoutId && x.status === "in_progress")
  if (!w) return undefined
  const plan = planOf(opts)
  const kept = keep
    ? w.exercises
        .map((e) => ({ ...e, sets: e.sets.filter(isDone) }))
        .filter((e) => e.sets.length)
    : []
  const used = new Set<string>()
  const planned = plan.items.map((it) => {
    const fresh = plannedSets(it.exerciseId, it.sets, it.targetSec)
    const k = kept.find(
      (e) => e.exerciseId === it.exerciseId && !used.has(e.id),
    )
    if (!k) return { id: uid(), exerciseId: it.exerciseId, sets: fresh }
    used.add(k.id)
    const done = k.sets.filter(isWorking).length
    return {
      ...k,
      sets: [...k.sets, ...fresh.filter(isWorking).slice(done)],
    }
  })
  patchWorkout(workoutId, (x) => ({
    ...x,
    name: plan.name,
    templateId: plan.templateId,
    exercises: [...kept.filter((e) => !used.has(e.id)), ...planned],
  }))
  if (!keep) fitStore.set((s) => ({ ...s, rest: null }))
  syncLive(workoutId)
  return fitStore.get().workouts.find((x) => x.id === workoutId)
}
function liveLabel(w: Workout) {
  const sets = w.exercises.flatMap((e) => e.sets.filter(isWorking))
  return `${w.name} · ${sets.filter(isDone).length}/${sets.length} sets`
}
function syncLive(workoutId: string) {
  const w = fitStore.get().workouts.find((x) => x.id === workoutId)
  const live = liveStore.get().live
  if (w?.status !== "in_progress" || live?.kind !== "workout") return
  liveStore.set({ live: { ...live, label: liveLabel(w) } })
}
export function toggleSet(workoutId: string, weId: string, setId: string) {
  let completed = false
  patchExercise(workoutId, weId, (we) => ({
    ...we,
    sets: we.sets.map((x) => {
      if (x.id !== setId) return x
      completed = !x.completedAt
      return { ...x, completedAt: x.completedAt ? undefined : now() }
    }),
  }))
  const s = fitStore.get()
  if (completed && s.activeId === workoutId) startRest()
  syncLive(workoutId)
  return completed
}
export function updateSet(
  workoutId: string,
  weId: string,
  setId: string,
  patch: Partial<Omit<WorkoutSet, "id">>,
) {
  patchExercise(workoutId, weId, (we) => {
    const first = we.sets.find(isWorking)
    // A new weight on the first working set carries to the open working
    // sets still on its old weight; ones already changed keep theirs.
    const weight = patch.weight
    const carry =
      first?.id === setId && weight !== undefined && weight !== first.weight
    return {
      ...we,
      sets: we.sets.map((x) =>
        x.id === setId
          ? { ...x, ...patch }
          : carry && isWorking(x) && !isDone(x) && x.weight === first.weight
            ? {
                ...x,
                weight,
                ...(patch.unit ? { unit: patch.unit } : {}),
              }
            : x,
      ),
    }
  })
  syncLive(workoutId)
}
export function addSet(workoutId: string, weId: string): WorkoutSet {
  const w = fitStore.get().workouts.find((x) => x.id === workoutId)
  const we = w?.exercises.find((e) => e.id === weId)
  const last = we?.sets.filter(isWorking).at(-1)
  const ex = fitStore.get().exercises.find((e) => e.id === we?.exerciseId)
  const set: WorkoutSet = isTimed(ex)
    ? {
        id: uid(),
        reps: 0,
        weight: last?.weight ?? 0,
        kind: "working",
        durationSec: last ? setSeconds(last) : defaultSeconds(ex),
        ...(last?.speedKmh ? { speedKmh: last.speedKmh } : {}),
        ...(last?.unit ? { unit: last.unit } : {}),
      }
    : {
        id: uid(),
        reps: last?.reps ?? 8,
        weight: last?.weight ?? 0,
        kind: "working",
        ...(last?.unit ? { unit: last.unit } : {}),
      }
  patchExercise(workoutId, weId, (e) => ({ ...e, sets: [...e.sets, set] }))
  syncLive(workoutId)
  return set
}
/** Remove a set; returns it with its place, so an undo can put it back. */
export function removeSet(
  workoutId: string,
  weId: string,
  setId: string,
): { set: WorkoutSet; index: number } | undefined {
  const we = fitStore
    .get()
    .workouts.find((x) => x.id === workoutId)
    ?.exercises.find((e) => e.id === weId)
  const index = we?.sets.findIndex((x) => x.id === setId) ?? -1
  if (!we || index < 0) return undefined
  const set = we.sets[index]
  patchExercise(workoutId, weId, (e) => ({
    ...e,
    sets: e.sets.filter((x) => x.id !== setId),
  }))
  syncLive(workoutId)
  return { set, index }
}
/** Undo a removed set: back in the place it had. */
export function restoreSet(
  workoutId: string,
  weId: string,
  removed: { set: WorkoutSet; index: number },
) {
  patchExercise(workoutId, weId, (e) => {
    if (e.sets.some((x) => x.id === removed.set.id)) return e
    const sets = [...e.sets]
    sets.splice(Math.min(removed.index, sets.length), 0, removed.set)
    return { ...e, sets }
  })
  syncLive(workoutId)
}
/** Kilograms from pounds, to the gram: rounding to the 0.1 kg the logger
 * shows would turn 135 lb into 134.9 lb on the way back. */
export const LB_TO_KG = 0.45359237
export const lbToKg = (lb: number) => Math.round(lb * LB_TO_KG * 1000) / 1000
export const kgToLb = (kg: number) => Math.round((kg / LB_TO_KG) * 10) / 10
export function addExercises(workoutId: string, exerciseIds: string[]) {
  const added = exerciseIds.map((exerciseId) => ({
    id: uid(),
    exerciseId,
    sets: plannedSets(exerciseId, 3),
  }))
  patchWorkout(workoutId, (w) => ({
    ...w,
    exercises: [...w.exercises, ...added],
  }))
  syncLive(workoutId)
  return added
}
export function removeExercise(workoutId: string, weId: string) {
  patchWorkout(workoutId, (w) => ({
    ...w,
    exercises: w.exercises.filter((e) => e.id !== weId),
  }))
  syncLive(workoutId)
}
export function moveExercise(workoutId: string, weId: string, dir: -1 | 1) {
  patchWorkout(workoutId, (w) => {
    const list = [...w.exercises]
    const i = list.findIndex((e) => e.id === weId)
    const j = i + dir
    if (i < 0 || j < 0 || j >= list.length) return w
    ;[list[i], list[j]] = [list[j], list[i]]
    return { ...w, exercises: list }
  })
}
/** Put an exercise at place ``to`` in the workout (0 = first): the ones
 * between slide over by one, as a dragged row's neighbours do. */
export function moveExerciseTo(workoutId: string, weId: string, to: number) {
  patchWorkout(workoutId, (w) => {
    const list = [...w.exercises]
    const i = list.findIndex((e) => e.id === weId)
    if (i < 0 || to < 0 || to >= list.length || to === i) return w
    const [moved] = list.splice(i, 1)
    list.splice(to, 0, moved)
    return { ...w, exercises: list }
  })
}
export function replaceExercise(
  workoutId: string,
  weId: string,
  exerciseId: string,
) {
  patchExercise(workoutId, weId, (e) => ({
    ...e,
    exerciseId,
    sets: plannedSets(exerciseId, e.sets.filter(isWorking).length || 3),
  }))
  syncLive(workoutId)
}
export function setExerciseNote(workoutId: string, weId: string, note: string) {
  patchExercise(workoutId, weId, (e) => ({ ...e, note }))
}
export function updateWorkoutMeta(
  id: string,
  patch: {
    name?: string
    notes?: string
  },
) {
  const before = fitStore.get().workouts.find((x) => x.id === id)
  patchWorkout(id, (w) => ({ ...w, ...patch }))
  if (patch.name !== undefined && before && !sameName(before.name, patch.name))
    rekeepAfterRename(id)
}
export function startRest(sec?: number) {
  fitStore.set((s) => {
    const d = sec ?? s.settings.restSec
    return {
      ...s,
      rest: {
        durationSec: d,
        endsAt: new Date(Date.now() + d * 1000).toISOString(),
      },
    }
  })
}
export function adjustRest(delta: number) {
  fitStore.set((s) => {
    if (!s.rest) return s
    const ends = new Date(s.rest.endsAt).getTime()
    // Taking time never goes past now or below zero, and the end and the
    // length move together: the server replays the same delta (an uneven
    // pair would sync as a fresh full-length timer).
    const d = Math.max(
      delta,
      -s.rest.durationSec,
      -Math.max(0, Math.ceil((ends - Date.now()) / 1000)),
    )
    return d
      ? {
          ...s,
          rest: {
            durationSec: s.rest.durationSec + d,
            endsAt: new Date(ends + d * 1000).toISOString(),
          },
        }
      : s
  })
}
export const skipRest = () => fitStore.set((s) => ({ ...s, rest: null }))
export function lastActivity(w: Workout): string {
  let t = w.startedAt
  for (const e of w.exercises)
    for (const x of e.sets)
      if (x.completedAt && x.completedAt > t) t = x.completedAt
  return t
}
export function finishWorkout(
  id: string,
  opts: {
    unfinished?: "remove" | "done"
    endAt?: string
  } = {},
): Workout | undefined {
  const endedAt = opts.endAt ?? now()
  patchWorkout(id, (w) => {
    const skipped =
      opts.unfinished === "done"
        ? []
        : w.exercises
            .map((e) => ({
              exerciseId: e.exerciseId,
              sets: e.sets.filter((x) => isWorking(x) && !x.completedAt).length,
            }))
            .filter((e) => e.sets > 0)
    return {
      ...w,
      ...(skipped.length ? { skipped } : {}),
      status: "finished" as const,
      endedAt,
      exercises: w.exercises
        .map((e) => ({
          ...e,
          sets:
            opts.unfinished === "done"
              ? e.sets.map((x) =>
                  x.completedAt ? x : { ...x, completedAt: endedAt },
                )
              : e.sets.filter((x) => x.completedAt),
        }))
        .filter((e) => e.sets.length),
    }
  })
  patchWorkout(id, (w) => ({ ...w, kcal: workoutKcal(fitStore.get(), w) }))
  keepAsTemplate(id)
  fitStore.set((s) => ({
    ...s,
    activeId: s.activeId === id ? null : s.activeId,
    rest: null,
  }))
  if (liveStore.get().live?.kind === "workout") stopLive()
  const w = fitStore.get().workouts.find((x) => x.id === id)
  if (w) for (const cb of finishedListeners) cb(w)
  return w
}
/** Steps Apple Health counted during a finished workout. */
export function updateWorkoutHealth(id: string, h: { steps: number }) {
  const w = fitStore.get().workouts.find((x) => x.id === id)
  if (!w || w.steps === h.steps) return
  patchWorkout(id, (x) => ({ ...x, steps: h.steps }))
}
/** The longest place name a workout keeps. */
export const PLACE_MAX = 80
/** Where a workout was trained; an empty name clears it. */
export function setWorkoutPlace(id: string, place: WorkoutPlace | null) {
  const name = (place?.name ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, PLACE_MAX)
  const w = fitStore.get().workouts.find((x) => x.id === id)
  if (!w) return
  if (!name) {
    if (!w.place) return
    patchWorkout(id, ({ place: _gone, ...rest }) => rest)
    return
  }
  const next: WorkoutPlace = {
    name,
    ...(place?.lat != null && place?.lon != null
      ? { lat: place.lat, lon: place.lon }
      : {}),
  }
  if (
    w.place?.name === next.name &&
    w.place?.lat === next.lat &&
    w.place?.lon === next.lon
  )
    return
  patchWorkout(id, (x) => ({ ...x, place: next }))
}
export function discardWorkout(id: string) {
  fitStore.set((s) => ({
    ...s,
    workouts: s.workouts.filter((w) => w.id !== id),
    activeId: s.activeId === id ? null : s.activeId,
    rest: s.activeId === id ? null : s.rest,
  }))
  if (liveStore.get().live?.kind === "workout") stopLive()
}
export function deleteWorkout(id: string): Workout | undefined {
  const w = fitStore.get().workouts.find((x) => x.id === id)
  fitStore.set((s) => ({
    ...s,
    workouts: s.workouts.filter((x) => x.id !== id),
  }))
  return w
}
export function restoreWorkout(w: Workout) {
  fitStore.set((s) => ({ ...s, workouts: [...s.workouts, w] }))
}
export function logWorkoutFromChat(input: {
  name: string
  day?: string
  exercises: {
    exercise: string
    sets: {
      reps: number
      weight: number
    }[]
  }[]
}): Workout {
  const day = input.day ?? dayKey()
  const start = new Date(`${day}T18:30:00`).toISOString()
  const exs = input.exercises.map((e) => {
    const state = fitStore.get()
    const found =
      state.exercises.find((x) => x.id === e.exercise && !x.mergedInto) ??
      exerciseNamed(state, e.exercise) ??
      upsertExercise({ name: e.exercise })
    return {
      id: uid(),
      exerciseId: found.id,
      sets: e.sets.map((x) => ({
        id: uid(),
        ...x,
        kind: "working" as const,
        completedAt: start,
      })),
    }
  })
  const w: Workout = {
    id: uid(),
    name: input.name,
    startedAt: start,
    endedAt: new Date(new Date(start).getTime() + 60 * 60000).toISOString(),
    status: "finished",
    exercises: exs,
    clientId: uid(),
    source: "chat",
  }
  w.kcal = workoutKcal(fitStore.get(), w)
  fitStore.set((s) => ({ ...s, workouts: [...s.workouts, w] }))
  for (const cb of finishedListeners) cb(w)
  return w
}
/** A built-in routine is never written: not online, not offline. */
const builtInTemplate = (id: string | undefined) =>
  id
    ? fitStore.get().templates.find((x) => x.id === id && x.builtIn)
    : undefined
/** A built-in exercise is never written either. */
const builtInExercise = (id: string | undefined) =>
  id
    ? fitStore.get().exercises.find((x) => x.id === id && x.builtIn)
    : undefined
export function upsertTemplate(
  t: Partial<WorkoutTemplate> & {
    name: string
  },
): WorkoutTemplate {
  const locked = builtInTemplate(t.id)
  if (locked) return locked
  const full: WorkoutTemplate = {
    id: t.id ?? uid(),
    name: t.name,
    items: t.items ?? [],
  }
  fitStore.set((s) => ({
    ...s,
    templates: s.templates.some((x) => x.id === full.id)
      ? s.templates.map((x) => (x.id === full.id ? full : x))
      : [...s.templates, full],
  }))
  return full
}
/** The id of the template a free workout was kept as: derived from the
 * workout that first created it, so it is unique to the person, the same
 * on every replay of the sync, and marks the template as one kept from a
 * log (a template the person built by hand never has such an id). */
const keptTemplateId = (workoutId: string) =>
  derivedId("logged-template", workoutId, "template")
const sameName = (a: string, b: string) =>
  a.trim().toLowerCase() === b.trim().toLowerCase()
/** A finished workout that came from no template becomes one of the
 * person's own templates: its exercises in order with their working-set
 * counts (warm-ups are not planned; weights are not stored, a start from
 * the template fills each exercise's last weights). The workout links to
 * it, so the Templates list says "last <day>". Logging a free workout of
 * the same name again updates that kept template rather than adding a
 * copy; a template the person made or copied by hand is never rewritten.
 * A workout started from a template (or repeated from one already kept)
 * has a templateId and adds nothing. Deleting it is the ordinary delete,
 * and a later log of that name keeps a fresh one. Only the live logger's
 * finish keeps one: a workout Fern logs from chat does not. */
function keepAsTemplate(workoutId: string) {
  const s = fitStore.get()
  const w = s.workouts.find((x) => x.id === workoutId)
  if (!w || w.templateId || w.status !== "finished") return
  const items = w.exercises
    .map((e) => ({
      exerciseId: e.exerciseId,
      sets: e.sets.filter(isWorking).length,
    }))
    .filter((it) => it.sets > 0)
  if (!items.length) return
  const kept = new Set(s.workouts.map((x) => keptTemplateId(x.id)))
  const prior = s.templates.find(
    (t) => !t.builtIn && kept.has(t.id) && sameName(t.name, w.name),
  )
  // A goal time the person gave a timed slot of it stays with its exercise.
  const goal = new Map(
    prior?.items.flatMap((it) =>
      it.targetSec ? [[it.exerciseId, it.targetSec] as const] : [],
    ),
  )
  const tpl = upsertTemplate({
    id: prior?.id ?? keptTemplateId(w.id),
    name: prior?.name ?? (w.name.trim().slice(0, 80) || "Workout"),
    items: items.map((it) => {
      const targetSec = goal.get(it.exerciseId)
      return targetSec ? { ...it, targetSec } : it
    }),
  })
  patchWorkout(workoutId, (x) => ({ ...x, templateId: tpl.id }))
}
/** A finished workout renamed on its summary ("Morning workout" to
 * "Upper") follows its kept template: the one it made is renamed, or it
 * joins a kept template that already has the new name (and the one it made
 * goes, when no other workout uses it). A workout linked to a template the
 * person chose keeps that link and leaves the template alone. */
function rekeepAfterRename(workoutId: string) {
  const s = fitStore.get()
  const w = s.workouts.find((x) => x.id === workoutId)
  if (!w?.templateId || w.status !== "finished") return
  const kept = new Set(s.workouts.map((x) => keptTemplateId(x.id)))
  if (!kept.has(w.templateId)) return
  const old = w.templateId
  patchWorkout(workoutId, ({ templateId: _, ...x }) => x)
  keepAsTemplate(workoutId)
  if (
    old === keptTemplateId(workoutId) &&
    !fitStore.get().workouts.some((x) => x.templateId === old)
  )
    deleteTemplate(old)
}
export function saveAsTemplate(
  workoutId: string,
  name?: string,
): WorkoutTemplate | undefined {
  const w = fitStore.get().workouts.find((x) => x.id === workoutId)
  if (!w) return
  return upsertTemplate({
    name: name ?? `${w.name} (copy)`,
    items: w.exercises.map((e) => ({
      exerciseId: e.exerciseId,
      sets: e.sets.filter(isWorking).length || 3,
    })),
  })
}
/** A routine of the person's own with the same slots as ``id`` (a built-in
 * one, typically, to customise); lands after their other routines. */
export function copyTemplate(id: string): WorkoutTemplate | undefined {
  const src = fitStore.get().templates.find((x) => x.id === id)
  if (!src) return
  return upsertTemplate({
    name: `${src.name.slice(0, 73)} (copy)`,
    items: src.items.map((it) => ({ ...it })),
  })
}
export function deleteTemplate(id: string): WorkoutTemplate | undefined {
  if (builtInTemplate(id)) return
  const t = fitStore.get().templates.find((x) => x.id === id)
  fitStore.set((s) => ({
    ...s,
    templates: s.templates.filter((x) => x.id !== id),
  }))
  return t
}
export function upsertExercise(
  e: Partial<Exercise> & {
    name: string
  },
): Exercise {
  const prior = e.id
    ? fitStore.get().exercises.find((x) => x.id === e.id)
    : undefined
  if (prior?.builtIn) return prior
  const full: Exercise = {
    id: e.id ?? uid(),
    name: e.name.trim(),
    equipment: e.equipment ?? "barbell",
    muscle: e.muscle ?? "chest",
    loadType: e.loadType ?? "weight",
    repMin: e.repMin ?? 8,
    repMax: e.repMax ?? 12,
    increment: e.increment ?? 2.5,
    archived: e.archived,
    // Only a merge writes these: an edit keeps them.
    ...(prior?.aliases?.length ? { aliases: prior.aliases } : {}),
    ...(prior?.mergedInto
      ? { mergedInto: prior.mergedInto, archived: true }
      : {}),
  }
  fitStore.set((s) => ({
    ...s,
    exercises: s.exercises.some((x) => x.id === full.id)
      ? s.exercises.map((x) => (x.id === full.id ? full : x))
      : [...s.exercises, full],
  }))
  return full
}
/** Adds the starter gym library and splits the account is missing (see
 * starterRows); returns how many of each were added. */
export function installStarter(owner: string): {
  exercises: number
  templates: number
} {
  const { exercises, templates } = starterRows(fitStore.get(), owner)
  if (exercises.length || templates.length)
    fitStore.set((s) => ({
      ...s,
      exercises: [...s.exercises, ...exercises],
      templates: [...s.templates, ...templates],
    }))
  return { exercises: exercises.length, templates: templates.length }
}
export function setExerciseArchived(id: string, archived: boolean) {
  if (builtInExercise(id)) return
  fitStore.set((s) => ({
    ...s,
    exercises: s.exercises.map((x) =>
      // A merged exercise stays archived: it only points at its survivor.
      x.id === id && !(x.mergedInto && !archived) ? { ...x, archived } : x,
    ),
  }))
}
/** How the sync engine sees a merge: flush pending edits before it, then
 * take the repointed workout and template rows as already synced (the
 * server's merge action moves them, so they are never pushed). Set by the
 * mobile live session; no-ops elsewhere. */
export interface SyncHooks {
  flush(): void
  adopt(entity: string, ids: string[]): void
}
const noHooks: SyncHooks = { flush: () => {}, adopt: () => {} }
let syncHooks: SyncHooks = noHooks
export function setSyncHooks(hooks: SyncHooks | null) {
  syncHooks = hooks ?? noHooks
}
const MAX_ALIASES = 20
/** The target's former names plus the source's name and former names, each
 * once (ignoring case, never the target's own name), newest 20 kept. */
function mergedAliases(target: Exercise, source: Exercise): string[] {
  const seen = new Set([target.name.trim().toLowerCase()]),
    out: string[] = []
  for (const a of [
    ...(target.aliases ?? []),
    source.name,
    ...(source.aliases ?? []),
  ].reverse()) {
    const name = a.trim()
    if (name && !seen.has(name.toLowerCase())) {
      seen.add(name.toLowerCase())
      out.push(name)
    }
  }
  return out.slice(0, MAX_ALIASES).reverse()
}
export type MergeResult =
  | { ok: true; target: Exercise }
  | { ok: false; reason: string }
/** Folds one exercise into another of the same type: every workout and
 * template slot moves to the target, the source is archived pointing at it,
 * and its name becomes one of the target's former names. One store write;
 * the server repeats it from the fitness.merge_exercises action. */
export function mergeExercises(
  sourceId: string,
  targetId: string,
): MergeResult {
  const s0 = fitStore.get(),
    source = s0.exercises.find((e) => e.id === sourceId),
    target = s0.exercises.find((e) => e.id === targetId)
  if (!source || !target)
    return { ok: false, reason: "That exercise is no longer here" }
  if (source.id === target.id)
    return { ok: false, reason: "Pick a different exercise to merge into" }
  if (source.builtIn)
    return { ok: false, reason: "Built-in exercises can't be merged away" }
  if (source.mergedInto)
    return { ok: false, reason: "That exercise was already merged" }
  if (target.mergedInto)
    return { ok: false, reason: "That exercise was merged into another one" }
  if (source.loadType !== target.loadType)
    return { ok: false, reason: "Only exercises of the same type can merge" }
  syncHooks.flush()
  // A built-in target is never written: it gains no alias (as on the server).
  const merged: Exercise = target.builtIn
    ? target
    : { ...target, aliases: mergedAliases(target, source) }
  const moved: string[] = [],
    slots: string[] = []
  fitStore.set((s) => ({
    ...s,
    workouts: s.workouts.map((w) =>
      w.exercises.some((we) => we.exerciseId === sourceId)
        ? {
            ...w,
            exercises: w.exercises.map((we) => {
              if (we.exerciseId !== sourceId) return we
              moved.push(we.id)
              return { ...we, exerciseId: targetId }
            }),
          }
        : w,
    ),
    templates: s.templates.map((t) =>
      !t.builtIn && t.items.some((i) => i.exerciseId === sourceId)
        ? {
            ...t,
            items: t.items.map((i, pos) => {
              if (i.exerciseId !== sourceId) return i
              // The template_item row id the sync mapper gives this slot.
              slots.push(derivedId("template-item", t.id, String(pos)))
              return { ...i, exerciseId: targetId }
            }),
          }
        : t,
    ),
    exercises: s.exercises.map((e) =>
      e.id === targetId
        ? merged
        : e.id === sourceId
          ? { ...e, archived: true, mergedInto: targetId }
          : e.mergedInto === sourceId
            ? { ...e, mergedInto: targetId }
            : e,
    ),
  }))
  // The source's own change goes out as the merge action itself.
  syncHooks.adopt("workout_exercise", moved)
  syncHooks.adopt("template_item", slots)
  return { ok: true, target: merged }
}
export function logWeighIn(
  weightKg: number,
  measuredAt?: string,
  note?: string,
  bodyFatPct?: number,
  waistCm?: number,
): WeighIn {
  const w: WeighIn = {
    id: uid(),
    weightKg: Math.round(weightKg * 10) / 10,
    measuredAt: measuredAt ?? now(),
    note,
    ...(bodyFatPct !== undefined
      ? { bodyFatPct: Math.round(bodyFatPct * 10) / 10 }
      : {}),
    ...(waistCm !== undefined
      ? { waistCm: Math.round(waistCm * 10) / 10 }
      : {}),
  }
  fitStore.set((s) => ({ ...s, weighIns: [...s.weighIns, w] }))
  return w
}
export function updateWeighIn(id: string, patch: Partial<Omit<WeighIn, "id">>) {
  fitStore.set((s) => ({
    ...s,
    weighIns: s.weighIns.map((w) => (w.id === id ? { ...w, ...patch } : w)),
  }))
}
export function deleteWeighIn(id: string): WeighIn | undefined {
  const w = fitStore.get().weighIns.find((x) => x.id === id)
  fitStore.set((s) => ({
    ...s,
    weighIns: s.weighIns.filter((x) => x.id !== id),
  }))
  return w
}
export function restoreWeighIn(w: WeighIn) {
  fitStore.set((s) => ({ ...s, weighIns: [...s.weighIns, w] }))
}
function scaleItem(it: MealItem, qty: number): MealItem {
  const f = it.qty > 0 ? qty / it.qty : 1
  return {
    ...it,
    qty,
    kcal: Math.round(it.kcal * f),
    protein: Math.round(it.protein * f),
    carbs: Math.round(it.carbs * f),
    fat: Math.round(it.fat * f),
  }
}
const WORD_NUM: Record<string, number> = {
  half: 0.5,
  kalahati: 0.5,
  one: 1,
  isang: 1,
  two: 2,
  dalawang: 2,
  three: 3,
  tatlong: 3,
}
/** "209+25-27g" is 207 g: a sum the person worked out in the box is
 * added up before reading. Only with a "+" in it, so a range ("2-3 eggs")
 * stays as written. */
export function addUpAmounts(text: string): string {
  return text.replace(/\d+(?:\.\d+)?(?:\s*[+-]\s*\d+(?:\.\d+)?)+/g, (expr) => {
    if (!expr.includes("+")) return expr
    const total = (expr.match(/[+-]?\s*\d+(?:\.\d+)?/g) ?? []).reduce(
      (sum, n) => sum + Number(n.replace(/\s/g, "")),
      0,
    )
    return total > 0 ? String(Math.round(total * 100) / 100) : expr
  })
}
export function parseMealText(raw: string): {
  items: MealItem[]
  confidence: number
  followUp?: Meal["followUp"]
} | null {
  const text = addUpAmounts(raw)
    .toLowerCase()
    .replace(/tapsilog/g, "tapa, garlic rice, egg")
    .replace(/longsilog/g, "longganisa, garlic rice, egg")
    .replace(/tocilog/g, "tocino, garlic rice, egg")
    .replace(/bangsilog/g, "bangus, garlic rice, egg")
  const items: MealItem[] = []
  const used = new Set<string>()
  const aliases = FOODS.flatMap((f) => f.aliases.map((a) => ({ a, f }))).sort(
    (x, y) => y.a.length - x.a.length,
  )
  let rest = text
  for (const { a, f } of aliases) {
    const i = rest.indexOf(a)
    if (i < 0 || used.has(f.key)) continue
    used.add(f.key)
    const before = rest.slice(Math.max(0, i - 14), i)
    const num = before.match(
      /(\d+(?:\.\d+)?)\s*(x|pcs?|cups?|scoops?|g|bowls?|plates?|cans?)?\s*(?:na|of)?\s*$/,
    )
    const word = before.match(
      /(half|kalahati|one|isang|two|dalawang|three|tatlong)\s*(?:cups?|na|of)?\s*$/,
    )
    let mult = 1
    const qtyGiven = num ? Number(num[1]) : word ? WORD_NUM[word[1]] : undefined
    // A weight scales by the serving's grams; a food with no stated weight
    // stays one serving. "100g sinigang" read as 100 bowls (32,000 kcal).
    const grams = f.unit === "g" ? f.qty : f.grams
    if (qtyGiven !== undefined && num?.[2] === "g")
      mult = grams ? qtyGiven / grams : 1
    else if (qtyGiven !== undefined)
      mult =
        f.unit === "g"
          ? qtyGiven > 20
            ? qtyGiven / f.qty
            : qtyGiven
          : qtyGiven / f.qty
    items.push(itemFromFood(f, Math.max(0.25, mult)))
    rest = rest.slice(0, i) + " ".repeat(a.length) + rest.slice(i + a.length)
  }
  if (!items.length) return null
  const riceGiven = /\d|half|isang|kalahati/.test(text)
  const hasRice = used.has("rice") || used.has("garlic-rice")
  return {
    items,
    confidence: Math.min(0.92, 0.6 + items.length * 0.08),
    followUp:
      hasRice && !riceGiven
        ? {
            question: "How much rice?",
            options: ["1 cup", "1.5 cups", "2 cups"],
          }
        : undefined,
  }
}
export function estimateMeal(
  raw: string,
  opts: {
    source?: MealSource
    photo?: boolean
    eatenAt?: string
    label?: MealLabel
  } = {},
): Meal | null {
  const parsed = parseMealText(raw)
  if (!parsed) return null
  const eatenAt = opts.eatenAt ?? now()
  const meal: Meal = {
    id: uid(),
    eatenAt,
    label: opts.label ?? labelForTime(new Date(eatenAt)),
    source: opts.source ?? "text",
    photo: opts.photo,
    rawInput: raw,
    status: "estimated",
    confidence: opts.photo ? parsed.confidence - 0.08 : parsed.confidence,
    items: parsed.items,
    followUp: parsed.followUp,
  }
  fitStore.set((s) => ({ ...s, meals: [...s.meals, meal] }))
  return meal
}
export function queueMealPhoto(hint = "", eatenAt?: string): Meal {
  const at = eatenAt ?? now()
  const meal: Meal = {
    id: uid(),
    eatenAt: at,
    label: labelForTime(new Date(at)),
    source: "photo",
    photo: true,
    rawInput: hint ? `Photo · “${hint}”` : "Photo",
    status: "pending_estimate",
    items: [],
  }
  fitStore.set((s) => ({ ...s, meals: [...s.meals, meal] }))
  return meal
}
export function runPendingEstimate(id: string): Meal | undefined {
  const m = fitStore.get().meals.find((x) => x.id === id)
  if (!m) return
  const parsed = parseMealText(m.rawInput) ?? {
    items: [
      itemFromFood(FOODS.find((f) => f.key === "turon") as Food),
      itemFromFood(FOODS.find((f) => f.key === "coffee") as Food),
    ],
    confidence: 0.64,
    followUp: undefined,
  }
  updateMeal(id, {
    status: "estimated",
    items: parsed.items,
    confidence: parsed.confidence,
    followUp: parsed.followUp,
  })
  return fitStore.get().meals.find((x) => x.id === id)
}
export function logMeal(input: {
  items: Omit<MealItem, "id">[]
  eatenAt?: string
  label?: MealLabel
  source?: MealSource
  rawInput?: string
}): Meal {
  const eatenAt = input.eatenAt ?? now()
  const meal: Meal = {
    id: uid(),
    eatenAt,
    label: input.label ?? labelForTime(new Date(eatenAt)),
    source: input.source ?? "manual",
    rawInput: input.rawInput ?? input.items.map((i) => i.name).join(", "),
    status: "confirmed",
    items: input.items.map((i) => ({ ...i, id: uid() })),
  }
  fitStore.set((s) => ({ ...s, meals: [...s.meals, meal] }))
  return meal
}
export function updateMeal(id: string, patch: Partial<Omit<Meal, "id">>) {
  fitStore.set((s) => ({
    ...s,
    meals: s.meals.map((m) => (m.id === id ? { ...m, ...patch } : m)),
  }))
}
export function confirmMeal(id: string) {
  updateMeal(id, { status: "confirmed", followUp: undefined })
}
export function setMealItemQty(mealId: string, itemId: string, qty: number) {
  const m = fitStore.get().meals.find((x) => x.id === mealId)
  if (!m) return
  updateMeal(mealId, {
    items: m.items.map((it) =>
      it.id === itemId ? scaleItem(it, Math.max(0, qty)) : it,
    ),
  })
}
export function setMealItemMacros(
  mealId: string,
  itemId: string,
  macros: Partial<
    Macros & {
      name: string
    }
  >,
) {
  const m = fitStore.get().meals.find((x) => x.id === mealId)
  if (!m) return
  updateMeal(mealId, {
    items: m.items.map((it) => (it.id === itemId ? { ...it, ...macros } : it)),
  })
}
export function addMealItem(
  mealId: string,
  item: string | Omit<MealItem, "id">,
): MealItem | undefined {
  const m = fitStore.get().meals.find((x) => x.id === mealId)
  if (!m) return
  const f =
    typeof item === "string" ? FOODS.find((x) => x.key === item) : undefined
  const it: MealItem = f
    ? itemFromFood(f)
    : { ...(item as Omit<MealItem, "id">), id: uid() }
  updateMeal(mealId, { items: [...m.items, it] })
  return it
}
export function removeMealItem(mealId: string, itemId: string) {
  const m = fitStore.get().meals.find((x) => x.id === mealId)
  if (!m) return
  updateMeal(mealId, { items: m.items.filter((i) => i.id !== itemId) })
}
export function answerFollowUp(mealId: string, option: string) {
  const m = fitStore.get().meals.find((x) => x.id === mealId)
  if (!m) return
  const cups = Number.parseFloat(option) || 1
  updateMeal(mealId, {
    followUp: undefined,
    confidence: Math.min(0.95, (m.confidence ?? 0.7) + 0.1),
    items: m.items.map((it) =>
      /rice/i.test(it.name)
        ? { ...scaleItem(it, cups), assumption: `${option}, you said` }
        : it,
    ),
  })
}
export function reestimateMeal(mealId: string, hint: string): boolean {
  const m = fitStore.get().meals.find((x) => x.id === mealId)
  const parsed = parseMealText(hint)
  if (!m || !parsed) return false
  updateMeal(mealId, {
    status: "estimated",
    items: parsed.items,
    confidence: parsed.confidence,
    followUp: parsed.followUp,
    rawInput: `${m.rawInput} · “${hint}”`,
  })
  return true
}
export function deleteMeal(id: string): Meal | undefined {
  const m = fitStore.get().meals.find((x) => x.id === id)
  fitStore.set((s) => ({ ...s, meals: s.meals.filter((x) => x.id !== id) }))
  return m
}
export function saveRecipe(
  name: string,
  items: Omit<MealItem, "id">[],
): Recipe {
  const recipe = { id: uid(), name: name.trim(), items }
  fitStore.set((s) => ({ ...s, recipes: [...s.recipes, recipe] }))
  return recipe
}
export function deleteRecipe(id: string) {
  fitStore.set((s) => ({
    ...s,
    recipes: s.recipes.filter((r) => r.id !== id),
  }))
}
export function restoreMeal(m: Meal) {
  fitStore.set((s) => ({ ...s, meals: [...s.meals, m] }))
}
export function duplicateMeal(id: string, day = dayKey()): Meal | undefined {
  const m = fitStore.get().meals.find((x) => x.id === id)
  if (!m) return
  const t = new Date()
  const d = new Date(`${day}T00:00:00`)
  d.setHours(t.getHours(), t.getMinutes())
  const copy: Meal = {
    ...m,
    id: uid(),
    eatenAt: d.toISOString(),
    status: "confirmed",
    followUp: undefined,
    items: m.items.map((i) => ({ ...i, id: uid() })),
  }
  fitStore.set((s) => ({ ...s, meals: [...s.meals, copy] }))
  return copy
}
/** The object without its undefined keys (a reset limit is absent, not
 * undefined, so stored rows compare equal after a sync round trip). */
const stripUndefined = <T extends object>(o: T): T =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T

export function setMacroTarget(m: Macros & NutrientLimits): MacroTarget {
  const today = dayKey()
  // One target per day: re-saving today edits today's row under its id, so
  // sync sends an edit rather than a create plus a delete of the same row.
  const same = fitStore.get().targets.find((x) => x.effectiveFrom === today)
  // Limits the caller leaves out carry over from the target in force, so
  // re-saving macros never resets them; a key set to undefined resets it.
  const prev = targetFor(fitStore.get(), today)
  const kept: NutrientLimits = prev
    ? {
        satFatMax: prev.satFatMax,
        sugarMax: prev.sugarMax,
        sodiumMax: prev.sodiumMax,
        fiberGoal: prev.fiberGoal,
        fiberSolubleGoal: prev.fiberSolubleGoal,
        fiberInsolubleGoal: prev.fiberInsolubleGoal,
      }
    : {}
  const t: MacroTarget = stripUndefined({
    ...kept,
    ...m,
    id: same?.id ?? uid(),
    effectiveFrom: today,
  })
  fitStore.set((s) => ({
    ...s,
    targets: [...s.targets.filter((x) => x.effectiveFrom !== today), t],
  }))
  return t
}
/** Sets the burned kcal added to `day`'s budget: a re-tap replaces the
 * amount (one row per day, same id), kcal <= 0 removes it. */
export function setBurnAdjustment(day: string, kcal: number) {
  fitStore.set((s) => {
    const rest = s.adjustments.filter((a) => a.day !== day)
    if (kcal <= 0) return { ...s, adjustments: rest }
    const id = s.adjustments.find((a) => a.day === day)?.id ?? uid()
    return { ...s, adjustments: [...rest, { id, day, kcal }] }
  })
}
export function updateSettings(patch: Partial<FitnessSettings>) {
  fitStore.set((s) => ({ ...s, settings: { ...s.settings, ...patch } }))
}
/** Set one weekday's routine slot (0 = Mon … 6 = Sun): a template id to
 * train that day, or null for a rest day. */
export function setScheduleDay(index: number, templateId: string | null) {
  fitStore.set((s) => {
    const schedule = [...s.schedule]
    schedule[index] = templateId
    return { ...s, schedule }
  })
}
/** Whether the person has a week set up (any training day). */
export function hasRoutine(schedule: (string | null)[]): boolean {
  return schedule.some((d) => d !== null)
}
/** A shared weekly routine was accepted: its workouts are already the
 * person's own templates (the server copied them). "replace" sets the week
 * to the shared one's days; "add" keeps the person's own week. */
export function applySharedWeek(
  week: (string | null)[],
  mode: "replace" | "add",
) {
  if (mode !== "replace" || week.length !== 7) return
  fitStore.set((s) => ({ ...s, schedule: [...week] }))
}
export function resetFitness() {
  if (liveStore.get().live?.kind === "workout") stopLive()
  fitStore.reset()
}
export function macrosLeftToday() {
  const s = fitStore.get()
  const t = budgetFor(s, dayKey())
  const eaten = s.meals
    .filter(
      (m) =>
        dayKey(new Date(m.eatenAt)) === dayKey() &&
        m.status !== "pending_estimate",
    )
    .flatMap((m) => m.items)
  const sum = eaten.reduce(
    (a, i) => ({
      kcal: a.kcal + i.kcal,
      protein: a.protein + i.protein,
      carbs: a.carbs + i.carbs,
      fat: a.fat + i.fat,
    }),
    { kcal: 0, protein: 0, carbs: 0, fat: 0 },
  )
  return t
    ? {
        kcal: t.kcal - sum.kcal,
        protein: t.protein - sum.protein,
        carbs: t.carbs - sum.carbs,
        fat: t.fat - sum.fat,
      }
    : null
}
