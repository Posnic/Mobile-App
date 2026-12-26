import type { Settings, Shop, Sale } from "./types";
export function counterScope(shop: Shop) {
  return JSON.stringify([shop.id, shop.branchId, shop.baseUrl]);
}
export function selectedCounter(shop: Shop, settings?: Settings) {
  const scope = counterScope(shop);
  const selected = settings?.counters?.[scope];
  return selected ? { ...selected, scope } : undefined;
}
export function queueCounter(sale: Sale, shop: Shop, settings?: Settings) {
  if (sale.tillPrint) return;
  const counter = selectedCounter(shop, settings);
  if (counter) sale.receiptCounter = { id: counter.id, scope: counter.scope };
  else if (shop.capabilities.receiptCounters || settings?.counters) return;
  sale.tillPrint = "pending";
}
export function printPath(id?: string) {
  if (!id) return "/mobile/v1/print-jobs";
  if (!/^[0-9a-f]{64}$/.test(id)) throw Error("selectCounter");
  return "/mobile/v1/receipt-counters/" + id + "/print-jobs";
}
