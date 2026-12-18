import { normalizeDigits } from "../domain/money";

type Split = { currencyDigits: number; total: number };
export type Parts = { method: string; amount: string }[];

export function splitPreview(
  bill: Split,
  fields: Record<string, string>,
) {
  const digits = bill.currencyDigits;
  const minor = (text: string) => {
    if (!/^\d+(?:\.\d+)?$/.test(text)) return;
    const [whole, decimal = ""] = text.split(".");
    if (decimal.length > digits) return;
    const n = Number(whole + decimal.padEnd(digits, "0"));
    if (Number.isSafeInteger(n)) return n;
  };
  const total = minor(String(bill.total));
  if (!total) return;
  const parts: Parts = [];
  let left = total;
  for (const [method, input] of Object.entries(fields)) {
    const amount = normalizeDigits(input.trim()).replace(/[,\u066b]/g, ".");
    if (!amount) continue;
    const paid = minor(amount);
    if (!paid || !Number.isSafeInteger(left - paid)) return;
    left -= paid;
    parts.push({ method, amount });
  }
  return {
    over: left < 0,
    remaining: (Math.abs(left) / 10 ** digits).toFixed(digits),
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
