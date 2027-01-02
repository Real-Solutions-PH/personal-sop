import * as N from "@domain/finance/calc"
import type { FinState } from "@domain/finance/data"
import { Text, View } from "react-native"
import { ChartLegend, ExpectedBars } from "../finance-charts"
import {
  Bar,
  Copy,
  Frame,
  Line,
  SectionHeading,
  SmallButton,
  Tap,
} from "../native-kit"
import { go } from "../navigation"
import { useTheme } from "../theme"
import { Ring } from "../visual"
import { useMoney } from "./finance"
import { OutlookRow } from "./finance-outlook"

const SHOWN = 3
const signed = (money: (v: number) => string, v: number) =>
  `${v >= 0 ? "+" : "−"}${money(Math.abs(v))}`

/** "₱spent / ₱left": what went out, then what is left of the limit, or
 * the overage in the bad colour once it is blown. */
export function SpentLeft({ spent, limit }: { spent: number; limit: number }) {
  const t = useTheme(),
    money = useMoney(),
    over = spent > limit
  return (
    <View testID="budget-spent-left">
      <Copy size={12}>
        {money(spent)} /{" "}
        <Text style={{ color: over ? t.bad : t.text }}>
          {over ? `−${money(spent - limit)}` : money(limit - spent)}
        </Text>
      </Copy>
    </View>
  )
}

export function BudgetsSection({ s }: { s: FinState }) {
  const t = useTheme()
  const money = useMoney()
  const sum = N.budgetSummary(s)
  const rates = N.spendRates(s)
  const top = s.budgets
    .filter((b) => !b.archived && b.categoryIds !== null)
    .map((b) => N.budgetView(s, b))
    .sort((a, b) => b.pct - a.pct)
    .slice(0, SHOWN)
  const tiles = [
    { label: "Spent today", value: money(rates.today) },
    { label: "Avg / day", value: money(Math.round(rates.perDay)) },
    { label: "Safe / day", value: sum ? money(sum.safePerDay) : "—" },
  ]
  return (
    <View>
      <SectionHeading
        action={
          <Tap onPress={() => go("/finance/budgets")}>
            <Copy size={12} style={{ color: t.fin }}>
              All budgets
            </Copy>
          </Tap>
        }
      >
        Budgets
      </SectionHeading>
      <Frame style={{ padding: 16, gap: 14 }} testID="finance-budget-summary">
        {sum ? (
          <Tap onPress={() => go("/finance/budgets")} label="Budgets">
            <Line style={{ gap: 14 }}>
              <Ring
                value={Math.max(0, 1 - sum.pct)}
                size={70}
                strokeWidth={7}
                color={sum.pct > sum.pace ? t.warn : t.fin}
              >
                <Copy size={16} weight="semibold">
                  {Math.max(0, Math.round((1 - sum.pct) * 100))}%
                </Copy>
                <Copy size={12} muted>
                  left
                </Copy>
              </Ring>
              <View style={{ flex: 1, gap: 2 }}>
                <Copy
                  size={26}
                  weight="display"
                  fit
                  style={{ color: sum.left < 0 ? t.bad : t.text }}
                >
                  {sum.left < 0 ? `−${money(-sum.left)}` : money(sum.left)}
                </Copy>
                <Copy size={12} muted>
                  {sum.source === "overall"
                    ? `Left of ${money(sum.limit)} this month`
                    : `Left of ${money(sum.limit)} across ${sum.count} category ${sum.count === 1 ? "budget" : "budgets"}`}
                </Copy>
              </View>
            </Line>
          </Tap>
        ) : (
          <View testID="budget-empty">
            <SmallButton onPress={() => go("/finance/budgets?new=1")}>
              Set budget
            </SmallButton>
          </View>
        )}
        <Tap
          onPress={() => go("/finance/records")}
          label={tiles.map((m) => `${m.label} ${m.value}`).join(", ")}
        >
          <Line style={{ gap: 8, alignItems: "flex-start" }}>
            {tiles.map((m) => (
              <View key={m.label} style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <Copy size={12} muted>
                  {m.label}
                </Copy>
                <Copy size={17} weight="semibold" fit>
                  {m.value}
                </Copy>
              </View>
            ))}
          </Line>
        </Tap>
        {top.map((v) => (
          <Tap key={v.b.id} onPress={() => go("/finance/budgets")}>
            <Line style={{ gap: 8, marginBottom: 4 }}>
              <Copy size={12} style={{ flex: 1 }}>
                {v.b.name}
              </Copy>
              <SpentLeft spent={v.spent} limit={v.limit} />
            </Line>
            <Bar
              value={v.pct}
              color={v.pct > 1 ? t.bad : v.pct > v.pace ? t.warn : t.fin}
            />
          </Tap>
        ))}
      </Frame>
    </View>
  )
}

