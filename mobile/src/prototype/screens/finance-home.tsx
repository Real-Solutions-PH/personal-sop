import { confirmRecord } from "@domain/finance/actions"
import * as N from "@domain/finance/calc"
import type { FinRecord } from "@domain/finance/data"
import { jointWorth } from "@domain/finance/joint"
import { sharedStore } from "@domain/finance/loans"
import { reportData } from "@domain/finance/reports"
import { finStore } from "@domain/finance/store"
import { dayKey } from "@domain/lib/day"
import { currentCurrency } from "@domain/lib/money"
import { useLocalSearchParams } from "expo-router"
import {
  CalendarClock,
  ChartLine,
  FileUp,
  FolderTree,
  History,
  ListOrdered,
  Plus,
  Settings,
  Share2,
  Sparkles,
  Target,
  Wallet,
} from "lucide-react-native"
import { useState } from "react"
import { ScrollView, Text, View } from "react-native"
import { Sparkline } from "../chart"
import {
  Copy,
  Frame,
  IconTap,
  Line,
  SectionHeading,
  SmallButton,
  Tap,
} from "../native-kit"
import { go } from "../navigation"
import { PrivacyEye } from "../privacy-eye"
import { useTheme } from "../theme"
import { Screen } from "../ui"
import { RecordEditor, useMoney } from "./finance"
import { AccountCard } from "./finance-account-card"
import {
  BudgetsSection,
  CashFlowSection,
  SavingsSection,
  SpendPace,
} from "./finance-home-cards"
import { FinPill } from "./finance-planned"
import {
  BudgetHistoryCard,
  CategoryCard,
  ExpectedNetWorthCard,
  SavingsRateCard,
  SpendActionShown,
  TopPayeesCard,
  WeekdayCard,
} from "./finance-report-cards"
import { SharedSection } from "./finance-shared"
import { UpcomingWeek } from "./finance-upcoming"
import { Dimmed, EmptyFoot, LockedPreview } from "./locked-preview"

export const sourceLabel = (source: FinRecord["source"]) =>
  ({
    chat: "chat",
    "quick-add": "quick",
    photo: "receipt",
    import: "import",
    planned: "scheduled",
    manual: "manual",
    adjustment: "adjust",
  })[source]
export function FinanceRecord({
  record,
  onPress,
  selected,
  by,
}: {
  record: FinRecord
  onPress?: () => void
  selected?: boolean
  /** A joint account: who logged it, when it wasn't me. */
  by?: string
}) {
  const t = useTheme(),
    s = finStore.use((s) => s),
    money = useMoney(),
    category = s.categories.find((c) => c.id === record.categoryId),
    account = s.accounts.find((a) => a.id === record.accountId)
  return (
    <RecordRow
      onPress={onPress ?? (() => go(`/finance/records/${record.id}`))}
      selected={selected}
      icon={
        selected
          ? "✓"
          : record.type === "transfer"
            ? "⇄"
            : (category?.icon ?? "💸")
      }
      title={
        record.payee ??
        (record.type === "transfer"
          ? `${account?.name} → ${s.accounts.find((a) => a.id === record.toAccountId)?.name}`
          : (category?.name ?? "Untitled"))
      }
      pending={record.status === "pending"}
      meta={`${by ? `${by} logged · ` : ""}${
        record.type === "transfer"
          ? `${account?.name ?? "?"} → ${s.accounts.find((a) => a.id === record.toAccountId)?.name ?? "?"}`
          : `${category?.name ?? "Uncategorised"} · ${account?.name ?? "?"}`
      } · ${new Date(record.at).toLocaleTimeString("en-PH", {
        hour: "numeric",
        minute: "2-digit",
      })}${record.source !== "manual" ? ` · ${sourceLabel(record.source)}` : ""}`}
      amount={`${
        record.type === "income" ? "+" : record.type === "expense" ? "−" : ""
      }${money(record.amount)}`}
      amountColor={
        record.type === "income"
          ? t.fin
          : record.type === "transfer"
            ? t.muted
            : t.text
      }
      foreign={
        record.origCurrency && record.origAmount
          ? foreignAmount(record.origAmount, record.origCurrency)
          : undefined
      }
    />
  )
}
/** One transaction's row: icon, payee, where and when, and the amount. */
function RecordRow({
  icon,
  title,
  meta,
  amount,
  amountColor,
  foreign,
  pending,
  selected,
  onPress,
}: {
  icon: string
  title: string
  meta: string
  amount: string
  amountColor?: string
  foreign?: string
  pending?: boolean
  selected?: boolean
  onPress?: () => void
}) {
  const t = useTheme()
  return (
    <Tap
      onPress={onPress ?? (() => {})}
      style={{
        paddingVertical: 8,
        paddingHorizontal: 4,
        minHeight: 56,
        borderRadius: 12,
        backgroundColor: selected ? t.soft : undefined,
      }}
    >
      <Line>
        <View
          style={{
            height: 40,
            width: 40,
            borderRadius: 20,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: t.soft,
          }}
        >
          <Copy size={18}>{icon}</Copy>
        </View>
        <View style={{ flex: 1 }}>
          <Line style={{ gap: 4, flexWrap: "wrap" }}>
            <Copy weight="medium">{title}</Copy>
            {pending && <FinPill tone="warn">review</FinPill>}
          </Line>
          <Copy size={12} muted>
            {meta}
          </Copy>
        </View>
        <View style={{ alignItems: "flex-end" }}>
          <Copy
            size={16}
            weight="semibold"
            style={{ color: amountColor ?? t.text }}
          >
            {amount}
          </Copy>
          {foreign ? (
            <Copy size={12} muted>
              {foreign}
            </Copy>
          ) : null}
        </View>
      </Line>
    </Tap>
  )
}
/** What the Recent list holds once spending is logged, drawn dimmed above
 * the step that adds the first one. */
