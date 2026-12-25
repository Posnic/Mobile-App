import { z } from "zod";

export const transferId = z.string().regex(/^[a-f\d]{24}$/);
const quantity = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const label = z.string().min(1).max(250).regex(/\S/);
const leg = z
  .object({
    branch: transferId,
    outlet: label,
    item: transferId,
    before: quantity,
    after: quantity,
  })
  .strict();
const plan = z
  .object({
    name: label,
    sku: label,
    unit: label,
    quantity: quantity.positive(),
    source: leg,
    destination: leg,
  })
  .strict()
  .refine(
    ({ source: a, destination: b, quantity: n }) =>
      a.branch !== b.branch &&
      a.item !== b.item &&
      a.before - a.after === n &&
      b.after - b.before === n,
  );
export const transferSnapshot = z
  .object({ version: z.literal(1), plan })
  .strict();

// Render only the exact snapshot that will be sent back for approval.
export function singleReview(raw: unknown, kind: "stock" | "transfer") {
  if (!raw || typeof raw !== "object") return;
  const data = raw as Record<string, unknown>;
  if (
    Object.keys(data).some(
      (key) =>
        ((key.endsWith("_review") || key.endsWith("_snapshot")) &&
          key !== kind + "_review" &&
          key !== kind + "_snapshot" &&
          data[key] != null) ||
        ([
          "proposal",
          "action",
          "purchase_return_token",
          "refund_request",
          "receipt_summary",
          "presentations",
          "receipt_print",
          "availability_review",
          "schedule_setup",
          "item_picker",
        ].includes(key) &&
          data[key] != null),
    )
  )
    return;
  return data;
}
export function transferReview(raw: unknown, branch?: string) {
  const data = singleReview(raw, "transfer");
  if (data?.intent !== "stock_transfer") return;
  const id = transferId.safeParse(data.transfer_review);
  const snapshot = transferSnapshot.safeParse(data.transfer_snapshot);
  if (
    !id.success ||
    !snapshot.success ||
    (branch !== undefined && snapshot.data.plan.source.branch !== branch)
  )
    return;
  return { id: id.data, snapshot: snapshot.data };
}
export function transferResult(
  raw: unknown,
  review: NonNullable<ReturnType<typeof transferReview>>,
  cancel: boolean,
) {
  const result = z
    .object({
      data: z.object({
        reference: transferId,
        cancelled: z.boolean(),
        plan: plan.optional(),
        replay: z.boolean().optional(),
      }),
    })
    .safeParse(raw);
  if (!result.success) return;
  const d = result.data.data;
  if (d.reference !== review.id || d.cancelled !== cancel) return;
  if (cancel)
    return !d.plan && d.replay === undefined ? "cancelled" : undefined;
  if (
    typeof d.replay !== "boolean" ||
    JSON.stringify(d.plan) !== JSON.stringify(review.snapshot.plan)
  )
    return;
  return d.replay ? "already" : "saved";
}

export const stockId = z.string().regex(/^[a-f0-9]{64}$/);
export const stockSnapshot = z
  .object({
    version: z.literal(1),
    branch: transferId,
    outlet: label,
    itemId: transferId,
    name: label,
    sku: label,
    unit: label,
    mode: z.enum(["count", "damage", "loss"]),
    quantity: quantity.max(999999999),
    before: quantity,
    after: quantity,
  })
  .strict()
  .refine(({ mode, before, after, quantity: n }) =>
    mode === "count" ? after === n : n > 0 && before - n === after,
  );

export function stockReview(raw: unknown, branch?: string) {
  const data = singleReview(raw, "stock");
  if (data?.intent !== "physical_stock" || typeof data.manager !== "boolean")
    return;
  const id = stockId.safeParse(data.stock_review);
  const snapshot = stockSnapshot.safeParse(data.stock_snapshot);
  if (
    !id.success ||
    !snapshot.success ||
    (branch !== undefined && snapshot.data.branch !== branch)
  )
    return;
  return { id: id.data, snapshot: snapshot.data, manager: data.manager };
}
export function stockResult(
  raw: unknown,
  review: NonNullable<ReturnType<typeof stockReview>>,
  cancel: boolean,
) {
  const result = z
    .object({
      data: z.object({
        reference: stockId,
        state: z.enum(["cancelled", "complete"]),
        stock_snapshot: stockSnapshot.optional(),
      }),
    })
    .safeParse(raw);
  if (!result.success) return;
  const d = result.data.data;
  if (d.reference !== review.id) return;
  if (cancel)
    return d.state === "cancelled" && !d.stock_snapshot
      ? "cancelled"
      : undefined;
  if (
    !review.manager &&
    d.state === "complete" &&
    JSON.stringify(d.stock_snapshot) === JSON.stringify(review.snapshot)
  )
    return "saved";
}
