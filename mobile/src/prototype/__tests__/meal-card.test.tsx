// The meal card shows each item's detail, and reads saturated fat, sugar
// and sodium as a share of a daily limit (near it: a percentage; past it:
// "over"), not as goals to hit.
import type { RecordCard } from "@domain/capture/data"
import { fitStore } from "@domain/fitness/store"
import { configureStorage, resetAll } from "@domain/lib/store"
import { render, screen } from "@testing-library/react-native"
import { CaptureSummary } from "../screens/capture-summary"
import { Ring } from "../visual"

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
  runOnJS: (fn: unknown) => fn,
  useReducedMotion: () => true,
}))
jest.mock("sonner-native", () => ({
  toast: Object.assign(jest.fn(), {
    success: jest.fn(),
    error: jest.fn(),
    warning: jest.fn(),
  }),
}))
jest.mock("expo-router", () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn() },
  useLocalSearchParams: () => ({}),
  usePathname: () => "/",
}))

beforeEach(() => {
  configureStorage({
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
  })
  resetAll()
})

const card = (items: object[]): RecordCard =>
  ({
    t: "record",
    id: "c1",
    target: "fitness",
    tier: "confirm",
    state: "proposed",
    confidence: 0.8,
    payload: {
      kind: "meal",
      raw: "",
      label: "breakfast",
      items,
      confidence: 0.8,
    },
  }) as unknown as RecordCard

const base = { qty: 1, unit: "plate", protein: 20, carbs: 40, fat: 15 }

test("each item lists its nutrients; limits read as a share of the day", () => {
  render(
    <CaptureSummary
      card={card([
        {
          ...base,
          name: "Longsilog",
          kcal: 650,
          fiber: 2,
          satFat: 9,
          sugar: 6,
          sodium: 1700,
        },
        { ...base, name: "Iced tea", kcal: 120, sugar: 30, sodium: 600 },
      ])}
    />,
  )
  expect(
    screen.getByText("Sat fat 9g · Sugar 6g · Sodium 1,700 mg"),
  ).toBeTruthy()
  expect(screen.getByText("Daily limits")).toBeTruthy()
  // The first dish and drink have equal protein but different calories.
  for (const label of [
    "Protein, 20g, 12%",
    "Carbs, 40g, 23%",
    "Fat, 15g, 21%",
    "Fiber, 2g, 1%",
  ]) {
    expect(
      screen.getByLabelText(`Longsilog, ${label} of calories`),
    ).toBeTruthy()
  }
  expect(
    screen.getByLabelText("Iced tea, Protein, 20g, 67% of calories"),
  ).toBeTruthy()

  // 9 of 20 g saturated fat; 36 of 50 g sugar (72%); 2,300 of 2,000 mg sodium.
  expect(screen.getByText("9 / 20 g · 45% of max")).toBeTruthy()
  expect(screen.getByText("36 / 50 g · 72% of max")).toBeTruthy()
  expect(screen.getByText("2,300 / 2,000 mg · 300 mg over")).toBeTruthy()
  expect(
    screen.getByLabelText(
      /Sodium: 2,300 mg of a 2,000 mg daily limit, over the limit/,
    ),
  ).toBeTruthy()
})

test("a meal without nutrient detail shows no limits section", () => {
  fitStore.set((s) => ({ ...s, targets: [] }))
  render(<CaptureSummary card={card([{ ...base, name: "Rice", kcal: 205 }])} />)
  expect(screen.queryByText("Daily limits")).toBeNull()
  expect(screen.getByText("Rice")).toBeTruthy()
  expect(screen.getByLabelText("Protein, 20g, 39% of calories")).toBeTruthy()
  expect(screen.getByLabelText("205 kcal")).toBeTruthy()
  expect(screen.queryByText(/daily goal/)).toBeNull()
})

test("meal percentages use the logged kcal, separating fiber from total carbs", () => {
  render(
    <CaptureSummary
      card={card([
        {
          ...base,
          name: "Salad",
          kcal: 110,
          protein: 4,
          carbs: 11,
          fat: 5.5,
          fiber: 0.7,
        },
      ])}
    />,
  )
  for (const label of [
    "Protein, 4g, 15%",
    "Carbs, 11g, 37%",
    "Fat, 5.5g, 45%",
    "Fiber, 0.7g, 1%",
  ]) {
    expect(screen.getByLabelText(`${label} of calories`)).toBeTruthy()
  }
})
test("zero calories and missing fiber do not produce misleading percentages", () => {
  render(
    <CaptureSummary
      card={card([
        { ...base, name: "Water", kcal: 0, protein: 0, carbs: 0, fat: 0 },
      ])}
    />,
  )
  expect(screen.queryByText(/%$/, { includeHiddenElements: true })).toBeNull()
  expect(
    screen.queryByText("Fiber", { includeHiddenElements: true }),
  ).toBeNull()
})

test("the calorie ring uses today's budget and macro rings use this meal's kcal", () => {
  fitStore.set((s) => ({
    ...s,
    targets: [
      {
        id: "goal",
        effectiveFrom: "2020-01-01",
        kcal: 1750,
        protein: 140,
        carbs: 185,
        fat: 50,
      },
    ],
  }))
  render(
    <CaptureSummary
      card={card([
        {
          ...base,
          name: "Dinner",
          kcal: 388,
          protein: 27.8,
          carbs: 34.4,
          fat: 15.1,
          fiber: 1.7,
        },
      ])}
    />,
  )
  expect(screen.getByText("22% of daily goal")).toBeTruthy()
  expect(screen.getByText("Calories by macro")).toBeTruthy()
  const rings = screen.UNSAFE_getAllByType(Ring)
  expect(rings).toHaveLength(5)
  for (const [i, kcal] of [388, 111.2, 130.8, 135.9, 3.4].entries()) {
    expect(rings[i].props.value).toBeCloseTo(kcal / (i === 0 ? 1750 : 388))
  }
  for (const pct of ["29%", "34%", "35%", "1%"])
    expect(screen.getByText(pct, { includeHiddenElements: true })).toBeTruthy()
})
