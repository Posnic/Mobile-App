import type { Item } from "./types";
export type InventoryMode = "count" | "receive" | "damage" | "loss";
export interface InventoryItem extends Item {
  availableForSale?: boolean;
  availabilityRevision?: string;
  tracked: boolean;
  quantity: number | null;
  revision: string;
  detailsRevision?: string;
  editIdentifiers?: boolean;
  editCategory?: boolean;
  supplierId: string;
  supplierName: string;
  categoryId: string;
  sku: string;
  unit: string;
}
export interface InventoryReference {
  id: string;
  name: string;
  active: boolean;
}
export interface InventoryOperation {
  id: string;
  operationId: string;
  mode: InventoryMode;
  state: "prepared" | "applying" | "conflict" | "complete" | "cancelled";
  reason: string;
  approvalRequired: boolean;
  lines: {
    itemId: string;
    name: string;
    quantity: number;
    expected: number;
    actualOpening?: number;
    actualClosing?: number;
  }[];
  applied: string[];
  conflicts: string[];
}
export type InventoryFilter = {
  kind: "suppliers" | "categories";
  id: string;
  name: string;
};
export interface InventoryDraft {
  filter?: InventoryFilter;
  id: string;
  mode: InventoryMode;
  reason: string;
  createdAt: string;
  state: "draft" | "sending" | "submitted";
  lines: { item: InventoryItem; quantity: number }[];
  operation?: InventoryOperation;
  // Local editor checkpoints are never stock movements or API lines.
  unfinished?: { item: InventoryItem; text: string }[];
}
export function reviewRows(draft: InventoryDraft) {
  const pending = draft.unfinished || [];
  const ids = new Set(pending.map((l) => l.item.id));
  return [
    ...pending.map((l) => ({ ...l, unfinished: true })),
    ...draft.lines
      .filter((l) => !ids.has(l.item.id))
      .map((l) => ({
        item: l.item,
        text: String(l.quantity / 1000),
        unfinished: false,
      })),
  ];
}
export function checkpointCount(
  draft: InventoryDraft,
  item: InventoryItem,
  text: string,
): InventoryDraft {
  if (draft.mode !== "count" || draft.state !== "draft" || !item.tracked)
    return draft;
  const rest = draft.unfinished?.filter((l) => l.item.id !== item.id) || [];
  const saved = draft.lines.find((l) => l.item.id === item.id);
  const original = saved ? String(saved.quantity / 1000) : "";
  if (text === original) return { ...draft, unfinished: rest };
  const next = { ...draft, unfinished: [...rest, { item, text }] };
  if (reviewRows(next).length > 200) throw Error("inventoryLineLimit");
  return next;
}
export function inventoryPayload(draft: InventoryDraft) {
  if (draft.unfinished?.length) throw Error("inventoryReviewRequired");
  if (!draft.reason.trim() || !draft.lines.length || draft.lines.length > 200)
    throw Error("inventoryReviewRequired");
  const seen = new Set<string>();
  for (const line of draft.lines) {
    if (
      seen.has(line.item.id) ||
      !line.item.tracked ||
      !Number.isSafeInteger(line.quantity) ||
      line.quantity < 0 ||
      line.quantity > 999999999 ||
      (draft.mode !== "count" && !line.quantity) ||
      (!line.item.quantityScale && line.quantity % 1000)
    )
      throw Error("invalidQuantity");
    seen.add(line.item.id);
  }
  return {
    id: draft.id,
    mode: draft.mode,
    reason: draft.reason,
    lines: draft.lines.map((l) => ({
      itemId: l.item.id,
      quantity: l.quantity,
      ...(draft.mode === "count" ? { revision: l.item.revision } : {}),
    })),
  };
}
