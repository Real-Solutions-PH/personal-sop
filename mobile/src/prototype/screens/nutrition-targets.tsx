import { setMacroTarget } from "@domain/fitness/actions"
import { fmtDay, targetFor } from "@domain/fitness/calc"
import type { Macros, NutrientLimits } from "@domain/fitness/data"
import { DAILY_LIMITS, FIBER_GOAL } from "@domain/fitness/limits"
import {
  type Plan,
  type PlanInputs,
  planInputsFrom,
  planNotes,
  TARGET_MAX,
} from "@domain/fitness/plan"
import { fitStore } from "@domain/fitness/store"
import { dayKey } from "@domain/lib/day"
import { Gauge, History, Save, Sparkles, Target } from "lucide-react-native"
import { useState } from "react"
import { View } from "react-native"
import { toast } from "sonner-native"
import { Stepper } from "../fitness-controls"
import { border, Copy, Frame, Line, SectionHeading, Tap } from "../native-kit"
import { replace } from "../navigation"
import { useTheme } from "../theme"
import { Button, Screen } from "../ui"
import { PlanForm, PlanNotes } from "./nutrition-plan"
export function MacroTargets() {
  const s = fitStore.use((s) => s),
    theme = useTheme(),
    current = targetFor(s, dayKey()),
    [t, setT] = useState<Macros>(
      current ?? { kcal: 2100, protein: 160, carbs: 210, fat: 70 },
    ),
    [limits, setLimits] = useState({
      satFatMax: current?.satFatMax ?? DAILY_LIMITS.satFat,
      sugarMax: current?.sugarMax ?? DAILY_LIMITS.sugar,
      sodiumMax: current?.sodiumMax ?? DAILY_LIMITS.sodium,
      fiberGoal: current?.fiberGoal ?? FIBER_GOAL,
      // 0 means no goal: the split has no default, and a goal of none
      // eaten is not one anyone sets.
      fiberSolubleGoal: current?.fiberSolubleGoal ?? 0,
      fiberInsolubleGoal: current?.fiberInsolubleGoal ?? 0,
    }),
    [suggestion, setSuggestion] = useState<Plan | null>(null),
    [planning, setPlanning] = useState(false),
    // The inputs the last suggestion was estimated from, so its notes agree.
    [planIn, setPlanIn] = useState<PlanInputs | null>(null),
    calc = t.protein * 4 + t.carbs * 4 + t.fat * 9,
    mismatch = Math.abs(calc - t.kcal) > t.kcal * 0.05,
    history = [...s.targets].sort((a, b) =>
      b.effectiveFrom.localeCompare(a.effectiveFrom),
    )
  const split = () => {
    const fat = Math.round((t.kcal * 0.27) / 9),
      carbs = Math.max(0, Math.round((t.kcal - t.protein * 4 - fat * 9) / 4))
    setT({ ...t, fat, carbs })
  }
  const inputs = planIn ?? planInputsFrom(s),
    notes = inputs ? planNotes({ ...t, fiberG: limits.fiberGoal }, inputs) : []
  return (
    <Screen
      title="Macro targets"
      // A target change is a dated entry, so it is one
      // deliberate Save, pinned on screen, not a write on every stepper tap.
      footer={
        <View style={{ paddingHorizontal: 16, paddingVertical: 8 }}>
          <Button
            icon={Save}
            onPress={() => {
              if (
                ![t.kcal, t.protein, t.carbs, t.fat].every(Number.isFinite) ||
                t.kcal < 500 ||
                t.kcal > TARGET_MAX.kcal ||
                t.protein < 0 ||
                t.protein > TARGET_MAX.protein ||
                t.carbs < 0 ||
                t.carbs > TARGET_MAX.carbs ||
                t.fat < 0 ||
                t.fat > TARGET_MAX.fat
              ) {
                toast.error("Enter targets within the supported range")
                return
              }
              if (
                ![
                  limits.satFatMax,
                  limits.sugarMax,
                  limits.sodiumMax,
                  limits.fiberGoal,
                  limits.fiberSolubleGoal,
                  limits.fiberInsolubleGoal,
                ].every((n) => Number.isFinite(n) && n >= 0)
              ) {
                toast.error("Enter limits of zero or more")
                return
              }
              if (
                limits.fiberSolubleGoal + limits.fiberInsolubleGoal >
                limits.fiberGoal
              ) {
                toast.error(
                  "Soluble and insoluble goals add up to more than the fiber goal",
                )
                return
              }
              // A limit left at its default is stored as unset, so it keeps
              // following the default.
              const own: NutrientLimits = {
                satFatMax:
                  limits.satFatMax === DAILY_LIMITS.satFat
                    ? undefined
                    : limits.satFatMax,
                sugarMax:
                  limits.sugarMax === DAILY_LIMITS.sugar
                    ? undefined
                    : limits.sugarMax,
                sodiumMax:
                  limits.sodiumMax === DAILY_LIMITS.sodium
                    ? undefined
                    : limits.sodiumMax,
                fiberGoal:
                  limits.fiberGoal === FIBER_GOAL
                    ? undefined
                    : limits.fiberGoal,
                fiberSolubleGoal: limits.fiberSolubleGoal || undefined,
                fiberInsolubleGoal: limits.fiberInsolubleGoal || undefined,
              }
              setMacroTarget({ ...t, ...own })
              replace("/nutrition")
            }}
          >
            Save
          </Button>
        </View>
      }
    >
      {!current && (
        <Frame style={{ padding: 16 }}>
          <Copy size={14}>
            No targets yet. Enter calories and protein — carbs and fat can
            auto-split.
          </Copy>
        </Frame>
      )}
      <SectionHeading icon={Target}>Daily targets</SectionHeading>
      <Frame style={{ padding: 16, gap: 20 }}>
        <Stepper
          label="Calories"
          value={t.kcal}
          onChange={(kcal) => setT({ ...t, kcal })}
          step={50}
          min={500}
          max={TARGET_MAX.kcal}
          unit="kcal"
          decimals={0}
        />
        <PlanNotes notes={notes} field="kcal" />
        <Stepper
          label="Protein"
          value={t.protein}
          onChange={(protein) => setT({ ...t, protein })}
          step={5}
          max={TARGET_MAX.protein}
          unit="g"
          decimals={0}
        />
        <PlanNotes notes={notes} field="protein" />
        <Line style={{ gap: 12 }}>
          <View style={{ flex: 1 }}>
            <Stepper
              compact
              label="Carbs"
              value={t.carbs}
              onChange={(carbs) => setT({ ...t, carbs })}
              step={5}
              max={TARGET_MAX.carbs}
              unit="g"
              decimals={0}
            />
          </View>
          <View style={{ flex: 1 }}>
            <Stepper
              compact
              label="Fat"
              value={t.fat}
              onChange={(fat) => setT({ ...t, fat })}
              step={5}
              max={TARGET_MAX.fat}
              unit="g"
              decimals={0}
            />
            <PlanNotes notes={notes} field="fat" />
          </View>
        </Line>
        <View
          style={{
            padding: 12,
            borderRadius: 12,
            backgroundColor: mismatch ? `${theme.warn}26` : `${theme.good}1a`,
          }}
        >
          <Copy size={14} style={{ color: mismatch ? theme.warn : theme.good }}>
            P×4 + C×4 + F×9 ={" "}
            <Copy
              size={14}
              weight="semibold"
              style={{ color: mismatch ? theme.warn : theme.good }}
            >
              {calc.toLocaleString("en-US")}
            </Copy>{" "}
            kcal
            {mismatch
              ? ` — ${calc > t.kcal ? "over" : "under"} your ${t.kcal.toLocaleString("en-US")} by ${Math.abs(calc - t.kcal).toLocaleString("en-US")}.`
              : " ✓ adds up."}
          </Copy>
          {mismatch && (
            <Tap onPress={split}>
              <Copy
                size={14}
                weight="semibold"
                style={{ color: theme.warn, textDecorationLine: "underline" }}
              >
                Auto-split carbs/fat
              </Copy>
            </Tap>
          )}
        </View>
      </Frame>
      <View style={{ marginTop: -12 }}>
        <SectionHeading
          icon={Gauge}
          action={
            <Tap
              onPress={() =>
                setLimits({
                  satFatMax: DAILY_LIMITS.satFat,
                  sugarMax: DAILY_LIMITS.sugar,
                  sodiumMax: DAILY_LIMITS.sodium,
                  fiberGoal: FIBER_GOAL,
                  fiberSolubleGoal: 0,
                  fiberInsolubleGoal: 0,
                })
              }
            >
              <Copy size={12} weight="semibold" style={{ color: theme.nut }}>
                WHO defaults
              </Copy>
            </Tap>
          }
        >
          Stay under
        </SectionHeading>
        <Frame style={{ padding: 16, gap: 20 }}>
          <Line style={{ gap: 12 }}>
            <View style={{ flex: 1 }}>
              <Stepper
                compact
                label="Sat fat"
                value={limits.satFatMax}
                onChange={(satFatMax) => setLimits({ ...limits, satFatMax })}
                step={1}
                max={200}
                unit="g"
                decimals={0}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Stepper
                compact
                label="Sugar"
                value={limits.sugarMax}
                onChange={(sugarMax) => setLimits({ ...limits, sugarMax })}
                step={1}
                max={300}
                unit="g"
                decimals={0}
              />
            </View>
          </Line>
          <Stepper
            label="Sodium"
            value={limits.sodiumMax}
            onChange={(sodiumMax) => setLimits({ ...limits, sodiumMax })}
            step={100}
            max={10000}
            unit="mg"
            decimals={0}
          />
          <Stepper
            label="Fiber goal"
            value={limits.fiberGoal}
            onChange={(fiberGoal) => setLimits({ ...limits, fiberGoal })}
            step={1}
            max={TARGET_MAX.fiber}
            unit="g"
            decimals={0}
          />
          <Line style={{ gap: 12, marginTop: -8 }}>
            <View style={{ flex: 1 }}>
              <Stepper
                compact
                label="Soluble"
                value={limits.fiberSolubleGoal}
                onChange={(fiberSolubleGoal) =>
                  setLimits({ ...limits, fiberSolubleGoal })
                }
                step={1}
                max={TARGET_MAX.fiber}
                unit="g"
                decimals={0}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Stepper
                compact
                label="Insoluble"
                value={limits.fiberInsolubleGoal}
                onChange={(fiberInsolubleGoal) =>
                  setLimits({ ...limits, fiberInsolubleGoal })
                }
                step={1}
                max={TARGET_MAX.fiber}
                unit="g"
                decimals={0}
              />
            </View>
          </Line>
          <Copy size={12} muted style={{ marginTop: -12 }}>
            Parts of the fiber goal; 0 leaves one unset.
          </Copy>
          <PlanNotes notes={notes} field="fiber" />
          <Copy size={12} muted>
            Defaults follow WHO guidance for a 2,000 kcal day. Today, Nutrition
            and Profile hold your meals against these.
          </Copy>
        </Frame>
      </View>
      <Frame style={{ padding: 16 }}>
        <Line style={{ justifyContent: "space-between" }}>
          <View style={{ flex: 1 }}>
            <Line style={{ gap: 6 }}>
              <Sparkles size={14} color={theme.muted} />
              <Copy size={13} weight="medium" muted>
                Help me pick
              </Copy>
            </Line>
            <Copy size={12} muted>
              For adults outside pregnancy and breastfeeding.
            </Copy>
          </View>
          <Button
            small
            tone="quiet"
            icon={Sparkles}
            onPress={() => {
              setSuggestion(null)
              setPlanning(!planning)
            }}
          >
            {planning ? "Cancel" : "Suggest"}
          </Button>
        </Line>
        {planning && (
          <View style={{ marginTop: 12 }}>
            <PlanForm
              previous={planIn}
              applyLabel="Get suggestion"
              onApply={(p, i) => {
                setSuggestion(p)
                setPlanIn(i)
                setPlanning(false)
              }}
            />
          </View>
        )}
        {suggestion && (
          <View
            style={{
              gap: 8,
              marginTop: 12,
              padding: 12,
              borderRadius: 12,
              backgroundColor: `${theme.nut}1a`,
              justifyContent: "space-between",
            }}
          >
            {suggestion.strategy && (
              <>
                <Copy size={15} weight="semibold">
                  {suggestion.strategy.name}
                </Copy>
                {suggestion.strategy.warning && (
                  <Copy size={14} style={{ color: theme.warn }}>
                    {suggestion.strategy.warning}
                  </Copy>
                )}
                <Copy size={13}>{suggestion.strategy.detail}</Copy>
              </>
            )}
            <Line style={{ gap: 10, justifyContent: "space-between" }}>
              <Copy size={14} style={{ flex: 1 }}>
                {suggestion.kcal} kcal · P{suggestion.protein} · C
                {suggestion.carbs} · F{suggestion.fat}
              </Copy>
              <Tap
                style={{
                  minHeight: 44,
                  minWidth: 44,
                  justifyContent: "center",
                  alignItems: "center",
                }}
                onPress={() => {
                  setT({
                    kcal: suggestion.kcal,
                    protein: suggestion.protein,
                    carbs: suggestion.carbs,
                    fat: suggestion.fat,
                  })
                  setLimits({ ...limits, fiberGoal: suggestion.fiberG })
                  setSuggestion(null)
                }}
              >
                <Copy size={14} weight="semibold" style={{ color: theme.nut }}>
                  Use
                </Copy>
              </Tap>
            </Line>
          </View>
        )}
      </Frame>
      <View style={{ marginTop: -12 }}>
        <SectionHeading icon={History}>History</SectionHeading>
        <Frame>
          {history.map((h, i) => (
            <Line
              key={h.id}
              style={{
                justifyContent: "space-between",
                paddingHorizontal: 16,
                paddingVertical: 12,
                borderTopWidth: i ? 1 : 0,
                borderColor: border(theme.line, 0.6),
              }}
            >
              <View>
                <Copy size={14} weight="medium">
                  {i === 0 ? "Current" : "Previous"}
                </Copy>
                <Copy size={12} muted>
                  from {fmtDay(h.effectiveFrom)}
                </Copy>
              </View>
              <Copy size={14} muted>
                {h.kcal} · P{h.protein} C{h.carbs} F{h.fat}
              </Copy>
            </Line>
          ))}
          {!history.length && (
            <Copy size={14} muted style={{ padding: 16 }}>
              No targets saved yet.
            </Copy>
          )}
        </Frame>
      </View>
    </Screen>
  )
}
