// The full Fern chat opened with ?thread= (a tap on Fern's "replied" push)
// shows that chat, not the latest one.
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
import { CompanionChat } from "../companion/chat"
import {
  addMessage,
  chatMessages,
  companionStore,
  currentThread,
  newChat,
} from "../companion/store"
import { chatPage } from "../notifications"

const params: { thread?: string } = {}
jest.mock("expo-router", () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn() },
  useLocalSearchParams: () => params,
  usePathname: () => "/capture",
}))
jest.mock("expo-audio", () => ({
  AudioModule: { requestRecordingPermissionsAsync: jest.fn() },
  RecordingPresets: { HIGH_QUALITY: {} },
  setAudioModeAsync: jest.fn(),
  useAudioRecorder: () => ({}),
  useAudioRecorderState: () => ({}),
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
jest.mock("../media", () => ({ exportCsv: jest.fn(), pickPhoto: jest.fn() }))

beforeEach(() => {
  configureStorage({
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
  })
  resetAll()
  delete params.thread
})

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 44, left: 0, right: 0, bottom: 34 },
}
const wrapper = ({ children }: { children: ReactNode }) => (
  <SafeAreaProvider initialMetrics={metrics}>{children}</SafeAreaProvider>
)
const state = () => companionStore.get()

test("?thread= opens that chat, and the page counts as on screen", () => {
  addMessage({ role: "me", text: "the older chat" })
  const older = currentThread(state()) as string
  newChat()
  addMessage({ role: "me", text: "the newer chat" })
  params.thread = older
  const view = render(<CompanionChat />, { wrapper })
  expect(chatMessages(state()).map((m) => m.text)).toEqual(["the older chat"])
  expect(chatPage.getState().on).toBe(true)
  act(() => view.unmount())
  expect(chatPage.getState().on).toBe(false)
})

test("Fern has no back button or daily spending card and keeps other trackers", () => {
  companionStore.set((s) => ({
    ...s,
    trackers: [
      ...s.trackers,
      { id: "life", label: "My score", metric: "life", createdAt: Date.now() },
    ],
  }))
  render(<CompanionChat />, { wrapper })
  expect(screen.queryByLabelText("Capture history")).toBeNull()
  expect(screen.queryByLabelText("Back")).toBeNull()
  expect(screen.queryByText("Daily spending")).toBeNull()
  expect(screen.getByText("My score")).toBeTruthy()
})

test("a fresh chat fits shortcuts and one-line recents without composer pills", () => {
  const clock = jest.spyOn(Date, "now")
  let at = Date.now()
  for (const text of ["First chat", "Second chat", "Third chat"]) {
    clock.mockReturnValue(++at)
    addMessage({ role: "me", text })
    newChat()
  }
  clock.mockRestore()
  render(<CompanionChat />, { wrapper })
  const welcome = screen.getByTestId("fern-welcome")
  const resize = (height: number) =>
    fireEvent(welcome, "layout", { nativeEvent: { layout: { height } } })
  resize(530)
  expect(screen.getByText(/I'm Fern/)).toBeTruthy()
  expect(
    screen.queryByText(/Tell me what happened|Today's plan is done/),
  ).toBeNull()
  expect(screen.queryByText("Meal")).toBeNull()
  expect(screen.queryByText("Expense")).toBeNull()
  expect(screen.queryByText("Patterns from your past records")).toBeNull()
  expect(within(welcome).getByLabelText("Insights")).toBeTruthy()
  const recents = within(screen.getByTestId("recent-chats"))
  expect(recents.getAllByRole("button")).toHaveLength(2)
  expect(recents.getByText("Third chat").props.numberOfLines).toBe(1)
  resize(410)
  expect(
    within(screen.getByTestId("recent-chats")).getAllByRole("button"),
  ).toHaveLength(1)
  resize(260)
  expect(screen.queryByTestId("recent-chats")).toBeNull()
  expect(screen.getByLabelText("Chats")).toBeTruthy()
  resize(530)
  fireEvent.press(screen.getByLabelText("Open Third chat"))
  expect(screen.queryByTestId("fern-welcome")).toBeNull()
  expect(screen.getByText("Third chat")).toBeTruthy()
  expect(screen.queryByText("Plan my day")).toBeNull()
})

test("New chat opens a fresh welcome from the header and keeps the previous conversation", () => {
  addMessage({ role: "me", text: "Previous meal" })
  const prior = currentThread(state())
  render(<CompanionChat />, { wrapper })
  fireEvent.press(screen.getByLabelText("New chat"))
  expect(currentThread(state())).not.toBe(prior)
  expect(screen.getByTestId("fern-welcome")).toBeTruthy()
  expect(chatMessages(state())).toHaveLength(0)
  expect(
    state().messages.some(
      (m) => m.threadId === prior && m.text === "Previous meal",
    ),
  ).toBe(true)
})

test("opening a long chat mounts the latest page and keeps earlier messages available", () => {
  for (let i = 0; i < 35; i++) addMessage({ role: "me", text: `Entry ${i}` })
  render(<CompanionChat />, { wrapper })
  expect(screen.queryByText("Entry 0")).toBeNull()
  expect(screen.getByText("Entry 34")).toBeTruthy()
  fireEvent.press(screen.getByText("Show earlier messages"))
  expect(screen.getByText("Entry 0")).toBeTruthy()
  expect(screen.queryByText("Show earlier messages")).toBeNull()
})
