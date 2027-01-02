import { DAY_START_HOUR, dayKey } from "../lib/day"
import { moneyCompact } from "../lib/money"
import {
  type Account,
  type Budget,
  type Category,
  type FinRecord,
  type FinState,
  type ImportRow,
  type PlannedItem,
  RAW_HINTS,
  type Schedule,
  type StatementRow,
  signedFor,
} from "./data"

const pad = (n: number) => String(n).padStart(2, "0")
export const keyOf = (d: Date) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
export const parseKey = (k: string) => new Date(`${k}T12:00:00`)
export const addDays = (k: string, n: number) => {
  const d = parseKey(k)
  d.setDate(d.getDate() + n)
  return keyOf(d)
}
export const diffDays = (a: string, b: string) =>
  Math.round((parseKey(a).getTime() - parseKey(b).getTime()) / 86400000)
export const recDay = (r: FinRecord) => dayKey(new Date(r.at))
export const today = () => dayKey()
const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
]
const LONG = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
]
export const monthLabel = (mk: string, long = false) => {
  const [y, mo] = mk.split("-").map(Number)
  return `${(long ? LONG : MONTHS)[mo - 1]}${long ? ` ${y}` : ""}`
}
export const dayLabel = (k: string) => {
  const t = today()
  if (k === t) return "Today"
  if (k === addDays(t, -1)) return "Yesterday"
  if (k === addDays(t, 1)) return "Tomorrow"
  const d = parseKey(k)
  return d.toLocaleDateString("en-PH", {
    weekday: "short",
    month: "short",
    day: "numeric",
  })
}
export const shortDate = (k: string) =>
  parseKey(k).toLocaleDateString("en-PH", { month: "short", day: "numeric" })
export const timeOf = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-PH", {
    hour: "numeric",
    minute: "2-digit",
  })
export function monthOf(k: string, startDay = 1): string {
  const d = parseKey(k)
  if (d.getDate() < startDay) d.setMonth(d.getMonth() - 1, 1)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`
}
export function addMonths(mk: string, n: number): string {
  const [y, m] = mk.split("-").map(Number)
  const d = new Date(y, m - 1 + n, 1)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`
}
export function monthRange(mk: string, startDay = 1): [string, string] {
  const [y, m] = mk.split("-").map(Number)
  const from = new Date(y, m - 1, startDay, 12)
  const to = new Date(y, m, startDay - 1, 12)
  return [keyOf(from), keyOf(to)]
}
export const lastDom = (y: number, m0: number) =>
  new Date(y, m0 + 1, 0).getDate()
export function catMap(s: FinState) {
  return new Map(s.categories.map((c) => [c.id, c]))
}
export function acctMap(s: FinState) {
  return new Map(s.accounts.map((a) => [a.id, a]))
}
export function inScope(
  catId: string | undefined,
  ids: string[] | null,
  cats: Map<string, Category>,
) {
  if (!ids) return true
  if (!catId) return false
  if (ids.includes(catId)) return true
  const parent = cats.get(catId)?.parentId
  return !!parent && ids.includes(parent)
}
export const topCat = (id: string | undefined, cats: Map<string, Category>) => {
  const c = id ? cats.get(id) : undefined
  return c?.parentId ? (cats.get(c.parentId) ?? c) : c
}
export function balanceOf(s: FinState, acct: Account, asOf?: string): number {
  let b = acct.opening
  for (const r of s.records) {
    if (asOf && recDay(r) > asOf) continue
    b += signedFor(r, acct.id)
  }
  return b
}
export function balances(s: FinState): Record<string, number> {
  const out: Record<string, number> = {}
  for (const a of s.accounts) out[a.id] = a.opening
  for (const r of s.records) {
    if (r.type === "transfer") {
      if (out[r.accountId] !== undefined) out[r.accountId] -= r.amount
      if (r.toAccountId && out[r.toAccountId] !== undefined)
        out[r.toAccountId] += r.amount
    } else if (out[r.accountId] !== undefined) {
      out[r.accountId] += r.type === "income" ? r.amount : -r.amount
    }
  }
  return out
}
export function netWorth(s: FinState, bal = balances(s)) {
  return s.accounts
    .filter((a) => a.inNetWorth && !a.archived)
    .reduce((sum, a) => sum + bal[a.id], 0)
}
export function liquid(s: FinState, bal = balances(s), exclude: string[] = []) {
  return s.accounts
    .filter((a) => a.inProjection && !a.archived && !exclude.includes(a.id))
    .reduce((sum, a) => sum + bal[a.id], 0)
}
/** Rewind the same accounts as liquid(), including both legs of transfers.
 * Anchor the last point to the displayed balance. */
