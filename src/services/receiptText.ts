import { lineAmounts } from "../domain/money";
import type { Sale } from "../domain/types";
export function receiptText(
  sale: Sale,
  shop: string,
  locale: string,
  t: (key: string) => string,
) {
  if (sale.receiptWording) {
    const original = t;
    const saved = sale.receiptWording;
    locale = saved.locale;
    t = (key) =>
      typeof saved.values[key] === "string"
        ? saved.values[key]!
        : original(key);
  }
  const clean = (s: string) => s.replace(/[\u0000-\u001f\u007f]/g, " ");
  const money = (n: number) =>
    new Intl.NumberFormat(locale, {
      style: "currency",
      currency: sale.currency,
    }).format(n / 100);
  return [
    clean(shop),
    t(
      sale.training
        ? "trainingReceipt"
        : sale.sync === "synced"
          ? "receipt"
          : "offlineReceipt",
    ),
    clean(sale.receipt),
    new Date(sale.createdAt).toLocaleString(locale),
    "────────────────────",
    ...sale.cart.lines.map(
      (l) =>
        `${clean(l.name)}${l.adjustment ? " (" + money(l.adjustment.original) + " → " + money(l.price) + ")" : ""} × ${l.quantity}\n${money(lineAmounts(l).total)}`,
    ),
    "────────────────────",
    `${t("total")}: ${money(sale.total)}`,
    `${t("tax")}: ${money(sale.tax)}`,
    t(sale.payment.method),
    ...(sale.payment.method === "cash"
      ? [
          t("cashReceived") + ": " + money(sale.payment.received),
          t("change") + ": " + money(sale.payment.change),
        ]
      : []),
    ...(sale.payment.method === "split"
      ? [
          t("cash") + ": " + money(sale.payment.cashAmount),
          t("upi") + ": " + money(sale.payment.upiAmount),
        ]
      : []),
    ...(sale.payment.method === "upi" || sale.payment.method === "split"
      ? [
          sale.payment.status === "verified"
            ? "Razorpay UPI · " + sale.payment.reference
            : t("unverified"),
        ]
      : []),
    "",
  ].join("\n");
}
