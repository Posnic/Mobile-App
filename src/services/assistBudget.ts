import { z } from "zod";
import { purchaseGroups } from "./assistPurchase";

const id = z.string().regex(/^[a-f0-9]{24}$/);
const uint = z.number().int().nonnegative().safe();
const cents = z
  .string()
  .regex(/^\d{1,16}\.\d{2}$/)
  .transform((s) => Number(s.replace(".", "")))
  .pipe(uint);
const lotSpec = z
  .object({
    minimum: uint.positive().max(1000000),
    multiple: uint.positive().max(1000000),
  })
  .strict();
type Lot = z.infer<typeof lotSpec>;

function bounds(need: number, lot?: Lot) {
  const { minimum, multiple } = lot ?? { minimum: 1, multiple: 1 };
  const first = Math.ceil(minimum / multiple) * multiple;
  const last = Math.ceil(Math.max(need, minimum) / multiple) * multiple;
  requireMatch(Number.isSafeInteger(last));
  return { first, last, multiple };
}

export function validQuantity(n: number, need: number, lot?: Lot) {
  const { first, last, multiple } = bounds(need, lot);
  return (
    Number.isSafeInteger(n) &&
    (n === 0 || (n >= first && n <= last && n % multiple === 0))
  );
}

export function stepQuantity(
  value: string,
  need: number,
  lot: Lot,
  direction: -1 | 1,
) {
  const { first, last, multiple } = bounds(need, lot);
  const n = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(n)) return undefined;
  if (direction === 1) {
    if (n >= last) return undefined;
    return Math.max(first, (Math.floor(n / multiple) + 1) * multiple);
  }
  if (!n) return undefined;
  if (n <= first) return 0;
  return Math.min(last, (Math.ceil(n / multiple) - 1) * multiple);
}

export function quantityOptions(need: number, lot?: Lot) {
  if (!lot) return "0–" + need;
  const { first, last, multiple } = bounds(need, lot);
  const options: (number | string)[] = [0, first];
  if (last > first) options.push(first + multiple);
  if (last > first + 3 * multiple) options.push("…");
  else if (last === first + 3 * multiple) options.push(first + 2 * multiple);
  if (last > first + multiple) options.push(last);
  return options.join(" · ");
}