export function currentBalanceSeries(
  s: FinState,
  current = liquid(s),
  days = 90,
  t = today(),
) {
  const included = new Set(
    s.accounts.filter((a) => a.inProjection && !a.archived).map((a) => a.id),
  )
  const changes = new Map<string, number>()
  const start = addDays(t, 1 - days)
  for (const r of s.records) {
    let change = included.has(r.accountId) ? signedFor(r, r.accountId) : 0
    if (r.type === "transfer" && r.toAccountId && included.has(r.toAccountId))
      change += r.amount
    if (!change) continue
    const day = recDay(r)
    if (day > start && day <= t)
      changes.set(day, (changes.get(day) ?? 0) + change)
  }
  const series: number[] = []
  let balance = current
  for (let i = 0; i < days; i++) {
    series.push(balance)
    balance -= changes.get(addDays(t, -i)) ?? 0
  }
  return series.reverse()
}
/** Net worth for each of the ``days`` days ending on ``t`` (default: today). */
export function netWorthSeries(s: FinState, days = 90, t = today()): number[] {
  const inc = s.accounts.filter((a) => a.inNetWorth && !a.archived)
  let nw = inc.reduce((sum, a) => sum + a.opening, 0)
  const byDay = new Map<string, number>()
  for (const r of s.records) {
    let d = 0
    for (const a of inc) d += signedFor(r, a.id)
    if (!d) continue
    const k = recDay(r)
    byDay.set(k, (byDay.get(k) ?? 0) + d)
  }
  const start = addDays(t, -(days - 1))
  for (const [k, v] of byDay) if (k < start) nw += v
  const out: number[] = []
  for (let i = 0; i < days; i++) {
    const k = addDays(start, i)
    nw += byDay.get(k) ?? 0
    out.push(nw)
  }
  return out
}
export function accountSeries(s: FinState, acct: Account, days = 60): number[] {
  const t = today()
  const start = addDays(t, -(days - 1))
  let b = acct.opening
  const byDay = new Map<string, number>()
  for (const r of s.records) {
    const v = signedFor(r, acct.id)
    if (!v) continue
    const k = recDay(r)
    if (k < start) b += v
    else byDay.set(k, (byDay.get(k) ?? 0) + v)
  }
  const out: number[] = []
  for (let i = 0; i < days; i++) {
    b += byDay.get(addDays(start, i)) ?? 0
    out.push(b)
  }
  return out
}
export const isFlow = (r: FinRecord) => r.type !== "transfer" && !r.isAdjustment
export interface Flow {
  income: number
  spend: number
  byCat: Map<string, number>
  byPayee: Map<string, number>
  count: number
}
export function flowIn(s: FinState, from: string, to: string): Flow {
  const cats = catMap(s)
  const f: Flow = {
    income: 0,
    spend: 0,
    byCat: new Map(),
    byPayee: new Map(),
    count: 0,
  }
  for (const r of s.records) {
    if (!isFlow(r)) continue
    const k = recDay(r)
    if (k < from || k > to) continue
    f.count++
    if (r.type === "income" && !r.isRefund) {
      f.income += r.amount
      continue
    }
    const v = r.type === "expense" ? r.amount : -r.amount
    f.spend += v
    const top = topCat(r.categoryId, cats)?.id ?? "uncat"
    f.byCat.set(top, (f.byCat.get(top) ?? 0) + v)
    if (r.payee && r.type === "expense")
      f.byPayee.set(r.payee, (f.byPayee.get(r.payee) ?? 0) + v)
  }
  return f
}
export interface SpendRates {
  /** Spent on ``on`` itself. */
  today: number
  /** The average a day over the last ``window`` days (fewer when tracking
   * began more recently). */
  perDay: number
  /** The average of the last three complete budget months; estimated from
   * ``perDay`` over this budget month while none is complete. */
  perMonth: number
  /** Days the daily average covers. */
  days: number
  /** Complete budget months the monthly average covers (0 = estimated). */
  months: number
}
/** What went out today, and the usual pace of spending a day and a month.
 * Only money spent counts: transfers and balance adjustments do not, and
 * refunds come off. A month is counted only when tracking had begun by its
 * first day, so a part-tracked month never drags the average down. */
export function spendRates(s: FinState, on = today(), window = 30): SpendRates {
  const spent = flowIn(s, on, on).spend
  let first = ""
  for (const r of s.records) {
    if (!isFlow(r)) continue
    const k = recDay(r)
    if (k <= on && (!first || k < first)) first = k
  }
  if (!first)
    return { today: spent, perDay: 0, perMonth: 0, days: 0, months: 0 }
  const back = addDays(on, -(window - 1))
  const from = back > first ? back : first
  const days = diffDays(on, from) + 1
  const perDay = flowIn(s, from, on).spend / days
  const sd = s.settings.monthStartDay
  const cur = monthOf(on, sd)
  let sum = 0
  let months = 0
  for (let i = 1; i <= 3; i++) {
    const [f, t] = monthRange(addMonths(cur, -i), sd)
    if (f < first) break
    sum += flowIn(s, f, t).spend
    months++
  }
  const [mf, mt] = monthRange(cur, sd)
  return {
    today: spent,
    perDay,
    perMonth: months ? sum / months : perDay * (diffDays(mt, mf) + 1),
    days,
    months,
  }
}
/** The lines the home's spend figures are judged against, from the overall
 * budget: what was safe to spend today as the day began (today's spending
 * added back, so the line does not fall as money goes out), the month's
 * limit spread evenly by day, and the limit itself. Null without an overall
 * budget: category budgets cover only part of the spending, so they cannot
 * judge all of it. */
export function spendLimits(
  s: FinState,
): { today: number; perDay: number; perMonth: number } | null {
  const b = s.budgets.find((x) => !x.archived && x.categoryIds === null)
  if (!b) return null
  const t = today()
  const v = budgetView(s, b)
  return {
    today: todayAllowance(v, flowIn(s, t, t).spend),
    perDay: v.limit / (diffDays(v.to, v.from) + 1),
    perMonth: v.limit,
  }
}
export const savingsRate = (f: Flow) =>
  f.income > 0 ? (f.income - f.spend) / f.income : 0
export function spendIn(
  s: FinState,
  from: string,
  to: string,
  ids: string[] | null,
  cats = catMap(s),
) {
  let v = 0
  for (const r of s.records) {
    if (!isFlow(r)) continue
    const k = recDay(r)
    if (k < from || k > to) continue
    if (r.type === "income" && !r.isRefund) continue
    if (!inScope(r.categoryId, ids, cats)) continue
    v += r.type === "expense" ? r.amount : -r.amount
  }
  return v
}
export function noSpendDays(s: FinState, from: string, to: string) {
  const cats = catMap(s)
  const spent = new Set<string>()
  for (const r of s.records) {
    if (r.type !== "expense" || r.isAdjustment) continue
    if (!cats.get(r.categoryId ?? "")?.discretionary) continue
    spent.add(recDay(r))
  }
  const days: {
    key: string
    free: boolean
  }[] = []
  const t = today()
  for (let k = from; k <= to && k <= t; k = addDays(k, 1))
    days.push({ key: k, free: !spent.has(k) })
  let streak = 0
  for (let i = days.length - 1; i >= 0; i--) {
    if (!days[i].free) break
    streak++
  }
  return { days, count: days.filter((d) => d.free).length, streak }
}
export interface BudgetView {
  b: Budget
  spent: number
  limit: number
  pct: number
  pace: number
  daysLeft: number
  safePerDay: number
  from: string
  to: string
}
export function todayAllowance(v: BudgetView, spentToday: number): number {
  return Math.max(0, v.limit - v.spent + spentToday) / (v.daysLeft + 1)
}
export function budgetView(s: FinState, b: Budget, mk?: string): BudgetView {
  const sd = s.settings.monthStartDay
  const t = today()
  const month = mk ?? monthOf(t, sd)
  const [from, to] = monthRange(month, sd)
  const spent = spendIn(s, from, to, b.categoryIds)
  const total = diffDays(to, from) + 1
  const elapsed = Math.min(total, Math.max(0, diffDays(t, from) + 1))
  const daysLeft = Math.max(0, total - elapsed)
  const left = b.limit - spent
  return {
    b,
    spent,
    limit: b.limit,
    pct: b.limit ? spent / b.limit : 0,
    pace: elapsed / total,
    daysLeft,
    // Today counts as a day to spend in: on the month's last day all that
    // is left is today's. A month already over has nothing to spend.
    safePerDay: t <= to ? Math.max(0, left) / (daysLeft + 1) : 0,
    from,
    to,
  }
}
/** The month's budget headline. An overall budget (no categories) is the
 * headline as it is. Without one, the live category budgets stand in as if
 * they together were one overall budget: their limits and their spend are
 * summed, so the figures add up to the rows listed under them, and an
 * overspent category eats into the room the others leave. Null when there
 * is no live budget at all. */
