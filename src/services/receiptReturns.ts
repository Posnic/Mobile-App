import { z } from "zod";

// A timeout or an ordinary conflict can arrive after a payout. Only a
// response tied to this confirmation can retire its retry control.
export function isClosedCashReview(
  path: string,
  status: number,
  body: unknown,
  details: unknown,
) {
  if (status !== 409 || path !== "/mobile/v1/returns/confirm") return false;
  const request = z
    .object({ review: z.string().regex(/^[a-f0-9]{24}$/) })
    .strict()
    .safeParse(body);
  if (!request.success) return false;
  return z
    .object({
      error: z
        .object({
          code: z.literal("cash_review_closed"),
          review: z.literal(request.data.review),
          message: z.string().optional(),
        })
        .strict(),
    })
    .strict()
    .safeParse(details).success;
}

// Only retain posted references and amounts. Never persist review keys.
const posting = z
  .object({
    returnId: z.string().regex(/^RFS[a-f0-9]{24}$/),
    amount: z.number().int().positive().safe(),
  })
  .strict();
const exchange = posting.extend({
  replacementTotal: z.number().int().positive().safe(),
});
// For an actionable receipt a repeated reference is ambiguous. Do not
// collapse it into one posting and offer the difference for another refund.
export const linkedReturnIds = z
  .array(z.string().regex(/^RFS[a-f0-9]{24}$/))
  .refine((ids) => new Set(ids).size === ids.length)
  .optional()
  // Older servers can omit the list. Invalid evidence must stay distinct.
  .nullable()
  .catch(null);
export const receiptReturnFields = {
  recordedExchanges: z.array(exchange).nullable().optional().catch(null),
  refundReviewRequired: z.boolean().optional().catch(true),
  returnIds: z
    .array(z.string().regex(/^RFS[a-f0-9]{24}$/))
    .transform((ids) => [...new Set(ids)])
    .optional()
    .catch(undefined),
  cashStatus: posting.nullable().optional().catch(null),
  recordedCash: z.array(posting).nullable().optional().catch(null),
  pendingRefund: z
    .unknown()
    .transform((value) => value != null)
    .optional(),
};

type CashReceipt = {
  method: string;
  recordedExchanges?: z.infer<typeof exchange>[] | null;
  total: number;
  pendingRefund?: boolean;
  refundReviewRequired?: boolean;
  returnJournal?: string;
  returnIds?: string[] | null;
  recordedCash?: z.infer<typeof posting>[] | null;
  cashStatus?: z.infer<typeof posting> | null;
};

// Never let a partial status response overwrite a recorded posting or make
// the combined refund larger than the original cash sale.
function remainingCash(receipt: CashReceipt) {
  if (
    receipt.returnIds === null ||
    receipt.recordedCash === null ||
    receipt.recordedExchanges === null ||
    !Number.isSafeInteger(receipt.total)
  )
    return null;
  let remaining = receipt.total;
  const refs = new Set(receipt.returnIds);
  // An exchange consumes the original return value, never the replacement price.
  for (const item of [
    ...(receipt.recordedCash ?? []),
    ...(receipt.recordedExchanges ?? []),
  ]) {
    if (
      !refs.delete(item.returnId) ||
      !Number.isSafeInteger(item.amount) ||
      item.amount <= 0 ||
      item.amount > remaining
    )
      return null;
    remaining -= item.amount;
  }
  return remaining;
}

export function cashPreviewLimit(receipt: CashReceipt) {
  if (
    receipt.method !== "cash" ||
    receipt.refundReviewRequired ||
    receipt.pendingRefund ||
    receipt.cashStatus !== undefined ||
    !receipt.returnJournal ||
    !receipt.returnIds ||
    receipt.returnIds.length !==
      (receipt.recordedCash?.length ?? 0) +
        (receipt.recordedExchanges?.length ?? 0)
  )
    return 0;
  return remainingCash(receipt) ?? 0;
}

export function checkedHistory<T extends CashReceipt>(receipt: T): T {
  if (receipt.method !== "cash") return receipt;
  if (remainingCash(receipt) !== null) {
    const verified =
      (receipt.recordedCash?.length ?? 0) +
      (receipt.recordedExchanges?.length ?? 0);
    // An older return can lack an amount even after the latest posting
    // reconciles. Retain the till warning on both status and fresh searches.
    // A reference alone cannot establish the amount handed over. A status
    // without a pending review cannot be checked against that review either.
    const incomplete =
      !receipt.pendingRefund &&
      (receipt.cashStatus !== undefined ||
        verified !== (receipt.returnIds?.length ?? 0));
    if (!receipt.refundReviewRequired && !incomplete) return receipt;
    return {
      ...receipt,
      pendingRefund: true,
      returnJournal: undefined,
      cashStatus: undefined,
      recordedExchanges: undefined,
      returnIds: receipt.recordedCash?.map((item) => item.returnId),
    };
  }
  return {
    ...receipt,
    pendingRefund: true,
    recordedCash: undefined,
    recordedExchanges: undefined,
    returnJournal: undefined,
    cashStatus: undefined,
    returnIds: undefined,
  };
}

export function cashStatusRequest(receipt: CashReceipt) {
  const remaining = remainingCash(receipt);
  const proof = receipt.cashStatus;
  if (
    receipt.method !== "cash" ||
    receipt.refundReviewRequired ||
    !receipt.pendingRefund ||
    !receipt.returnJournal ||
    !proof ||
    remaining === null ||
    proof.amount > remaining ||
    receipt.recordedCash?.some((item) => item.returnId === proof.returnId) ||
    receipt.recordedExchanges?.some(
      (item) => item.returnId === proof.returnId,
    ) ||
    !receipt.returnIds?.includes(proof.returnId)
  )
    return null;
  return {
    journal: receipt.returnJournal,
    returnId: proof.returnId,
    amount: proof.amount,
  };
}
