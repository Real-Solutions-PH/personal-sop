import type { RecordCard } from "@domain/capture/data"
import { finStore } from "@domain/finance/store"
import { budgetFor } from "@domain/fitness/calc"
import { detailTotals } from "@domain/fitness/limits"
import { fitStore } from "@domain/fitness/store"
import { habitsStore } from "@domain/habits/store"
import { dayKey } from "@domain/lib/day"
import { tasksStore } from "@domain/tasks/store"
import { View } from "react-native"
import { mealEnergyShares, shareOf } from "../food-facts"
import { border, Copy, Line, Tap } from "../native-kit"
import { useTheme } from "../theme"
import { Ring } from "../visual"
import { useMoney } from "./finance"
import { LimitList } from "./nutrient-limits"
export function CaptureSummary({
  card,
  onAccount,
}: {
  card: RecordCard
  onAccount?: () => void
}) {
  const t = useTheme(),
    money = useMoney(),
    f = finStore.use((s) => s),
    h = habitsStore.use((s) => s),
    tasks = tasksStore.use((s) => s),
    p = card.payload,
    cat = (id?: string) => {
      const c = f.categories.find((x) => x.id === id)
      return c ? `${c.icon} ${c.name}` : "Uncategorised"
    },
    acct = (id?: string) => f.accounts.find((x) => x.id === id)?.name ?? "—"
  switch (p.kind) {
    case "expense":
    case "income":
      return (
        <View>
          <Line style={{ gap: 8, alignItems: "baseline" }}>
            <Copy
              size={30}
              weight="displayMedium"
              style={{ letterSpacing: -0.75 }}
            >
              {p.kind === "income" ? "+" : ""}
              {money(p.amount)}
            </Copy>
            <Copy size={14} muted lines={1} style={{ flex: 1 }}>
              {cat(p.categoryId)}
            </Copy>
          </Line>
          {p.kind === "expense" ? (
            <Line style={{ gap: 6, marginTop: 6, flexWrap: "wrap" }}>
              <Tap
                label={`Account: ${acct(p.accountId) === "—" ? "none" : acct(p.accountId)}`}
                onPress={onAccount ?? (() => {})}
                style={{
                  minHeight: 44,
                  justifyContent: "center",
                  paddingHorizontal: 10,
                  borderWidth: 1,
                  borderColor: border(t.fin, 0.3),
                  borderRadius: 8,
                }}
              >
                <Copy size={14} weight="medium" style={{ color: t.fin }}>
                  {acct(p.accountId)}
                  {onAccount ? " ⌄" : ""}
                </Copy>
              </Tap>
              {p.payee && (
                <Copy size={12} muted>
                  {p.payee}
                </Copy>
              )}
              {!!p.feeMinor && (
                <Copy size={12} muted>
                  + {money(p.feeMinor / 100)} {p.feeLabel ?? "fee"}
                </Copy>
              )}
              {p.fromReceipt && (
                <Copy size={12} muted>
                  from receipt
                </Copy>
              )}
            </Line>
          ) : (
            <Copy size={12} muted style={{ marginTop: 4 }}>
              {p.accountId ? `into ${acct(p.accountId)}` : "Account?"}
            </Copy>
          )}
        </View>
      )
    case "transfer":
      return (
        <View>
          <Copy size={30} weight="displayMedium">
            {money(p.amount)}
          </Copy>
          <Copy size={14} style={{ marginTop: 4 }}>
            {p.from ? acct(p.from) : "from?"} → {p.to ? acct(p.to) : "to?"}
          </Copy>
        </View>
      )
    case "planned":
      return (
        <View>
          <Line style={{ gap: 8, alignItems: "baseline" }}>
            <Copy size={18} weight="semibold">
              {p.name}
            </Copy>
            <Copy muted>{money(p.amount)}</Copy>
          </Line>
          <Copy size={12} muted>
            {p.date
              ? `Once, due ${new Date(`${p.date}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}`
              : `Monthly on day ${p.day}`}
            {p.type === "income" ? " · income" : ""} · {acct(p.accountId)}
          </Copy>
        </View>
      )
    case "task":
      return (
        <View style={{ gap: 6 }}>
          {p.tasks.slice(0, 6).map((x, i) => (
            <Line
              key={`${x.title}${i}`}
              style={{ gap: 8, alignItems: "flex-start" }}
            >
              <View
                style={{
                  width: 14,
                  height: 14,
                  borderRadius: 7,
                  borderWidth: 2,
                  borderColor: border(t.tsk, 0.3),
                  marginTop: 4,
                }}
              />
              <View style={{ flex: 1 }}>
                <Copy weight="medium">{x.title}</Copy>
                <Copy size={12} muted>
                  {tasks.lists.find((l) => l.id === x.listId)?.name ?? "Inbox"}
                  {x.dueDate
                    ? ` · ${new Date(`${x.dueDate}T12:00:00`).toLocaleDateString("en-PH", { month: "short", day: "numeric" })}${x.dueTime ? ` · ${x.dueTime}` : x.remind ? " · 9 AM" : ""}`
                    : ""}
                  {x.remind ? " · reminder" : ""}
                </Copy>
              </View>
            </Line>
          ))}
          {p.tasks.length > 6 && (
            <Copy size={12} muted>
              +{p.tasks.length - 6} more
            </Copy>
          )}
        </View>
      )
    case "taskComplete":
      return (
        <Copy
          weight="medium"
          style={{
            textDecorationLine:
              card.state === "saved" ? "line-through" : "none",
          }}
        >
          ✓ {tasks.tasks.find((x) => x.id === p.taskId)?.title ?? p.query}
        </Copy>
      )
    case "habitLog": {
      const item = h.habits.find((x) => x.id === p.habitId)
      return (
        <Line style={{ gap: 8 }}>
          <Copy size={24}>{item?.icon ?? "✓"}</Copy>
          <View>
            <Copy weight="semibold">{item?.name ?? "Which habit?"}</Copy>
            <Copy size={12} muted>
              {item?.type === "duration"
                ? `${p.value} min`
                : item?.type === "count"
                  ? `${p.add ? "+" : ""}${p.value} ${item.unit ?? ""}`
                  : "Done"}
              {card.dayOffset && card.dayOffset < 0 ? " · Yesterday" : ""}
            </Copy>
          </View>
        </Line>
      )
    }
    case "habitCreate":
      return (
        <Line style={{ gap: 8 }}>
          <Copy size={24}>{p.icon}</Copy>
          <View>
            <Copy weight="semibold">{p.name}</Copy>
            <Copy size={12} muted>
              {p.days.length === 7
                ? "Every day"
                : p.days.length === 5 &&
                    !p.days.includes(0) &&
                    !p.days.includes(6)
                  ? "Weekdays"
                  : p.days.map((d) => "SMTWTFS"[d]).join(" ")}
              {p.time ? ` · ${p.time}` : ""}
              {p.target
                ? ` · ${p.target} ${p.type === "duration" ? "min" : (p.unit ?? "")}`
                : ""}
            </Copy>
          </View>
        </Line>
      )
    case "routineStart": {
      const item = h.routines.find((x) => x.id === p.routineId)
      return (
        <Line style={{ gap: 8 }}>
          <Copy size={24}>{item?.icon ?? "🌅"}</Copy>
          <View>
            <Copy weight="semibold">{item?.name ?? "Which routine?"}</Copy>
            {item && (
              <Copy size={12} muted>
                {item.steps.length} steps
              </Copy>
            )}
          </View>
        </Line>
      )
    }
    case "weighIn":
      return (
        <View>
          <Copy size={30} weight="displayMedium">
            {p.kg} <Copy muted>kg</Copy>
          </Copy>
          {(p.bodyFatPct !== undefined || p.waistCm !== undefined) && (
            <Copy size={13} muted>
              {[
                p.bodyFatPct !== undefined && `${p.bodyFatPct}% body fat`,
                p.waistCm !== undefined && `${p.waistCm} cm waist`,
              ]
                .filter(Boolean)
                .join(" · ")}
            </Copy>
          )}
        </View>
      )
    case "journal":
      return (
        <View>
          <Copy size={15} lines={4} style={{ lineHeight: 24.375 }}>
            {p.body}
          </Copy>
          <Line style={{ gap: 6, marginTop: 8, flexWrap: "wrap" }}>
            {p.mood && (
              <Copy
                size={12}
                muted
                style={{
                  backgroundColor: t.soft,
                  paddingHorizontal: 6,
                  paddingVertical: 2,
                  borderRadius: 6,
                }}
              >
                {["", "Rough", "Meh", "Okay", "Good", "Great"][p.mood]}
              </Copy>
            )}
            {p.area && (
              <Copy
                size={12}
                style={{
                  color: t.life,
                  backgroundColor: border(t.life, 0.15),
                  paddingHorizontal: 6,
                  paddingVertical: 2,
                  borderRadius: 6,
                  textTransform: "capitalize",
                }}
              >
                {p.area}
              </Copy>
            )}
            {p.tags.map((tag) => (
              <Copy key={tag} size={12} muted>
                #{tag}
              </Copy>
            ))}
          </Line>
        </View>
      )
    case "meal": {
      const tot = p.items.reduce(
        (a, i) => ({
          kcal: a.kcal + i.kcal,
          protein: a.protein + i.protein,
          carbs: a.carbs + i.carbs,
          fat: a.fat + i.fat,
        }),
        { kcal: 0, protein: 0, carbs: 0, fat: 0 },
      )
      const extra = detailTotals(p.items)
      const single = p.items.length === 1 ? p.items[0] : undefined
      return (
        <View style={{ gap: 12 }}>
          <MealCalories
            kcal={tot.kcal}
            label={p.label}
            food={single?.name}
            confidence={card.confidence}
          />
          <MacroShares food={{ ...tot, fiber: extra.fiber }} />
          <LimitList detail={extra} scope="meal" only />
          {single
            ? single.assumption && (
                <Copy size={12} muted>
                  {single.assumption}
                </Copy>
              )
            : p.items.map((it, i) => {
                const limits = [
                  it.satFat !== undefined && `Sat fat ${fmtG(it.satFat)}`,
                  it.sugar !== undefined && `Sugar ${fmtG(it.sugar)}`,
                  it.sodium !== undefined &&
                    `Sodium ${Math.round(it.sodium).toLocaleString("en-US")} mg`,
                ]
                  .filter(Boolean)
                  .join(" · ")
                return (
                  <View
                    key={i}
                    style={{
                      paddingTop: 10,
                      borderTopWidth: 1,
                      borderColor: t.line,
                      gap: 6,
                    }}
                  >
                    <Line style={{ gap: 8 }}>
                      <Copy size={14} weight="semibold" style={{ flex: 1 }}>
                        {it.name}
                      </Copy>
                      <Copy size={14} weight="medium">
                        {Math.round(it.kcal)} kcal
                      </Copy>
                    </Line>
                    <MacroShares food={it} itemName={it.name} />
                    {!!limits && (
                      <Copy size={12} muted>
                        {limits}
                      </Copy>
                    )}
                    {!!it.assumption && (
                      <Copy size={12} muted>
                        {it.assumption}
                      </Copy>
                    )}
                  </View>
                )
              })}
        </View>
      )
    }
    case "workout":
      return (
        <View>
          <Copy weight="semibold">{p.name}</Copy>
          {p.cardio ? (
            <Copy size={14} muted>
              {p.cardio.km !== undefined ? `${p.cardio.km} km · ` : ""}
              {p.cardio.min !== undefined ? `${p.cardio.min}:00 time` : ""}
            </Copy>
          ) : (
            <View style={{ marginTop: 4, gap: 2 }}>
              {p.exercises.map((e, i) => (
                <Line
                  key={i}
                  style={{ justifyContent: "space-between", gap: 8 }}
                >
                  <Copy size={14} lines={1} style={{ flex: 1 }}>
                    {e.exercise}
                  </Copy>
                  <Copy size={14} muted>
                    {e.sets.length}×{e.sets[0]?.reps}
                    {e.sets[0]?.weight ? ` @ ${e.sets[0].weight} kg` : ""}
                  </Copy>
                </Line>
              ))}
            </View>
          )}
        </View>
      )
    case "photo":
      return <Copy size={15}>{p.caption}</Copy>
    case "command":
      return <Copy size={15}>{p.op}</Copy>
  }
}

const fmtG = (n: number) => `${Math.round(n * 10) / 10}g`

const percent = (share: number) =>
  share > 0 && share < 0.005 ? "<1%" : `${Math.round(share * 100)}%`

function MealCalories({
  kcal,
  label,
  food,
  confidence,
}: {
  kcal: number
  label?: string
  food?: string
  confidence?: number
}) {
  const t = useTheme()
  const goal = fitStore.use((s) => budgetFor(s, dayKey())?.kcal)
  const share = shareOf(kcal, goal)
  const amount = Math.round(kcal).toLocaleString("en-US")
  const daily =
    share !== null && kcal > 0 ? `${percent(share)} of daily goal` : undefined
  return (
    <Line>
      <View accessible accessibilityLabel={`${amount} kcal`}>
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          <Ring size={84} value={share ?? 0} color={t.nut} strokeWidth={7}>
            <Copy
              fit
              size={21}
              weight="semibold"
              style={{ maxWidth: 62, lineHeight: 24 }}
            >
              {amount}
            </Copy>
            <Copy size={12} muted maxScale={1.2}>
              kcal
            </Copy>
          </Ring>
        </View>
      </View>
      <View style={{ flex: 1, gap: 3 }}>
        <Copy size={16} weight="semibold">
          {food || (label ? label[0].toUpperCase() + label.slice(1) : "Meal")}
        </Copy>
        {daily && <Copy size={13}>{daily}</Copy>}
        <Copy size={12} muted>
          {[
            food && label,
            confidence !== undefined &&
              `~${Math.round(confidence * 100)}% sure`,
          ]
            .filter(Boolean)
            .join(" · ")}
        </Copy>
      </View>
    </Line>
  )
}

const nutrients = [
  ["protein", "Protein", "fit"],
  ["carbs", "Carbs", "tsk"],
  ["fat", "Fat", "life"],
  ["fiber", "Fiber", "hab"],
] as const

// The meal ring uses the daily budget. Every macro below uses the calories
// of its own meal or food, so a small side dish still has a readable split.
function MacroShares({
  food,
  itemName,
}: {
  food: Parameters<typeof mealEnergyShares>[0]
  itemName?: string
}) {
  const t = useTheme()
  const compact = itemName !== undefined
  const shares = mealEnergyShares(food)
  return (
    <View style={{ gap: 6 }}>
      {!compact && food.kcal > 0 && (
        <Copy size={12} weight="medium" muted>
          Calories by macro
        </Copy>
      )}
      <Line style={{ gap: 4, flexWrap: "wrap", rowGap: 8 }}>
        {nutrients.map(([key, label, accent]) => {
          const grams = food[key]
          if (grams === undefined) return null
          const share = shares[key]
          const color = t[accent]
          const pct = share === null ? null : percent(share)
          return (
            <View
              key={key}
              accessible
              accessibilityLabel={`${itemName ? `${itemName}, ` : ""}${label}, ${fmtG(grams)}${pct === null ? "" : `, ${pct} of calories`}`}
              style={{ flexGrow: 1, flexBasis: "22%", minWidth: 48 }}
            >
              <View
                style={{ alignItems: "center", gap: 3 }}
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
              >
                <Copy fit size={12} weight="medium" style={{ color }}>
                  {label}
                </Copy>
                {share !== null &&
                  (compact ? (
                    <>
                      <Copy fit size={15} weight="semibold">
                        {pct}
                      </Copy>
                      <View
                        style={{
                          width: "85%",
                          height: 4,
                          borderRadius: 2,
                          backgroundColor: border(color, 0.16),
                        }}
                      >
                        <View
                          style={{
                            height: 4,
                            borderRadius: 2,
                            backgroundColor: color,
                            width: `${Math.max(0, Math.min(1, share)) * 100}%`,
                          }}
                        />
                      </View>
                    </>
                  ) : (
                    <Ring size={48} strokeWidth={4} value={share} color={color}>
                      <Copy
                        fit
                        size={14}
                        weight="semibold"
                        style={{ maxWidth: 36 }}
                      >
                        {pct}
                      </Copy>
                    </Ring>
                  ))}
                <Copy fit size={12} muted>
                  {fmtG(grams)}
                </Copy>
              </View>
            </View>
          )
        })}
      </Line>
    </View>
  )
}