export interface BudgetSummary {
  source: "overall" | "categories"
  /** How many budgets the figures cover. */
  count: number
  limit: number
  spent: number
  left: number
  pct: number
  pace: number
  daysLeft: number
  safePerDay: number
}
export function budgetSummary(s: FinState, mk?: string): BudgetSummary | null {
  const views = s.budgets
    .filter((b) => !b.archived)
    .map((b) => budgetView(s, b, mk))
  const overall = views.find((v) => v.b.categoryIds === null)
  const parts = overall ? [overall] : views
  if (!parts.length) return null
  const limit = parts.reduce((a, v) => a + v.limit, 0)
  const spent = parts.reduce((a, v) => a + v.spent, 0)
  const left = limit - spent
  const { pace, daysLeft, to } = parts[0]
  return {
    source: overall ? "overall" : "categories",
    count: parts.length,
    limit,
    spent,
    left,
    pct: limit ? spent / limit : 0,
    pace,
    daysLeft,
    safePerDay: today() <= to ? Math.max(0, left) / (daysLeft + 1) : 0,
  }
}
export function avgSpend(s: FinState, ids: string[] | null, months = 3) {
  const sd = s.settings.monthStartDay
  const cur = monthOf(today(), sd)
  let sum = 0
  let n = 0
  for (let i = 1; i <= months; i++) {
    const [f, t] = monthRange(addMonths(cur, -i), sd)
    if (f < addDays(today(), -95)) continue
    sum += spendIn(s, f, t, ids)
    n++
  }
  return n ? sum / n : 0
}
const everyOf = (sc: Schedule) => ("every" in sc && sc.every ? sc.every : 1)
/** Day ``day`` of a month (``m`` 0-based), clamped to its last day: never
 * rolls over into the next month. */
const onDay = (y: number, m: number, day: number) =>
  keyOf(new Date(y, m, Math.min(day, lastDom(y, m)), 12))
/** The first monthly or yearly day on or after ``start``, ignoring the
 * interval: every N months / years counts from it. */
function firstOnOrAfter(
  sc: Extract<Schedule, { kind: "monthly" | "yearly" }>,
  start: string,
) {
  const s = parseKey(start)
  const y = s.getFullYear()
  if (sc.kind === "yearly") {
    const d = onDay(y, sc.month - 1, sc.day)
    return d >= start ? d : onDay(y + 1, sc.month - 1, sc.day)
  }
  const d = onDay(y, s.getMonth(), sc.day)
  return d >= start ? d : onDay(y, s.getMonth() + 1, sc.day)
}
function occursOn(p: PlannedItem, k: string): boolean {
  const sc = p.schedule
  const d = parseKey(k)
  const dom = d.getDate()
  const last = lastDom(d.getFullYear(), d.getMonth())
  switch (sc.kind) {
    case "once":
      return k === sc.date
    case "daily": {
      const diff = diffDays(k, p.start)
      return diff >= 0 && diff % everyOf(sc) === 0
    }
    case "monthly":
    case "yearly": {
      if (dom !== Math.min(sc.day, last)) return false
      if (sc.kind === "yearly" && d.getMonth() !== sc.month - 1) return false
      const every = everyOf(sc)
      if (every === 1) return true
      const a = parseKey(firstOnOrAfter(sc, p.start))
      const years = d.getFullYear() - a.getFullYear()
      const steps =
        sc.kind === "yearly" ? years : years * 12 + d.getMonth() - a.getMonth()
      return steps >= 0 && steps % every === 0
    }
    case "semimonthly":
      return sc.days.some((x) => dom === Math.min(x, last))
    case "weekly": {
      const diff = diffDays(k, sc.anchor)
      return diff >= 0 && diff % (7 * sc.every) === 0
    }
  }
}
export function occurrences(
  p: PlannedItem,
  from: string,
  to: string,
): string[] {
  const out: string[] = []
  const start = p.schedule.kind === "once" ? p.schedule.date : p.start
  if (p.schedule.kind === "once") {
    const d = p.schedule.date
    return d >= from && d <= to ? [d] : []
  }
  let n = 0
  const endDate = p.end.kind === "date" ? p.end.date : "9999-12-31"
  const stop = to < endDate ? to : endDate
  for (let k = start; k <= stop; k = addDays(k, 1)) {
    if (!occursOn(p, k)) continue
    n++
    if (p.end.kind === "count" && n > p.end.n) break
    if (k >= from) out.push(k)
  }
  return out
}
/** What the Projection names the one-off downpayment it saves beside an
 * installment plan: "<plan name> downpayment". */
export const DOWNPAYMENT_SUFFIX = " downpayment"
/** The other half of an installment purchase: a plan's downpayment, or a
 * downpayment's plan. Matched by name, so a rename unpairs them. */
export function companionOf(
  s: { planned: PlannedItem[] },
  p: PlannedItem,
): PlannedItem | undefined {
  if (p.isInstallment)
    return s.planned.find(
      (x) =>
        x.id !== p.id &&
        x.schedule.kind === "once" &&
        x.name === `${p.name}${DOWNPAYMENT_SUFFIX}`,
    )
  if (p.schedule.kind === "once" && p.name.endsWith(DOWNPAYMENT_SUFFIX)) {
    const plan = p.name.slice(0, -DOWNPAYMENT_SUFFIX.length)
    return s.planned.find(
      (x) => x.id !== p.id && x.isInstallment && x.name === plan,
    )
  }
  return undefined
}
/** A recurring item whose end rule leaves no occurrence after ``on``: over,
 * so off the scheduled list (its paid occurrences stay in transactions).
 * Covers items "ended" before Delete existed, which set ``end`` to that
 * day. */