/** This budget month in one card: the expected net at month end, in and out
 * so far against what is expected, the money on hand to month end, and
 * what is still scheduled. */
export function CashFlowSection({ s }: { s: FinState }) {
  const t = useTheme()
  const money = useMoney()
  const sd = s.settings.monthStartDay
  const mk = N.monthOf(N.today(), sd)
  const [mFrom, mTo] = N.monthRange(mk, sd)
  const flow = N.flowIn(s, mFrom, mTo)
  const sched = N.scheduledFlow(s, mTo)
  const expIn = flow.income + sched.income
  const expOut = flow.spend + sched.spend
  const expNet = expIn - expOut
  const o = N.outlook(s, mTo)
  return (
    <View>
      <SectionHeading
        action={
          <Tap onPress={() => go("/finance/planned")}>
            <Copy size={12} style={{ color: t.fin }}>
              Scheduled
            </Copy>
          </Tap>
        }
      >
        {`Cash flow, ${N.monthLabel(mk, true)}`}
      </SectionHeading>
      <Frame style={{ padding: 16, gap: 16 }}>
        <Tap
          onPress={() => go("/finance/reports/cashflow")}
          label={`Expected net by ${N.shortDate(mTo)}`}
        >
          <Copy size={12} muted>
            Expected net by {N.shortDate(mTo)}
          </Copy>
          <Copy
            size={30}
            weight="displayMedium"
            fit
            style={{ color: expNet >= 0 ? t.good : t.bad }}
          >
            {signed(money, expNet)}
          </Copy>
          <Copy size={12} muted>
            So far {signed(money, flow.income - flow.spend)}
          </Copy>
          <Copy size={12} muted>
            On hand by {N.shortDate(mTo)} {money(o.end)}
          </Copy>
          <View style={{ marginTop: 12, gap: 8 }}>
            <ExpectedBars
              rows={[
                {
                  label: "In",
                  done: flow.income,
                  ahead: sched.income,
                  color: t.good,
                  value: `${money(flow.income)} of ${money(expIn)}`,
                },
                {
                  label: "Out",
                  done: flow.spend,
                  ahead: sched.spend,
                  color: t.bad,
                  value: `${money(flow.spend)} of ${money(expOut)}`,
                },
              ]}
            />
            <ChartLegend
              items={[
                { label: "So far", color: t.muted },
                { label: "Still scheduled", color: t.muted, dashed: true },
              ]}
            />
          </View>
        </Tap>
        {o.items.length > 0 && (
          <View>
            {o.items.slice(0, SHOWN).map((x) => (
              <OutlookRow key={`${x.item.id}-${x.orig}`} x={x} />
            ))}
            {o.items.length > SHOWN && (
              <Tap
                onPress={() => go("/finance/planned")}
                style={{ minHeight: 44, justifyContent: "center" }}
              >
                <Copy
                  size={14}
                  weight="medium"
                  style={{ color: t.primary, textAlign: "center" }}
                >
                  Show all {o.items.length}
                </Copy>
              </Tap>
            )}
          </View>
        )}
      </Frame>
    </View>
  )
}
