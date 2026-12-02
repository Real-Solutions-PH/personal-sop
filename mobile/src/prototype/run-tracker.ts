// GPS for a run or walk. On a phone the fixes come from a background
// location task, so the route keeps recording with the screen locked (iOS
// shows the blue location pill; Android an ongoing notification). Where
// there is no task manager (web, Expo Go, tests) a foreground watch is
// used instead. Fixes land in the run-live store; steps and heart rate
// are read from Apple Health for the session's window every 30 seconds
// while the app is open, and once more at the finish. A finished workout's
// steps come from the same window read.
//
// Location is only ever watched while a session is in progress.

import { onWorkoutFinished, updateWorkoutHealth } from "@domain/fitness/actions"
import {
  addFixes,
  enteredByHand,
  type Fix,
  finishRun,
  onRunFinished,
  patchRun,
  runLiveStore,
  setRunHealth,
  setTreadmillReadings,
} from "@domain/fitness/run-live"
import { fitStore } from "@domain/fitness/store"
import { AppState, Platform } from "react-native"
import { connectHealth, healthAvailable, readWindow } from "./health"
import { readSteps } from "./pedometer"

type Location = typeof import("expo-location")
type TaskManager = typeof import("expo-task-manager")

export const RUN_TASK = "unfurl-run-location"
const HEALTH_EVERY_MS = 30_000

function load<T>(name: "expo-location" | "expo-task-manager"): T | null {
  try {
    return (
      name === "expo-location"
        ? require("expo-location")
        : require("expo-task-manager")
    ) as T
  } catch {
    return null // the native module is missing from this build
  }
}

interface RawLocation {
  coords: {
    latitude: number
    longitude: number
    altitude: number | null
    accuracy: number | null
  }
  timestamp: number
}
const toFix = (l: RawLocation): Fix => ({
  lat: l.coords.latitude,
  lng: l.coords.longitude,
  alt: l.coords.altitude,
  accuracy: l.coords.accuracy,
  at: l.timestamp,
})

/** Called once from the entry file, before anything renders: iOS may
 * relaunch the app in the background just to deliver fixes. */
export function registerRunTask() {
  if (Platform.OS === "web") return
  const TM = load<TaskManager>("expo-task-manager")
  if (!TM || TM.isTaskDefined(RUN_TASK)) return
  TM.defineTask<{ locations: RawLocation[] }>(RUN_TASK, async ({ data }) => {
    if (data?.locations?.length) onFixes(data.locations.map(toFix))
  })
}

export type TrackStart =
  | { ok: true; background: boolean }
  | { ok: false; reason: string }

let watch: { remove(): void } | null = null

/** Asks for location and starts recording fixes. */
export async function startTracking(kind: "run" | "walk"): Promise<TrackStart> {
  const L = load<Location>("expo-location")
  if (!L) return { ok: false, reason: "This build can't use location." }
  const fg = await L.requestForegroundPermissionsAsync().catch(() => null)
  if (fg?.status !== "granted")
    return {
      ok: false,
      reason: "Allow location for Unfurl in Settings to record your route.",
    }
  // Heart rate is a newer read: the Health sheet asks only for what is new.
  if (healthAvailable()) void connectHealth()
  const TM =
    Platform.OS === "web" ? null : load<TaskManager>("expo-task-manager")
  if (TM && (await TM.isAvailableAsync().catch(() => false))) {
    try {
      if (await L.hasStartedLocationUpdatesAsync(RUN_TASK).catch(() => false))
        return { ok: true, background: true }
      await L.startLocationUpdatesAsync(RUN_TASK, {
        accuracy: L.Accuracy.BestForNavigation,
        activityType: L.ActivityType.Fitness,
        distanceInterval: 3,
        timeInterval: 2000,
        pausesUpdatesAutomatically: false,
        showsBackgroundLocationIndicator: true,
        foregroundService: {
          notificationTitle:
            kind === "run" ? "Recording your run" : "Recording your walk",
          notificationBody: "Unfurl is recording your route.",
          notificationColor: "#1f5a43",
        },
      })
      return { ok: true, background: true }
    } catch {
      // No background permission or capability: fall through to a watch.
    }
  }
  watch?.remove()
  watch = await L.watchPositionAsync(
    {
      accuracy: L.Accuracy.BestForNavigation,
      distanceInterval: 3,
      timeInterval: 2000,
    },
    (l) => onFixes([toFix(l as RawLocation)]),
  ).catch(() => null)
  return watch
    ? { ok: true, background: false }
    : { ok: false, reason: "Couldn't start location. Try again." }
}

export async function stopTracking() {
  watch?.remove()
  watch = null
  const L = load<Location>("expo-location")
  if (!L || Platform.OS === "web") return
  if (await L.hasStartedLocationUpdatesAsync(RUN_TASK).catch(() => false))
    await L.stopLocationUpdatesAsync(RUN_TASK).catch(() => {})
}

/** Steps are read at most this often from a GPS fix. */
const STEPS_EVERY_MS = 30_000
let stepsReadAt = 0

/** New fixes, from the background task or the foreground watch: the
 * route grows, and the steps so far are read again (throttled), so the
 * lock screen's count moves with the distance even while locked. */
