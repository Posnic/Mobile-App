import { z } from "zod";

const id = z.string().regex(/^[a-f\d]{24}$/i);
const label = z.string().refine((value) => !!value.trim());
const review = z.object({
  intent: z.literal("catalog_review"),
  catalog_kind: z.literal("bundle"),
  proposal: id,
  catalog_branch: id,
  presentation: z.object({
    version: z.literal(1),
    title: label,
    columns: z.tuple([z.literal("Product"), z.literal("Quantity per bundle")]),
    rows: z.array(z.tuple([label, z.number().finite().positive()])).min(2),
    note: label,
  }),
  presentations: z.undefined().optional(),
  batch_size: z.undefined().optional(),
  review_details: z.undefined().optional(),
  availability_review: z.undefined().optional(),
  invoice_payment_review: z.undefined().optional(),
  cash_review: z.undefined().optional(),
  sale_review: z.undefined().optional(),
  setting_review: z.undefined().optional(),
  kitchen_review: z.undefined().optional(),
  purchase_review: z.undefined().optional(),
});

export function bundleApproval(reply: unknown) {
  const parsed = review.safeParse(reply);
  if (!parsed.success) return null;
  const { proposal, catalog_branch, presentation } = parsed.data;
  return { review_id: proposal, catalog_branch, bundle_review: presentation };
}

const result = z.object({
  intent: z.literal("catalog_saved"),
  catalog_kind: z.literal("bundle"),
  confirmed_review: id,
  catalog_branch: id,
  answer: label,
});

export function verifiedBundle(reply: unknown, response: unknown) {
  const expected = bundleApproval(reply);
  const saved = result.safeParse(response);
  return (
    !!expected &&
    saved.success &&
    saved.data.confirmed_review === expected.review_id &&
    saved.data.catalog_branch === expected.catalog_branch
  );
}
