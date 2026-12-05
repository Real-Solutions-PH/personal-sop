// The live workout's three escape hatches: switching the routine mid-way
// (keeping or discarding what was logged), a start never silently resuming
// a different workout, and "Finish and save" keeping only the logged sets
// with the summary showing what was skipped. Plus the exercise slots that
// stop a reorder from colliding on the server.
import * as A from "@domain/fitness/actions"
import type { Workout } from "@domain/fitness/data"
import { fitStore } from "@domain/fitness/store"
import { configureStorage, resetAll } from "@domain/lib/store"
import { act, fireEvent, render, screen } from "@testing-library/react-native"
import type { ReactNode } from "react"
import { SafeAreaProvider } from "react-native-safe-area-context"

const mockParams: { edit?: string; switch?: string } = {}
jest.mock("expo-router", () => ({
  router: {
    push: jest.fn(),
    replace: jest.fn(),
    back: jest.fn(),
    canGoBack: () => false,
    setParams: jest.fn(),
  },
  useLocalSearchParams: () => mockParams,
  usePathname: () => "/",
}))
jest.mock("react-native-reanimated", () => ({
  __esModule: true,
  ...require("./reanimated-extras").extras,
  default: require("react-native").Animated,
  useSharedValue: (value: unknown) =>
    require("react").useRef({ value }).current,
  useAnimatedStyle: (get: () => unknown) => get(),
  withSpring: (value: unknown) => value,
  withTiming: (value: unknown, _: unknown, done?: (ok: boolean) => void) => {
    done?.(true)
    return value
  },
  runOnJS: (fn: unknown) => fn,
  useReducedMotion: () => false,
  isSharedValue: () => false,
}))
jest.mock("react-native-gesture-handler", () => {
  const chain: object = new Proxy({}, { get: () => () => chain })
  return {
    Gesture: new Proxy({}, { get: () => () => chain }),
    GestureDetector: ({ children }: { children: ReactNode }) => children,
    ScrollView: require("react-native").ScrollView,
  }
})
jest.mock("react-native-gesture-handler/ReanimatedSwipeable", () => {
  const { View } = require("react-native")
  return ({ children }: { children: ReactNode }) => <View>{children}</View>
})
jest.mock("expo-haptics", () => ({
  notificationAsync: jest.fn(async () => {}),
  impactAsync: jest.fn(async () => {}),
  selectionAsync: jest.fn(async () => {}),
  NotificationFeedbackType: { Success: "success" },
  ImpactFeedbackStyle: { Light: "light" },
}))
jest.mock("sonner-native", () => ({
  toast: Object.assign(jest.fn(), {
    success: jest.fn(),
    error: jest.fn(),
    warning: jest.fn(),
  }),
}))
jest.mock("expo-audio", () => ({}))
jest.mock("../media", () => ({
  copyText: jest.fn(),
  exportCsv: jest.fn(),
  pickPhoto: jest.fn(),
}))
jest.mock("expo-notifications", () => ({
  getPermissionsAsync: jest.fn(async () => ({ status: "undetermined" })),
  requestPermissionsAsync: jest.fn(async () => ({ status: "granted" })),
  scheduleNotificationAsync: jest.fn(async () => "id"),
  cancelScheduledNotificationAsync: jest.fn(async () => {}),
  SchedulableTriggerInputTypes: { DATE: "date" },
}))

const { WorkoutLogger } =
  require("../screens/fitness-logger") as typeof import("../screens/fitness-logger")
const { afterStart, parseStart, startCode } =
  require("../screens/fitness-start") as typeof import("../screens/fitness-start")
const { WorkoutDetail } =
  require("../screens/fitness-workouts") as typeof import("../screens/fitness-workouts")
const { buildLiveState } =
  require("../../surfaces/live-state") as typeof import("../../surfaces/live-state")
const { router } = require("expo-router")
const { toast } = require("sonner-native")

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 44, left: 0, right: 0, bottom: 34 },
}
const wrapper = ({ children }: { children: ReactNode }) => (
  <SafeAreaProvider initialMetrics={metrics}>{children}</SafeAreaProvider>
)

