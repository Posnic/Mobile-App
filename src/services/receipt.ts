import { receiptTime } from "../domain/receiptTime";
import type { Sale } from "../domain/types";
import { formatMoney, lineAmounts } from "../domain/money";
export const escapeHtml = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
export function receiptStatus(sale: Sale, t: (key: string) => string) {
  if (sale.training) return t("trainingReceipt");
  if (sale.sync === "review") return t("receipt") + " · " + t("review");
  return t(sale.sync === "synced" ? "receipt" : "offlineReceipt");
}
export function receiptHtml(
  sale: Sale,
  shopName: string,
  t: (key: string) => string,
  locale = "en",
): string {
  if (sale.receiptWording) {
    const original = t;
    const saved = sale.receiptWording;
    locale = saved.locale;
    t = (key) =>
      typeof saved.values[key] === "string"
        ? saved.values[key]!
        : original(key);
  }
  const esc = escapeHtml,
    money = (n: number) => esc(formatMoney(n, sale.currency, locale));
  return `<!doctype html><html lang="${esc(locale)}" dir="${locale === "ar" ? "rtl" : "ltr"}"><head><meta charset="utf-8"><style>@page{margin:4mm}body{font:14px sans-serif;max-width:72mm;margin:auto;overflow-wrap:anywhere;color:#111}h1{font-size:20px}table{width:100%;border-collapse:collapse}td{vertical-align:top;padding:6px 0;border-bottom:1px solid #ddd}td:last-child{text-align:end;padding-inline-start:4px;white-space:nowrap}small{display:block;margin:10px 0}.total{font-size:20px}</style></head><body><h1>${esc(shopName)}</h1><small>${esc(receiptStatus(sale, t))}</small><p>${esc(sale.receipt)}<br>${esc(receiptTime(sale, locale))}</p><table>${sale.cart.lines.map((l) => `<tr><td>${esc(l.name)}${l.adjustment ? " (" + money(l.adjustment.original) + " → " + money(l.price) + ")" : ""} × ${l.quantity}${l.unit ? " " + esc(l.unit) : ""}${l.details?.receiptNote ? "<br>" + esc(l.details.receiptNote) : ""}${l.savings ? "<br>" + esc(t("discount")) + " −" + money(l.savings.item + l.savings.sale) : ""}</td><td>${money(lineAmounts(l).total)}</td></tr>`).join("")}</table>${sale.cart.details?.receiptNote ? "<p>" + esc(sale.cart.details.receiptNote) + "</p>" : ""}<p class="total">${esc(t("total"))}: ${money(sale.total)}</p><p>${esc(t("tax"))}: ${money(sale.tax)}</p><p>${esc(t(sale.payment.method))}</p>${sale.payment.method === "multiple" ? sale.payment.rows.map((r) => `<p>${esc(r.label)}: ${money(r.applied)}${r.change ? `<br>${esc(t("cashReceived"))}: ${money(r.received)}<br>${esc(t("change"))}: ${money(r.change)}` : ""}</p>`).join("") : ""}${sale.payment.method === "cash" ? `<p>${esc(t("cashReceived"))}: ${money(sale.payment.received)}<br>${esc(t("change"))}: ${money(sale.payment.change)}</p>` : ""}${sale.payment.method === "split" ? `<p>${esc(t("cash"))}: ${money(sale.payment.cashAmount)}<br>${esc(t("upi"))}: ${money(sale.payment.upiAmount)}</p>` : ""}${sale.payment.method === "upi" || sale.payment.method === "split" ? `<small>${esc(sale.payment.status === "verified" ? "Razorpay UPI · " + sale.payment.reference : t("unverified"))}</small>` : ""}</body></html>`;
}
