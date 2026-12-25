import { normalizeDigits } from "../domain/money";

import { z } from "zod";
const id = z.string().regex(/^[a-f\d]{24}$/i);
export const refundMarker = z
  .object({
    kind: z.literal("refund"),
    sale: id,
    review_id: id,
    return_amount: z.number().finite().nonnegative(),
  })
  .strict();
export type RefundMarker = z.infer<typeof refundMarker>;
export function pendingRefund(raw: string) {
  try {
    return refundMarker.parse(JSON.parse(raw));
  } catch {
    return null;
  }
}
export function refundLines(
  lines: ReadonlyArray<{ key: string; quantity: number }>,
  inputs: string[],
  damaged: readonly string[] = [],
) {
  if (lines.length !== inputs.length) return;
  const selected: { key: string; quantity: number; condition?: "damaged" }[] =
    [];
  const excluded = new Set(damaged);
  const seen = new Set<string>();
  for (const [i, row] of lines.entries()) {
    if (!row.key || seen.has(row.key)) return;
    seen.add(row.key);
    const text = normalizeDigits(inputs[i]!.trim()).replace(/[,٫]/g, ".");
    const quantity = Number(text);
    if (
      !/^\d+(?:\.\d{1,3})?$/.test(text) ||
      !Number.isFinite(quantity) ||
      quantity > row.quantity
    )
      return;
    const broken = excluded.delete(row.key);
    if (quantity > 0)
      selected.push({
        key: row.key,
        quantity,
        ...(broken ? { condition: "damaged" as const } : {}),
      });
  }
  return selected.length && !excluded.size ? selected : undefined;
}

// Require a one-to-one match before an approval can enter the UI.
export function damageMatches(
  selection: ReadonlyArray<{
    key: string;
    quantity: number;
    condition?: "damaged";
  }>,
  items: ReadonlyArray<{ quantity: number; damaged_key?: string }>,
) {
  const requested = new Map(
    selection
      .filter((s) => s.condition === "damaged")
      .map((s) => [s.key, s.quantity]),
  );
  for (const item of items) {
    if (item.damaged_key === undefined) continue;
    if (requested.get(item.damaged_key) !== item.quantity) return false;
    requested.delete(item.damaged_key);
  }
  return requested.size === 0;
}

// The API can return the same receipt in a different order. Only carry edits
// across an exact match of receipt lines and their available quantities.
export function remapRefundDraft(
  previous: ReadonlyArray<{ key: string; quantity: number }>,
  inputs: string[],
  next: ReadonlyArray<{ key: string; quantity: number }>,
): string[] | undefined {
  if (previous.length !== next.length || !refundLines(previous, inputs)) return;
  const byKey = new Map(previous.map((line, i) => [line.key, i]));
  const values: string[] = [];
  for (const line of next) {
    const index = byKey.get(line.key);
    if (index === undefined || previous[index]!.quantity !== line.quantity)
      return;
    values.push(inputs[index]!);
    byKey.delete(line.key);
  }
  return values;
}
