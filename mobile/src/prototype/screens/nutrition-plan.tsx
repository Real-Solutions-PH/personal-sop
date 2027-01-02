// The body-stats form behind personalized plans: collects the profile and
// goal, saves them, and hands back the estimated daily targets.
import {
  logWeighIn,
  updateSettings,
  updateWeighIn,
} from "@domain/fitness/actions"
import { latestBodyweight, latestWeighIn } from "@domain/fitness/calc"
import {
  ACTIVITY,
  type ActivityLevel,
  ageFrom,
  estimatePlan,
  GOALS,
  type NoteField,
  type Plan,
  type PlanGoal,
  type PlanInputs,
  type PlanNote,
  planGoalFor,
  type Sex,
} from "@domain/fitness/plan"
import { fitStore } from "@domain/fitness/store"
import { Check, Sparkles } from "lucide-react-native"
import { type ReactNode, useEffect, useState } from "react"
import { TextInput, View } from "react-native"
import { Copy, Line, Tap } from "../native-kit"
import { fonts, useTheme } from "../theme"
import { Button } from "../ui"
import { displayMass, kilograms } from "../units"

const num = (s: string) => (s.trim() === "" ? Number.NaN : Number(s))

/** cm as ft + in fields; rounding total inches first so 11.8 in carries. */
function feetInches(cm: number | undefined) {
  if (cm === undefined || Number.isNaN(cm)) return { ft: "", inch: "" }
  const inches = Math.round(cm / 2.54)
  return { ft: String(Math.floor(inches / 12)), inch: String(inches % 12) }
}

const QUESTION: Record<string, string> = {
  Sex: "What's your sex?",
  "Birth year": "What year were you born?",
  Height: "How tall are you?",
  Weight: "What do you weigh?",
  Activity: "How active are you?",
  Goal: "What's your goal?",
  "Body fat % (optional)": "Know your body fat %?",
}
const BUILDING = [
  "Working out your resting burn",
  "Adding your activity",
  "Setting calories for your goal",
  "Splitting protein, carbs, fat and fiber",
]

/** Muted warning copy for one field's notes; nothing when there are none. */
export function PlanNotes({
  notes,
  field,
}: {
  notes: PlanNote[]
  field: NoteField
}) {
  const t = useTheme(),
    mine = notes.filter((n) => n.field === field)
  if (!mine.length) return null
  return (
    <View style={{ marginTop: 4 }}>
      {mine.map((n) => (
        <Copy key={n.text} size={12} style={{ color: t.warn }}>
          {n.text}
        </Copy>
      ))}
    </View>
  )
}