export function onFixes(fixes: Fix[]) {
  addFixes(fixes)
  void refreshSteps()
}

async function refreshSteps() {
  const r = runLiveStore.get().active
  if (!r) return
  const now = Date.now()
  if (now - stepsReadAt < STEPS_EVERY_MS) return
  stepsReadAt = now
  const steps = await readSteps(new Date(r.startedAt), new Date(now))
  if (steps === null || runLiveStore.get().active?.id !== r.id) return
  setRunHealth({ steps })
}

async function refreshHealth() {
  const r = runLiveStore.get().active
  if (!r) return
  const now = Date.now()
  stepsReadAt = now
  // The step counter first: it is the iPhone's own count and answers while
  // locked; Health (a watch's steps, heart rate, distance) when it can.
  const [counted, h] = await Promise.all([
    readSteps(new Date(r.startedAt), new Date(now)),
    healthAvailable()
      ? readWindow(new Date(r.startedAt), new Date(now))
      : Promise.resolve(null),
  ])
  if (runLiveStore.get().active?.id !== r.id) return
  const steps = counted ?? h?.steps ?? null
  if (!h) {
    if (steps !== null) setRunHealth({ steps })
    return
  }
  setRunHealth({
    ...(steps !== null ? { steps } : {}),
    ...(h.hr ? { hr: h.hr } : {}),
    // On a treadmill the motion distance is the session's distance.
    ...(r.indoor && h.distanceM !== null ? { distanceM: h.distanceM } : {}),
  })
}

let started = false
/** Call once after sign-in: keeps tracking alive across relaunches while a
 * session is in progress, polls Health, and reads it once more for a
 * finished session (Health can lag the last minutes). */
export function startRunTracker() {
  if (started) return
  started = true
  let timer: ReturnType<typeof setInterval> | null = null
  const sync = () => {
    const active = runLiveStore.get().active
    if (active && !timer) {
      // A treadmill session has no route: location is never asked for.
      if (!active.indoor) void startTracking(active.kind)
      void refreshHealth()
      timer = setInterval(() => {
        if (AppState.currentState === "active") void refreshHealth()
      }, HEALTH_EVERY_MS)
    } else if (!active && timer) {
      clearInterval(timer)
      timer = null
      void stopTracking()
    }
  }
  runLiveStore.subscribe(sync)
  sync()
  // No session in progress at launch, yet the route task may still be
  // registered (the app was killed mid-run, or the run was finished on
  // another device): GPS at navigation accuracy would keep running in the
  // background with nothing to record. Stop it.
  if (!runLiveStore.get().active) void stopTracking()
  // Back from the lock screen: catch up at once instead of on the next
  // 30-second tick (a treadmill session reads nothing while away).
  AppState.addEventListener("change", (state) => {
    if (state === "active") void refreshHealth()
  })
  onRunFinished((run) => {
    if (!healthAvailable()) return
    // The distance this tracker last wrote: a read may replace it only
    // while it is still there (the person has not entered the machine's).
    let ours = run.distanceM
    const read = () =>
      readWindow(new Date(run.startedAt), new Date(run.endedAt)).then((h) => {
        patchRun(run.id, (r) => ({
          ...r,
          ...(h.steps !== null ? { steps: h.steps } : {}),
          ...(h.hr ? { avgHr: h.hr.avg, maxHr: h.hr.max } : {}),
        }))
        // Health can lag the last minutes, so the whole window's motion
        // distance replaces the last poll's.
        const now = (fitStore.get().runs ?? []).find((x) => x.id === run.id)
        if (
          run.indoor &&
          h.distanceM !== null &&
          now?.distanceM === ours &&
          now.inclinePct === undefined &&
          !enteredByHand(run.id)
        ) {
          setTreadmillReadings(run.id, {
            distanceM: h.distanceM,
            inclinePct: null,
          })
          ours = Math.round(h.distanceM)
        }
      })
    void read()
    // A treadmill's distance is all Health's: read once more after it has
    // caught up, as a workout's steps are.
    if (run.indoor) setTimeout(() => void read(), LATE_READ_MS)
  })
  onWorkoutFinished((w) => {
    // A chat-logged workout has a placeholder time: no real window.
    if (w.source === "chat" || !w.endedAt || !healthAvailable()) return
    workoutSteps(w.id, w.startedAt, w.endedAt)
  })
}

/** A finished workout moved to another window: read its steps again. */
export function refreshWorkoutSteps(w: {
  id: string
  source?: string
  startedAt: string
  endedAt?: string
}) {
  if (w.source === "chat" || !w.endedAt || !healthAvailable()) return
  workoutSteps(w.id, w.startedAt, w.endedAt)
}

/** Health writes iPhone steps in batches, so a read right at the finish
 * can miss the last minutes: read again a little later. */
const LATE_READ_MS = 120_000

function workoutSteps(id: string, start: string, end: string) {
  const read = () =>
    readWindow(new Date(start), new Date(end)).then((h) => {
      if (h.steps !== null) updateWorkoutHealth(id, { steps: h.steps })
    })
  void read()
  setTimeout(() => void read(), LATE_READ_MS)
}

/** Finish and stop the GPS in one step (the screen's Finish button). */
export function finishAndStop() {
  const done = finishRun()
  void stopTracking()
  return done
}
