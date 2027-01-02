import * as N from "@domain/finance/calc"
import type { FinRecord } from "@domain/finance/data"
import { finStore } from "@domain/finance/store"
import { privacyStore } from "@domain/lib/privacy"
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
  Users,
  Wallet,
} from "lucide-react-native"
import { useMemo, useState } from "react"
import { ScrollView, Text, View } from "react-native"
import { Sparkline } from "../chart"
import { Copy, Frame, IconTap, Line, SectionHeading, Tap } from "../native-kit"
import { go } from "../navigation"
import { PrivacyEye } from "../privacy-eye"
import { ShortcutTiles } from "../shortcut-tiles"
import { useTheme } from "../theme"
import { Screen } from "../ui"
import { RecordEditor, useMoney } from "./finance"
import { AccountCard } from "./finance-account-card"
import { BudgetsSection, CashFlowSection } from "./finance-home-cards"
import { FinPill } from "./finance-planned"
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
const recordDate = new Intl.DateTimeFormat("en-PH", {
  month: "short",
  day: "numeric",
  year: "numeric",
})
const recordTime = new Intl.DateTimeFormat("en-PH", {
  hour: "numeric",
  minute: "2-digit",
})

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
    at = new Date(record.at),
    category = s.categories.find((c) => c.id === record.categoryId),
    account = s.accounts.find((a) => a.id === record.accountId),
    transfer =
      record.type === "transfer"
        ? `${account?.name ?? "Account"} → ${s.accounts.find((a) => a.id === record.toAccountId)?.name ?? "Account"}`
        : "",
    title = record.payee || transfer || category?.name || "Untitled",
    details = [
      by ? `${by} logged` : "",
      transfer || (category?.name ?? "Uncategorised"),
      !transfer && account?.name,
      record.source === "manual" ? "" : sourceLabel(record.source),
    ]
      .filter((part) => part && part !== title)
      .join(" · "),
    timestamp = Number.isNaN(at.getTime())
      ? ""
      : `${recordDate.format(at)} · ${recordTime.format(at)}`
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
      title={title}
      pending={record.status === "pending"}
      meta={[details, timestamp].filter(Boolean).join("\n")}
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
        <View style={{ alignItems: "flex-end", maxWidth: "43%" }}>
          <Copy
            size={16}
            fit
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
          meta={`${recordDate.format(new Date())} · ${r.meta}`}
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
    bal = N.balances(s),
    current = N.liquid(s, bal),
    hidden = privacyStore.use((x) => x.hidden),
    series = useMemo(() => N.currentBalanceSeries(s, current), [s, current]),
    prior = series[series.length - 31],
    change = current - prior,
    direction = change > 0 ? "▲" : change < 0 ? "▼" : "→",
    delta = prior
      ? `${(Math.abs(change / prior) * 100).toFixed(1)}%`
      : money(Math.abs(change)),
    accounts = s.accounts
      .filter((a) => !a.archived)
      .sort((a, b) => a.order - b.order),
    pending = s.records.filter((r) => r.status === "pending")
  // Quick actions first, then every Finance page. Settings is the gear in
  // the header, so it is not repeated here.
  const shortcuts = [
    { label: "Add", icon: Plus, onPress: () => setAdding(true) },
    { label: "Import", icon: FileUp, href: "/finance/import" },
    {
      label: "What if?",
      icon: Sparkles,
      href: "/finance/projection?whatif=1",
    },
    { label: "Transactions", href: "/finance/records", icon: ListOrdered },
    { label: "Accounts", href: "/finance/accounts", icon: Wallet },
    { label: "Budgets", href: "/finance/budgets", icon: Target },
    { label: "Scheduled", href: "/finance/planned", icon: CalendarClock },
    { label: "Reports", href: "/finance/reports", icon: ChartLine },
    { label: "Categories", href: "/finance/categories", icon: FolderTree },
    { label: "Imports", href: "/finance/imports", icon: History },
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
            icon={Users}
            label="Shared finances"
            color={t.text}
            onPress={() => go("/finance/shared")}
          />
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
          detail="Enter today’s balances for cash, wallets and bank accounts."
          action={{
            label: "Set up Finance",
            onPress: () => go("/finance/setup"),
          }}
        >
          <Frame>
            <Tap
              onPress={() => go("/finance/accounts")}
              label={`Current balance, ${money(current)}`}
            >
              <View style={{ padding: 16, gap: 2 }}>
                <Copy size={12} muted>
                  Current balance
                </Copy>
                <Copy
                  size={30}
                  weight="displayMedium"
                  fit
                  style={{ letterSpacing: -0.75 }}
                >
                  {money(current)}
                </Copy>
                {!hidden && (
                  <Copy
                    size={12}
                    style={{
                      color: change > 0 ? t.good : change < 0 ? t.bad : t.muted,
                    }}
                  >
                    {direction} {delta}
                    <Text style={{ color: t.muted }}> vs 30 days ago</Text>
                  </Copy>
                )}
              </View>
              {!hidden && (
                <Sparkline
                  values={series}
                  height={48}
                  color={t.fin}
                  label="Current balance over 90 days"
                />
              )}
            </Tap>
          </Frame>
          <ShortcutTiles
            testID="finance-shortcuts"
            accent="fin"
            perRow={5}
            items={shortcuts}
          />
          <CashFlowSection s={s} />
          <BudgetsSection s={s} />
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
          <SectionHeading
            action={
              <Line style={{ gap: 12 }}>
                {pending.length > 0 && (
                  <Tap
                    onPress={() => go("/finance/records?pending=1")}
                    label={`Review ${pending.length} drafts`}
                  >
                    <FinPill tone="warn">{pending.length} to review</FinPill>
                  </Tap>
                )}
                <Tap onPress={() => go("/finance/records")}>
                  <Copy size={12} style={{ color: t.fin }}>
                    All transactions
                  </Copy>
                </Tap>
              </Line>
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
