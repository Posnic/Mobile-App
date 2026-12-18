import test from "node:test";
import assert from "node:assert/strict";
import {
  purchasePlan,
  fit,
  selection,
  budgetRequest,
  matchDraft,
} from "../src/services/assistBudget";

const branch = "a".repeat(24);
const ids = ["1", "2", "3"].map((n) => n.repeat(24));
const data = {
  intent: "purchase_budget",
  scope: {
    branch_id: branch,
    lookback_days: 30,
    coverage_days: 7,
    budget: { limit: 35000, currency: "INR", fast: true },
  },
  budget_review: {
    version: 1,
    snapshot: "b".repeat(64),
    products: ids.map((id) => ({ id, supplier: "Market" })),
  },
  presentation: {
    layout: "stockPlanning",
    version: 1,
    currency: "INR",
    currencyDigits: 2,
    columns: ["Item", "Need", "Buy", "Unit cost", "Spend", "Status"],
    stats: [
      ["Budget", "350.00"],
      ["Estimated spend", "300.00"],
      ["Unallocated", "50.00"],
      ["Fully covered", "2 / 3"],
    ],
    rows: [
      ["Milk", 5, 5, "20.00", "100.00", "Covered"],
      ["Tea", 5, 5, "40.00", "200.00", "Covered"],
      ["Coffee", 5, 0, "60.00", "0.00", "Deferred"],
    ],
  },
};
const plan = purchasePlan(data);
test("budget editing caps quantities, keeps explicit skips and cannot exceed the outlet budget", () => {
  for (let a = 0; a <= 5; a++)
    for (let b = 0; b <= 5; b++)
      for (let c = 0; c <= 5; c++) {
        const raw = [a, b, c].map(String);
        const adjusted = fit(plan, raw);
        const [x, y, z] = adjusted.map(Number);
        assert.ok(x! <= a && y! <= b && z! <= c);
        const total = x! * 2000 + y! * 4000 + z! * 6000;
        assert.ok(total <= 35000);
        assert.equal(selection(plan, adjusted).total, total);
        if (a * 2000 + b * 4000 + c * 6000 <= 35000)
          assert.deepEqual(adjusted, raw);
      }
  for (const values of [
    ["0", "0", "0"],
    ["5", "5", "5"],
    ["2", "1.5", "1"],
    ["-1", "1", "0"],
    ["6", "0", "0"],
    ["2", ""],
  ])
    assert.throws(() => budgetRequest(plan, branch, values));
  assert.throws(() => budgetRequest(plan, ids[0]!, ["1", "0", "0"]));
});
test("supplier costs, selections and identities reconcile before approval", () => {
  const values = ["0", "4", "3"];
  const draft = {
    ...budgetRequest(plan, branch, values).payload,
    skipped_without_supplier: [],
    orders: [
      {
        supplier_name: "Market",
        order_total_cents: 34000,
        line_totals_cents: [16000, 18000],
        items: [
          { item_id: ids[1], item_name: "Tea", qty_ordered: 4, unit_cost: 40 },
          {
            item_id: ids[2],
            item_name: "Coffee",
            qty_ordered: 3,
            unit_cost: 60,
          },
        ],
      },
    ],
  };
  assert.equal(matchDraft(plan, values, draft)[0]?.order_total_cents, 34000);
  for (const change of [
    (d: typeof draft) => d.orders[0]!.line_totals_cents.reverse(),
    (d: typeof draft) => (d.orders[0]!.items[0]!.item_id = ids[2]),
    (d: typeof draft) => (d.orders[0]!.supplier_name = "Other"),
    (d: typeof draft) => (d.budget.snapshot = "f".repeat(64)),
    (d: typeof draft) => d.budget.quantities.reverse(),
    (d: typeof draft) => (d.orders[0]!.items[0]!.unit_cost = 35),
  ]) {
    const d = structuredClone(draft);
    change(d);
    assert.throws(() => matchDraft(plan, values, d));
  }
  const changed = structuredClone(data);
  changed.presentation.stats[1]![1] = "301.00";
  assert.throws(() => purchasePlan(changed));
  const missing = structuredClone(data);
  missing.budget_review.products[1]!.supplier = "";
  assert.throws(() => budgetRequest(purchasePlan(missing), branch, values));
});
