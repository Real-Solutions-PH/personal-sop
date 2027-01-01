import {
  addDays,
  addMonths,
  budgetView,
  catMap,
  diffDays,
  flowIn,
  isFlow,
  monthLabel,
  monthOf,
  monthRange,
  netWorthSeries,
  recDay,
  today,
} from "./calc"
import type { FinState } from "./data"
import {
  backRangeError,
  balancesAtEnd,
  type DateRange,
  isDayKey,
  rangeLabel,
} from "./forecast"
export type Period = "this" | "last" | "3m" | DateRange
export const isCustom = (p: Period): p is DateRange => typeof p === "object"
/** The query that carries a period to a report's detail screen. */
export const periodQuery = (p: Period) =>
  isCustom(p) ? `?from=${p.from}&to=${p.to}` : `?period=${p}`

/** The period a link asked for: a valid ``from``/``to`` first, then
 * ``period``, else this month. */
export function periodFromParams(p: {
  from?: string
  to?: string
  period?: string
}): Period {
  if (isDayKey(p.from) && isDayKey(p.to)) {
    const r = { from: p.from, to: p.to }
    if (!backRangeError(r)) return r
  }
  return p.period === "last" || p.period === "3m" ? p.period : "this"
}

export function periodRange(
  s: FinState,
  p: Period,
): {
  from: string
  to: string
  prevFrom: string
  prevTo: string
  label: string
} {
  if (isCustom(p)) {
    // The comparison is the same number of days just before ``from``.
    const len = diffDays(p.to, p.from) + 1
    return {
      from: p.from,
      to: p.to,
      prevFrom: addDays(p.from, -len),
      prevTo: addDays(p.from, -1),
      label: rangeLabel(p),
    }
  }
  const sd = s.settings.monthStartDay
  const mk = monthOf(today(), sd)
  if (p === "3m") {
    const [from] = monthRange(addMonths(mk, -2), sd)
    const to = today()
    const len = diffDays(to, from) + 1
    return {
      from,
      to,
      prevFrom: addDays(from, -len),
      prevTo: addDays(from, -1),
      label: "Last 3 months",
    }
  }
  const m = p === "this" ? mk : addMonths(mk, -1)
  const [from, to] = monthRange(m, sd)
  const [pf, pt] = monthRange(addMonths(m, -1), sd)
  return {
    from,
    to: to > today() ? today() : to,
    prevFrom: pf,
    prevTo: pt,
    label: monthLabel(m, true),
  }
}
/**
 * Every report card over a period. A custom range compares with the same
 * number of days before it; its month table covers the budget months the
 * range touches (up to 13), its budget history the 3 budget months ending
 * with the one holding ``to``, and its net worth line the range itself.
 */
export function reportData(s: FinState, p: Period) {
  const sd = s.settings.monthStartDay
  const r = periodRange(s, p)
  if (isCustom(p)) {
    const last = monthOf(r.to, sd)
    const months: string[] = []
    for (
      let k = monthOf(r.from, sd);
      k <= last && months.length < 13;
      k = addMonths(k, 1)
    )
      months.push(k)
    const nw = netWorthSeries(s, diffDays(today(), r.from) + 1)
    return {
      ...build(
        s,
        r,
        months,
        [-2, -1, 0].map((i) => addMonths(last, i)),
      ),
      nw: nw.slice(0, diffDays(r.to, r.from) + 1),
    }
  }
  const mk = monthOf(today(), sd)
  return {
    ...build(
      s,
      r,
      [-3, -2, -1, 0].map((i) => addMonths(mk, i)),
      [-2, -1, 0].map((i) => addMonths(mk, i)),
    ),
    nw: netWorthSeries(s, 90),
  }
}

function build(
  s: FinState,
  r: ReturnType<typeof periodRange>,
  monthKeys: string[],
  budgetKeys: string[],
) {
  const flow = flowIn(s, r.from, r.to)
  const prev = flowIn(s, r.prevFrom, r.prevTo)
  const cats = catMap(s)
  const byCat = [...flow.byCat.entries()]
    .filter(([, v]) => v > 0)
    .sort((a, b) => b[1] - a[1])
  const payees = [...flow.byPayee.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
  const days = diffDays(r.to, r.from) + 1
  const daily: number[] = []
  const byDay = new Map<string, number>()
  const weekday = [0, 0, 0, 0, 0, 0, 0]
  const weekdayN = [0, 0, 0, 0, 0, 0, 0]
  for (const x of s.records) {
    if (!isFlow(x)) continue
    const k = recDay(x)
    if (k < r.from || k > r.to) continue
    const v =
      x.type === "income" && !x.isRefund
        ? x.amount
        : x.type === "expense"
          ? -x.amount
          : x.amount
    byDay.set(k, (byDay.get(k) ?? 0) + v)
    if (x.type === "expense")
      weekday[new Date(`${k}T12:00:00`).getDay()] += x.amount
  }
  let cum = 0
  for (let i = 0; i < days; i++) {
    const k = addDays(r.from, i)
    weekdayN[new Date(`${k}T12:00:00`).getDay()]++
    cum += byDay.get(k) ?? 0
    daily.push(cum)
  }
  const sd = s.settings.monthStartDay
  const ends = monthKeys.map((key) => monthRange(key, sd)[1])
  const atEnd = balancesAtEnd(s, ends)
  const now = today()
  const months = monthKeys.map((key, i) => {
    const [f, t] = monthRange(key, sd)
    const fl = flowIn(s, f, t)
    return {
      key,
      income: fl.income,
      spend: fl.spend,
      /** Money on hand at the month's last day: actual for a month that
       * has ended, expected for the current one. */
      balance: atEnd[i],
      expected: ends[i] >= now,
    }
  })
  const budgets = s.budgets
    .filter((b) => !b.archived)
    .map((b) => ({
      b,
      hist: budgetKeys.map((key) => budgetView(s, b, key)),
    }))
  return {
    r,
    flow,
    prev,
    cats,
    byCat,
    payees,
    daily,
    days,
    weekdayAvg: weekday.map((v, i) => (weekdayN[i] ? v / weekdayN[i] : 0)),
    months,
    budgets,
  }
}
