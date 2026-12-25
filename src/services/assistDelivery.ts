import { z } from "zod";
const id = z.string().regex(/^[a-f\d]{24}$/i);
const choice = z.object({
  id,
  signature: z.string().regex(/^[a-f\d]{64}$/),
  supplier: z.string().min(1),
  reference: z.string().min(1),
});
export const deliveryChoices = z
  .array(choice)
  .max(25)
  .refine((list) => new Set(list.map((x) => x.id)).size === list.length);
export type DeliveryChoice = z.infer<typeof choice>;
const line = z.object({
  item_id: id,
  name: z.string().min(1),
  sku: z.string(),
  remaining: z
    .number()
    .finite()
    .positive()
    .refine((qty) => {
      const units = Math.round(qty * 1000);
      return Number.isSafeInteger(units) && units / 1000 === qty;
    }),
});
export type DeliveryLine = z.infer<typeof line>;
const purchase = z.object({ reference: z.string(), supplier: z.string() });
const pending = purchase.extend({ pending: z.array(line).min(1).max(100) });
const preview = purchase.extend({
  items: z
    .array(line.extend({ qty: z.number().finite().positive() }))
    .min(1)
    .max(100),
  token: z.string().min(1),
});
export type DeliveryPreview = z.infer<typeof preview>;
function samePurchase(a: DeliveryChoice, b: z.infer<typeof purchase>) {
  return (
    a.reference === b.reference &&
    a.supplier === (b.supplier || "Unknown supplier")
  );
}
export function pendingDelivery(selected: DeliveryChoice, response: unknown) {
  const { data } = z.object({ data: pending }).parse(response);
  if (
    !samePurchase(selected, data) ||
    new Set(data.pending.map((x) => x.item_id)).size !== data.pending.length
  )
    throw Error("deliveryChanged");
  return data.pending;
}
export function deliveryLines(
  lines: DeliveryLine[],
  values: Record<string, string>,
) {
  const chosen = [];
  for (const row of lines) {
    const qty = values[row.item_id]?.trim().replace(",", ".");
    if (!qty) continue;
    if (
      !/^\d{1,9}(?:\.\d{1,3})?$/.test(qty) ||
      Number(qty) <= 0 ||
      Number(qty) > row.remaining
    )
      return null;
    chosen.push({ ...row, qty });
  }
  return chosen.length ? chosen : null;
}
export function reviewedDelivery(
  selected: DeliveryChoice,
  lines: (DeliveryLine & { qty: string })[],
  response: unknown,
) {
  const { data } = z.object({ data: preview }).parse(response);
  if (
    !samePurchase(selected, data) ||
    data.items.length !== lines.length ||
    data.items.some((x, i) => {
      const l = lines[i];
      return (
        !l ||
        l.item_id !== x.item_id ||
        x.qty !== Number(l.qty) ||
        x.remaining !== l.remaining ||
        x.name !== l.name ||
        x.sku !== l.sku
      );
    })
  )
    throw Error("deliveryChanged");
  return data;
}
export function deliveryResult(
  pending: DeliveryLine[],
  review: DeliveryPreview,
  response: unknown,
) {
  const complete =
    review.items.length === pending.length &&
    review.items.every((x) => x.remaining === x.qty);
  const expected = complete ? "Received" : "Partial";
  return z
    .object({
      type: z.literal("success"),
      data: z.object({
        receiving_status: z.literal(expected),
        verified: z.literal(true),
      }),
    })
    .parse(response).data.receiving_status;
}
