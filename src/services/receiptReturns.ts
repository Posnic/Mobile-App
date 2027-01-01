import { z } from "zod";

// Only retain posted references and amounts. Never persist review keys.
const posting = z
  .object({
    returnId: z.string().regex(/^RFS[a-f0-9]{24}$/),
    amount: z.number().int().positive().safe(),
  })
  .strict();
export const receiptReturnFields = {
  refundReviewRequired: z.boolean().optional().catch(true),
  returnIds: z
    .array(z.string().regex(/^RFS[a-f0-9]{24}$/))
    .transform((ids) => [...new Set(ids)])
    .optional()
    .catch(undefined),
  cashStatus: posting.optional().catch(undefined),
  recordedCash: z.array(posting).nullable().optional().catch(null),
  pendingRefund: z
    .unknown()
    .transform((value) => value != null)
    .optional(),
};

type CashReceipt = {
  method: string;
  total: number;
  pendingRefund?: boolean;
  refundReviewRequired?: boolean;
  returnJournal?: string;
  returnIds?: string[];
  recordedCash?: z.infer<typeof posting>[] | null;
  cashStatus?: z.infer<typeof posting>;
};

// Never let a partial status response overwrite a recorded posting or make
// the combined refund larger than the original cash sale.
function remainingCash(receipt: CashReceipt) {
  if (receipt.recordedCash === null || !Number.isSafeInteger(receipt.total))
    return null;
  let remaining = receipt.total;
  const refs = new Set(receipt.returnIds);
  for (const item of receipt.recordedCash ?? []) {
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
    receipt.cashStatus ||
    !receipt.returnJournal ||
    !receipt.returnIds ||
    receipt.returnIds.length !== (receipt.recordedCash?.length ?? 0)
  )
    return 0;
  return remainingCash(receipt) ?? 0;
}

export function checkedHistory<T extends CashReceipt>(receipt: T): T {
  if (receipt.method !== "cash") return receipt;
  if (remainingCash(receipt) !== null) {
    if (!receipt.refundReviewRequired) return receipt;
    return {
      ...receipt,
      pendingRefund: true,
      returnJournal: undefined,
      cashStatus: undefined,
      returnIds: receipt.recordedCash?.map((item) => item.returnId),
    };
  }
  return {
    ...receipt,
    pendingRefund: true,
    recordedCash: undefined,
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
    !receipt.returnIds?.includes(proof.returnId)
  )
    return null;
  return {
    journal: receipt.returnJournal,
    returnId: proof.returnId,
    amount: proof.amount,
  };
}
