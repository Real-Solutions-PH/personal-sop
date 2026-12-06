import * as C from "@domain/finance/calc"
import type { FinState, PlannedItem } from "@domain/finance/data"

const once = (over: Partial<PlannedItem> = {}) =>
  ({
    id: "p1",
    schedule: { kind: "once", date: "2026-11-30" },
    skipped: [],
    snoozed: {},
    ...over,
  }) as unknown as PlannedItem
const state = (records: unknown[] = []) => ({ records }) as unknown as FinState

describe("onceStatus", () => {
  it("is paid once a record is linked to its date", () => {
    const s = state([{ id: "r1", plannedId: "p1", plannedOn: "2026-11-30" }])
    expect(C.onceStatus(s, once(), "2026-12-06")).toBe("paid")
  })
  it("is overdue past its day with nothing recorded, upcoming before it", () => {
    expect(C.onceStatus(state(), once(), "2026-12-06")).toBe("overdue")
    expect(C.onceStatus(state(), once(), "2026-11-30")).toBe("upcoming")
  })
  it("follows a moved date, and a skipped one is skipped", () => {
    expect(
      C.onceStatus(
        state(),
        once({ snoozed: { "2026-11-30": "2026-12-10" } }),
        "2026-12-06",
      ),
    ).toBe("upcoming")
    expect(
      C.onceStatus(state(), once({ skipped: ["2026-11-30"] }), "2026-12-06"),
    ).toBe("skipped")
  })
  it("has no single state for a recurring item", () => {
    expect(
      C.onceStatus(
        state(),
        once({
          schedule: { kind: "monthly" },
        } as unknown as Partial<PlannedItem>),
        "2026-12-06",
      ),
    ).toBeUndefined()
  })
})
