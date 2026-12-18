import { z } from "zod";

const id = z.string().regex(/^[a-f0-9]{24}$/i);
const text = z.string().refine((s) => !!s.trim());
const money = z.number().finite().nonnegative();
const payload = z
  .object({
    customer_name: text,
    total: money,
    tax_total: money,
    lines: z
      .array(
        z
          .object({
            item_id: id,
            item_name: text,
            qty: z.number().finite().positive(),
            unit_price: money,
            tax_value: money.max(100),
            tax_type: z.string(),
          })
          .passthrough(),
      )
      .min(1)
      .max(30),
  })
  .passthrough();
export const quotationReview = z.object({
  id,
  type: z.literal("sale_draft"),
  expires_at: z.string(),
  payload,
});
type Review = z.infer<typeof quotationReview>;
function invalid(): never {
  throw new Error("invalidServer");
}

// The server authenticates the signature. Compare the preview with the exact
// content being submitted, including optional fields, on both native and web.
function envelope(token: string) {
  if (!/^[\w-]+\.[\w-]{43}$/.test(token) || token.length > 16384) invalid();
  const alphabet =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  let bits = 0,
    value = 0,
    encoded = "";
  for (const char of token.split(".")[0]!) {
    value = (value << 6) | alphabet.indexOf(char);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      encoded += "%" + ((value >>> bits) & 255).toString(16).padStart(2, "0");
    }
  }
  return z
    .object({
      branch_id: text,
      user_id: text,
      type: z.literal("sale_draft"),
      payload,
      expires: z.number().int(),
    })
    .parse(JSON.parse(decodeURIComponent(encoded)));
}

export function quotationLines(quote: Review["payload"]) {
  let total = 0,
    tax = 0;
  const rows = quote.lines.map((item) => {
    const gross = Math.round(item.qty * item.unit_price * 100) / 100;
    const exclusive = /^ex/i.test(item.tax_type);
    const cents = Math.round(
      (exclusive
        ? (gross * item.tax_value) / 100
        : gross - gross / (1 + item.tax_value / 100)) * 100,
    );
    const amount = Math.round(gross * 100) + (exclusive ? cents : 0);
    tax += cents;
    total += amount;
    return { item, tax: cents / 100, amount: amount / 100 };
  });
  if (
    !Number.isSafeInteger(total) ||
    !Number.isSafeInteger(tax) ||
    total / 100 !== quote.total ||
    tax / 100 !== quote.tax_total
  )
    invalid();
  return rows;
}

export function verifyQuotation(
  reply: {
    sale_review?: string;
    quotation_review?: Review;
    quotation_draft_id?: string;
    intent?: string;
  },
  matches: (branch: string, user: string) => boolean,
  recovery = false,
) {
  const review = reply.quotation_review;
  if (
    !review ||
    !reply.sale_review ||
    reply.intent !== "sale_draft_action" ||
    review.id !== reply.quotation_draft_id
  )
    invalid();
  if (
    Object.entries(reply).some(
      ([k, v]) =>
        v != null &&
        ((k.endsWith("_review") &&
          k !== "sale_review" &&
          k !== "quotation_review") ||
          [
            "proposal",
            "receipt_summary",
            "presentations",
            "conversion",
            "collection",
            "schedule_setup",
          ].includes(k)),
    )
  )
    invalid();
  const draft = envelope(reply.sale_review);
  if (
    !matches(draft.branch_id, draft.user_id) ||
    Date.parse(review.expires_at) !== draft.expires ||
    (!recovery && draft.expires <= Date.now()) ||
    JSON.stringify(review.payload) !== JSON.stringify(draft.payload)
  )
    invalid();
  quotationLines(review.payload);
  return review;
}

const record = z.object({ id, quote_id: text });
const completed = z.object({
  id,
  type: z.literal("sale_draft"),
  status: z.literal("completed"),
});
export function savedQuotation(
  response: unknown,
  expected: string,
  recovery = false,
) {
  const raw = z.object({ data: completed.passthrough() }).parse(response).data;
  if (raw.id !== expected) invalid();
  const quotation = recovery
    ? z
        .object({
          expected: z.literal(1),
          remaining: z.literal(0),
          resumable: z.literal(false),
          saved: z.tuple([record.extend({ step: z.literal(0) })]),
        })
        .parse(raw).saved[0]
    : z.object({ quotation: record }).strict().parse(raw.output).quotation;
  return { output: { quotation } };
}