const budgetSpec = z.object({
  intent: z.literal("purchase_budget"),
  scope: z.object({
    branch_id: id,
    lookback_days: uint.positive(),
    coverage_days: uint.positive(),
    budget: z.object({
      limit: uint.positive(),
      currency: z.string().regex(/^[A-Z]{3}$/),
      fast: z.boolean(),
      supplier: z.string().trim().min(1).optional(),
      lot: lotSpec.optional(),
    }),
  }),
  budget_review: z.object({
    version: z.literal(1),
    snapshot: z.string().regex(/^[a-f0-9]{64}$/),
    products: z
      .array(z.object({ id, supplier: z.string() }))
      .min(1)
      .max(500),
  }),
  presentation: z.object({
    layout: z.literal("stockPlanning"),
    version: z.literal(1),
    currency: z.string(),
    currencyDigits: z.literal(2),
    columns: z.tuple([
      z.literal("Item"),
      z.literal("Need"),
      z.literal("Buy"),
      z.literal("Unit cost"),
      z.literal("Spend"),
      z.literal("Status"),
    ]),
    stats: z.tuple([
      z.tuple([z.literal("Budget"), cents]),
      z.tuple([z.literal("Estimated spend"), cents]),
      z.tuple([z.literal("Unallocated"), cents]),
      z.tuple([z.literal("Fully covered"), z.string()]),
    ]),
    rows: z
      .array(
        z.tuple([
          z.string().min(1),
          uint.positive(),
          uint,
          z.union([cents, z.literal("—")]),
          cents,
          z.string(),
        ]),
      )
      .min(1)
      .max(500),
  }),
});
function requireMatch(ok: unknown): asserts ok {
  if (!ok) throw Error("invalidServer");
}
export function purchasePlan(raw: unknown) {
  const {
    scope,
    budget_review: review,
    presentation: view,
  } = budgetSpec.parse(raw);
  const { limit, currency, supplier } = scope.budget;
  requireMatch(
    view.currency === currency &&
      review.products.length === view.rows.length &&
      new Set(review.products.map((p) => p.id)).size === view.rows.length,
  );
  let left = limit,
    complete = 0;
  const rows = view.rows.map(([name, need, buy, price, amount, status], i) => {
    const product = review.products[i]!;
    const unit = price === "—" ? 0 : price;
    requireMatch(
      (unit > 0 || (price === "—" && !buy)) &&
        Number.isSafeInteger(unit * need) &&
        validQuantity(buy, need, scope.budget.lot) &&
        unit * buy === amount &&
        amount <= left &&
        status ===
          (!unit
            ? "Check cost"
            : !buy
              ? "Deferred"
              : buy < need
                ? "Partial"
                : "Covered"),
    );
    if (supplier)
      requireMatch(
        product.supplier.trim().replace(/\s+/g, " ").toLowerCase() ===
          supplier.replace(/\s+/g, " ").toLowerCase(),
      );
    left -= amount;
    if (need <= buy) complete++;
    const enabled = !!(unit && product.supplier.trim());
    return { ...product, name, need, unit, buy: enabled ? buy : 0, enabled };
  });
  requireMatch(
    view.stats[0][1] === limit &&
      view.stats[1][1] === limit - left &&
      view.stats[2][1] === left &&
      view.stats[3][1] === complete + " / " + rows.length,
  );
  return { scope, rows, snapshot: review.snapshot };
}
export type Plan = ReturnType<typeof purchasePlan>;
export function selection(plan: Plan, values: string[]) {
  requireMatch(values.length === plan.rows.length);
  let total = 0;
  const quantities = plan.rows.map(({ enabled, unit, need }, i) => {
    const n = Number(values[i]);
    requireMatch(
      /^\d+$/.test(values[i]!) &&
        validQuantity(n, need, plan.scope.budget.lot) &&
        (enabled || !n),
    );
    total += unit * n;
    requireMatch(Number.isSafeInteger(total));
    return n;
  });
  return { total, quantities };
}
export function fit(plan: Plan, values: string[]) {
  const { quantities } = selection(plan, values);
  let left = plan.scope.budget.limit;
  const filled = plan.rows.map(({ unit }, i) => {
    const cost = unit * quantities[i]!;
    if (cost > left) return 0;
    left -= cost;
    return quantities[i]!;
  });
  return plan.rows.map(({ unit }, i) => {
    if (filled[i] || !unit) return String(filled[i]);
    const { minimum, multiple } = plan.scope.budget.lot ?? {
      minimum: 1,
      multiple: 1,
    };
    const n = Math.min(
      quantities[i]!,
      Math.floor(Math.floor(left / unit) / multiple) * multiple,
    );
    if (n < minimum) return "0";
    left -= n * unit;
    return String(n);
  });
}
export function budgetRequest(plan: Plan, branch: string, values: string[]) {
  const { budget, lookback_days, coverage_days, branch_id } = plan.scope;
  const { total, quantities } = selection(plan, values);
  requireMatch(branch === branch_id && total > 0 && total <= budget.limit);
  return {
    type: "purchase_order",
    payload: {
      source: "demand",
      lookback_days,
      coverage_days,
      budget: { ...budget, version: 1, snapshot: plan.snapshot, quantities },
    },
  };
}
export function matchDraft(plan: Plan, values: string[], payload: unknown) {
  const { quantities, total } = selection(plan, values);
  requireMatch(total > 0 && total <= plan.scope.budget.limit);
  const remaining = new Map(
    plan.rows
      .map((r, i) => [r.id, { ...r, n: quantities[i]! }] as const)
      .filter(([, r]) => r.n),
  );
  const expected = budgetRequest(plan, plan.scope.branch_id, values).payload
    .budget;
  const { budget } = z
    .object({
      source: z.literal("demand"),
      budget: z
        .object({
          limit: uint,
          currency: z.string(),
          fast: z.boolean(),
          supplier: z.string().optional(),
          lot: lotSpec.optional(),
          snapshot: z.string(),
          version: z.literal(1),
          quantities: z.array(uint),
        })
        .strict(),
    })
    .parse(payload);
  requireMatch(
    budget.limit === expected.limit &&
      budget.currency === expected.currency &&
      budget.fast === expected.fast &&
      budget.supplier === expected.supplier &&
      budget.lot?.minimum === expected.lot?.minimum &&
      budget.lot?.multiple === expected.lot?.multiple &&
      budget.snapshot === expected.snapshot &&
      JSON.stringify(budget.quantities) === JSON.stringify(quantities),
  );
  const { orders } = z
    .object({
      orders: z.array(
        z.object({
          supplier_name: z.string(),
          items: z.array(
            z.object({
              item_id: id,
              item_name: z.string(),
              barcode_id: z.string().nullish(),
              unit: z.string().nullish(),
              qty_ordered: uint.positive(),
              unit_cost: z.number(),
            }),
          ),
        }),
      ),
      skipped_without_supplier: z.array(z.unknown()).length(0),
    })
    .parse(payload);
  const groups = purchaseGroups.parse((payload as { orders: unknown }).orders);
  let left = total;
  orders.forEach((order, i) => {
    for (const item of order.items) {
      const r = remaining.get(item.item_id);
      const name =
        item.item_name +
        (item.barcode_id && item.barcode_id !== item.item_name
          ? " · " + item.barcode_id
          : "") +
        (item.unit ? " (" + item.unit + ")" : "");
      requireMatch(
        r &&
          r.supplier === order.supplier_name &&
          r.name === name &&
          r.n === item.qty_ordered &&
          r.unit / 100 === item.unit_cost,
      );
      remaining.delete(item.item_id);
    }
    left -= groups[i]!.order_total_cents;
  });
  requireMatch(!remaining.size && !left);
  return groups;
}
