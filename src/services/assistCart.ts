import { normalizeDigits } from "../domain/money";

export type CartRow = { id: string; name: string; qty: string; price?: number };
export function quantityValue(text: string) {
  const value = normalizeDigits(text.trim()).replace(/[,٫]/g, ".");
  if (!/^\d{1,3}(?:\.\d{1,3})?$/.test(value)) return;
  const qty = Number(value);
  if (qty > 0 && qty <= 999) return qty;
}

export function prepareCart(rows: CartRow[], discount: string) {
  const percent = normalizeDigits(discount.trim()).replace(/[,٫]/g, ".");
  if (!/^\d{1,3}(?:\.\d{1,2})?$/.test(percent) || Number(percent) > 100) return;
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const row of rows) {
    const qty = quantityValue(row.qty);
    if (!qty || !/^[a-f0-9]{24}$/.test(row.id) || seen.has(row.id)) return;
    seen.add(row.id);
    lines.push(qty + " x " + row.id);
  }
  if (lines.length)
    return { lines_text: lines.join("\n"), discount_percent: Number(percent) };
}
