import { habitReflection } from "@domain/habits/reflection"

const base = { days: 30, done: 40, missed: 12, low: [], ended: [] }

describe("habitReflection", () => {
  it("leads with what was done and names the steadiest habit", () => {
    const r = habitReflection({
      ...base,
      steadiest: { name: "Fix the bed", rate: 0.9 },
    })
    expect(r.lead).toBe(
      "You showed up 40 times in 30 days. Fix the bed is your steadiest at 90%.",
    )
  })

  it("always gives a mindset, even when nothing was done", () => {
    const r = habitReflection({ ...base, done: 0 })
    expect(r.lead).toMatch(/^A quiet stretch/)
    expect(r.mindset).toMatch(/information, not a grade/)
  })

  it("reads many low habits as a list that is too long, and says to trim", () => {
    const low = ["a", "b", "c", "d", "e"].map((id) => ({
      id,
      name: id.toUpperCase(),
      rate: 0.3,
    }))
    const r = habitReflection({ ...base, low })
    expect(r.mindset).toMatch(/list is too long, not that you lack discipline/)
    expect(r.steps[0].text).toBe(
      "Pick the 3 that matter most and pause the rest for two weeks.",
    )
  })

  it("an ended run keeps its days and gets a restart step for that habit", () => {
    const r = habitReflection({
      ...base,
      hardestDay: "Mon",
      ended: [
        { id: "h1", name: "Workout", length: 4 },
        { id: "h2", name: "Dose Prime", length: 9 },
      ],
    })
    expect(r.mindset).toMatch(/The 9 days of Dose Prime still happened/)
    expect(r.steps).toEqual([
      {
        text: "Mondays are your hardest day. Choose one habit to protect then, and let the others go.",
      },
      {
        text: "Start Dose Prime again today. Day 1 is the one that counts.",
        habitId: "h2",
      },
    ])
  })

  it("shrinks a habit that almost never happens, and caps steps at three", () => {
    const low = ["a", "b", "c", "d", "e"].map((id, i) => ({
      id,
      name: id.toUpperCase(),
      rate: i === 0 ? 0 : 0.4,
    }))
    const r = habitReflection({
      ...base,
      low,
      hardestDay: "Tue",
      ended: [{ id: "z", name: "Z", length: 3 }],
    })
    expect(r.steps).toHaveLength(3)
    expect(r.steps[1]).toEqual({
      text: "Make A smaller. A 2-minute version still counts.",
      habitId: "a",
    })
  })

  it("says nothing slipped when nothing did", () => {
    const r = habitReflection({ ...base, missed: 0 })
    expect(r.mindset).toBe("Nothing slipped. Keep the pace you can hold.")
    expect(r.steps).toEqual([])
  })
})
