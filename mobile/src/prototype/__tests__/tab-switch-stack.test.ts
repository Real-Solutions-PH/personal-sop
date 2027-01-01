import { stepTab } from "../tab-swipe"

// Opening a tab leaves that tab alone on the stack: the screens drilled into
// before are dismissed, not left mounted under it.

const mockCalls: string[] = []
let mockStacked = false
jest.mock("expo-router", () => ({
  router: {
    push: (p: string) => void mockCalls.push(`push ${p}`),
    replace: (p: string) => void mockCalls.push(`replace ${p}`),
    dismissAll: () => void mockCalls.push("dismissAll"),
    canDismiss: () => mockStacked,
    canGoBack: () => mockStacked,
    back: () => void mockCalls.push("back"),
  },
}))

import { go, switchTab } from "../navigation"

beforeEach(() => {
  mockCalls.length = 0
  mockStacked = false
})

test("a tab over a drilled-in screen dismisses it before replacing", () => {
  mockStacked = true
  switchTab("/today")
  expect(mockCalls).toEqual(["dismissAll", "replace /today"])
})

test("a tab from a tab's own page only replaces it", () => {
  switchTab("/plan")
  expect(mockCalls).toEqual(["replace /plan"])
})

test("going to a tab page switches tabs; any other page is pushed", () => {
  mockStacked = true
  go("/stats")
  go("/finance/records")
  expect(mockCalls).toEqual([
    "dismissAll",
    "replace /stats",
    "push /finance/records",
  ])
})

test("Fern sits between Plan and Social and retains explicit launch parameters", () => {
  stepTab("/plan", 1)
  stepTab("/capture", 1)
  stepTab("/social", 1)
  stepTab("/stats", -1)
  stepTab("/social", -1)
  go("/me")
  go("/capture?hint=meal&launch=camera")
  go("/capture/settings")
  expect(mockCalls).toEqual([
    "replace /capture",
    "replace /social",
    "replace /stats",
    "replace /social",
    "replace /capture",
    "push /me",
    "push /capture?hint=meal&launch=camera",
    "push /capture/settings",
  ])
})

test("tab swipes skip Social when Community is disabled", () => {
  const { setShown } = require("../extras")
  setShown("social", false)
  try {
    stepTab("/capture", 1)
    stepTab("/stats", -1)
    expect(mockCalls).toEqual(["replace /stats", "replace /capture"])
  } finally {
    setShown("social", true)
  }
})
