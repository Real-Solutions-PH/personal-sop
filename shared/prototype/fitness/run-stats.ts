// What the Runs and walks page shows above its list (Kai, 2026-12-06: the
// page should carry what Apple Fitness shows). Apple's own app gives each
// session its distance, time, pace, active energy and heart rate, and its
// Trends compare a recent stretch of pace and distance with the one before.
// These are the same reads, from the sessions recorded here.
import { dayKey, dayOffset } from "../lib/day"
import { addDays, weekStart } from "./calc"
import type { RunSession } from "./data"
import { paceSecPerKm } from "./runs"

const day = (r: RunSession) => dayKey(new Date(r.startedAt))
/** A fastest pace needs a real distance behind it. */
export const MIN_PACE_M = 500

export interface RunPeriod {
  count: number
  distanceM: number
  movingSec: number
  kcal: number
  steps: number
  elevationM: number
  /** Seconds per kilometre over the whole period; null with no distance. */
  pace: number | null
  /** Mean of the sessions that carry a heart rate; null when none do. */
  avgHr: number | null
}
export function runPeriod(runs: RunSession[]): RunPeriod {
  let distanceM = 0,
    movingSec = 0,
    kcal = 0,
    steps = 0,
    elevationM = 0,
    hr = 0,
    hrN = 0
  for (const r of runs) {
    distanceM += r.distanceM
    movingSec += r.movingSec
    kcal += r.kcal ?? 0
    steps += r.steps ?? 0
    elevationM += r.elevationGainM ?? 0
    if (r.avgHr) {
      hr += r.avgHr
      hrN++
    }
  }
  return {
    count: runs.length,
    distanceM,
    movingSec,
    kcal,
    steps,
    elevationM,
    pace: distanceM > 0 ? paceSecPerKm(movingSec, distanceM) : null,
    avgHr: hrN ? Math.round(hr / hrN) : null,
  }
}
/** Sessions whose day falls in [from, to]. */
export const runsBetween = (runs: RunSession[], from: string, to: string) =>
  runs.filter((r) => day(r) >= from && day(r) <= to)

/** Distance per week for the last ``n`` weeks, oldest first; the last is
 * the week in progress. */
export function weeklyDistance(runs: RunSession[], n = 8, today = dayKey()) {
  const cur = weekStart(today)
  return Array.from({ length: n }, (_, i) => {
    const start = addDays(cur, -7 * (n - 1 - i)),
      end = addDays(start, 6)
    return {
      start,
      distanceM: runsBetween(runs, start, end).reduce(
        (a, r) => a + r.distanceM,
        0,
      ),
    }
  })
}
export interface RunTrends {
  /** The last ``days`` days, and the same length before them. */
  cur: RunPeriod
  prev: RunPeriod
}
export function runTrends(runs: RunSession[], days = 28): RunTrends {
  return {
    cur: runPeriod(runsBetween(runs, dayOffset(-days + 1), dayOffset(0))),
    prev: runPeriod(
      runsBetween(runs, dayOffset(-2 * days + 1), dayOffset(-days)),
    ),
  }
}
/** The longest session, and the fastest one over at least MIN_PACE_M. */
export function runBests(runs: RunSession[]) {
  const longest = [...runs].sort((a, b) => b.distanceM - a.distanceM)[0],
    fastest = runs
      .filter((r) => r.distanceM >= MIN_PACE_M && r.movingSec > 0)
      .sort(
        (a, b) =>
          (paceSecPerKm(a.movingSec, a.distanceM) ?? Infinity) -
          (paceSecPerKm(b.movingSec, b.distanceM) ?? Infinity),
      )[0],
    longestTime = [...runs].sort((a, b) => b.movingSec - a.movingSec)[0]
  return { longest, fastest, longestTime }
}
