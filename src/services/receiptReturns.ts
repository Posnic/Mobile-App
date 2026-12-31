import { z } from "zod";

// Only retain posted references and amounts. Never persist review keys.
const posting = z
  .object({
    returnId: z.string().regex(/^RFS[a-f0-9]{24}$/),
    amount: z.number().int().positive().safe(),
  })
  .strict();
export const receiptReturnFields = {
  returnIds: z
    .array(z.string().regex(/^RFS[a-f0-9]{24}$/))
    .transform((ids) => [...new Set(ids)])
    .optional()
    .catch(undefined),
  cashStatus: posting.optional().catch(undefined),
  recordedCash: z.array(posting).optional().catch(undefined),
  pendingRefund: z
    .unknown()
    .transform((value) => value != null)
    .optional(),
};

export function cashStatusRequest(receipt: {
  method: string;
  total: number;
  pendingRefund?: boolean;
  returnJournal?: string;
  returnIds?: string[];
  cashStatus?: { returnId: string; amount: number };
}) {
  const proof = receipt.cashStatus;
  if (
    receipt.method !== "cash" ||
    !receipt.pendingRefund ||
    !receipt.returnJournal ||
    !proof ||
    proof.amount > receipt.total ||
    !receipt.returnIds?.includes(proof.returnId)
  )
    return null;
  return {
    journal: receipt.returnJournal,
    returnId: proof.returnId,
    amount: proof.amount,
  };
}