export function hasEnded(p: PlannedItem, on = today()): boolean {
  if (p.schedule.kind === "once" || p.end.kind === "never") return false
  return occurrences(p, addDays(on, 1), "9999-12-31").length === 0
}
export type OccStatus = "paid" | "skipped" | "due" | "upcoming" | "overdue"
export interface Occurrence {
  item: PlannedItem
  day: string
  orig: string
  status: OccStatus
  recordId?: string
  /** What this date is expected to cost or bring: its own amount when one
   * was set for it, else the plan's. */
  amount: number
}
/** What one scheduled date is expected to be: the amount set for that date
 * alone, else the plan's. */
export function amountOn(p: PlannedItem, orig: string): number {
  return p.amounts?.[orig] ?? p.amount
}
/** How far a date can be moved from its scheduled day, either way: every
 * window that lists occurrences looks this far past its ends. */
export const MOVE_DAYS = 14
export function paidIndex(s: FinState) {
  const idx = new Map<string, string>()
  for (const r of s.records)
    if (r.plannedId && r.plannedOn)
      idx.set(`${r.plannedId}|${r.plannedOn}`, r.id)
  return idx
}
export function occurrencesIn(
  s: FinState,
  from: string,
  to: string,
  opts: {
    includeWhatIf?: boolean
  } = {},
): Occurrence[] {
  const t = today()
  const paid = paidIndex(s)
  const out: Occurrence[] = []
  for (const p of s.planned) {
    if (p.archived || (p.isWhatIf && !opts.includeWhatIf)) continue
    // A moved date can land up to two weeks either side of its own day.
    for (const orig of occurrences(
      p,
      addDays(from, -MOVE_DAYS),
      addDays(to, MOVE_DAYS),
    )) {
      const day = p.snoozed[orig] ?? orig
      if (day < from || day > to) continue
      const recordId = paid.get(`${p.id}|${orig}`)
      const status: OccStatus = recordId
        ? "paid"
        : p.skipped.includes(orig)
          ? "skipped"
          : day < t
            ? "overdue"
            : day <= addDays(t, 1)
              ? "due"
              : "upcoming"
      out.push({
        item: p,
        day,
        orig,
        status,
        recordId,
        amount: amountOn(p, orig),
      })
    }
  }
  return out.sort((a, b) => a.day.localeCompare(b.day))
}
export function dueNow(s: FinState) {
  const t = today()
  return occurrencesIn(s, addDays(t, -14), addDays(t, 1)).filter(
    (o) => o.status === "overdue" || o.status === "due",
  )
}
/** How many days before its date a bill can be paid and still be matched. */
export const PAY_EARLY_DAYS = 3
/** Lower case, letters and digits only, one space between words. */
const words = (x: string) =>
  x
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(" ")
    .filter(Boolean)
/** The same name, or every word of the shorter in the longer ("gym" in
 * "Gym membership"), as long as one of those words is a real word. */
function sameName(a: string, b: string) {
  const x = words(a),
    y = words(b)
  if (!x.length || !y.length) return false
  const [short, long] = x.length <= y.length ? [x, y] : [y, x]
  return (
    short.some((w) => w.length >= 3) && short.every((w) => long.includes(w))
  )
}
/**
 * The unpaid scheduled date a newly logged transaction pays, if any: what
 * lets "Gym membership ₱1,000" logged from the + sheet or through Fern take
 * the bill off the overdue list, as Pay / Record on the bill itself does.
 *
 * A date matches when it is the same kind of money (an expense pays a bill,
 * income settles expected income, a transfer a planned transfer between the
 * same two accounts), falls from two weeks before the transaction's day to
 * three days after it, is neither paid nor skipped, and the amount is in
 * reach (half to double what the date expects). Then one of: the payee is
 * the bill's name; the category is the bill's and the amount is exact; for
 * a transfer, the same two accounts. The bill's own account is never
 * required (it may be archived: "No account"). The name beats the
 * category, the exact amount beats a near one, and the oldest date wins,
 * so an overdue date is paid before the next one.
 */
export function dueFor(
  s: FinState,
  r: Omit<FinRecord, "id" | "status" | "source" | "at"> & { at: string },
): Occurrence | undefined {
  if (r.plannedId || r.isAdjustment || r.feeOf || r.isRefund) return
  if (!(r.amount > 0)) return
  const day = recDay(r as FinRecord)
  let best: { o: Occurrence; rank: number } | undefined
  for (const o of occurrencesIn(
    s,
    addDays(day, -MOVE_DAYS),
    addDays(day, PAY_EARLY_DAYS),
  )) {
    const p = o.item
    if (o.status === "paid" || o.status === "skipped" || p.type !== r.type)
      continue
    if (r.amount < o.amount / 2 || r.amount > o.amount * 2) continue
    const exact = Math.abs(r.amount - o.amount) < 0.005
    const named = !!r.payee && sameName(r.payee, p.name)
    const ok =
      p.type === "transfer"
        ? r.accountId === p.accountId && r.toAccountId === p.toAccountId
        : named || (exact && !!p.categoryId && r.categoryId === p.categoryId)
    if (!ok) continue
    const rank = (named ? 2 : 0) + (exact ? 1 : 0)
    // Occurrences come oldest first: a later one wins only on rank.
    if (!best || rank > best.rank) best = { o, rank }
  }
  return best?.o
}
/** The days ahead that the Finance home lists, today included: today plus
 * seven more, so a bill due a week from today is still on it. */
export const UPCOMING_DAYS = 7
export interface UpcomingWeek {
  /** Unpaid, unskipped occurrences before today (two weeks back), oldest
   * first. */
  overdue: Occurrence[]
  /** Only the days that hold something, today first. Paid occurrences stay
   * on their day; skipped ones leave. */
  days: { day: string; items: Occurrence[] }[]
  /** Unpaid expenses and transfers out, overdue included. */
  dueTotal: number
  /** Unpaid income expected in the same window. */
  incomeTotal: number
  /** Every row the section draws. */
  count: number
}
/** What is scheduled from today through ``UPCOMING_DAYS`` ahead, in the
 * user's business day (``dayKey``: the device's zone with the 04:00
 * rollover, never the UTC calendar). Paused (``archived``) items, ended
 * ones and what-if drafts are left out by ``occurrencesIn``. */
