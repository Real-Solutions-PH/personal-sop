// The Finance home in one fixed order with no period switcher; the Reports
// screen with its periods plus a custom range; the projection with a custom
// From–To range alongside its months.
import { addDays, spendRates } from "@domain/finance/calc"
import { finStore } from "@domain/finance/store"
import { dayKey } from "@domain/lib/day"
import { privacyStore } from "@domain/lib/privacy"
import { configureStorage, resetAll } from "@domain/lib/store"
import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react-native"
import type { ReactNode } from "react"
import { SafeAreaProvider } from "react-native-safe-area-context"
import { toast } from "sonner-native"
import { seedMidMonth } from "./finance-fixtures"

let mockParams: Record<string, string> = {}
jest.mock("expo-router", () => ({
  router: {
    push: jest.fn(),
    replace: jest.fn(),
    back: jest.fn(),
    canGoBack: () => false,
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
  useAnimatedProps: (get: () => unknown) => get(),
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
jest.mock("sonner-native", () => ({
  toast: Object.assign(jest.fn(), {
    success: jest.fn(),
    error: jest.fn(),
    warning: jest.fn(),
  }),
}))
jest.mock("expo-audio", () => ({}))
// The native date picker as a text box: typing a day picks it.
jest.mock("@react-native-community/datetimepicker", () => {
  const { TextInput } = require("react-native")
  return {
    __esModule: true,
    default: ({
      onChange,
    }: {
      onChange: (e: { type: string }, d: Date) => void
    }) => (
      <TextInput
        accessibilityLabel="Date picker"
        onChangeText={(v: string) =>
          onChange({ type: "set" }, new Date(`${v}T12:00:00`))
        }
      />
    ),
  }
})
jest.mock("../media", () => ({ exportCsv: jest.fn(), pickPhoto: jest.fn() }))

const { FinanceHome, FinanceRecord } =
  require("../screens/finance-home") as typeof import("../screens/finance-home")
const { Reports } =
  require("../screens/finance-reports") as typeof import("../screens/finance-reports")
const { Projection } =
  require("../screens/finance-projection") as typeof import("../screens/finance-projection")
const actions =
  require("@domain/finance/actions") as typeof import("@domain/finance/actions")

const wrapper = ({ children }: { children: ReactNode }) => (
  <SafeAreaProvider
    initialMetrics={{
      frame: { x: 0, y: 0, width: 390, height: 844 },
      insets: { top: 44, left: 0, right: 0, bottom: 34 },
    }}
  >
    {children}
  </SafeAreaProvider>
)

beforeEach(() => {
  configureStorage({
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
  })
  resetAll()
  mockParams = {}
  jest.clearAllMocks()
})
afterEach(() => jest.useRealTimers())
jest.setTimeout(30000)

/** Every rendered string, in render order. */
function texts(node: ReturnType<typeof screen.toJSON>): string[] {
  if (!node) return []
  if (Array.isArray(node)) return node.flatMap(texts)
  if (typeof node === "string") return [node]
  return (node.children ?? []).flatMap((c) =>
    texts(c as ReturnType<typeof screen.toJSON>),
  )
}
const allText = () => texts(screen.toJSON()).join("\n")
/** Picks a day in the date field with this label. */
async function pickDay(label: string, day: string) {
  fireEvent.press(screen.getByRole("button", { name: label }))
  fireEvent.changeText(
    screen.getAllByLabelText("Date picker").slice(-1)[0],
    day,
  )
  // iOS keeps the turned day until Done; the next sheet waits until this
  // one's modal is gone.
  fireEvent.press(screen.getAllByText("Done").slice(-1)[0])
  await act(() => new Promise((r) => setTimeout(r, 450)))
}

test("the home's sections come in the agreed order", () => {
  render(<FinanceHome />, { wrapper })
  const all = allText()
  const order = [
    "Current balance",
    "vs 30 days ago",
    "What if?",
    "Transactions",
    "Cash flow, ",
    "So far ",
    "On hand by ",
    "Spent today",
    "All accounts",
    "Recent",
  ]
  expect(all).not.toMatch(
    /Net worth|Savings projection|Day-of-week spend|Coming in|Next 7 days|Lowest |To pay|Top payees|Budget history|Savings rate|Spend by category/i,
  )
  const at = order.map((x) => all.indexOf(x))
  expect(at.every((i) => i >= 0)).toBe(true)
  expect(at).toEqual([...at].sort((a, b) => a - b))
})

test("the home has no rest-of-month section or period switcher", () => {
  render(<FinanceHome />, { wrapper })
  const all = allText()
  expect(all).not.toMatch(/REST OF/i)
  expect(all).not.toMatch(/Last month|3 months|Custom/)
})

test("every open account shows under the current balance with its balance, and opens it", () => {
  const { router } = require("expo-router")
  const open = finStore.get().accounts.filter((a) => !a.archived)
  expect(open.length).toBeGreaterThan(1)
  render(<FinanceHome />, { wrapper })
  const row = within(screen.getByTestId("home-accounts"))
  for (const a of open)
    expect(
      row.getByRole("button", { name: new RegExp(`^${a.name}, `) }),
    ).toBeTruthy()
  // Each card says its balance in pesos, grouped.
  expect(
    row
      .getAllByRole("button")
      .every((b) => /₱[\d,]+(\.\d{2})?/.test(b.props.accessibilityLabel)),
  ).toBe(true)
  fireEvent.press(
    row.getByRole("button", { name: new RegExp(`^${open[0].name}, `) }),
  )
  expect(router.push).toHaveBeenCalledWith(`/finance/accounts/${open[0].id}`)
})

test("an archived account stays off the home row", () => {
  const [first] = finStore.get().accounts.filter((a) => !a.archived)
  finStore.set((x) => ({
    ...x,
    accounts: x.accounts.map((a) =>
      a.id === first.id ? { ...a, archived: true } : a,
    ),
  }))
  render(<FinanceHome />, { wrapper })
  const row = within(screen.getByTestId("home-accounts"))
  expect(
    row.queryByRole("button", { name: new RegExp(`^${first.name}, `) }),
  ).toBeNull()
})

test("Reports owns each analysis card once", () => {
  render(<Reports />, { wrapper })
  for (const title of [
    "Savings rate",
    "Spend by category",
    "Expected vs actual net worth",
    "Budget history",
    "Top payees",
    "Day-of-week spend",
    "Income vs expense",
  ])
    expect(screen.getAllByText(title)).toHaveLength(1)
  expect(screen.queryByText("top")).toBeNull()
  expect(screen.getByLabelText(/^Most spent on /)).toBeTruthy()
})

test("budgets show what is left, with a minus when over", () => {
  seedMidMonth()
  // The demo month's spending grows with the date, so pin a limit it
  // can't reach before checking the under-budget case.
  finStore.set((x) => ({
    ...x,
    budgets: x.budgets.map((b) =>
      b.categoryIds === null ? { ...b, limit: 100_000_000 } : b,
    ),
  }))
  const view = render(<FinanceHome />, { wrapper })
  expect(screen.getByText(/^Left of ₱[\d,.]+ this month$/)).toBeTruthy()
  expect(allText()).not.toMatch(/−₱[\d,.]+\nLeft of /)
  view.unmount()
  finStore.set((x) => ({
    ...x,
    budgets: x.budgets.map((b) =>
      b.categoryIds === null ? { ...b, limit: 1 } : b,
    ),
  }))
  render(<FinanceHome />, { wrapper })
  expect(allText()).toMatch(/−₱[\d,.]+\nLeft of /)
})

test("category budgets alone give a live summary, not the locked preview", () => {
  finStore.set((x) => ({
    ...x,
    budgets: x.budgets.filter((b) => b.categoryIds !== null),
  }))
  const n = finStore.get().budgets.filter((b) => !b.archived).length
  expect(n).toBeGreaterThan(0)
  render(<FinanceHome />, { wrapper })
  expect(screen.queryByTestId("budget-empty")).toBeNull()
  expect(
    screen.getByText(
      new RegExp(`^Left of ₱[\\d,.]+ across ${n} category budgets?$`),
    ),
  ).toBeTruthy()
})

test("with no budget at all the card says to set one", () => {
  finStore.set((x) => ({ ...x, budgets: [] }))
  render(<FinanceHome />, { wrapper })
  const foot = within(screen.getByTestId("budget-empty"))
  expect(foot.getByRole("button", { name: "Set budget" })).toBeTruthy()
})

test("with amounts hidden no peso figure shows on the home", () => {
  privacyStore.set((s) => ({ ...s, hidden: true }))
  render(<FinanceHome />, { wrapper })
  expect(allText()).not.toMatch(/₱\s?\d/)
})

test("Reports keeps its periods and the income vs expense card", () => {
  render(<Reports />, { wrapper })
  for (const l of ["This month", "Last month", "3 months", "Custom"])
    expect(screen.getByText(l)).toBeTruthy()
  expect(screen.getByText("Income vs expense")).toBeTruthy()
})

test("the Cash flow page has the monthly bars and writes a loss as −₱", () => {
  seedMidMonth()
  // Only spending this month: the net is a loss.
  finStore.set((x) => ({
    ...x,
    records: x.records.filter(
      (r) => r.type !== "income" || r.at.slice(0, 7) !== dayKey().slice(0, 7),
    ),
  }))
  render(<Reports kind="cashflow" />, { wrapper })
  expect(screen.getByTestId("monthly-flow")).toBeTruthy()
  const all = allText()
  expect(all).not.toMatch(/₱-/)
  expect(all).toMatch(/Net\n−₱[\d,]+/)
})

test("a custom report range applies without a toast and travels in card links", async () => {
  const { router } = require("expo-router")
  render(<Reports />, { wrapper })
  fireEvent.press(screen.getByText("Custom"))
  const t = dayKey()
  await pickDay("From", addDays(t, -9))
  await pickDay("To", t)
  fireEvent.press(screen.getByRole("button", { name: "Apply" }))
  expect(toast).not.toHaveBeenCalledWith(expect.stringMatching(/^Showing /))
  fireEvent.press(screen.getByRole("button", { name: "Spend by category" }))
  expect(router.push).toHaveBeenCalledWith(
    `/finance/reports/category?from=${addDays(t, -9)}&to=${t}`,
  )
})

test("a report range over 400 days is refused and the sheet stays open", async () => {
  render(<Reports />, { wrapper })
  fireEvent.press(screen.getByText("Custom"))
  await pickDay("From", addDays(dayKey(), -500))
  fireEvent.press(screen.getByRole("button", { name: "Apply" }))
  expect(toast.error).toHaveBeenCalledWith("Pick a range of up to 400 days")
  expect(screen.getByRole("button", { name: "Apply" })).toBeTruthy()
})

test("projection Custom opens on today to month end and quick chips move the end", () => {
  const spy = jest.spyOn(actions, "updateSettings")
  render(<Projection />, { wrapper })
  fireEvent.press(screen.getByText("Custom"))
  expect(spy).not.toHaveBeenCalled()
  expect(screen.getByRole("button", { name: "From" })).toBeTruthy()
  const before = allText().match(/Available money on\s+[^\n]+/)?.[0]
  fireEvent.press(screen.getByText("Next 90 days"))
  const after = allText().match(/Available money on\s+[^\n]+/)?.[0]
  expect(after).not.toBe(before)
  expect(screen.queryByText("What if I buy…")).toBeTruthy()
  expect(screen.queryByText("Plan a purchase")).toBeNull()
  fireEvent.press(screen.getByText("12 mo"))
  expect(spy).toHaveBeenCalledWith({ horizon: 12 })
})

test("an end date before the start is refused and the range stays", () => {
  const t = dayKey()
  mockParams = { from: addDays(t, 40), to: addDays(t, 60) }
  render(<Projection />, { wrapper })
  const before = allText().match(/Available money on\s+[^\n]+/)?.[0]
  expect(before).toBeTruthy()
  fireEvent.press(screen.getByText("End of month"))
  expect(toast.error).toHaveBeenCalledWith(
    "Pick an end date after the start date",
  )
  expect(allText().match(/Available money on\s+[^\n]+/)?.[0]).toBe(before)
})

test("the budget card combines today, average spending and safe daily spending", () => {
  render(<FinanceHome />, { wrapper })
  const card = within(screen.getByTestId("finance-budget-summary"))
  for (const label of ["Spent today", "Avg / day", "Safe / day"])
    expect(card.getByText(label)).toBeTruthy()
  expect(spendRates(finStore.get()).days).toBeGreaterThan(0)
  fireEvent.press(card.getByRole("button", { name: /^Spent today / }))
  expect(require("expo-router").router.push).toHaveBeenCalledWith(
    "/finance/records",
  )
})

test("Add, Import and What if sit in the shortcut grid, not in a second row", () => {
  render(<FinanceHome />, { wrapper })
  const grid = screen.getByTestId("finance-shortcuts")
  for (const label of ["Add", "Import", "What if?", "Scheduled"])
    expect(within(grid).getByLabelText(label)).toBeTruthy()
  expect(screen.getAllByLabelText("What if?")).toHaveLength(1)
  // Settings is the gear in the header.
  expect(within(grid).queryByLabelText("Settings")).toBeNull()
})

test("a transaction shows its local date and time together", () => {
  const record = {
    ...finStore.get().records[0],
    at: new Date(2025, 2, 12, 15, 27).toISOString(),
  }
  render(<FinanceRecord record={record} />, { wrapper })
  expect(allText()).toMatch(/Mar 12, 2025 · 3:27\s*PM/i)
})

test("drafts link straight to the review filter without repeating the list", () => {
  const count = finStore
    .get()
    .records.filter((r) => r.status === "pending").length
  expect(count).toBeGreaterThan(0)
  render(<FinanceHome />, { wrapper })
  expect(allText()).not.toContain("Drafts to double-check")
  fireEvent.press(screen.getByLabelText(`Review ${count} drafts`))
  expect(require("expo-router").router.push).toHaveBeenCalledWith(
    "/finance/records?pending=1",
  )
})
