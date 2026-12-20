import { z } from "zod";
import { draftEnvelope } from "./assistDraft";
import { purchaseGroups, savedPurchase } from "./assistPurchase";

const id = z.string().regex(/^[a-f0-9]{24}$/);
const kind = z.literal("purchase_order");
export const purchasePage = z
  .object({
    version: z.literal(1),
    branch_id: id,
    filter: kind,
    unfinished: z.boolean(),
    next: id.nullable(),
    entries: z
      .array(
        z.object({
          type: kind,
          id,
          created_at: z.string().datetime(),
          status: z.enum([
            "completed",
            "needs_review",
            "pending",
            "expired",
            "cancelled",
            "executing",
          ]),
        }),
      )
      .max(5),
  })
  .refine(
    (page) =>
      new Set(page.entries.map((row) => row.id)).size === page.entries.length &&
      (!page.next || page.entries.at(-1)?.id === page.next),
  );
export type PurchasePage = z.infer<typeof purchasePage>;
const saved = z.array(
  z.object({
    id,
    po_id: z.string().trim().min(1),
    step: z.number().int().nonnegative(),
  }),
);
export function readProgress(response: unknown, action: string) {
  const { data } = z
    .object({
      data: z.object({
        id: z.literal(id.parse(action)),
        type: kind,
        expected: z.number().int().min(1).max(500),
        remaining: z.number().int().nonnegative(),
        status: z.enum([
          "completed",
          "partial",
          "cancelled",
          "pending",
          "executing",
          "needs_review",
        ]),
        saved,
        resumable: z.boolean(),
        reopenable: z.boolean().optional(),
        review_blocked: z.enum(["expired", "read_only"]).optional(),
      }),
    })
    .parse(response);
  const rows = data.saved;
  const steps = new Set(rows.map((r) => r.step));
  if (
    rows.length + data.remaining !== data.expected ||
    steps.size !== rows.length ||
    rows.some((r) => r.step >= data.expected) ||
    new Set(rows.map((r) => r.id)).size !== rows.length ||
    new Set(rows.map((r) => r.po_id)).size !== rows.length
  )
    throw Error("invalidServer");
  if (
    data.status === "cancelled" &&
    (rows.length || data.resumable || data.reopenable)
  )
    throw Error("invalidServer");
  if (
    data.review_blocked &&
    (data.reopenable ||
      data.resumable ||
      !data.remaining ||
      !["pending", "partial", "needs_review"].includes(data.status) ||
      (data.review_blocked === "expired" &&
        (data.status !== "pending" || rows.length > 0)))
  )
    throw Error("invalidServer");
  if (data.status === "completed")
    savedPurchase(response, action, data.expected, true);
  const reopen =
    data.reopenable === true &&
    !data.resumable &&
    data.status === "pending" &&
    !rows.length;
  const resume =
    data.resumable &&
    !data.reopenable &&
    ["needs_review", "pending", "partial"].includes(data.status);
  return {
    ...data,
    reopen,
    reviewable: (resume || reopen) && data.remaining > 0,
    steps: Array.from({ length: data.expected }, (_, i) => i).filter(
      (i) => !steps.has(i),
    ),
  };
}
export type SavedProgress = ReturnType<typeof readProgress>;
export function readReview(
  response: unknown,
  state: SavedProgress,
  matches: (branch: string, user: string) => boolean,
) {
  const { data } = z
    .object({
      data: z.object({
        type: kind,
        id: z.literal(state.id),
        token: z.string(),
        payload: z.unknown(),
        recovery: z.object({ saved, remaining: z.literal(state.remaining) }),
      }),
    })
    .parse(response);
  if (
    !state.reviewable ||
    JSON.stringify(data.recovery.saved) !== JSON.stringify(state.saved)
  )
    throw Error("invalidServer");
  const signed = draftEnvelope(
    data.token,
    "purchase_order",
    state.id,
    matches,
    false,
    state.reopen ? undefined : state.steps,
  );
  if (JSON.stringify(signed.payload) !== JSON.stringify(data.payload))
    throw Error("invalidServer");
  const { orders } = z
    .object({ orders: purchaseGroups.length(state.remaining) })
    .parse(signed.payload);
  return { orders, token: data.token };
}
export type FreshReview = ReturnType<typeof readReview>;
export function recheckReview(
  state: SavedProgress,
  review: FreshReview,
  matches: (branch: string, user: string) => boolean,
) {
  const signed = draftEnvelope(
    review.token,
    "purchase_order",
    state.id,
    matches,
    false,
    state.reopen ? undefined : state.steps,
  );
  const { orders } = z
    .object({ orders: purchaseGroups.length(state.remaining) })
    .parse(signed.payload);
  if (
    !state.reviewable ||
    JSON.stringify(orders) !== JSON.stringify(review.orders)
  )
    throw Error("invalidServer");
}