export function upcomingWeek(s: FinState, days = UPCOMING_DAYS): UpcomingWeek {
  const t = today(),
    last = addDays(t, days),
    all = occurrencesIn(s, addDays(t, -14), last)
  const overdue = all.filter((o) => o.status === "overdue")
  const byDay = new Map<string, Occurrence[]>()
  for (const o of all) {
    if (o.day < t || o.status === "skipped") continue
    byDay.set(o.day, [...(byDay.get(o.day) ?? []), o])
  }
  const unpaid = [...overdue, ...[...byDay.values()].flat()].filter(
    (o) => o.status !== "paid",
  )
  const sum = (xs: Occurrence[]) => xs.reduce((n, o) => n + o.amount, 0)
  return {
    overdue,
    // Within a day what is still to pay comes first; paid rows sink.
    days: [...byDay].map(([day, items]) => ({
      day,
      items: [
        ...items.filter((o) => o.status !== "paid"),
        ...items.filter((o) => o.status === "paid"),
      ],
    })),
    dueTotal: sum(unpaid.filter((o) => o.item.type !== "income")),
    incomeTotal: sum(unpaid.filter((o) => o.item.type === "income")),
    count: overdue.length + [...byDay.values()].flat().length,
  }
}
/** How near an occurrence is, for the live countdown: ``overdue`` before
 * today, ``today``, ``soon`` within two days, ``later`` after that. */
export type DueState = "overdue" | "today" | "soon" | "later"
export function countdown(
  day: string,
  now: Date = new Date(),
): { state: DueState; label: string } {
  const t = dayKey(now),
    n = diffDays(day, t)
  if (n < 0)
    return {
      state: "overdue",
      label: n === -1 ? "1 day late" : `${-n} days late`,
    }
  if (n === 0) {
    // Hours to the next business-day rollover (04:00 local).
    const end = parseKey(addDays(t, 1))
    end.setHours(DAY_START_HOUR, 0, 0, 0)
    const h = Math.max(0, Math.ceil((end.getTime() - now.getTime()) / 3600000))
    return {
      state: "today",
      label: h <= 1 ? "Due now" : `Due today · ${h} h left`,
    }
  }
  if (n === 1) return { state: "soon", label: "Due tomorrow" }
  return { state: n === 2 ? "soon" : "later", label: `In ${n} days` }
}
export function monthlyEq(p: PlannedItem) {
  switch (p.schedule.kind) {
    case "once":
      return 0
    case "monthly":
      return p.amount / everyOf(p.schedule)
    case "semimonthly":
      return p.amount * 2
    case "weekly":
      return (p.amount * 52) / 12 / p.schedule.every
    case "daily":
      return (p.amount * 365) / 12 / p.schedule.every
    case "yearly":
      return p.amount / 12 / everyOf(p.schedule)
  }
}
/** Whether a planned item counts as money out each month: bills and
 * instalment payments, not plain transfers between your own accounts. */
export function isRecurringOut(p: PlannedItem) {
  return p.type === "expense" || !!p.isInstallment || p.toAccountId === "col"
}
export interface RecurringMonth {
  income: number
  out: number
  net: number
  incomeItems: PlannedItem[]
  outItems: PlannedItem[]
}
/**
 * Estimated income, spending and net for a typical month from what repeats:
 * every live, non-what-if, recurring item converted to a monthly amount.
 * One-off items are left out, and so is anything that has ended (no
 * occurrence in the next two months, which also covers a finished count).
 */
export function recurringMonth(s: FinState, on = today()): RecurringMonth {
  const ahead = addDays(on, 62)
  const live = s.planned.filter(
    (p) =>
      !p.archived &&
      !p.isWhatIf &&
      p.schedule.kind !== "once" &&
      occurrences(p, on, ahead).length > 0,
  )
  const incomeItems = live.filter((p) => p.type === "income")
  const outItems = live.filter((p) => p.type !== "income" && isRecurringOut(p))
  const sum = (ps: PlannedItem[]) => ps.reduce((a, p) => a + monthlyEq(p), 0)
  const income = sum(incomeItems)
  const out = sum(outItems)
  return { income, out, net: income - out, incomeItems, outItems }
}
const ordinal = (n: number) =>
  `${n}${n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th"}`
const WEEKDAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
]
const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
]
/** A repeat rule in plain words: "Every 3 months on the 15th", "Monthly on
 * the last day", "Every 2 weeks on Friday", "Yearly on 4 November". */
export function repeatLabel(sc: Schedule): string {
  const every = everyOf(sc)
  const each = (one: string, many: string) =>
    every === 1 ? one : `Every ${every} ${many}`
  switch (sc.kind) {
    case "once":
      return `Once · ${shortDate(sc.date)}`
    case "daily":
      return each("Daily", "days")
    case "weekly":
      return `${each("Weekly", "weeks")} on ${WEEKDAY_NAMES[parseKey(sc.anchor).getDay()]}`
    case "monthly":
      return `${each("Monthly", "months")} on the ${sc.day >= 31 ? "last day" : ordinal(sc.day)}`
    case "semimonthly":
      return `Semi-monthly · ${ordinal(sc.days[0])} & ${ordinal(sc.days[1])}`
    case "yearly":
      return `${each("Yearly", "years")} on ${sc.day} ${MONTH_NAMES[sc.month - 1]}`
  }
}
export function scheduleLabel(p: PlannedItem) {
  const end =
    p.end.kind === "count"
      ? ` · ${p.end.n}×`
      : p.end.kind === "date"
        ? ` · until ${shortDate(p.end.date)}`
        : ""
  return `${repeatLabel(p.schedule)}${p.schedule.kind === "once" ? "" : end}`
}
/** The next occurrence of ``p`` on or after ``on`` that is not yet paid or
 * skipped, or ``undefined`` when it has ended. */
export function nextOccurrence(
  s: FinState,
  p: PlannedItem,
  on = today(),
): string | undefined {
  const paid = paidIndex(s)
  // A scan of two years and a day covers the longest interval in one step.
  return occurrences(p, on, addDays(on, 2 * 366 * everyOf(p.schedule))).find(
    (d) => !paid.has(`${p.id}|${d}`) && !p.skipped.includes(d),
  )
}
/** Where a one-off item stands: settled once a record is linked to its date
 * (``paid``), let go (``skipped``), past its day with nothing recorded
 * (``overdue``), else still ahead. Recurring items have no single state and
 * return ``undefined``. */
