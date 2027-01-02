// The owner's "Shared with" panel when the server can't answer: exactly one
// error at a time, saying why (offline, a server without joint accounts, an
// account not uploaded yet), with a Try again that reloads; and the normal
// panel once the server answers.
import type { SharedAccount } from "@domain/finance/joint"
import { setConnectivity } from "@domain/lib/platform"
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react-native"
import type { ReactNode } from "react"
import { SafeAreaProvider } from "react-native-safe-area-context"
import { ApiError, NetworkError } from "@/live/http"
import { SHARE_PROBLEM, ShareSection } from "../screens/finance-joint"

const mockFetch = jest.fn()
const mockLinks = jest.fn()
const mockCreate = jest.fn()
jest.mock("@/live/config", () => ({
  __esModule: true,
  ...jest.requireActual("@/live/config"),
  liveMode: true,
}))
jest.mock("@/live/joint-accounts", () => ({
  ...jest.requireActual("@/live/joint-accounts"),
  fetchAccount: (...a: unknown[]) => mockFetch(...a),
  pendingLinks: (...a: unknown[]) => mockLinks(...a),
  createLink: (...a: unknown[]) => mockCreate(...a),
}))
jest.mock("@/live/runtime", () => ({ liveOwner: () => "u-kai" }))
jest.mock("expo-router", () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn() },
  useLocalSearchParams: () => ({}),
  usePathname: () => "/",
}))
jest.mock("sonner-native", () => ({
  toast: Object.assign(jest.fn(), {
    success: jest.fn(),
    error: jest.fn(),
    warning: jest.fn(),
  }),
}))
jest.mock("react-native-gesture-handler", () => {
  const chain: object = new Proxy({}, { get: () => () => chain })
  return {
    Gesture: new Proxy({}, { get: () => () => chain }),
    GestureDetector: ({ children }: { children: ReactNode }) => children,
    ScrollView: require("react-native").ScrollView,
  }
})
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

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 44, left: 0, right: 0, bottom: 34 },
}
const wrapper = ({ children }: { children: ReactNode }) => (
  <SafeAreaProvider initialMetrics={metrics}>{children}</SafeAreaProvider>
)

const ACC = "22222222-2222-4222-8222-222222222222"
const view = (members: SharedAccount["members"]): SharedAccount => ({
  id: `fetched:${ACC}`,
  accountId: ACC,
  role: "owner",
  myStatus: "active",
  name: "Maya",
  type: "ewallet",
  color: "fin",
  currency: "PHP",
  archived: false,
  inNetWorth: true,
  balance: 0,
  owner: { id: "u-kai", name: "Kai" },
  members,
  records: [],
  recordsTotal: 0,
  categories: [],
  sharedAt: "2026-12-02T00:00:00.000Z",
})

const draw = () =>
  render(<ShareSection accountId={ACC} name="Maya" />, { wrapper })

/** Every red line in the panel: the load error and any action note. */
const errors = () =>
  [
    ...Object.values(SHARE_PROBLEM),
    "That didn't go through. Try again.",
  ].filter((text) => screen.queryByText(text))

beforeEach(() => {
  setConnectivity(true)
  mockFetch.mockReset()
  mockLinks.mockReset().mockResolvedValue([])
  mockCreate.mockReset()
})

test.each([
  [
    "a server without joint accounts (unknown route)",
    new ApiError(404, "not_found", "Not Found"),
    SHARE_PROBLEM.unavailable,
  ],
  [
    "an account the server doesn't hold yet",
    new ApiError(404, "account_not_found", "Account not found"),
    SHARE_PROBLEM.unsynced,
  ],
  ["a dropped request", new NetworkError("timeout"), SHARE_PROBLEM.offline],
  ["a server error", new ApiError(500, "error", "boom"), SHARE_PROBLEM.failed],
])("%s shows one error, no share buttons", async (_, error, text) => {
  mockFetch.mockRejectedValue(error)
  draw()
  await screen.findByText(text)
  expect(errors()).toEqual([text])
  expect(screen.queryByText("Add a friend")).toBeNull()
  expect(screen.queryByText("Invite by link")).toBeNull()
})

test("offline before asking shows the offline line alone", async () => {
  setConnectivity(false)
  draw()
  await screen.findByText(SHARE_PROBLEM.offline)
  expect(errors()).toEqual([SHARE_PROBLEM.offline])
  expect(mockFetch).not.toHaveBeenCalled()
})

test("Try again reloads and the panel comes back", async () => {
  mockFetch.mockRejectedValueOnce(new ApiError(404, "not_found", "Not Found"))
  draw()
  await screen.findByText(SHARE_PROBLEM.unavailable)
  mockFetch.mockResolvedValue(view([]))
  await act(async () => {
    fireEvent.press(screen.getByText("Try again"))
  })
  await screen.findByText("Add a friend")
  expect(screen.getByTestId("joint-share-empty")).toBeTruthy()
  expect(screen.queryByText("Your partner")).toBeNull()
  expect(errors()).toEqual([])
  expect(mockFetch).toHaveBeenCalledTimes(2)
})

test("a never-shared account loads the empty panel, and a link is made", async () => {
  mockFetch.mockResolvedValue(view([]))
  mockCreate.mockResolvedValue({
    id: "l1",
    createdAt: "2026-12-02T00:00:00.000Z",
    expiresAt: "2026-12-09T00:00:00.000Z",
    url: "https://unfurl.example/i/tok",
  })
  draw()
  await screen.findByTestId("joint-share-empty")
  await act(async () => {
    fireEvent.press(screen.getByText("Invite by link"))
  })
  await waitFor(() =>
    expect(screen.getByTestId("joint-invite-link")).toBeTruthy(),
  )
  expect(mockCreate).toHaveBeenCalledWith(ACC)
  expect(errors()).toEqual([])
})

test("a failed action after a good load is the only error shown", async () => {
  mockFetch.mockResolvedValue(view([]))
  mockCreate.mockRejectedValue(new ApiError(500, "error", "boom"))
  draw()
  await screen.findByTestId("joint-share-empty")
  await act(async () => {
    fireEvent.press(screen.getByText("Invite by link"))
  })
  await screen.findByText("That didn't go through. Try again.")
  expect(errors()).toEqual(["That didn't go through. Try again."])
})
