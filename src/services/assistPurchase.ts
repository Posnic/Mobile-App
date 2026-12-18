import { draftEnvelope } from "./assistDraft";
import { z } from "zod";

// Match POS rounding once per line, including scientific notation and
// fractional quantities such as 1.005 kg. Never round the unit cost first.
function decimal(value: number) {
  const [base, exponent = "0"] = String(value).split("e");
  const [whole, fraction = ""] = base!.split(".");
  return {
    units: BigInt(whole! + fraction),
    scale: fraction.length - Number(exponent),
  };
}
function lineCents(qty: number, cost: number) {
  if (!Number.isFinite(qty) || !Number.isFinite(cost) || qty <= 0 || cost < 0)
    return NaN;
  const q = decimal(qty),
    p = decimal(cost);
  const scale = q.scale + p.scale - 2;
  const product = q.units * p.units;
  const ten = BigInt(10);
  if (scale <= 0) return Number(product * ten ** BigInt(-scale));
  const divisor = ten ** BigInt(scale);
  return Number((product + divisor / BigInt(2)) / divisor);
}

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
      order.items.every(
        (item, i) =>
          order.line_totals_cents[i] ===
          lineCents(item.qty_ordered, item.unit_cost),
      ) &&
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
        lineCents(row.qty_ordered, row.unit_cost),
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

const id = z.string().regex(/^[a-f0-9]{24}$/i);
export function verifyPurchase(
  reply: {
    purchase_action_id?: string;
    purchase_review?: string;
    purchase_groups?: PurchaseGroups;
    purchase_order_count?: number;
  },
  matches: (branch: string, user: string) => boolean,
  recovery = false,
) {
  const action = id.parse(reply.purchase_action_id);
  if (
    !reply.purchase_review ||
    !reply.purchase_groups ||
    reply.purchase_order_count !== reply.purchase_groups.length ||
    Object.entries(reply).some(
      ([key, value]) =>
        value != null &&
        ((key.endsWith("_review") && key !== "purchase_review") ||
          [
            "proposal",
            "receipt_summary",
            "conversion",
            "collection",
            "schedule_setup",
          ].includes(key)),
    )
  )
    throw new Error("invalidServer");
  const draft = draftEnvelope(
    reply.purchase_review,
    "purchase_order",
    action,
    matches,
    recovery,
  );
  const { orders } = z.object({ orders: purchaseGroups }).parse(draft.payload);
  if (
    JSON.stringify(orders) !==
    JSON.stringify(purchaseGroups.parse(reply.purchase_groups))
  )
    throw new Error("invalidServer");
  return action;
}
const record = z.object({ id, po_id: z.string().trim().min(1) });
export function savedPurchase(
  response: unknown,
  action: string,
  count: number,
  recovery = false,
) {
  const { data } = z
    .object({
      data: z
        .object({
          id: z.literal(id.parse(action)),
          status: z.literal("completed"),
          type: z.literal("purchase_order"),
        })
        .passthrough(),
    })
    .parse(response);
  const orders = recovery
    ? z
        .object({
          expected: z.literal(count),
          remaining: z.literal(0),
          resumable: z.literal(false),
          saved: z
            .array(record.extend({ step: z.number().int() }))
            .refine((rows) => rows.every((row, i) => row.step === i)),
        })
        .parse(data).saved
    : z
        .object({
          purchase_orders: z.array(record),
          skipped_without_supplier: z.array(z.unknown()).optional(),
        })
        .strict()
        .parse(data.output).purchase_orders;
  if (
    !savedPurchaseNumbers(count, orders) ||
    new Set(orders.map((row) => row.id)).size !== count
  )
    throw new Error("invalidServer");
  return { output: { purchase_orders: orders } };
}

export function partialPurchase(
  response: unknown,
  action: string,
  count: number,
) {
  const { data } = z
    .object({
      data: z.object({
        id: z.literal(id.parse(action)),
        status: z.enum(["partial", "pending"]),
        type: z.literal("purchase_order"),
        expected: z.literal(count),
        remaining: z.number().int().positive(),
        resumable: z.literal(true),
        saved: z
          .array(record.extend({ step: z.number().int().min(0).lt(count) }))
          .min(1),
      }),
    })
    .parse(response);
  const rows = data.saved;
  const steps = new Set(rows.map((row) => row.step));
  if (
    steps.size !== rows.length ||
    steps.size + data.remaining !== count ||
    !savedPurchaseNumbers(rows.length, rows) ||
    new Set(rows.map((row) => row.id)).size !== rows.length
  )
    throw Error("invalidServer");
  return {
    saved: rows,
    steps: Array.from({ length: count }, (_, i) => i).filter(
      (i) => !steps.has(i),
    ),
  };
}
export type PurchaseProgress = ReturnType<typeof partialPurchase> & {
  token?: string;
};

export function checkRemaining(
  original: string,
  action: string,
  progress: PurchaseProgress,
  token: string,
  matches: (branch: string, user: string) => boolean,
) {
  const first = draftEnvelope(
    original,
    "purchase_order",
    action,
    matches,
    true,
  );
  const next = draftEnvelope(
    token,
    "purchase_order",
    action,
    matches,
    false,
    progress.steps,
  );
  const payload = z
    .object({ orders: z.array(z.unknown()) })
    .passthrough()
    .parse(first.payload);
  const expected = {
    ...(first.payload as object),
    orders: progress.steps.map((i) => payload.orders[i]),
  };
  if (JSON.stringify(next.payload) !== JSON.stringify(expected))
    throw Error("invalidServer");
}
