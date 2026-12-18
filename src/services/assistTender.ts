import { normalizeDigits } from "../domain/money";

type Summary = {
  customer_id?: string;
  currency: string;
  currencyDigits: number;
  total: number;
  proposed_cash?: number | string;
  credit?: boolean;
  allocation?: unknown;
  split_draft?: unknown;
  payment_method?: "Card" | "Upi";
};

type Review = {
  cash_review?: string;
  revision?: number;
  receipt_summary?: Summary;
};

// Keep the cashier's input through an intentional edit, including an empty
// correction. Recompute the balance against the new bill before approval.
export function revisedTender(previous: Review, next: Review, input?: string) {
  const before = previous.receipt_summary;
  const after = next.receipt_summary;
  if (
    !previous.cash_review ||
    previous.cash_review !== next.cash_review ||
    next.revision !== (previous.revision ?? 0) + 1 ||
    !before || !after ||
    before.customer_id !== after.customer_id ||
    before.currency !== after.currency ||
    before.currencyDigits !== after.currencyDigits ||
    !tenderPreview(before) || !tenderPreview(after)
  ) return;
  return input ?? before.proposed_cash?.toString();
}

export function tenderPreview(summary: Summary | undefined, input?: string) {
  if (
    !summary ||
    summary.credit ||
    summary.allocation ||
    summary.split_draft ||
    summary.payment_method
  )
    return;
  const { currencyDigits: digits, total, currency } = summary;
  function format(minor: number) {
    const text = String(minor).padStart(digits + 1, "0");
    return digits ? text.slice(0, -digits) + "." + text.slice(-digits) : text;
  }
  function parse(value: string) {
    const text = normalizeDigits(value.trim()).replace(/[,\u066b]/g, ".");
    const [whole, fraction = ""] = text.split(".");
    if (!/^\d+(?:\.\d+)?$/.test(text) || fraction.length > digits) return;
    const minor = Number(whole + fraction.padEnd(digits, "0"));
    if (Number.isSafeInteger(minor)) return minor;
  }
  const due = parse(String(total));
  const exact = due === undefined ? "—" : format(due);
  const raw = input ?? String(summary.proposed_cash ?? "");
  // Only an untouched field without a proposal can default to exact cash.
  const received =
    input === undefined && summary.proposed_cash === undefined ? due : parse(raw);
  const problem =
    received === undefined || due === undefined
      ? "invalidAmount"
      : received < due
        ? "insufficientCash"
        : undefined;
  return {
    currency,
    digits,
    exact,
    raw,
    problem,
    amount: received === undefined ? undefined : format(received),
    change:
      received === undefined || due === undefined
        ? undefined
        : format(Math.abs(received - due)),
  };
}
