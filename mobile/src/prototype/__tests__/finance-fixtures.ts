import { finStore } from "@domain/finance/store"

// At a month boundary the demo data can have no spending yet or no
// payments left. Rebuild it at local noon with both sides of the month.
export function seedMidMonth() {
  jest.useFakeTimers({
    now: new Date(2026, 10, 12, 12),
    doNotFake: ["nextTick", "setImmediate"],
  })
  finStore.reset()
}