beforeEach(() => {
  jest.useFakeTimers()
  configureStorage({
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
  })
  resetAll()
  delete mockParams.edit
  delete mockParams.switch
  router.replace.mockClear()
  router.push.mockClear()
  toast.success.mockClear()
  toast.error.mockClear()
})
afterEach(() => {
  act(() => jest.runOnlyPendingTimers())
  jest.useRealTimers()
})

const get = (id: string) =>
  fitStore.get().workouts.find((x) => x.id === id) as Workout
const startFrom = (o: A.StartFrom) => {
  const r = A.startWorkout(o)
  if (!r.ok) throw new Error(r.reason)
  return r.workout
}
/** Tick the first ``n`` working sets of the workout's first exercise. */
const tick = (id: string, n: number) => {
  const we = get(id).exercises[0]
  for (const s of we.sets.filter((x) => x.kind !== "warmup").slice(0, n))
    A.toggleSet(id, we.id, s.id)
}
type Slotted = { id: string; position?: number }
const slots = (id: string) =>
  (get(id).exercises as Slotted[]).map((e) => e.position)
const tpl = (id: string) =>
  fitStore.get().templates.find((t) => t.id === id) as {
    id: string
    name: string
    items: { exerciseId: string; sets: number }[]
  }

describe("switching the running workout", () => {
  it("with nothing logged, takes the new plan on the same workout", () => {
    const w = startFrom({ from: "template", templateId: "push-a" })
    const next = A.switchWorkout(
      w.id,
      { from: "template", templateId: "pull-a" },
      false,
    )
    expect(next?.id).toBe(w.id)
    expect(next?.startedAt).toBe(w.startedAt)
    expect(next?.name).toBe(tpl("pull-a").name)
    expect(next?.templateId).toBe("pull-a")
    expect(next?.exercises.map((e) => e.exerciseId)).toEqual(
      tpl("pull-a").items.map((i) => i.exerciseId),
    )
    expect(fitStore.get().activeId).toBe(w.id)
  })

  it("keeping logged sets: they stay, a shared exercise carries on", () => {
    const w = startFrom({ from: "template", templateId: "push-a" })
    const first = get(w.id).exercises[0]
    tick(w.id, 2)
    // A plan with the same first exercise (3 sets) after a new one.
    const o: A.StartFrom = { from: "empty" }
    const next = A.switchWorkout(w.id, o, true)
    // Empty plan: only the logged exercise stays, with its 2 ticked sets.
    expect(next?.exercises).toHaveLength(1)
    expect(next?.exercises[0].id).toBe(first.id)
    expect(next?.exercises[0].sets.every((s) => s.completedAt)).toBe(true)
    expect(A.loggedSets(next as never)).toBe(2)

    const shared = A.upsertTemplate({
      name: "Shared",
      items: [{ exerciseId: first.exerciseId, sets: 3 }],
    } as never)
    const merged = A.switchWorkout(
      w.id,
      { from: "template", templateId: shared.id },
      true,
    )
    const we = merged?.exercises ?? []
    expect(we).toHaveLength(1)
    // The two done sets, then one more planned to make the plan's three.
    const working = we[0].sets.filter((s) => s.kind !== "warmup")
    expect(working).toHaveLength(3)
    expect(working.filter((s) => s.completedAt)).toHaveLength(2)
  })

  it("discarding logged sets: the old plan goes whole", () => {
    const w = startFrom({ from: "template", templateId: "push-a" })
    tick(w.id, 2)
    const next = A.switchWorkout(
      w.id,
      { from: "template", templateId: "pull-a" },
      false,
    )
    expect(A.loggedSets(next as never)).toBe(0)
    expect(next?.exercises.map((e) => e.exerciseId)).toEqual(
      tpl("pull-a").items.map((i) => i.exerciseId),
    )
  })

  it("a start while another runs never silently resumes it", () => {
    const w = startFrom({ from: "template", templateId: "push-a" })
    const o: A.StartFrom = { from: "empty" }
    const r = A.startWorkout(o)
    expect(r).toMatchObject({ ok: true, resumed: true })
    expect(
      fitStore.get().workouts.filter((x) => x.status === "in_progress"),
    ).toHaveLength(1)
    if (!r.ok) throw new Error(r.reason)
    // Something else was asked for: the logger asks to switch.
    expect(afterStart(r, o)).toBe("/fitness/workout?switch=empty")
    // The same routine again: just the logger.
    const same: A.StartFrom = { from: "template", templateId: "push-a" }
    const again = A.startWorkout(same)
    if (!again.ok) throw new Error(again.reason)
    expect(afterStart(again, same)).toBe("/fitness/workout")
    expect(get(w.id).exercises.length).toBeGreaterThan(0)
  })

  it("start codes round-trip through the URL", () => {
    for (const o of [
      { from: "empty" },
      { from: "template", templateId: "push-a" },
      { from: "repeat", workoutId: "w-1" },
    ] as A.StartFrom[])
      expect(parseStart(startCode(o))).toEqual(o)
    expect(parseStart("nonsense")).toBeUndefined()
  })

  it("the logger asks before discarding logged sets, then says what it did", () => {
    const w = startFrom({ from: "template", templateId: "push-a" })
    tick(w.id, 1)
    mockParams.switch = "template:pull-a"
    render(<WorkoutLogger />, { wrapper })
    const name = tpl("pull-a").name
    expect(screen.getByText(`Switch to ${name}?`)).toBeTruthy()
    fireEvent.press(screen.getByText("Keep 1 set & switch"))
    expect(get(w.id).name).toBe(name)
    expect(A.loggedSets(get(w.id))).toBe(1)
    expect(
      screen.getByText(`Switched to ${name} · kept your 1 logged set`),
    ).toBeTruthy()
    // Reported on the screen, not as a toast (those are for ticks only).
    expect(toast.success).not.toHaveBeenCalled()
  })

  it("the logger switches at once when nothing is logged", () => {
    const w = startFrom({ from: "template", templateId: "push-a" })
    mockParams.switch = "template:pull-a"
    render(<WorkoutLogger />, { wrapper })
    const name = tpl("pull-a").name
    expect(screen.queryByText(`Switch to ${name}?`)).toBeNull()
    expect(get(w.id).templateId).toBe("pull-a")
    expect(screen.getByText(`Switched to ${name}`)).toBeTruthy()
    expect(screen.getByText("Switch routine")).toBeTruthy()
  })

  it("discarding in the logger names the cost", () => {
    const w = startFrom({ from: "template", templateId: "push-a" })
    tick(w.id, 2)
    mockParams.switch = "empty"
    render(<WorkoutLogger />, { wrapper })
    fireEvent.press(screen.getByText("Discard them & switch"))
    expect(A.loggedSets(get(w.id))).toBe(0)
    expect(get(w.id).exercises).toHaveLength(0)
    expect(
      screen.getByText(
        "Switched to an empty workout · 2 logged sets discarded",
      ),
    ).toBeTruthy()
  })
})

