// Editing a finished workout where it is shown: a set's numbers, a missed
// set, a wrong set (with undo), a lift added or removed, the name, the day
// and the times. Totals, PRs and the calorie estimate follow through the
// same calc the rest of the app reads.
import * as A from "@domain/fitness/actions"
import * as C from "@domain/fitness/calc"
import * as E from "@domain/fitness/edit"
import { workoutKcal } from "@domain/fitness/runs"
import { fitStore } from "@domain/fitness/store"
import { configureStorage, resetAll } from "@domain/lib/store"

beforeEach(() => {
  configureStorage({
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
  })
  resetAll()
})

const lifts = () =>
  fitStore
    .get()
    .exercises.filter((e) => !C.isTimed(e) && !e.mergedInto)
    .map((e) => e.id)
const get = (id: string) => fitStore.get().workouts.find((w) => w.id === id)!

/** A finished workout: one lift with ``sets`` done sets of 8 × 60 kg. */
function finished(sets = 2, exerciseId = lifts()[0]) {
  const res = A.startWorkout({ from: "empty" })
  if (!res.ok) throw new Error(res.reason)
  const w = res.workout
  const [we] = A.addExercises(w.id, [exerciseId])
  const setsOf = () => get(w.id).exercises.find((e) => e.id === we.id)!.sets
  for (const x of setsOf()) A.removeSet(w.id, we.id, x.id)
  for (let k = 0; k < sets; k++) {
    const x = A.addSet(w.id, we.id)
    A.updateSet(w.id, we.id, x.id, { weight: 60, reps: 8 })
    A.toggleSet(w.id, we.id, x.id)
  }
  // Ended an hour ago, after 50 minutes.
  const end = new Date(Date.now() - 3_600_000)
  const done = A.finishWorkout(w.id, { endAt: end.toISOString() })!
  fitStore.set((s) => ({
    ...s,
    workouts: s.workouts.map((x) =>
      x.id === done.id
        ? {
            ...x,
            startedAt: new Date(end.getTime() - 50 * 60_000).toISOString(),
          }
        : x,
    ),
  }))
  return { id: done.id, weId: get(done.id).exercises[0].id }
}

test("a set's weight and reps change, and totals and PRs follow", () => {
  finished() // an earlier session at 8 × 60
  const { id, weId } = finished()
  const s = fitStore.get()
  expect(C.workoutTotals(s, get(id)).volume).toBe(960)
  expect(C.allPrs(s).filter((p) => p.workoutId === id)).toEqual([])
  const first = get(id).exercises[0].sets[0]
  expect(E.editSet(id, weId, first.id, "weight", 70)).toBe(true)
  expect(E.editSet(id, weId, first.id, "reps", 10)).toBe(true)
  const after = fitStore.get()
  expect(C.workoutTotals(after, get(id)).volume).toBe(70 * 10 + 60 * 8)
  expect(after.workouts.length).toBe(s.workouts.length)
  expect(C.allPrs(after).some((p) => p.workoutId === id)).toBe(true)
  // Only that set changed: the second stays as logged.
  expect(get(id).exercises[0].sets[1]).toMatchObject({ weight: 60, reps: 8 })
  // The same value again is no edit; nonsense is refused.
  expect(E.editSet(id, weId, first.id, "reps", 10)).toBe(false)
  expect(E.editSet(id, weId, first.id, "reps", Number.NaN)).toBe(false)
  E.editSet(id, weId, first.id, "reps", -4)
  expect(get(id).exercises[0].sets[0].reps).toBe(0)
})

test("a missed set is added done, and counts", () => {
  const { id, weId } = finished(2)
  const added = E.addDoneSet(id, weId)!
  const w = get(id)
  expect(added.completedAt).toBe(w.endedAt)
  expect(w.exercises[0].sets.at(-1)).toMatchObject({
    id: added.id,
    weight: 60,
    reps: 8,
    completedAt: w.endedAt,
  })
  expect(C.workoutTotals(fitStore.get(), w)).toMatchObject({
    done: 3,
    volume: 60 * 8 * 3,
  })
})

test("a wrong set is removed and can be put back in its place", () => {
  const { id, weId } = finished(3)
  const before = get(id).exercises[0].sets
  E.editSet(id, weId, before[1].id, "reps", 5)
  const removed = E.removeDoneSet(id, weId, before[1].id)!
  expect(removed.index).toBe(1)
  expect(get(id).exercises[0].sets.map((x) => x.id)).toEqual([
    before[0].id,
    before[2].id,
  ])
  expect(C.workoutTotals(fitStore.get(), get(id)).done).toBe(2)
  expect(E.restoreRemovedSet(removed)).toBe(true)
  const back = get(id).exercises[0].sets
  expect(back).toHaveLength(3)
  // Same numbers, same place, a fresh id (the old one is a tombstone).
  expect(back[1]).toMatchObject({ reps: 5, weight: 60 })
  expect(back[1].id).not.toBe(before[1].id)
  expect(back[1].completedAt).toBe(before[1].completedAt)
})

