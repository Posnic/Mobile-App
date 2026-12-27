import type { Line } from "./types";

/** Money crosses domain boundaries as safe integer minor units, never floats. */
// Tender suggestions are amounts in minor units, including combinations of notes.
export function cashShortcuts(total: number, currency: string): number[] {
  const amounts =
    currency === "USD"
      ? [100, 500, 1000, 2000, 5000, 10000]
      : currency === "INR"
        ? [500, 1000, 2000, 5000, 10000, 20000, 50000, 100000]
        : [10000, 20000, 50000, 100000];
  return [total, ...amounts.filter((amount) => amount > total).slice(0, 3)];
}

export function parseMoney(raw: string): number {
  // Decimal keyboards can emit a comma or Arabic decimal mark. Grouped and
  // mixed-separator values still fail the strict minor-unit parser below.
  const text = normalizeDigits(raw.trim()).replace(/[,\u066b]/g, ".");
  if (!/^\d{1,9}(\.\d{0,2})?$/.test(text)) throw new Error("invalidAmount");
  const [whole = "0", decimal = ""] = text.split(".");
  const n = Number(whole) * 100 + Number(decimal.padEnd(2, "0"));
  if (!Number.isSafeInteger(n)) throw new Error("invalidAmount");
  return n;
}
export function normalizeDigits(value: string): string {
  const starts = [
    0x660, 0x6f0, 0x966, 0x9e6, 0xa66, 0xae6, 0xb66, 0xbe6, 0xc66, 0xce6, 0xd66,
    0xe50, 0xed0, 0xff10,
  ];
  return [...value]
    .map((c) => {
      const point = c.codePointAt(0)!;
      const start = starts.find((s) => point >= s && point < s + 10);
      return start === undefined ? c : String(point - start);
    })
    .join("");
}
export function quickCode(raw: string): string {
  const code = normalizeDigits(raw.trim());
  if (code && !/^\d{1,6}$/.test(code)) throw new Error("invalidCode");
  return code;
}
export function parseQuantity(raw: string, scale = 1): number {
  const text = normalizeDigits(raw.trim()).replace(/[,\u066b]/g, ".");
  if (!(scale === 1000 ? /^\d{1,3}(\.\d{0,3})?$/ : /^\d{1,3}$/).test(text))
    throw Error("invalidQuantity");
  const quantity = Number(text);
  if (quantity <= 0 || quantity > 999) throw Error("invalidQuantity");
  return quantity;
}
export function lineAmounts(line: Line): { total: number; tax: number } {
  const scale = line.quantityScale === 1000 ? 1000 : 1;
  const units = Math.round(line.quantity * scale);
  if (
    !Number.isSafeInteger(line.price) ||
    line.price < 0 ||
    !Number.isSafeInteger(units) ||
    units <= 0 ||
    units / scale !== line.quantity ||
    line.quantity > 999 ||
    !Number.isInteger(line.taxBps) ||
    line.taxBps < 0 ||
    line.taxBps > 10000
  )
    throw Error("invalidAmount");
  const savings = (line.savings?.item ?? 0) + (line.savings?.sale ?? 0);
  if (!Number.isSafeInteger(savings) || savings < 0)
    throw Error("invalidAmount");
  let raw =
    BigInt(line.price) * BigInt(units) - BigInt(savings) * BigInt(scale);
  // A weighed line can round up by half a minor unit. An exact full
  // discount on its rounded price leaves zero tax and zero amount.
  if (raw * 2n < -BigInt(scale)) throw Error("invalidAmount");
  if (raw < 0n) raw = 0n;
  const round = (n: bigint, d: bigint) => Number((n * 2n + d) / (d * 2n));
  const base = round(raw, BigInt(scale));
  const tax = round(
    raw * BigInt(line.taxBps),
    BigInt(scale) * BigInt(line.taxInclusive ? 10000 + line.taxBps : 10000),
  );
  const total = base + (line.taxInclusive ? 0 : tax);
  if (!Number.isSafeInteger(total)) throw Error("invalidAmount");
  return { total, tax };
}
export function totals(lines: Line[]): { total: number; tax: number } {
  let total = 0,
    tax = 0;
  for (const line of lines) {
    const amount = lineAmounts(line);
    total += amount.total;
    tax += amount.tax;
  }
  if (!Number.isSafeInteger(total)) throw new Error("invalidAmount");
  return { total, tax };
}
// Only exclusive tax is added at checkout. Inclusive tax is already in the shelf price.
export function saleBreakdown(lines: Line[]) {
  let items = 0,
    item = 0,
    sale = 0,
    addedTax = 0;
  for (const line of lines) {
    const { total, tax } = lineAmounts(line);
    const extra = line.taxInclusive ? 0 : tax;
    const lineItem = line.savings?.item ?? 0;
    const lineSale = line.savings?.sale ?? 0;
    items += total - extra + lineItem + lineSale;
    item += lineItem;
    sale += lineSale;
    addedTax += extra;
  }
  return { items, item, sale, addedTax };
}
const formatters = new Map<string, Intl.NumberFormat>();
export function formatMoney(
  minor: number,
  currency = "INR",
  locale = "en",
): string {
  const key = JSON.stringify([currency, locale, !!(minor % 100)]);
  let formatter = formatters.get(key);
  if (!formatter) {
    formatter = new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
      minimumFractionDigits: minor % 100 ? 2 : 0,
      maximumFractionDigits: 2,
    });
    if (formatters.size >= 32) formatters.clear();
    formatters.set(key, formatter);
  }
  return formatter.format(minor / 100);
}

// Some iOS Hermes builds support format but omit NumberFormat.formatToParts.
export function currencyPlacement(currency: string, locale: string) {
  const sample = formatMoney(0, currency, locale).replace(/[؜‎‏]/g, "").trim();
  const zero = new Intl.NumberFormat(locale).format(0);
  const offset = sample.indexOf(zero);
  return {
    currencyMark:
      offset < 0 ? currency : sample.replace(zero, "").trim() || currency,
    prefixCurrency: offset !== 0,
  };
}