const SAMPLE_RECENT = [
  {
    icon: "🛒",
    title: "Puregold",
    meta: "Groceries · GCash · 6:42 PM",
    amount: 1284.5,
  },
  {
    icon: "🚕",
    title: "Grab",
    meta: "Transport · GCash · 8:15 AM",
    amount: 236,
  },
  {
    icon: "☕",
    title: "Starbucks",
    meta: "Coffee · Cash · 7:50 AM",
    amount: 185,
  },
]
export function SampleRecords() {
  const money = useMoney()
  return (
    <>
      {SAMPLE_RECENT.map((r) => (
        <RecordRow
          key={r.title}
          icon={r.icon}
          title={r.title}
          meta={r.meta}
          amount={`−${money(r.amount)}`}
        />
      ))}
    </>
  )
}
/** An amount kept in another currency, as spent: "$100.00", "€12.50". */
export function foreignAmount(amount: number, code: string) {
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: code,
    }).format(amount)
  } catch {
    return `${code} ${amount.toFixed(2)}`
  }
}

export function FinanceHome({
  prefill,
  onSaved,
}: {
  prefill?: Partial<FinRecord>
  onSaved?: (r: FinRecord) => void
}) {
  const params = useLocalSearchParams<{ add?: string }>()
  const t = useTheme(),
    s = finStore.use((s) => s),
    money = useMoney(),
    [adding, setAdding] = useState(
      !!prefill || params.add === "expense" || params.add === "income",
    ),
    _today = dayKey(),
    bal = N.balances(s),
    // Joint accounts someone else owns that I'm in count too (their
    // history isn't in my ledger, so the trend holds them level).
    joint = jointWorth(
      sharedStore.use((x) => x.accounts),
      currentCurrency().code,
    ),
    nw = N.netWorth(s, bal) + joint,
    series = N.netWorthSeries(s, 90),
    prior = (series[series.length - 31] ?? nw - joint) + joint,
    delta = prior ? ((nw - prior) / Math.abs(prior)) * 100 : 0,
    accounts = s.accounts
      .filter((a) => !a.archived)
      .sort((a, b) => a.order - b.order),
    available = accounts
      .filter((a) => a.inProjection)
      .reduce((v, a) => v + bal[a.id], 0),
    owed = Math.abs(
      accounts
        .filter((a) => a.type === "credit")
        .reduce((v, a) => v + Math.min(0, bal[a.id]), 0),
    ),
    pending = s.records.filter((r) => r.status === "pending"),
    report = reportData(s, "this")
  const shortcuts = [
    { label: "Transactions", href: "/finance/records", icon: ListOrdered },
    { label: "Accounts", href: "/finance/accounts", icon: Wallet },
    { label: "Budgets", href: "/finance/budgets", icon: Target },
    { label: "Scheduled", href: "/finance/planned", icon: CalendarClock },
    { label: "Reports", href: "/finance/reports", icon: ChartLine },
    { label: "Categories", href: "/finance/categories", icon: FolderTree },
    { label: "Imports", href: "/finance/imports", icon: History },
    { label: "Settings", href: "/finance/settings", icon: Settings },
  ]
  return (
    <Screen
      prototypeLayout
      title="Finance"
      actions={
        <Line style={{ gap: 0 }}>
          <PrivacyEye />
          <IconTap
            size={40}
            icon={Share2}
            label="Share a finance card"
            color={t.text}
            onPress={() => go("/finance/share")}
          />
          <IconTap
            size={40}
            icon={Settings}
            label="Finance settings"
            color={t.text}
            onPress={() => go("/finance/settings")}
          />
        </Line>
      }
    >
      <View>
        <LockedPreview
          locked={!accounts.length}
          color={t.fin}
          title="Add your accounts"
          detail="Cash, GCash, Maya, your bank and credit card, with today's balances. Your net worth, budgets and reports fill in below."
          action={{
            label: "Set up Finance",
            onPress: () => go("/finance/setup"),
          }}
        >
          <Frame>
            <Tap onPress={() => go("/finance/accounts")} label="Net worth">
              <View style={{ paddingHorizontal: 16, paddingTop: 16 }}>
                <Copy size={12} muted>
                  Net worth
                </Copy>
                <Copy
                  size={30}
                  weight="displayMedium"
                  fit
                  style={{ letterSpacing: -0.75 }}
                >
                  {money(nw)}
                </Copy>
                <Copy size={12} style={{ color: delta >= 0 ? t.good : t.bad }}>
                  {delta >= 0 ? "▲" : "▼"} {Math.abs(delta).toFixed(1)}%
                  <Text style={{ color: t.muted }}> vs 30 days ago</Text>
                </Copy>
              </View>
              <View style={{ marginTop: 8 }}>
                <Sparkline
                  values={series}
                  height={48}
                  color={t.fin}
                  label="Net worth over 90 days"
                />
              </View>
              <Line
                style={{
                  gap: 0,
                  borderTopWidth: 1,
                  borderColor: t.line,
                }}
              >
                {[
                  { label: "Available", value: money(available) },
                  // Credit cards can no longer be added; an older card still
                  // owing something keeps its line.
                  ...(owed > 0
                    ? [{ label: "Owed on cards", value: money(owed) }]
                    : []),
                ].map((m, i) => (
                  <View
                    key={m.label}
                    style={{
                      flex: 1,
                      paddingHorizontal: 16,
                      paddingVertical: 12,
                      borderLeftWidth: i ? 1 : 0,
                      borderColor: t.line,
                    }}
                  >
                    <Copy size={12} muted>
                      {m.label}
                    </Copy>
                    <Copy size={18} weight="semibold" fit>
                      {m.value}
                    </Copy>
                  </View>
                ))}
              </Line>
            </Tap>
          </Frame>
          {/* Every Finance page, one tap from the first screen: nothing to
              scroll for. */}
          <View
            testID="finance-shortcuts"
            style={{
              flexDirection: "row",
              flexWrap: "wrap",
              gap: 8,
              marginTop: 12,
            }}
          >
            {shortcuts.map((l) => (
              <Tap
                key={l.href}
                onPress={() => go(l.href)}
                style={{ width: "23.2%" }}
              >
                <Frame
                  style={{
                    alignItems: "center",
                    paddingVertical: 12,
                    gap: 6,
                  }}
                >
                  <l.icon size={20} color={t.muted} />
                  <Copy size={12} lines={1}>
                    {l.label}
                  </Copy>
                </Frame>
              </Tap>
            ))}
          </View>
          {/* Today's spending and the usual pace, under what it all adds up
              to. */}
          <SpendPace s={s} />
          {/* What falls due this week, straight under the net worth so it is
              on the first screen. */}
          <UpcomingWeek />
          {/* Where the money is kept, under what it adds up to: one wallet
              card per account, each opening its account. */}
          <SectionHeading
            action={
              <Tap onPress={() => go("/finance/accounts")}>
                <Copy size={12} style={{ color: t.fin }}>
                  All accounts
                </Copy>
              </Tap>
            }
          >
            Accounts
          </SectionHeading>
          <ScrollView
            horizontal
            testID="home-accounts"
            showsHorizontalScrollIndicator={false}
            style={{ marginHorizontal: -16 }}
            contentContainerStyle={{ gap: 8, paddingHorizontal: 16 }}
          >
            {accounts.map((a) => (
              <AccountCard
                key={a.id}
                compact
                account={a}
                balance={bal[a.id] ?? 0}
              />
            ))}
          </ScrollView>
          <Line style={{ marginTop: 12, gap: 8 }}>
            {[
              { label: "Add", icon: Plus, href: "" },
              { label: "Import", icon: FileUp, href: "/finance/import" },
              {
                label: "What if?",
                icon: Sparkles,
                href: "/finance/projection?whatif=1",
              },
            ].map((a) => (
              <Tap
                key={a.label}
                onPress={() => (a.href ? go(a.href) : setAdding(true))}
                style={{
                  flex: 1,
                  alignItems: "center",
                  gap: 6,
                  paddingVertical: 8,
                  borderRadius: 16,
                }}
              >
                <View
                  style={{
                    height: 44,
                    width: 44,
                    borderRadius: 16,
                    borderWidth: 1,
                    borderColor: t.line,
                    backgroundColor: t.card,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <a.icon size={20} color={t.fin} />
                </View>
                <Copy size={12}>{a.label}</Copy>
              </Tap>
            ))}
          </Line>
          {pending.length > 0 && (
            <View style={{ marginTop: 12, gap: 8 }}>
              {pending.length > 0 && (
                <Frame style={{ padding: 12 }}>
                  <Line style={{ gap: 8, marginBottom: 4 }}>
                    <FinPill tone="warn">{pending.length} to check</FinPill>
                    <Copy size={14} muted>
                      Drafts to double-check
                    </Copy>
                  </Line>
                  {pending.map((r) => (
                    <Line key={r.id} style={{ gap: 8 }}>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <FinanceRecord record={r} />
                      </View>
                      <SmallButton
                        accent="fin"
                        quiet
                        onPress={() => confirmRecord(r.id)}
                      >
                        OK
                      </SmallButton>
                    </Line>
                  ))}
                </Frame>
              )}
            </View>
          )}
          <BudgetsSection s={s} />
          <CashFlowSection s={s} />
          <SavingsSection s={s} />
          <SharedSection />
          <View style={{ marginTop: 24, gap: 12 }}>
            <SpendActionShown.Provider value>
              <SavingsRateCard d={report} period="this" />
              <CategoryCard d={report} period="this" />
              <ExpectedNetWorthCard d={report} period="this" s={s} />
              <BudgetHistoryCard d={report} period="this" s={s} />
              <TopPayeesCard d={report} period="this" />
              <WeekdayCard d={report} period="this" />
            </SpendActionShown.Provider>
          </View>
          <SectionHeading
            action={
              <Tap onPress={() => go("/finance/records")}>
                <Copy size={12} style={{ color: t.fin }}>
                  All transactions
                </Copy>
              </Tap>
            }
          >
            Recent
          </SectionHeading>
          {s.records.length ? (
            <Frame style={{ paddingHorizontal: 16, paddingVertical: 4 }}>
              {s.records
                .slice()
                .sort((a, b) => b.at.localeCompare(a.at))
                .slice(0, 5)
                .map((r) => (
                  <FinanceRecord key={r.id} record={r} />
                ))}
            </Frame>
          ) : (
            <Frame
              testID="recent-empty"
              style={{ paddingHorizontal: 16, paddingVertical: 12 }}
            >
              <Dimmed>
                <SampleRecords />
              </Dimmed>
              <EmptyFoot
                hint="Your latest spending and income land here."
                action={{
                  label: "Add expense",
                  onPress: () => setAdding(true),
                }}
              />
            </Frame>
          )}
        </LockedPreview>
      </View>
      <RecordEditor
        prefill={
          prefill ?? { type: params.add === "income" ? "income" : "expense" }
        }
        open={adding}
        onClose={() => setAdding(false)}
        onSaved={onSaved}
      />
    </Screen>
  )
}