test("lifts are added done and removed", () => {
  const { id } = finished(1)
  const other = lifts()[1]
  const [we] = E.addDoneExercises(id, [other])
  const w = get(id)
  const added = w.exercises.find((e) => e.id === we.id)!
  expect(added.exerciseId).toBe(other)
  expect(added.sets.length).toBeGreaterThan(0)
  expect(added.sets.every((x) => x.completedAt === w.endedAt)).toBe(true)
  expect(C.workoutTotals(fitStore.get(), w).done).toBe(1 + added.sets.length)
  expect(E.removeDoneExercise(id, we.id)).toBe(true)
  expect(get(id).exercises.map((e) => e.id)).not.toContain(we.id)
  expect(E.removeDoneExercise(id, we.id)).toBe(false)
})

test("the name changes, and a blank name keeps the old one", () => {
  const { id } = finished()
  expect(E.renameWorkout(id, "  Chest day ")).toBe(true)
  expect(get(id).name).toBe("Chest day")
  expect(E.renameWorkout(id, "   ")).toBe(false)
  expect(E.renameWorkout(id, "Chest day")).toBe(false)
  expect(get(id).name).toBe("Chest day")
})

test("the day and times move the workout and its ticks", () => {
  const { id } = finished(2)
  const w = get(id)
  const ticks = w.exercises[0].sets.map((x) => Date.parse(x.completedAt!))
  const when = E.whenOf(w)
  const day = new Date(Date.parse(w.startedAt) - 2 * 86_400_000)
  const key = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`
  const r = E.retimeWorkout(id, { day: key, start: "06:00", end: "07:15" })
  expect(r.ok).toBe(true)
  const moved = get(id)
  expect(E.whenOf(moved)).toEqual({ day: key, start: "06:00", end: "07:15" })
  expect(C.workoutTotals(fitStore.get(), moved).durationSec).toBe(75 * 60)
  const shift = Date.parse(moved.startedAt) - Date.parse(w.startedAt)
  expect(
    moved.exercises[0].sets.map((x) => Date.parse(x.completedAt!)),
  ).toEqual(ticks.map((t) => t + shift))
  // The store stays in time order.
  const starts = fitStore.get().workouts.map((x) => x.startedAt)
  expect([...starts].sort()).toEqual(starts)
  // The estimate is the one finishing makes, for the new length.
  expect(moved.kcal).toBe(workoutKcal(fitStore.get(), moved))
  expect(when.day).not.toBe(key)
})

test("times that can't be a finished workout are refused with a reason", () => {
  const { id } = finished()
  const w = get(id)
  const when = E.whenOf(w)
  const now = new Date(2026, 11, 2, 12, 0)
  expect(
    E.timing({ day: "2026-12-02", start: "06:00", end: "06:00" }, now),
  ).toEqual({ ok: false, reason: "It ends when it starts" })
  expect(
    E.timing({ day: "2026-12-02", start: "11:30", end: "12:30" }, now),
  ).toEqual({ ok: false, reason: "It can't end in the future" })
  expect(
    E.timing({ day: "2026-12-01", start: "06:00", end: "19:00" }, now).ok,
  ).toBe(false)
  expect(E.timing({ day: "", start: "06:00", end: "07:00" }, now).ok).toBe(
    false,
  )
  expect(
    E.timing({ day: "2026-12-01", start: "18:05", end: "17:00" }, now),
  ).toEqual({ ok: false, reason: "It ends before it starts" })
  // An end before the start is a late session past midnight.
  const late = E.timing(
    { day: "2026-12-01", start: "23:30", end: "00:20" },
    now,
  )
  expect(late.ok && Date.parse(late.endedAt) - Date.parse(late.startedAt)).toBe(
    50 * 60_000,
  )
  // A refused move leaves the workout where it was.
  expect(E.retimeWorkout(id, { ...when, end: when.start }).ok).toBe(false)
  expect(get(id).startedAt).toBe(w.startedAt)
})

test("a workout in progress is not edited here", () => {
  const res = A.startWorkout({ from: "empty" })
  if (!res.ok) throw new Error(res.reason)
  const [we] = A.addExercises(res.workout.id, [lifts()[0]])
  expect(E.addDoneSet(res.workout.id, we.id)).toBeUndefined()
  expect(E.addDoneExercises(res.workout.id, [lifts()[1]])).toEqual([])
  expect(E.removeDoneExercise(res.workout.id, we.id)).toBe(false)
  expect(
    E.retimeWorkout(res.workout.id, E.whenOf(get(res.workout.id))).ok,
  ).toBe(false)
})

test("a set reads in its own unit, or as a time", () => {
  expect(
    E.setLabel({ id: "a", reps: 8, weight: 60, kind: "working" }, false, "kg"),
  ).toBe("60 kg × 8")
  expect(
    E.setLabel(
      { id: "a", reps: 5, weight: A.lbToKg(135), kind: "working", unit: "lb" },
      false,
      "kg",
    ),
  ).toBe("135 lb × 5")
  expect(
    E.setLabel(
      { id: "a", reps: 0, weight: 0, kind: "working", durationSec: 90 },
      true,
      "kg",
    ),
  ).toBe("1:30")
})
