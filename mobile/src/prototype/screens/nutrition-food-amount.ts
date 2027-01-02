import type { MealItem } from "@domain/fitness/data"
import { uid } from "@domain/lib/store"
import { scaleFood } from "@/live/food-scale"
import type { LibraryFood } from "@/live/nutrition-foods"

/** A number with thousands separators, one decimal at most. */
export const fmt = (v: number) =>
  v.toLocaleString("en-US", { maximumFractionDigits: 1 })

/** The units a food can be logged in: grams, and its piece or serving. */
export function unitsFor(food: LibraryFood): string[] {
  const own = food.basis === "100g" ? "piece" : food.basis
  return food.basis === "100g"
    ? ["g", ...(food.unit_grams ? [own] : [])]
    : [own, ...(food.unit_grams ? ["g"] : [])]
}

/** The amount a food starts at, and the one tap on Eat again adds: 100 g
 * of a per-100 g food, else one of its piece or serving. */
export function defaultAmount(food: LibraryFood): {
  qty: number
  unit: string
} {
  const unit = unitsFor(food)[0]
  return { qty: unit === "g" ? 100 : 1, unit }
}

/** "100 g", "1 piece", "2 servings": an amount as people say it. */
export function amountLabel(qty: number, unit: string): string {
  return unit === "g"
    ? `${fmt(qty)} g`
    : `${fmt(qty)} ${unit}${qty === 1 ? "" : "s"}`
}

/** The meal item for ``qty`` ``unit`` of ``food``; null when it cannot be
 * scaled (grams of a food with no unit weight). */
export function libraryItem(
  food: LibraryFood,
  qty: number,
  unit: string,
): MealItem | null {
  const s = scaleFood(food, qty, unit)
  if (!s) return null
  return {
    id: uid(),
    name: food.name,
    qty,
    unit,
    kcal: s.kcal,
    protein: s.protein,
    carbs: s.carbs,
    fat: s.fat,
    ...(s.fiber !== null ? { fiber: s.fiber } : {}),
    ...(s.fiber_soluble != null ? { fiberSoluble: s.fiber_soluble } : {}),
    ...(s.fiber_insoluble != null ? { fiberInsoluble: s.fiber_insoluble } : {}),
    ...(s.sat_fat !== null ? { satFat: s.sat_fat } : {}),
    ...(s.sugar !== null ? { sugar: s.sugar } : {}),
    ...(s.sodium !== null ? { sodium: s.sodium } : {}),
    assumption: `From your food library: ${food.name}`,
  }
}