describe("an empty workout", () => {
  it("is never called all done on the Live bar", () => {
    startFrom({ from: "empty" })
    const { liveStore } = require("@domain/lib/live")
    const live = JSON.stringify(
      buildLiveState({
        live: liveStore.get().live,
        habits: require("@domain/habits/store").habitsStore.get(),
        fit: fitStore.get(),
      }),
    )
    expect(live).toContain("No exercises yet")
    expect(live).not.toContain("All sets done")
  })
})

describe("exercise slots", () => {
  it("are set at start and never reused by a move, removal or add", () => {
    const w = startFrom({ from: "template", templateId: "push-a" })
    const n = w.exercises.length
    expect(slots(w.id)).toEqual([...Array(n).keys()])
    const used = new Set(slots(w.id) as number[])
    // Move the second up: it keeps its slot, and the one it passed (now
    // out of order) takes a fresh slot above every one used.
    const second = get(w.id).exercises[1]
    A.moveExercise(w.id, second.id, -1)
    const after = slots(w.id) as number[]
    expect(after[0]).toBe(1)
    expect(after[1]).toBe(n)
    for (const x of after) used.add(x)
    const highest = Math.max(...used)
    // Remove the last, add one: the new row skips the removed one's slot.
    const last = get(w.id).exercises.at(-1)
    A.removeExercise(w.id, last?.id as string)
    const [added] = A.addExercises(w.id, ["bench"])
    const p = (get(w.id).exercises.find((e) => e.id === added.id) as Slotted)
      .position as number
    expect(used.has(p)).toBe(false)
    expect(p).toBe(highest + 1)
    // Strictly increasing down the list, so the mapper keeps every one.
    const all = slots(w.id) as number[]
    for (let i = 1; i < all.length; i++)
      expect(all[i]).toBeGreaterThan(all[i - 1])
  })

  it("a switch keeps a kept exercise's slot and gives new rows fresh ones", () => {
    const w = startFrom({ from: "template", templateId: "push-a" })
    tick(w.id, 1)
    const keptSlot = slots(w.id)[0]
    const high = Math.max(...(slots(w.id) as number[]))
    A.switchWorkout(w.id, { from: "template", templateId: "pull-a" }, true)
    const [kept, ...rest] = slots(w.id) as number[]
    expect(kept).toBe(keptSlot)
    for (const p of rest) expect(p).toBeGreaterThan(high)
  })
})

