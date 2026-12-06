// What the Fitness stats page adds to ./calc: the three questions a lifter
// opens it with (Kai, 2026-12-06: build the page from what its market
// wants to see). Am I showing up, am I getting stronger, and am I training
// everything enough. The third is the one lifting apps are asked for most:
// hard sets per muscle group per week, against the usual 10 to 20.
import { dayKey, dayOffset } from "../lib/day"
import {
  exerciseHistory,
  exMap,
  finished,
  isDone,
  isStalled,
  isWorking,
  workoutTotals,
} from "./calc"
import { type FitnessState, MUSCLE_GROUPS } from "./data"

/** The weekly hard-set range most guidance gives for growth, per muscle
 * group. Under it is "low"; over it is only "high", never a fault. */
export const SETS_LOW = 10
export const SETS_HIGH = 20
export type SetsState = "none" | "low" | "ok" | "high"
export interface RegionSets {
  region: string
  /** Working sets finished per week, averaged over the period. */
  perWeek: number
  state: SetsState
}
const inRange = (s: FitnessState, days: number, endOffset = 0) => {
  const from = dayOffset(endOffset - days + 1),
    to = dayOffset(endOffset)
  return finished(s).filter((w) => {
    const k = dayKey(new Date(w.startedAt))
    return k >= from && k <= to
  })
}
/** Hard sets per week for each body region, in the pickers' order. "Other"
 * (neck, cardio) is left out: nobody balances training around it. */
export function setsByRegion(s: FitnessState, days: number): RegionSets[] {
  const m = exMap(s),
    count = new Map<string, number>()
  for (const w of inRange(s, days))
    for (const we of w.exercises) {
      const muscle = m.get(we.exerciseId)?.muscle,
        region = MUSCLE_GROUPS.find((g) =>
          (g.muscles as readonly string[]).includes(muscle ?? ""),
        )?.region
      if (!region) continue
      const n = we.sets.filter((x) => isDone(x) && isWorking(x)).length
      count.set(region, (count.get(region) ?? 0) + n)
    }
  return MUSCLE_GROUPS.filter((g) => g.region !== "Other").map((g) => {
    const perWeek =
      Math.round(((count.get(g.region) ?? 0) / (days / 7)) * 10) / 10
    return {
      region: g.region,
      perWeek,
      state:
        perWeek === 0
          ? "none"
          : perWeek < SETS_LOW
            ? "low"
            : perWeek > SETS_HIGH
              ? "high"
              : "ok",
    }
  })
}
/** Seconds spent in finished workouts over the period. */
export function trainedSeconds(s: FitnessState, days: number, endOffset = 0) {
  return inRange(s, days, endOffset).reduce(
    (a, w) => a + workoutTotals(s, w).durationSec,
    0,
  )
}
export interface LiftTrend {
  id: string
  name: string
  /** Latest estimated one-rep max, kg. */
  last: number
  /** Change over the period, kg. */
  delta: number
  series: number[]
  stalled: boolean
  sessions: number
}
/** The lifts trained most in the period, each with where its strength went:
 * the person's own lifts, not a fixed list of barbell movements. */
export function liftTrends(s: FitnessState, days: number, max = 5) {
  const from = dayOffset(-days + 1)
  return s.exercises
    .filter((e) => !e.archived)
    .map((e): LiftTrend => {
      const h = exerciseHistory(s, e.id).filter((x) => x.stats.bestE1rm > 0),
        range = h.filter((x) => dayKey(new Date(x.workout.startedAt)) >= from),
        last = h.at(-1)?.stats.bestE1rm ?? 0
      return {
        id: e.id,
        name: e.name,
        last,
        delta: last - (range[0]?.stats.bestE1rm ?? last),
        series: range.map((x) => x.stats.bestE1rm),
        stalled: isStalled(exerciseHistory(s, e.id)),
        sessions: range.length,
      }
    })
    .filter((l) => l.sessions > 0 && l.last > 0)
    .sort((a, b) => b.sessions - a.sessions || b.last - a.last)
    .slice(0, max)
}
/** "3h 20m", "45m". */
export function fmtHours(sec: number) {
  const m = Math.round(sec / 60),
    h = Math.floor(m / 60)
  return h ? `${h}h ${m % 60}m` : `${m}m`
}
