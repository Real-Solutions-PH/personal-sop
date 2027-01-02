import * as C from "@domain/fitness/calc"
import { dayDetail, fiberGoalFor, limitsFor } from "@domain/fitness/limits"
import { fitStore } from "@domain/fitness/store"
import { View } from "react-native"
import { Copy } from "../native-kit"
import { LimitList } from "./nutrient-limits"
import { MacroRings } from "./nutrition"

/** One day's food against the target: rings for the goals (calories,
 * protein, carbs, fat and fiber) and the "Stay under" bars
 * for the limits. The Today card and Fern's nutrition card both draw it. */
export function NutritionDay({ day }: { day: string }) {
  const s = fitStore.use((s) => s)
  const totals = C.dayTotals(s, day)
  const target = C.budgetFor(s, day)
  const detail = dayDetail(C.mealsOn(s, day))
  return (
    <View style={{ gap: 16 }}>
      <View style={{ gap: 12 }}>
        <MacroRings
          totals={totals.totals}
          target={target}
          fiber={{ value: detail.fiber ?? 0, goal: fiberGoalFor(target) }}
        />
        {!target && (
          <Copy size={12} muted>
            No targets yet — showing what you ate
          </Copy>
        )}
        {totals.pending > 0 && (
          <Copy size={12} muted>
            +{totals.pending} pending
          </Copy>
        )}
      </View>
      <LimitList detail={detail} limits={limitsFor(target)} />
    </View>
  )
}
