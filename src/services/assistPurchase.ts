import { z } from "zod";

const cents = z.number().int().safe().nonnegative();
const line = z.object({
  item_name: z.string().trim().min(1),
  unit: z.string().optional(),
  qty_ordered: z.number().finite().positive(),
  unit_cost: z.number().finite().nonnegative(),
});
const group = z
  .object({
    supplier_name: z.string().trim().min(1),
    items: z.array(line).min(1).max(500),
    order_total_cents: cents,
    line_totals_cents: z.array(cents),
  })
  .refine(
    (order) =>
      order.line_totals_cents.length === order.items.length &&
      order.line_totals_cents.reduce((sum, n) => sum + n, 0) ===
        order.order_total_cents,
  );
export const purchaseGroups = z.array(group).min(1);
export type PurchaseGroups = z.infer<typeof purchaseGroups>;

// Older document endpoints omitted both amount fields. Never silently
// recalculate a malformed or partially supplied signed review.
export function documentOrders(value: unknown) {
  const orders = z
    .array(
      z.object({
        supplier_name: z.string(),
        items: z.array(line),
        line_totals_cents: z.array(cents).optional(),
        order_total_cents: cents.optional(),
      }),
    )
    .parse(value);
  return purchaseGroups.parse(
    orders.map((order) => {
      if (
        order.order_total_cents !== undefined ||
        order.line_totals_cents !== undefined
      )
        return order;
      const amounts = order.items.map((row) =>
        Math.round(row.qty_ordered * row.unit_cost * 100),
      );
      return {
        ...order,
        line_totals_cents: amounts,
        order_total_cents: amounts.reduce((sum, v) => sum + v, 0),
      };
    }),
  );
}

export function savedPurchaseNumbers(
  count: number,
  orders?: { po_id: string | number }[],
) {
  const numbers = orders?.map((order) => String(order.po_id).trim()) ?? [];
  if (
    count < 1 ||
    numbers.length !== count ||
    numbers.some((n) => !n) ||
    new Set(numbers).size !== count
  )
    return null;
  return numbers;
}
