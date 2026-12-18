import { z } from "zod";
import { draftEnvelope } from "./assistDraft";
import type { AssistTurn } from "./mobileAssist";

const id = z.string().regex(/^[a-f0-9]{24}$/i);
const minor = z.number().int().nonnegative().safe();
const text = z.string().trim().min(1);
const preview = z.object({
  answer: text,
  presentation: z
    .object({
      version: z.literal(1),
      title: text,
      columns: z.tuple([
        z.literal("Item"),
        z.literal("Return quantity"),
        z.literal("Return amount"),
      ]),
      rows: z.array(z.tuple([text, z.number().positive(), text])).min(1),
      stats: z.array(z.tuple([text, text])),
    })
    .strict(),
});
const payload = z.object({
  id,
  lines: z
    .array(
      z.object({
        item_id: text,
        return_quantity: z.number().finite().positive(),
        item_quantity: z.number().finite().nonnegative(),
      }),
    )
    .min(1),
  expected: z.object({
    digits: z.number().int().min(0).max(4),
    unit: z.string().optional(),
    credits: z.array(minor),
    split: z.object({ applied: minor, excess: minor }).nullable(),
  }),
  review: preview,
});

function reject(): never {
  throw new Error("invalidServer");
}

export function verifySupplierReturn(
  reply: AssistTurn,
  matches: (branch: string, user: string) => boolean,
  recovery = false,
) {
  if (
    reply.intent !== "purchase_return_review" ||
    !reply.purchase_return_token ||
    reply.quotation_draft_id ||
    reply.sale_review ||
    reply.quotation_review ||
    reply.cash_review ||
    reply.purchase_review ||
    reply.proposal ||
    reply.kitchen_review ||
    reply.setting_review ||
    reply.invoice_review ||
    reply.invoice_payment_review ||
    reply.presentations ||
    reply.receipt_summary
  )
    reject();
  const action = id.parse(reply.purchase_action_id);
  const draft = draftEnvelope(
    reply.purchase_return_token,
    "purchase_return",
    action,
    matches,
    recovery,
  );
  const {
    id: purchase,
    lines,
    expected,
    review,
  } = payload.parse(draft.payload);
  const { digits, unit, credits, split } = expected;
  const { rows, stats, title } = review.presentation;
  if (
    reply.link !== "#/receivings/" + purchase + "/return" ||
    JSON.stringify(preview.parse(reply)) !== JSON.stringify(review) ||
    (unit && !title.endsWith(" \u00b7 " + unit)) ||
    rows.length !== lines.length ||
    credits.length !== lines.length ||
    new Set(lines.map((line) => line.item_id)).size !== lines.length
  )
    reject();
  const format = (amount: number) => (amount / 10 ** digits).toFixed(digits);
  const total = minor.parse(credits.reduce((sum, value) => sum + value, 0));
  for (const [index, line] of lines.entries()) {
    const row = rows[index]!;
    if (row[1] !== line.return_quantity || row[2] !== format(credits[index]!))
      reject();
  }
  const summary = [["Total return credit", format(total)]];
  if (split) {
    if (split.applied + split.excess !== total) reject();
    const due = stats[3]?.[1];
    if (
      !due ||
      !Number.isFinite(Number(due)) ||
      Number(due) < 0 ||
      Number(due).toFixed(digits) !== due ||
      (split.excess > 0 && Number(due) !== 0)
    )
      reject();
    summary.push(
      ["Applied to balance", format(split.applied)],
      ["Excess credit", format(split.excess)],
      ["Remaining due", due],
    );
  }
  if (JSON.stringify(summary) !== JSON.stringify(stats)) reject();
  return { action, purchase };
}

export function savedSupplierReturn(
  raw: unknown,
  expected: ReturnType<typeof verifySupplierReturn>,
  recovery = false,
) {
  const result = z.object({
    purchase_id: z.literal(expected.purchase),
    return_id: id,
  });
  const common = z.object({
    id: z.literal(expected.action),
    status: z.literal("completed"),
    type: z.literal("purchase_return"),
  });
  if (recovery) {
    const { data } = z
      .object({
        data: common.extend({
          expected: z.literal(1),
          remaining: z.literal(0),
          resumable: z.literal(false),
          saved: z.tuple([result.extend({ step: z.literal(0) })]),
        }),
      })
      .parse(raw);
    return { output: result.parse(data.saved[0]) };
  }
  const { data } = z
    .object({ data: common.extend({ output: result }) })
    .parse(raw);
  return { output: data.output };
}
