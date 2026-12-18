import test from "node:test";
import assert from "node:assert/strict";
import {
  documentOrders,
  purchaseGroups,
  savedPurchaseNumbers,
} from "../src/services/assistPurchase";

const group = {
  supplier_name: "Bulk Foods",
  items: [1.005, 1.005, 1.004].map((qty_ordered) => ({
    qty_ordered,
    item_name: "Flour",
    unit_cost: 1,
  })),
  order_total_cents: 302,
  line_totals_cents: [101, 101, 100],
};

test("signed purchase totals survive document and chat previews", () => {
  assert.equal(documentOrders([group])[0]?.order_total_cents, 302);
  assert.deepEqual(purchaseGroups.parse([group]), [group]);
  const legacy = {
    supplier_name: "Old supplier",
    items: [{ qty_ordered: 2, item_name: "Tea", unit_cost: 45 }],
  };
  assert.equal(documentOrders([legacy])[0]?.order_total_cents, 9000);
});

test("inconsistent supplier amounts cannot fall back to legacy rounding", () => {
  for (const change of [
    { order_total_cents: 300 },
    { order_total_cents: undefined },
    { line_totals_cents: undefined },
    { line_totals_cents: [302] },
    { line_totals_cents: [101, -1, 202] },
    { line_totals_cents: [101.5, 100.5, 100] },
    { items: [] },
    { order_total_cents: Number.MAX_SAFE_INTEGER + 1 },
  ]) {
    assert.throws(() => documentOrders([{ ...group, ...change }]));
    assert.equal(
      purchaseGroups.safeParse([{ ...group, ...change }]).success,
      false,
    );
  }
});

test("confirmation requires a distinct purchase number per reviewed supplier", () => {
  assert.deepEqual(
    savedPurchaseNumbers(2, [{ po_id: "PO-1" }, { po_id: "PO-2" }]),
    ["PO-1", "PO-2"],
  );
  for (const ids of [
    [],
    ["PO-1"],
    ["PO-1", "PO-1 "],
    ["PO-1", " "],
    ["1", "2", "3"],
  ])
    assert.equal(
      savedPurchaseNumbers(
        2,
        ids.map((po_id) => ({ po_id })),
      ),
      null,
    );
  assert.equal(savedPurchaseNumbers(1, undefined), null);
});
