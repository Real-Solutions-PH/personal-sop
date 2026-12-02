// Fees charged on top of an expense (a transfer fee, a service charge, a
// delivery fee): the "+ Add fee" rows the transaction editor and a joint
// account's Add sheet share. Each fee is saved as its own expense in the
// Fees category (shared/prototype/finance/actions.ts ``setFees``), so the
// account drops by the total while budgets count the fee as Fees.
import { FEE_LABELS } from "@domain/finance/actions"
import { Plus, X } from "lucide-react-native"
import { View } from "react-native"
import { MoneyInput } from "../money-input"
import { Copy, IconTap, Line, SmallButton } from "../native-kit"
import { useTheme } from "../theme"
import { Choices, Field } from "../ui"

/** One fee as typed. ``id`` is the saved fee record it edits, if any. */
export interface FeeDraft {
  key: string
  id?: string
  amount: string
  label: string
  /** "Other" was picked: the label is typed. */
  other?: boolean
}

export const MAX_FEES = 5
const OTHER = "Other"

let seq = 0
export const newFee = (): FeeDraft => ({
  key: `fee-${++seq}`,
  amount: "",
  label: "",
})
/** A saved fee as a row to edit ("Fee" is what an unnamed one is saved as). */
export const feeDraft = (r: {
  id: string
  amount: number
  payee?: string
}): FeeDraft => {
  const label = r.payee && r.payee !== "Fee" ? r.payee : ""
  return {
    key: `fee-${++seq}`,
    id: r.id,
    amount: String(r.amount),
    label,
    other: !!label && !(FEE_LABELS as readonly string[]).includes(label),
  }
}

/** The fees' total: rows without a valid amount count as nothing. */
export const feeTotal = (fees: FeeDraft[]) =>
  fees.reduce((sum, f) => {
    const n = Number(f.amount)
    return n > 0 && Number.isFinite(n) ? sum + n : sum
  }, 0)

/** A row that has a label or an amount but no valid amount. */
export const feeError = (f: FeeDraft) => {
  const n = Number(f.amount)
  return f.amount !== "" && !(n > 0 && Number.isFinite(n))
    ? "Enter a fee above zero"
    : undefined
}

export function FeeRows({
  fees,
  onChange,
  amount,
  money,
  symbol,
  tried = false,
}: {
  fees: FeeDraft[]
  onChange: (fees: FeeDraft[]) => void
  /** The expense itself, for the live total. */
  amount: number
  money: (n: number) => string
  symbol: string
  /** Save was pressed: show what's wrong. */
  tried?: boolean
}) {
  const t = useTheme(),
    total = feeTotal(fees),
    put = (key: string, patch: Partial<FeeDraft>) =>
      onChange(fees.map((f) => (f.key === key ? { ...f, ...patch } : f)))
  return (
    <View style={{ gap: 8 }} testID="fee-rows">
      {fees.map((f, i) => {
        const preset = (FEE_LABELS as readonly string[]).includes(f.label),
          picked = preset ? f.label : f.other ? OTHER : "",
          err =
            feeError(f) ??
            (tried && f.amount === "" ? "Enter the fee" : undefined)
        return (
          <View
            key={f.key}
            testID="fee-row"
            style={{
              borderWidth: 1,
              borderColor: t.line,
              borderRadius: 12,
              padding: 12,
              gap: 4,
            }}
          >
            <Line style={{ justifyContent: "space-between" }}>
              <Copy size={14} weight="medium">
                {fees.length > 1 ? `Fee ${i + 1}` : "Fee"}
              </Copy>
              <IconTap
                icon={X}
                size={32}
                label={`Remove ${f.label || `fee ${i + 1}`}`}
                onPress={() => onChange(fees.filter((x) => x.key !== f.key))}
              />
            </Line>
            <MoneyInput
              label={`Fee amount ${symbol}`}
              placeholder="e.g. 15"
              value={f.amount}
              onChange={(v) => put(f.key, { amount: v })}
              error={err}
            />
            <Choices
              label="What was it"
              value={picked}
              options={[...FEE_LABELS, OTHER].map((l) => ({
                value: l,
                label: l,
              }))}
              onChange={(v) =>
                put(
                  f.key,
                  v === OTHER
                    ? { other: true, label: preset ? "" : f.label }
                    : { other: false, label: v },
                )
              }
              wrap
            />
            {picked === OTHER && (
              <Field
                label="Fee name (optional)"
                placeholder="e.g. Convenience fee"
                value={f.label}
                onChangeText={(v) => put(f.key, { label: v })}
                maxLength={60}
              />
            )}
          </View>
        )
      })}
      {fees.length < MAX_FEES && (
        <View style={{ alignItems: "flex-start" }}>
          <SmallButton
            quiet
            icon={Plus}
            label={fees.length ? "Add another fee" : "Add fee"}
            onPress={() => onChange([...fees, newFee()])}
          >
            {fees.length ? "Add another fee" : "Add fee"}
          </SmallButton>
        </View>
      )}
      {fees.length > 0 && (
        <View
          testID="fee-total"
          accessibilityLiveRegion="polite"
          style={{
            flexDirection: "row",
            justifyContent: "space-between",
            alignItems: "flex-start",
            gap: 8,
          }}
        >
          <Copy size={13} muted style={{ flex: 1 }}>
            {money(amount > 0 ? amount : 0)} + {money(total)} in fees
          </Copy>
          <Copy size={14} weight="semibold">
            Total {money((amount > 0 ? amount : 0) + total)}
          </Copy>
        </View>
      )}
    </View>
  )
}
