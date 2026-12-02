// Fees charged on top of an expense: "Add fee" rows in the transaction
// editor, each saved as its own Fees expense linked to the expense, the
// live total, editing them back, and what moving or deleting the expense
// does to them.

import * as A from "@domain/finance/actions"
import * as C from "@domain/finance/calc"
import { finStore } from "@domain/finance/store"
import { configureStorage, resetAll } from "@domain/lib/store"
import { fireEvent, render, screen } from "@testing-library/react-native"
import type { ReactNode } from "react"
import { SafeAreaProvider } from "react-native-safe-area-context"

jest.mock("expo-router", () => ({
  router: {
    push: jest.fn(),
    replace: jest.fn(),
    back: jest.fn(),
    canGoBack: () => false,
  },
  useLocalSearchParams: () => ({}),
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
  withTiming: (value: unknown) => value,
  withSequence: (...values: unknown[]) => values[values.length - 1],
  interpolate: (_: number, __: number[], output: number[]) => output[0],
  interpolateColor: (_: number, __: number[], output: string[]) => output[0],
  runOnJS: (fn: unknown) => fn,
  useReducedMotion: () => true,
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
jest.mock("sonner-native", () => ({
  toast: Object.assign(jest.fn(), {
    success: jest.fn(),
    error: jest.fn(),
    warning: jest.fn(),
  }),
}))
jest.mock("expo-audio", () => ({}))
jest.mock("../media", () => ({ exportCsv: jest.fn(), pickPhoto: jest.fn() }))

const { RecordEditor } =
  require("../screens/finance") as typeof import("../screens/finance")

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 44, left: 0, right: 0, bottom: 34 },
}
const wrapper = ({ children }: { children: ReactNode }) => (
  <SafeAreaProvider initialMetrics={metrics}>{children}</SafeAreaProvider>
)
const AT = "2026-12-01T04:00:00.000Z"
const recs = () => finStore.get().records
const balance = (id: string) => C.balances(finStore.get())[id]

beforeEach(() => {
  configureStorage({
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
  })
  resetAll()
  finStore.set((s) => ({
    ...s,
    records: [],
    accounts: s.accounts.map((a) => ({ ...a, opening: 5000 })),
  }))
})

describe("the expense editor's fees", () => {
  const openNew = () =>
    render(
      <RecordEditor
        open
        onClose={() => {}}
        prefill={{ type: "expense", accountId: "gcash", categoryId: "dining" }}
      />,
      { wrapper },
    )

  test("two fees are saved as Fees expenses on the same account, with a live total", () => {
    openNew()
    fireEvent.changeText(screen.getByLabelText("Amount ₱"), "1000")
    expect(screen.queryByTestId("fee-row")).toBeNull()
    fireEvent.press(screen.getByText("Add fee"))
    fireEvent.changeText(screen.getByLabelText("Fee amount ₱"), "49")
    fireEvent.press(screen.getByText("Delivery fee"))
    fireEvent.press(screen.getByText("Add another fee"))
    fireEvent.changeText(screen.getAllByLabelText("Fee amount ₱")[1], "15.50")
    fireEvent.press(screen.getAllByText("Other")[1])
    fireEvent.changeText(
      screen.getByLabelText("Fee name (optional)"),
      "Convenience fee",
    )
    expect(screen.getByText("Total ₱1,064.50")).toBeTruthy()
    expect(screen.getByText("₱1,000 + ₱64.50 in fees")).toBeTruthy()
    fireEvent.press(screen.getByText("Save"))
    const [expense] = recs().filter((r) => !r.feeOf)
    expect(expense).toMatchObject({ amount: 1000, categoryId: "dining" })
    const fees = A.feesOf(finStore.get(), expense.id)
    expect(
      fees.map((f) => [f.amount, f.payee, f.categoryId, f.accountId]),
    ).toEqual([
      [49, "Delivery fee", "fees", "gcash"],
      [15.5, "Convenience fee", "fees", "gcash"],
    ])
    expect(fees.every((f) => f.at === expense.at)).toBe(true)
    // The account drops by the total; the next expense isn't "Fees".
    expect(balance("gcash")).toBeCloseTo(5000 - 1064.5)
    expect(finStore.get().settings.lastCategoryId).toBe("dining")
  })

  test("a fee row without an amount stops Save and says so", () => {
    openNew()
    fireEvent.changeText(screen.getByLabelText("Amount ₱"), "200")
    fireEvent.press(screen.getByText("Add fee"))
    fireEvent.press(screen.getByText("Save"))
    expect(screen.getByText("Enter the fee")).toBeTruthy()
    expect(recs()).toHaveLength(0)
    // Removing the empty row lets it save, with no fee.
    fireEvent.press(screen.getByLabelText("Remove fee 1"))
    fireEvent.press(screen.getByText("Save"))
    expect(recs()).toHaveLength(1)
  })

  test("editing an expense shows its fees and saves changes to them", () => {
    const r = A.addRecord({
      type: "expense",
      amount: 300,
      accountId: "gcash",
      categoryId: "dining",
      at: AT,
    })
    const [svc, other] = A.setFees(r.id, [
      { amount: 30, label: "Service charge" },
      { amount: 10, label: "Packaging" },
    ])
    render(<RecordEditor open onClose={() => {}} record={r} />, { wrapper })
    const inputs = screen.getAllByLabelText("Fee amount ₱")
    expect(inputs.map((i) => i.props.value)).toEqual(["30", "10"])
    expect(screen.getByLabelText("Fee name (optional)").props.value).toBe(
      "Packaging",
    )
    expect(screen.getByText("Total ₱340")).toBeTruthy()
    fireEvent.changeText(inputs[0], "35")
    fireEvent.press(screen.getByLabelText("Remove Packaging"))
    fireEvent.press(screen.getByText("Save"))
    const fees = A.feesOf(finStore.get(), r.id)
    expect(fees.map((f) => [f.id, f.amount, f.payee])).toEqual([
      [svc.id, 35, "Service charge"],
    ])
    expect(recs().some((x) => x.id === other.id)).toBe(false)
  })
})

describe("fees follow the expense", () => {
  test("moving the expense moves its fees; deleting it takes them too", () => {
    const r = A.addRecord({
      type: "expense",
      amount: 100,
      accountId: "gcash",
      categoryId: "dining",
      at: AT,
    })
    A.setFees(r.id, [{ amount: 5 }])
    const later = "2026-12-02T04:00:00.000Z"
    A.updateRecord(r.id, { accountId: "maya", at: later })
    const [fee] = A.feesOf(finStore.get(), r.id)
    expect(fee).toMatchObject({ accountId: "maya", at: later, payee: "Fee" })
    expect(balance("gcash")).toBe(5000)
    expect(balance("maya")).toBe(5000 - 105)
    const gone = A.deleteRecords([r.id])
    expect(gone.map((x) => x.id).sort()).toEqual([r.id, fee.id].sort())
    expect(recs()).toHaveLength(0)
  })

  test("fees count in the Fees category, not in what was bought", () => {
    const r = A.addRecord({
      type: "expense",
      amount: 100,
      accountId: "gcash",
      categoryId: "dining",
      at: AT,
    })
    A.setFees(r.id, [{ amount: 20, label: "Service charge" }])
    const day = C.recDay(r)
    const s = finStore.get()
    const spent = (cat: string) =>
      s.records
        .filter(
          (x) =>
            x.type === "expense" && x.categoryId === cat && C.recDay(x) === day,
        )
        .reduce((sum, x) => sum + x.amount, 0)
    expect(spent("dining")).toBe(100)
    expect(spent("fees")).toBe(20)
  })
})