export function onceStatus(
  s: FinState,
  p: PlannedItem,
  on = today(),
): "paid" | "skipped" | "overdue" | "upcoming" | undefined {
  if (p.schedule.kind !== "once") return undefined
  const orig = p.schedule.date
  if (paidIndex(s).has(`${p.id}|${orig}`)) return "paid"
  if (p.skipped.includes(orig)) return "skipped"
  return (p.snoozed[orig] ?? orig) < on ? "overdue" : "upcoming"
}
export interface ProjMonth {
  key: string
  inflow: number
  planned: number
  unplanned: number
  whatIf: number
  net: number
  end: number
  endBase: number
  /** The balance with none of the planned money out (bills, planned
   * purchases, transfers leaving the counted accounts) and no what-if:
   * scheduled income, less everyday spending when that is included. */
  endNoPlanned: number
  /** The planned occurrences counted this month, by day. */
  items: ProjItem[]
  /** Records dated inside this month but after today (a bill logged ahead
   * of its due day). Already in today's balance, so they move nothing. */
  logged: FinRecord[]
}
/** One planned occurrence a projection counts. */
export interface ProjItem {
  item: PlannedItem
  /** The day it lands (a snoozed occurrence on its new day). */
  day: string
  /** The occurrence's original day, which identifies it. */
  orig: string
  /** What it does to the counted accounts: + in, − out. */
  amount: number
}
export interface Projection {
  start: number
  months: ProjMonth[]
  avgUnplanned: number
  low: {
    value: number
    key: string
  }
  lowBase: {
    value: number
    key: string
  }
  avgSurplus: number
  hasIncome: boolean
  recoveryMonths: number | null
}
export interface WhatIf {
  amount: number
  month: string
  installments: number
  /** Paid in ``month`` on top of the first installment. */
  down?: number
  /** Each installment, when it is not ``(amount - down) / installments``
   * (interest on top). */
  monthly?: number
}
export interface InstallmentPlan {
  financedMinor: number
  monthlyMinor: number
  interestMinor: number
  totalMinor: number
}
/** An installment purchase in integer cents. Interest is add-on, as cards
 * and dealers quote it: financed × rate × months, the rate in hundredths of
 * a percent (150 = 1.50%) per month or per year (a twelfth a month). Every
 * figure is computed exactly in integers and rounded once, half up. */
