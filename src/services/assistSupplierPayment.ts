import { z } from "zod";
import type { ReportView } from "./assistReport";

export type SupplierInvoice = {
  id: string;
  signature: string;
  invoice: string;
  supplier: string;
  currency: string;
  previous: string;
  credit: string;
  due: string;
  digits: number;
  initial: string;
  initialReference: string;
};
const tag = /^[a-f0-9]{24}$/i;
const signed = /^[a-f0-9]{64}$/i;
function minor(value: unknown, digits: number) {
  if (typeof value !== "string" || !/^\d{1,16}(?:\.\d{1,4})?$/.test(value))
    return NaN;
  const [whole, fraction = ""] = value.split(".");
  const n = Number(whole + fraction.padEnd(digits, "0"));
  return fraction.length <= digits && Number.isSafeInteger(n) ? n : NaN;
}
export function supplierInvoice(
  v: ReportView,
  index: number,
  signature?: string,
  selectedId?: string,
): SupplierInvoice | undefined {
  const id = v.orderIds?.[index],
    row = v.rows[index];
  if (
    !id ||
    !tag.test(id) ||
    !signature ||
    !signed.test(signature) ||
    !row ||
    !v.paymentRows?.[index] ||
    v.paymentRows.length !== v.rows.length ||
    v.orderIds?.length !== v.rows.length ||
    new Set(v.orderIds).size !== v.rows.length ||
    v.columns.join("|") !==
      "Purchase|Supplier|Currency|Invoice|Paid|Credit used|Due|Due date"
  )
    return;
  const [invoice, supplier, currency, total, previous, credit, due] = row;
  if (
    typeof invoice !== "string" ||
    !invoice.trim() ||
    typeof supplier !== "string" ||
    !supplier.trim() ||
    typeof currency !== "string" ||
    !currency.trim() ||
    typeof previous !== "string" ||
    typeof credit !== "string" ||
    typeof due !== "string"
  )
    return;
  const digits = previous.split(".")[1]?.length ?? 0;
  if (
    digits > 4 ||
    !(minor(due, digits) > 0) ||
    minor(total, digits) !==
      minor(previous, digits) + minor(credit, digits) + minor(due, digits)
  )
    return;
  const targeted = v.openPayment && v.rows.length === 1 && selectedId === id;
  return {
    id,
    signature,
    invoice,
    supplier,
    currency,
    previous,
    credit,
    due,
    digits,
    initial: targeted ? (v.amount ?? "") : "",
    initialReference: targeted ? (v.reference ?? "") : "",
  };
}
export function paymentInput(
  invoice: SupplierInvoice,
  amount: string,
  reference: string,
) {
  const value = amount.trim().replace(",", ".");
  const change = minor(value, invoice.digits);
  const ref = reference.trim();
  if (
    !ref ||
    ref.length > 120 ||
    /[\x00-\x1f]/.test(ref) ||
    /^\d{14}/.test(value) ||
    !(change > 0) ||
    change > minor(invoice.due, invoice.digits)
  )
    return;
  return {
    id: invoice.id,
    signature: invoice.signature,
    amount: value,
    reference: ref,
  };
}
const review = z.object({
  invoice: z.string(),
  supplier: z.string(),
  currency: z.string(),
  reference: z.string(),
  amount: z.string(),
  previous: z.string(),
  paid: z.string(),
  due: z.string(),
  token: z.string().min(1),
});
export type SupplierReview = z.infer<typeof review> & { credit?: string };
export type SupplierOutcome = {
  verified: boolean;
  summary: Omit<SupplierReview, "token">;
};
export function supplierPreview(
  invoice: SupplierInvoice,
  amount: string,
  reference: string,
  response: unknown,
): SupplierReview {
  const r = z
    .object({ type: z.literal("success"), data: review })
    .parse(response).data;
  const input = paymentInput(invoice, amount, reference),
    digits = invoice.digits;
  const change = minor(input?.amount, digits);
  if (
    !input ||
    r.reference !== input.reference ||
    r.currency !== invoice.currency ||
    r.invoice !== invoice.invoice ||
    r.supplier !== invoice.supplier ||
    r.previous !== invoice.previous ||
    minor(r.amount, digits) !== change ||
    minor(r.paid, digits) !== minor(invoice.previous, digits) + change ||
    minor(r.due, digits) !== minor(invoice.due, digits) - change
  )
    throw Error("supplierReviewMismatch");
  return Number(invoice.credit) > 0 ? { ...r, credit: invoice.credit } : r;
}
export function verifiedSupplierPayment(
  r: SupplierReview,
  result: unknown,
  recovered = false,
) {
  return z
    .object({
      type: z.literal("success"),
      data: z.object({
        paid: z.literal(Number(r.paid)),
        due: z.literal(Number(r.due)),
        verified: recovered ? z.literal(true) : z.literal(true).optional(),
      }),
    })
    .safeParse(result).success;
}
