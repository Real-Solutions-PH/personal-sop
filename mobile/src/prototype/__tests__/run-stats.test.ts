import type { RunSession } from "@domain/fitness/data"
import * as RS from "@domain/fitness/run-stats"

const run = (over: Partial<RunSession>): RunSession =>
  ({
    id: over.id ?? "r",
    kind: "run",
    name: "Run",
    startedAt: "2026-12-02T08:00:00",
    endedAt: "2026-12-02T08:30:00",
    movingSec: 1800,
    distanceM: 5000,
    route: [],
    splits: [],
    ...over,
  }) as RunSession

describe("run stats", () => {
  it("totals a period: pace over the whole distance, heart rate over the sessions that have one", () => {
    const p = RS.runPeriod([
      run({ distanceM: 5000, movingSec: 1500, avgHr: 150, kcal: 300 }),
      run({ distanceM: 5000, movingSec: 2100, steps: 6000 }),
    ])
    expect(p.count).toBe(2)
    expect(p.distanceM).toBe(10000)
    expect(p.pace).toBe(360)
    expect(p.avgHr).toBe(150)
    expect(p.kcal).toBe(300)
    expect(p.steps).toBe(6000)
  })

  it("has no pace or heart rate with nothing recorded", () => {
    const p = RS.runPeriod([])
    expect(p.pace).toBeNull()
    expect(p.avgHr).toBeNull()
  })

  it("lays distance out by week, oldest first, ending on the week in progress", () => {
    const weeks = RS.weeklyDistance(
      [
        run({ startedAt: "2026-12-02T08:00:00", distanceM: 3000 }),
        run({ startedAt: "2026-11-25T08:00:00", distanceM: 2000 }),
        run({ startedAt: "2026-11-26T08:00:00", distanceM: 1000 }),
      ],
      3,
      "2026-12-03",
    )
    expect(weeks.map((w) => w.distanceM)).toEqual([0, 3000, 3000])
    expect(weeks.at(-1)?.start).toBe("2026-11-30")
  })

  it("names the longest session, and the fastest only over a real distance", () => {
    const b = RS.runBests([
      run({ id: "long", distanceM: 9000, movingSec: 3600 }),
      run({ id: "quick", distanceM: 3000, movingSec: 780 }),
      // 100 m in 10 s would win on pace; it is too short to count.
      run({ id: "sprint", distanceM: 100, movingSec: 10 }),
    ])
    expect(b.longest?.id).toBe("long")
    expect(b.fastest?.id).toBe("quick")
    expect(b.longestTime?.id).toBe("long")
  })
})