export function installmentPlan(p: {
  priceMinor: number
  downMinor: number
  months: number
  rateHundredths: number
  per: "month" | "year"
}): InstallmentPlan {
  const months = Math.max(1, Math.round(p.months))
  const financed = Math.max(0, p.priceMinor - Math.max(0, p.downMinor))
  const F = BigInt(financed),
    n = BigInt(months),
    r = BigInt(Math.max(0, Math.round(p.rateHundredths))),
    k = 10000n * (p.per === "year" ? 12n : 1n)
  const half = (num: bigint, den: bigint) =>
    Number((2n * num + den) / (2n * den))
  const interest = half(F * r * n, k)
  return {
    financedMinor: financed,
    monthlyMinor: half(F * k + F * r * n, k * n),
    interestMinor: interest,
    totalMinor: p.priceMinor + interest,
  }
}
export function avgUnplanned(s: FinState) {
  const t = today()
  const cur = monthOf(t, 1)
  let sum = 0
  for (let i = 1; i <= 3; i++) {
    const [f, to] = monthRange(addMonths(cur, -i), 1)
    for (const r of s.records) {
      if (!isFlow(r) || r.plannedId) continue
      const k = recDay(r)
      if (k < f || k > to) continue
      if (r.type === "expense") sum += r.amount
      else if (r.isRefund) sum -= r.amount
    }
  }
  return sum / 3
}
export function project(
  s: FinState,
  opts: {
    horizon: number
    includeUnplanned: boolean
    excludedPlanned?: string[]
    excludedAccounts?: string[]
    whatIf?: WhatIf | null
    extraPlanned?: PlannedItem[]
  },
): Projection {
  const t = today()
  const bal = balances(s)
  const excl = opts.excludedAccounts ?? []
  const liquidIds = new Set(
    s.accounts
      .filter((a) => a.inProjection && !a.archived && !excl.includes(a.id))
      .map((a) => a.id),
  )
  const start = [...liquidIds].reduce((sum, id) => sum + bal[id], 0)
  const avgU = avgUnplanned(s)
  const cur = monthOf(t, 1)
  const items = [
    ...s.planned.filter(
      (p) =>
        !p.archived &&
        !p.isWhatIf &&
        p.inProjection &&
        !(opts.excludedPlanned ?? []).includes(p.id),
    ),
    ...(opts.extraPlanned ?? []),
  ]
  const paid = paidIndex(s)
  let end = start
  let endBase = start
  let endNoPlanned = start
  const months: ProjMonth[] = []
  let hasIncome = false
  for (let i = 0; i < opts.horizon; i++) {
    const mk = addMonths(cur, i)
    const [mf, mt] = monthRange(mk, 1)
    const from = i === 0 ? addDays(t, 1) : mf
    let inflow = 0
    let plannedOut = 0
    const counted: ProjItem[] = []
    for (const p of items) {
      for (const o of occurrences(p, from, mt)) {
        if (paid.has(`${p.id}|${o}`) || p.skipped.includes(o)) continue
        const amt = amountOn(p, o)
        let effect = 0
        if (p.type === "income") {
          inflow += amt
          effect = amt
          hasIncome = true
        } else if (p.type === "expense") {
          plannedOut += amt
          effect = -amt
        } else {
          const fromLiquid = liquidIds.has(p.accountId)
          const toLiquid = !!p.toAccountId && liquidIds.has(p.toAccountId)
          if (fromLiquid && !toLiquid) {
            plannedOut += amt
            effect = -amt
          }
          if (!fromLiquid && toLiquid) {
            inflow += amt
            effect = amt
          }
        }
        if (effect)
          counted.push({
            item: p,
            day: p.snoozed[o] ?? o,
            orig: o,
            amount: effect,
          })
      }
    }
    counted.sort((a, b) => a.day.localeCompare(b.day) || a.amount - b.amount)
    const logged = s.records
      .filter((r) => {
        const d = recDay(r)
        return (
          d > t &&
          d >= mf &&
          d <= mt &&
          (liquidIds.has(r.accountId) ||
            (!!r.toAccountId && liquidIds.has(r.toAccountId)))
        )
      })
      .sort((a, b) => recDay(a).localeCompare(recDay(b)))
    const share =
      i === 0 ? Math.max(0, diffDays(mt, t)) / (diffDays(mt, mf) + 1) : 1
    const unplanned = opts.includeUnplanned ? avgU * share : 0
    let whatIf = 0
    const w = opts.whatIf
    if (w && w.amount > 0) {
      const idx = monthIndex(w.month, cur)
      const n = Math.max(1, w.installments)
      const down = w.down ?? 0
      if (i === idx) whatIf += down
      if (i >= idx && i < idx + n) whatIf += w.monthly ?? (w.amount - down) / n
    }
    const netBase = inflow - plannedOut - unplanned
    endBase += netBase
    end += netBase - whatIf
    endNoPlanned += inflow - unplanned
    months.push({
      key: mk,
      inflow,
      planned: plannedOut,
      unplanned,
      whatIf,
      net: netBase - whatIf,
      end,
      endBase,
      endNoPlanned,
      items: counted,
      logged,
    })
  }
  const lowOf = (sel: (m: ProjMonth) => number) =>
    months.reduce(
      (lo, m) => (sel(m) < lo.value ? { value: sel(m), key: m.key } : lo),
      { value: start, key: cur },
    )
  let recoveryMonths: number | null = null
  if (opts.whatIf && opts.whatIf.amount > 0) {
    const idx = monthIndex(opts.whatIf.month, cur)
    const before = idx > 0 ? months[idx - 1]?.end : start
    if (before !== undefined) {
      const back = months.findIndex((m, i) => i >= idx && m.end >= before)
      recoveryMonths = back === -1 ? null : back - idx + 1
    }
  }
  const full = months.slice(1)
  return {
    start,
    months,
    avgUnplanned: avgU,
    low: lowOf((m) => m.end),
    lowBase: lowOf((m) => m.endBase),
    avgSurplus: full.length
      ? full.reduce((s2, m) => s2 + m.net + m.whatIf, 0) / full.length
      : 0,
    hasIncome,
    recoveryMonths,
  }
}
const monthIndex = (mk: string, cur: string) => {
  const [y1, m1] = mk.split("-").map(Number)
  const [y0, m0] = cur.split("-").map(Number)
  return (y1 - y0) * 12 + (m1 - m0)
}
export function guessPayee(raw: string) {
  const hit = RAW_HINTS.find((h) => h.match.test(raw))
  if (hit) return { payee: hit.payee, cat: hit.cat }
  const cleaned = raw
    .replace(/^(Payment to|Bills Payment —|Received money from)\s*/i, "")
    .toLowerCase()
    .replace(/\b\w/g, (x) => x.toUpperCase())
  return { payee: cleaned, cat: undefined }
}
export function reconcile(
  s: FinState,
  accountId: string,
  rows: StatementRow[],
  importId: string,
): ImportRow[] {
  const recs = s.records.filter(
    (r) => r.accountId === accountId || r.toAccountId === accountId,
  )
  const claimed = new Set<string>()
  const seen = new Set<string>()
  const dir = (r: FinRecord) => (signedFor(r, accountId) > 0 ? "in" : "out")
  const out: ImportRow[] = rows.map((row, i) => {
    const g = guessPayee(row.raw)
    const isTransfer = /cash-in|transfer/i.test(row.raw)
    return {
      ...row,
      id: `${importId}-${i}`,
      payee: isTransfer ? "Cash-in" : g.payee,
      suggestedCategoryId: isTransfer ? undefined : g.cat,
      categoryId: isTransfer ? undefined : g.cat,
      state: "new",
      confidence: 0.86,
      decision: "accept",
      isTransfer,
    }
  })
  for (const r of out) {
    if (r.pending) {
      Object.assign(r, {
        state: "pending",
        decision: "ignore",
        reason: "Pending authorisation — not final yet",
      })
      continue
    }
    const sig = `${r.ref}|${r.date}|${r.amount}|${r.raw}`
    if (seen.has(sig))
      Object.assign(r, {
        state: "duplicate",
        decision: "ignore",
        reason: "Appears twice in this file",
      })
    seen.add(sig)
  }
  const open = () => out.filter((r) => r.state === "new")
  for (const r of open()) {
    const cand = recs.find(
      (x) =>
        !claimed.has(x.id) &&
        dir(x) === r.direction &&
        x.amount === r.amount &&
        Math.abs(diffDays(recDay(x), r.date)) <= 1,
    )
    if (!cand) continue
    claimed.add(cand.id)
    if (cand.importId && cand.importId !== importId) {
      Object.assign(r, {
        state: "duplicate",
        decision: "ignore",
        matchId: cand.id,
        reason: "Already matched in an earlier import",
      })
    } else
      Object.assign(r, {
        state: "matched",
        decision: "accept",
        matchId: cand.id,
        confidence: 0.97,
      })
  }
  for (const r of open()) {
    const cand = recs.find(
      (x) =>
        !claimed.has(x.id) &&
        dir(x) === r.direction &&
        Math.abs(x.amount - r.amount) <= Math.max(30, r.amount * 0.1) &&
        Math.abs(diffDays(recDay(x), r.date)) <= 3 &&
        (x.amount !== r.amount || recDay(x) !== r.date),
    )
    if (!cand) continue
    claimed.add(cand.id)
    Object.assign(r, {
      state: "probable",
      decision: "take",
      matchId: cand.id,
      confidence: cand.amount === r.amount ? 0.74 : 0.62,
      reason:
        cand.amount !== r.amount
          ? "Amount differs from your transaction"
          : "Date differs from your transaction",
    })
  }
  for (const r of open()) {
    if (/send money/i.test(r.raw)) {
      r.confidence = 0.48
      r.reason = "Unclear purpose — pick a category"
      r.categoryId = undefined
    }
  }
  return out
}
export const needsAttention = (r: ImportRow) =>
  r.state === "probable" ||
  r.state === "duplicate" ||
  r.state === "pending" ||
  (r.state === "new" && r.confidence < 0.7)
export const rowSigned = (r: { amount: number; direction: "in" | "out" }) =>
  r.direction === "in" ? r.amount : -r.amount
