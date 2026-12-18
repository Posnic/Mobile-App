import { z } from "zod";

const quantity = z.number().int().safe().nonnegative();
const sku = z.string().refine((value) => value.trim().length > 0);
const rows = z
  .tuple([
    z.tuple([sku, z.literal("Retire"), quantity, z.literal(0)]),
    z.tuple([sku, z.literal("Keep"), quantity, quantity]),
  ])
  .refine(
    ([source, kept]) =>
      source[0].trim().toLowerCase() !== kept[0].trim().toLowerCase() &&
      source[2] + kept[2] === kept[3],
  );

const id = z.string().regex(/^[a-f\d]{24}$/i);
const review = z.object({
  intent: z.literal("catalog_review"),
  catalog_kind: z.literal("merge_items"),
  proposal: id,
  catalog_branch: id,
  presentation: z.object({
    columns: z.tuple([
      z.literal("SKU"),
      z.literal("Action"),
      z.literal("Before"),
      z.literal("After"),
    ]),
    rows,
  }),
  invoice_payment_review: z.undefined().optional(),
  presentations: z.undefined().optional(),
  batch_size: z.undefined().optional(),
  review_details: z.undefined().optional(),
  cash_review: z.undefined().optional(),
  sale_review: z.undefined().optional(),
  setting_review: z.undefined().optional(),
  kitchen_review: z.undefined().optional(),
  purchase_review: z.undefined().optional(),
});

export function mergeApproval(reply: unknown) {
  const parsed = review.safeParse(reply);
  if (!parsed.success) return null;
  const { proposal, catalog_branch, presentation } = parsed.data;
  return { review_id: proposal, catalog_branch, merge_rows: presentation.rows };
}

const balance = z.object({ sku, before: quantity, after: quantity });
const confirmation = z.object({
  intent: z.literal("catalog_saved"),
  catalog_kind: z.literal("merge_items"),
  confirmed_review: id,
  catalog_branch: id,
  answer: z.string().trim().min(1),
  outcome: z.object({
    saved: z.literal(2),
    skipped: z.array(z.unknown()).length(0),
    verified: z.tuple([balance, balance]),
  }),
});

export function verifiedMerge(reply: unknown, result: unknown) {
  const expected = mergeApproval(reply);
  const parsed = confirmation.safeParse(result);
  if (!expected || !parsed.success) return false;
  const saved = parsed.data;
  return (
    saved.confirmed_review === expected.review_id &&
    saved.catalog_branch === expected.catalog_branch &&
    expected.merge_rows.every(([code, , before, after], i) => {
      const actual = saved.outcome.verified[i];
      return (
        actual?.sku === code &&
        actual.before === before &&
        actual.after === after
      );
    })
  );
}