export function PlanForm({
  onApply,
  previous,
  applyLabel = "Apply",
  askWeight = true,
  guided = false,
}: {
  onApply: (plan: Plan, inputs: PlanInputs) => void
  previous?: PlanInputs | null
  applyLabel?: string
  askWeight?: boolean
  /** One question per screen, then a short "building" beat before applying. */
  guided?: boolean
}) {
  const t = useTheme(),
    fit = fitStore.use((s) => s),
    st = fit.settings,
    latest = latestWeighIn(fit),
    bw = latestBodyweight(fit),
    feet = feetInches(st.heightCm),
    // Units start from the app setting; each field can be switched here.
    [heightUnit, setHeightUnit] = useState<"cm" | "ft">(
      st.units === "lb" ? "ft" : "cm",
    ),
    [massUnit, setMassUnit] = useState<"kg" | "lb">(st.units),
    [sex, setSex] = useState<Sex | undefined>(st.sex),
    [year, setYear] = useState(st.birthYear ? String(st.birthYear) : ""),
    [cm, setCm] = useState(st.heightCm ? String(st.heightCm) : ""),
    [ft, setFt] = useState(feet.ft),
    [inch, setInch] = useState(feet.inch),
    [weight, setWeight] = useState(bw ? String(displayMass(bw, st.units)) : ""),
    [activity, setActivity] = useState<ActivityLevel | undefined>(st.activity),
    savedGoal = planGoalFor(st),
    [goal, setGoal] = useState<PlanGoal>(
      savedGoal === "recomp" ? "maintain" : savedGoal,
    ),
    [target, setTarget] = useState(
      previous?.targetKg
        ? String(displayMass(previous.targetKg, st.units))
        : "",
    ),
    [weeks, setWeeks] = useState(previous?.weeks ? String(previous.weeks) : ""),
    // Optional, so never pre-filled: an old reading would silently switch
    // the estimate to the lean-mass formula.
    [bf, setBf] = useState(
      previous?.bodyFatPct ? String(previous.bodyFatPct) : "",
    ),
    [at, setAt] = useState(0),
    [building, setBuilding] = useState(-1)

  const heightCm =
      heightUnit === "ft" ? (num(ft) * 12 + num(inch || "0")) * 2.54 : num(cm),
    weightKg = kilograms(num(weight), massUnit),
    age = ageFrom(num(year)),
    bodyFat = bf.trim() === "" ? undefined : num(bf),
    yearOk = Number.isInteger(num(year)) && age >= 13 && age <= 100,
    heightOk = heightCm >= 100 && heightCm <= 250,
    weightOk = weightKg > 20 && weightKg < 500,
    bfOk = bodyFat === undefined || (bodyFat >= 3 && bodyFat <= 70),
    changing = goal === "lose" || goal === "build",
    hasTime = !guided && !!weeks.trim(),
    hasTarget = !guided && changing && !!target.trim(),
    targetKg = hasTarget ? kilograms(num(target), massUnit) : undefined,
    duration = hasTime ? num(weeks) : undefined,
    profileOk = !!sex && !!activity && yearOk && heightOk && weightOk && bfOk

  function timelineError() {
    if (guided) return
    if (yearOk && age < 18)
      return "Personalized calorie estimates are for adults. Ask a clinician about your growth and nutrition."
    if (
      duration !== undefined &&
      (!Number.isSafeInteger(duration) || duration < 1 || duration > 520)
    )
      return "Enter a time between 1 and 520 weeks."
    if (changing && hasTarget !== hasTime)
      return "Enter both a target weight and a number of weeks, or leave both blank."
    if (targetKg !== undefined && weightOk) {
      if (!(targetKg > 20 && targetKg < 500)) return "Check your target weight."
      if (goal === "lose" && targetKg > weightKg)
        return "For fat loss, choose your current weight or less."
      if (goal === "build" && targetKg < weightKg)
        return "For muscle gain, choose your current weight or more."
    }
    if (
      goal === "lose" &&
      heightOk &&
      weightOk &&
      (targetKg ?? weightKg) < 18.5 * (heightCm / 100) ** 2
    )
      return "This weight is low for your height. Check with a clinician before aiming for fat loss."
  }
  const issue = timelineError()
  const valid = profileOk && !issue

  const inputs: PlanInputs | undefined =
    valid && sex && activity
      ? {
          sex,
          age,
          heightCm: Math.round(heightCm * 10) / 10,
          weightKg,
          bodyFatPct: bodyFat,
          activity,
          goal,
          targetKg,
          weeks: duration,
        }
      : undefined
  const estimate = inputs ? estimatePlan(inputs) : undefined
  const warning = issue ?? (hasTime ? estimate?.strategy?.warning : undefined)

  const submit = () => {
    if (!inputs || !estimate) return
    updateSettings({
      sex,
      birthYear: num(year),
      heightCm: inputs.heightCm,
      activity,
      planGoal: goal,
      goalDirection: GOALS[goal].direction,
    })
    // A pre-filled weight shown in lb and converted back mustn't count as new.
    if (!latest || Math.abs(weightKg - latest.weightKg) > 0.05)
      logWeighIn(weightKg, undefined, undefined, bodyFat)
    else if (bodyFat !== undefined)
      updateWeighIn(latest.id, { bodyFatPct: Math.round(bodyFat * 10) / 10 })
    onApply(estimate, inputs)
  }

  // Switching a unit converts what's typed, so nothing has to be re-entered.
  const toHeight = (u: "cm" | "ft") => {
    if (u === heightUnit) return
    if (u === "ft") {
      const f = feetInches(cm.trim() ? num(cm) : undefined)
      setFt(f.ft)
      setInch(f.inch)
    } else if (ft.trim())
      setCm(String(Math.round((num(ft) * 12 + num(inch || "0")) * 25.4) / 10))
    setHeightUnit(u)
  }
  const toMass = (u: "kg" | "lb") => {
    if (u === massUnit) return
    if (weight.trim())
      setWeight(String(displayMass(kilograms(num(weight), massUnit), u)))
    if (target.trim() && Number.isFinite(num(target)))
      setTarget(String(displayMass(kilograms(num(target), massUnit), u)))
    setMassUnit(u)
  }

  const label = (text: string, units?: ReactNode) => (
    <Line style={{ marginTop: 16, marginBottom: 4, gap: 8 }}>
      <Copy size={14} weight="medium" style={{ flex: 1 }}>
        {text}
      </Copy>
      {units}
    </Line>
  )
  const unit = (text: string, on: boolean, press: () => void) => (
    <Tap
      key={text}
      role="radio"
      selected={on}
      onPress={press}
      label={`${text} units`}
      style={{
        height: 28,
        paddingHorizontal: 10,
        borderRadius: 14,
        borderWidth: 1,
        borderColor: on ? t.fit : t.line,
        backgroundColor: on ? t.fit : "transparent",
        justifyContent: "center",
      }}
    >
      <Copy size={12} weight="medium" style={{ color: on ? t.bg : t.muted }}>
        {text}
      </Copy>
    </Tap>
  )
  const input = (
    name: string,
    value: string,
    set: (v: string) => void,
    placeholder: string,
    unit?: string,
    integer?: boolean,
  ) => (
    <Line style={{ gap: 8, flex: 1, minWidth: 0 }}>
      <TextInput
        accessibilityLabel={name}
        placeholder={placeholder}
        placeholderTextColor={t.muted}
        value={value}
        onChangeText={(v) => set(v.replace(integer ? /\D/g : /[^\d.]/g, ""))}
        keyboardType={integer ? "number-pad" : "decimal-pad"}
        style={{
          height: 44,
          flex: 1,
          // Two inputs share a row for ft + in; without this they won't shrink.
          minWidth: 0,
          paddingHorizontal: 12,
          borderWidth: 1,
          borderColor: t.line,
          borderRadius: 12,
          backgroundColor: t.card,
          color: t.text,
          fontFamily: fonts.body,
          fontSize: 16,
        }}
      />
      {unit && <Copy muted>{unit}</Copy>}
    </Line>
  )
  const chip = (text: string, on: boolean, press: () => void) => (
    <Tap
      key={text}
      role="radio"
      selected={on}
      onPress={press}
      style={{
        height: guided ? 56 : 36,
        width: guided ? "100%" : undefined,
        paddingHorizontal: guided ? 18 : 14,
        borderRadius: guided ? 14 : 18,
        borderWidth: 1,
        borderColor: on ? t.fit : t.line,
        backgroundColor: on ? t.fit : t.card,
        justifyContent: "center",
      }}
    >
      <Copy
        size={guided ? 16 : 14}
        weight="medium"
        style={{ color: on ? t.bg : t.text }}
      >
        {text}
      </Copy>
    </Tap>
  )
  const wrap = { flexDirection: "row", flexWrap: "wrap", gap: 8 } as const

  const sections: { title: string; ok: boolean; body: ReactNode }[] = [
    {
      title: "Sex",
      ok: !!sex,
      body: (
        <View style={wrap}>
          {chip("Male", sex === "male", () => setSex("male"))}
          {chip("Female", sex === "female", () => setSex("female"))}
        </View>
      ),
    },
    {
      title: "Birth year",
      ok: yearOk,
      body: input("Birth year", year, setYear, "e.g. 1995", undefined, true),
    },
    {
      title: "Height",
      ok: heightOk,
      body: (
        <>
          {heightUnit === "ft" ? (
            <Line style={{ gap: 8 }}>
              {input("Height (ft)", ft, setFt, "5", "ft")}
              {input("Height (in)", inch, setInch, "9", "in")}
            </Line>
          ) : (
            input("Height (cm)", cm, setCm, "e.g. 175", "cm")
          )}
        </>
      ),
    },
    ...(askWeight
      ? [
          {
            title: "Weight",
            ok: weightOk,
            body: input(
              `Weight (${massUnit})`,
              weight,
              setWeight,
              massUnit === "lb" ? "e.g. 160" : "e.g. 72.5",
              massUnit,
            ),
          },
        ]
      : []),
    {
      title: "Activity",
      ok: !!activity,
      body: (
        <View style={wrap}>
          {(Object.keys(ACTIVITY) as ActivityLevel[]).map((k) =>
            chip(ACTIVITY[k].label, activity === k, () => setActivity(k)),
          )}
        </View>
      ),
    },
    {
      title: "Goal",
      ok: true,
      body: (
        <>
          <View style={wrap}>
            {(["lose", "maintain", "build"] as const).map((k) =>
              chip(GOALS[k].label, goal === k, () => setGoal(k)),
            )}
          </View>
          {!guided && (
            <>
              {changing && (
                <>
                  {label("Target weight")}
                  {input(
                    `Target weight (${massUnit})`,
                    target,
                    setTarget,
                    "Optional",
                    massUnit,
                  )}
                  <Copy size={12} muted style={{ marginTop: 6 }}>
                    Use your current weight to focus on body composition.
                  </Copy>
                </>
              )}
              {label(changing ? "Time to goal" : "Review after")}
              {input(
                "Time frame (weeks)",
                weeks,
                setWeeks,
                "e.g. 12",
                "weeks",
                true,
              )}
              {warning && (
                <Copy size={13} style={{ color: t.warn, marginTop: 8 }}>
                  {warning}
                </Copy>
              )}
            </>
          )}
        </>
      ),
    },
    {
      title: "Body fat % (optional)",
      ok: bfOk,
      body: input("Body fat % (optional)", bf, setBf, "e.g. 20", "%"),
    },
  ]
  const units = (title: string) =>
    title === "Height" ? (
      <>
        {unit("cm", heightUnit === "cm", () => toHeight("cm"))}
        {unit("ft", heightUnit === "ft", () => toHeight("ft"))}
      </>
    ) : title === "Weight" ? (
      <>
        {unit("kg", massUnit === "kg", () => toMass("kg"))}
        {unit("lb", massUnit === "lb", () => toMass("lb"))}
      </>
    ) : undefined

  // Ticks the checklist, then applies; leaving mid-way cancels it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: ticks on building only
  useEffect(() => {
    if (building < 0) return
    const id = setTimeout(() => {
      if (building < BUILDING.length) return setBuilding(building + 1)
      setBuilding(-1)
      submit()
    }, 450)
    return () => clearTimeout(id)
  }, [building])

  if (!guided)
    return (
      <View>
        {sections.map((x) => (
          <View key={x.title}>
            {label(x.title, units(x.title))}
            {x.body}
          </View>
        ))}
        <View style={{ marginTop: "auto", paddingTop: 24 }}>
          <Button icon={Sparkles} disabled={!valid} onPress={submit}>
            {applyLabel}
          </Button>
        </View>
      </View>
    )

  if (building >= 0)
    return (
      <View style={{ flex: 1, justifyContent: "center", gap: 12 }}>
        <Copy size={24} weight="display" style={{ letterSpacing: -0.6 }}>
          Building your plan…
        </Copy>
        {BUILDING.map((line, i) => (
          <Line key={line} style={{ gap: 12, opacity: i < building ? 1 : 0.3 }}>
            <Check size={24} color={t.fit} />
            <Copy size={14}>{line}</Copy>
          </Line>
        ))}
      </View>
    )

  const q = sections[at],
    last = at === sections.length - 1
  return (
    <View style={{ flex: 1 }}>
      <Line style={{ gap: 6 }}>
        {sections.map((x, i) => (
          <View
            key={x.title}
            style={{
              height: 4,
              flex: 1,
              borderRadius: 2,
              backgroundColor: i <= at ? t.fit : t.line,
            }}
          />
        ))}
      </Line>
      <Copy size={12} muted style={{ marginTop: 16 }}>
        {at + 1} of {sections.length}
      </Copy>
      <Line style={{ marginTop: 4, marginBottom: 16, gap: 8 }}>
        <Copy
          size={24}
          weight="display"
          style={{ flex: 1, letterSpacing: -0.6 }}
        >
          {QUESTION[q.title] ?? q.title}
        </Copy>
        {units(q.title)}
      </Line>
      <View>{q.body}</View>
      <View style={{ marginTop: "auto", paddingTop: 24, gap: 8 }}>
        <Button
          disabled={!q.ok || (last && !valid)}
          onPress={() => (last ? setBuilding(0) : setAt(at + 1))}
        >
          {last
            ? bf.trim()
              ? applyLabel
              : "Skip and see my plan"
            : "Continue"}
        </Button>
        {at > 0 && (
          <Button tone="quiet" onPress={() => setAt(at - 1)}>
            Back
          </Button>
        )}
      </View>
    </View>
  )
}