export function statementClosing(
  s: FinState,
  accountId: string,
  to: string,
  rows: ImportRow[],
) {
  const acct = s.accounts.find((a) => a.id === accountId)
  if (!acct) return 0
  let b = balanceOf(s, acct, to)
  const recs = new Map(s.records.map((r) => [r.id, r]))
  for (const r of rows) {
    if (r.state === "new") b += rowSigned(r)
    if (r.state === "probable" && r.matchId) {
      const x = recs.get(r.matchId)
      if (x) b += rowSigned(r) - signedFor(x, accountId)
    }
  }
  return b
}
export const compact = (n: number) => moneyCompact(n)
export const pct = (v: number, digits = 0) => `${(v * 100).toFixed(digits)}%`
export function suggestCategory(
  s: FinState,
  payee: string,
): string | undefined {
  const p = payee.trim().toLowerCase()
  if (!p) return undefined
  for (let i = s.records.length - 1; i >= 0; i--) {
    const r = s.records[i]
    if (r.payee?.toLowerCase().startsWith(p) && r.categoryId)
      return r.categoryId
  }
  return guessPayee(payee).cat
}
export function recentCategories(s: FinState, n = 8): string[] {
  const t = today()
  const from = addDays(t, -30)
  const count = new Map<string, number>()
  for (const r of s.records) {
    if (r.type !== "expense" || !r.categoryId || r.isAdjustment) continue
    if (recDay(r) < from) continue
    count.set(r.categoryId, (count.get(r.categoryId) ?? 0) + 1)
  }
  const ranked = [...count.entries()]
    .sort((a, b) => b[1] - a[1])
    .map((x) => x[0])
  const last = s.settings.lastCategoryId
  const ordered = last ? [last, ...ranked.filter((x) => x !== last)] : ranked
  return ordered.slice(0, n)
}
export function lastReconciledDays(a: Account) {
  return a.lastReconciled ? diffDays(today(), a.lastReconciled) : null
}

export interface Outlook {
  /** Liquid balance today (accounts counted in the projection). */
  start: number
  /** Expected liquid balance at the end of each day, today first. */
  days: { day: string; balance: number }[]
  /** Scheduled items still to happen, overdue first; paid and skipped
   * ones are left out. */
  items: Occurrence[]
  toPay: number
  comingIn: number
  end: number
  low: { day: string; value: number }
}

/** What the scheduled payments and income do to the money on hand from
 * today to ``to``. Overdue items still count, as due today. Only items and
 * accounts counted in the projection move the balance line; the list holds
 * every scheduled item. */
export function outlook(s: FinState, to: string): Outlook {
  const t = today()
  const bal = balances(s)
  const liquidIds = new Set(
    s.accounts.filter((a) => a.inProjection && !a.archived).map((a) => a.id),
  )
  const start = [...liquidIds].reduce((sum, id) => sum + (bal[id] ?? 0), 0)
  const items = occurrencesIn(s, addDays(t, -60), to).filter(
    (o) => o.status !== "paid" && o.status !== "skipped",
  )
  const moves = new Map<string, number>()
  let toPay = 0
  let comingIn = 0
  for (const o of items) {
    const p = o.item
    const day = o.day < t ? t : o.day
    let d = 0
    if (p.type === "income") {
      comingIn += o.amount
      d = liquidIds.has(p.accountId) ? o.amount : 0
    } else if (p.type === "expense") {
      toPay += o.amount
      d = liquidIds.has(p.accountId) ? -o.amount : 0
    } else {
      const fromLiquid = liquidIds.has(p.accountId)
      const toLiquid = !!p.toAccountId && liquidIds.has(p.toAccountId)
      if (fromLiquid && !toLiquid) {
        toPay += o.amount
        d = -o.amount
      } else if (!fromLiquid && toLiquid) {
        comingIn += o.amount
        d = o.amount
      }
    }
    if (p.inProjection && d) moves.set(day, (moves.get(day) ?? 0) + d)
  }
  const days: Outlook["days"] = []
  let run = start
  let low = { day: t, value: start }
  for (let k = t; k <= to; k = addDays(k, 1)) {
    run += moves.get(k) ?? 0
    days.push({ day: k, balance: run })
    if (run < low.value) low = { day: k, value: run }
  }
  return { start, days, items, toPay, comingIn, end: run, low }
}

/** Scheduled income and bills still to come up to ``to`` (overdue ones
 * too), as they would add to the period's flow. Transfers are left out,
 * as flows leave them out. */
export function scheduledFlow(s: FinState, to: string) {
  let income = 0
  let spend = 0
  for (const o of outlook(s, to).items) {
    if (o.item.type === "income") income += o.amount
    else if (o.item.type === "expense") spend += o.amount
  }
  return { income, spend }
}

// ---------------------------------------------------------------------------
// Savings: interest, time deposits, goals
// ---------------------------------------------------------------------------

/** Final withholding tax on PH deposit interest. */
export const INTEREST_TAX = 0.2
const cents = (n: number) => Math.round(n * 100) / 100

export interface SavingsView {
  /** Interest a month at today's balance, after tax. */
  monthlyInterest: number | null
  /** Interest logged on this account this calendar year. */
  earnedThisYear: number
  /** Days to maturity; zero or less once matured. */
  maturesIn: number | null
  /** Balance plus net interest to maturity (simple interest). */
  maturityValue: number | null
  /** Balance over goal, capped at 1. */
  goalProgress: number | null
  /** Still to put in each month to hit the goal by its day. */
  perMonth: number | null
}

export function savingsView(
  s: FinState,
  a: Account,
  balance: number,
  on = today(),
): SavingsView {
  const net = a.rate ? (a.rate / 100) * (1 - INTEREST_TAX) : 0
  const cats = catMap(s)
  const year = on.slice(0, 4)
  const earnedThisYear = s.records
    .filter(
      (r) =>
        r.type === "income" &&
        r.accountId === a.id &&
        recDay(r).startsWith(year) &&
        topCat(r.categoryId, cats)?.id === "interest",
    )
    .reduce((n, r) => n + r.amount, 0)
  const maturesIn = a.maturesOn ? diffDays(a.maturesOn, on) : null
  const left = a.goal ? a.goal - balance : 0
  const months = a.goalBy
    ? Math.max(
        1,
        (Number(a.goalBy.slice(0, 4)) - Number(year)) * 12 +
          Number(a.goalBy.slice(5, 7)) -
          Number(on.slice(5, 7)),
      )
    : 0
  return {
    monthlyInterest: a.rate ? cents((Math.max(0, balance) * net) / 12) : null,
    earnedThisYear: cents(earnedThisYear),
    maturesIn,
    maturityValue:
      maturesIn === null
        ? null
        : cents(balance + balance * net * (Math.max(0, maturesIn) / 365)),
    goalProgress: a.goal ? Math.min(1, Math.max(0, balance) / a.goal) : null,
    perMonth:
      a.goal && a.goalBy && a.goalBy >= on && left > 0
        ? cents(left / months)
        : null,
  }
}
