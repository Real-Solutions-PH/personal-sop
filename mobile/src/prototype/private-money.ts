import { currencyInfo, money, useCurrency } from "@domain/lib/money"
import { privacyStore } from "@domain/lib/privacy"
export function useMoney() {
  const hidden = privacyStore.use((s) => s.hidden)
  const c = useCurrency()
  return (n: number) => (hidden ? "••••" : money(n, c))
}

/** A loan's amount (centavos) in its own currency, hidden with the eye. */
export function useLoanMoney() {
  const hidden = privacyStore.use((s) => s.hidden)
  return (minor: number, code: string) =>
    hidden ? "••••" : money(minor / 100, currencyInfo(code))
}

// Limit free-text masking to explicit currencies so dates and counts survive.
export function maskAmounts(text: string) {
  return text.replace(
    /(?:[$₱€£¥₹]|\b(?:PHP|USD|EUR|GBP|JPY|INR)\b)\s*[-+]?\d(?:[\d,.]*\d)?|\d(?:[\d,.]*\d)?\s*(?:PHP|USD|EUR|GBP|JPY|INR)\b/gi,
    "••••",
  )
}
const unchanged = (text: string) => text
export function usePrivateText() {
  return privacyStore.use((s) => s.hidden) ? maskAmounts : unchanged
}