describe("Finish and save", () => {
  it("keeps only the logged sets and records what was skipped", () => {
    const w = startFrom({ from: "template", templateId: "push-a" })
    const planned = w.exercises.map((e) => ({
      id: e.exerciseId,
      working: e.sets.filter((s) => s.kind !== "warmup").length,
    }))
    tick(w.id, 1)
    render(<WorkoutLogger />, { wrapper })
    fireEvent.press(screen.getByLabelText("Finish workout"))
    fireEvent.press(screen.getByText("Finish and save"))
    expect(router.replace).toHaveBeenCalledWith(
      `/fitness/workouts/${w.id}/summary`,
    )
    const done = get(w.id)
    expect(done.status).toBe("finished")
    expect(done.exercises.flatMap((e) => e.sets)).toHaveLength(1)
    expect(done.skipped).toEqual(
      planned
        .map((p, i) => ({
          exerciseId: p.id,
          sets: i === 0 ? p.working - 1 : p.working,
        }))
        .filter((x) => x.sets > 0),
    )
  })

  it("with nothing logged, offers discard instead of saving nothing", () => {
    startFrom({ from: "template", templateId: "push-a" })
    render(<WorkoutLogger />, { wrapper })
    fireEvent.press(screen.getByLabelText("Finish workout"))
    expect(screen.getByText("No sets logged yet")).toBeTruthy()
    expect(screen.queryByText("Finish and save")).toBeNull()
    // The sheet's own, besides the one at the foot of the logger.
    expect(screen.getAllByText("Discard workout")).toHaveLength(2)
  })

  it("Mark all done records nothing as skipped", () => {
    const w = startFrom({ from: "template", templateId: "push-a" })
    A.finishWorkout(w.id, { unfinished: "done" })
    expect(get(w.id).skipped).toBeUndefined()
  })

  it("the summary counts the skipped sets and names them as the cost", () => {
    const w = startFrom({ from: "template", templateId: "push-a" })
    tick(w.id, 1)
    A.finishWorkout(w.id, { unfinished: "remove" })
    const skipped = (get(w.id).skipped ?? []).reduce((n, x) => n + x.sets, 0)
    expect(skipped).toBeGreaterThan(0)
    render(<WorkoutDetail id={w.id} summary />, { wrapper })
    expect(screen.getByText(`${get(w.id).name} saved`)).toBeTruthy()
    expect(screen.getByText(`${skipped} sets skipped`)).toBeTruthy()
    expect(
      screen.getByText(
        "Not counted in volume, records or next time's suggestions.",
      ),
    ).toBeTruthy()
  })
})

describe("moveExerciseTo", () => {
  it("drops an exercise at any place, the ones between sliding over", () => {
    const w = startFrom({ from: "template", templateId: "push-a" })
    const ids = get(w.id).exercises.map((e) => e.id)
    expect(ids.length).toBeGreaterThan(2)
    A.moveExerciseTo(w.id, ids[0], ids.length - 1)
    expect(get(w.id).exercises.map((e) => e.id)).toEqual([
      ...ids.slice(1),
      ids[0],
    ])
    A.moveExerciseTo(w.id, ids[0], 0)
    expect(get(w.id).exercises.map((e) => e.id)).toEqual(ids)
    // Out of range or onto itself changes nothing.
    A.moveExerciseTo(w.id, ids[0], 99)
    A.moveExerciseTo(w.id, ids[1], 1)
    expect(get(w.id).exercises.map((e) => e.id)).toEqual(ids)
    // No two exercises ever share a server slot.
    const taken = slots(w.id)
    expect(new Set(taken).size).toBe(taken.length)
  })
})
