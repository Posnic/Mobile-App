import { z } from "zod";
import type { Shop } from "../domain/types";
import type { SessionVault } from "./sessionVault";

// Keep the original key format so a pending payment survives an upgrade.
export function checkoutScope(shop: Shop) {
  return JSON.stringify([shop.baseUrl, shop.id, shop.branchId, shop.staffId]);
}

export async function needsCheckoutReview(
  shop: Shop | null,
  vault: Pick<SessionVault, "checkoutMarker">,
) {
  if (
    shop?.mode !== "live" ||
    !shop.capabilities.aiAssist ||
    !shop.baseUrl ||
    !shop.id ||
    !shop.branchId ||
    !shop.staffId
  )
    return false;
  // Even an unreadable marker needs attention. Only the signed-in Assist
  // screen can reconcile it, after its normal access check.
  return (await vault.checkoutMarker(checkoutScope(shop))) !== null;
}

const id = z.string().regex(/^[a-f\d]{24}$/i);
export const checkoutMarker = z.object({
  cash_review: id,
  credit: z.literal(true).optional(),
  revision: z.number().int().nonnegative().safe(),
  cash_received: z
    .string()
    .regex(/^\d+(?:\.\d{1,4})?$/)
    .optional(),
  currency: z.string().max(16).optional(),
  currencyDigits: z.number().int().min(0).max(4).optional(),
  total: z.number().finite().nonnegative().optional(),
});
export type CheckoutMarker = z.infer<typeof checkoutMarker>;
export function pendingCheckout(raw: string) {
  try {
    return checkoutMarker.parse(JSON.parse(raw));
  } catch {
    return null;
  }
}
