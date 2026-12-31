import { z } from "zod";

// Receipt history is read-only. Keep only the reference IDs and a pending
// indicator. Review keys and settlement details must not enter client state.
export const receiptReturnFields = {
  returnIds: z
    .array(z.string().regex(/^RFS[a-f0-9]{24}$/))
    .transform((ids) => [...new Set(ids)])
    .optional()
    .catch(undefined),
  pendingRefund: z
    .unknown()
    .transform((value) => value != null)
    .optional(),
};
