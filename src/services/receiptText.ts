import { receiptTime } from "../domain/receiptTime";
import { receiptStatus } from "./receipt";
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
    clean(receiptStatus(sale, t)),
    clean(sale.receipt),
    receiptTime(sale, locale),
    "────────────────────",
    ...sale.cart.lines.map(
      (l) =>
        `${clean(l.name)}${l.adjustment ? " (" + money(l.adjustment.original) + " → " + money(l.price) + ")" : ""} × ${l.quantity}${l.unit ? " " + clean(l.unit) : ""}\n${money(lineAmounts(l).total)}${l.details?.receiptNote ? "\n" + clean(l.details.receiptNote) : ""}${l.savings ? "\n" + t("discount") + " −" + money(l.savings.item + l.savings.sale) : ""}`,
    ),
    "────────────────────",
    ...(sale.cart.details?.receiptNote
      ? [clean(sale.cart.details.receiptNote)]
      : []),
    `${t("total")}: ${money(sale.total)}`,
    `${t("tax")}: ${money(sale.tax)}`,
    t(sale.payment.method),
    ...(sale.payment.method === "multiple"
      ? sale.payment.rows.flatMap((r) => [
          r.label + ": " + money(r.applied),
          ...(r.change
            ? [
                t("cashReceived") + ": " + money(r.received),
                t("change") + ": " + money(r.change),
              ]
            : []),
        ])
      : []),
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
