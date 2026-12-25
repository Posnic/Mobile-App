import { normalizeDigits } from "../domain/money";

export function checkoutMoney(digits: number) {
  function format(minor: number) {
    const text = String(minor).padStart(digits + 1, "0");
    return digits ? text.slice(0, -digits) + "." + text.slice(-digits) : text;
  }
  function parse(value: string) {
    if (!Number.isInteger(digits) || digits < 0 || digits > 4) return;
    const text = normalizeDigits(value.trim()).replace(/[,\u066b]/g, ".");
    const [whole, fraction = ""] = text.split(".");
    if (!/^\d+(?:\.\d+)?$/.test(text) || fraction.length > digits) return;
    const minor = Number(whole + fraction.padEnd(digits, "0"));
    if (Number.isSafeInteger(minor)) return minor;
  }
  return { parse, format };
}
