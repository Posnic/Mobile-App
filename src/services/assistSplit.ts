import { checkoutMoney } from "./assistMoney";
import { normalizeDigits } from "../domain/money";

type Split = { currencyDigits: number; total: number };
export type Parts = { method: string; amount: string }[];

export function splitInputError(value: string, digits: number) {
  if (!value.trim()) return;
  const minor = checkoutMoney(digits).parse(value);
  if (minor === undefined) return "assistTenderPrecision";
  if (!minor) return "assistSplitPositive";
}

export function splitPreview(bill: Split, fields: Record<string, string>) {
  const { parse, format } = checkoutMoney(bill.currencyDigits);
  const empty: string[] = [];
  const total = parse(String(bill.total));
  if (!total) return;
  const parts: Parts = [];
  let left = total;
  for (const [method, input] of Object.entries(fields)) {
    const amount = normalizeDigits(input.trim()).replace(/[,\u066b]/g, ".");
    if (!amount) {
      empty.push(method);
      continue;
    }
    const paid = parse(amount);
    if (!paid || !Number.isSafeInteger(left - paid)) return;
    left -= paid;
    parts.push({ method, amount });
  }
  // Distribute indivisible units in the displayed payment order.
  const suggestion: Parts = [];
  if (
    empty.length &&
    left >= empty.length &&
    parts.length + empty.length >= 2
  ) {
    const share = Math.floor(left / empty.length);
    const extra = left % empty.length;
    empty.forEach((method, index) => {
      suggestion.push({
        method,
        amount: format(share + (index < extra ? 1 : 0)),
      });
    });
  } else if (!empty.length && left > 0 && parts.length >= 2) {
    // Offer the revised last tender explicitly. Never change entered
    // amounts until the operator chooses the suggestion.
    const last = parts[parts.length - 1]!;
    const paid = parse(last.amount);
    if (paid)
      suggestion.push({ method: last.method, amount: format(paid + left) });
  }
  return {
    suggestion,
    singleMethod: left === 0 && parts.length === 1,
    over: left < 0,
    remaining: format(Math.abs(left)),
    parts: !left && parts.length >= 2 ? parts : undefined,
  };
}

export function balancedAllocation(
  bill: Split & { allocation?: Record<string, number> },
) {
  if (!bill.allocation) return false;
  const fields = Object.fromEntries(
    Object.entries(bill.allocation).map(([name, n]) => [name, String(n)]),
  );
  return !!splitPreview(bill, fields)?.parts;
}
