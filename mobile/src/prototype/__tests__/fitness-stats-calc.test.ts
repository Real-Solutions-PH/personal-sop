import type { FitnessState } from "@domain/fitness/data"
import * as S from "@domain/fitness/stats"

const set = (done = true, kind = "normal") => ({
  id: Math.random().toString(36),
  kind,
  weight: 50,
  reps: 8,
  completedAt: done ? "2026-12-01T10:00:00" : undefined,
})
const state = (sets: Record<string, unknown[]>): FitnessState =>
  ({
    exercises: [
      { id: "bench", name: "Bench", muscle: "chest" },
      { id: "curl", name: "Curl", muscle: "biceps" },
      { id: "bike", name: "Bike", muscle: "cardio" },
    ],
    weighIns: [],
    workouts: [
      {
        id: "w1",
        status: "finished",
        startedAt: "2026-12-01T10:00:00",
        endedAt: "2026-12-01T11:00:00",
        exercises: Object.entries(sets).map(([exerciseId, s]) => ({
          exerciseId,
          sets: s,
        })),
      },
    ],
  }) as unknown as FitnessState

describe("fitness stats", () => {
  beforeEach(() => jest.useFakeTimers({ now: new Date("2026-12-02T12:00:00") }))
  afterEach(() => jest.useRealTimers())

  it("counts finished working sets per region a week, and leaves Other out", () => {
    const s = state({
      // 12 done, plus a warm-up and an unticked set that do not count.
      bench: [
        ...Array.from({ length: 12 }, () => set()),
        set(true, "warmup"),
        set(false),
      ],
      curl: Array.from({ length: 4 }, () => set()),
      bike: [set()],
    })
    const r = S.setsByRegion(s, 7)
    expect(r.map((x) => x.region)).toEqual([
      "Chest",
      "Shoulders",
      "Back",
      "Arms",
      "Core",
      "Legs",
    ])
    const by = Object.fromEntries(r.map((x) => [x.region, x]))
    expect(by.Chest).toMatchObject({ perWeek: 12, state: "ok" })
    expect(by.Arms).toMatchObject({ perWeek: 4, state: "low" })
    expect(by.Legs).toMatchObject({ perWeek: 0, state: "none" })
  })

  it("averages over the weeks of the period", () => {
    const s = state({ bench: Array.from({ length: 12 }, () => set()) })
    expect(S.setsByRegion(s, 28)[0]).toMatchObject({
      perWeek: 3,
      state: "low",
    })
  })

  it("adds up time in finished workouts, and formats it", () => {
    const s = state({ bench: [set()] })
    expect(S.trainedSeconds(s, 7)).toBe(3600)
    expect(S.fmtHours(3600 + 20 * 60)).toBe("1h 20m")
    expect(S.fmtHours(45 * 60)).toBe("45m")
  })
})
