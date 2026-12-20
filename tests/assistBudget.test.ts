import test from "node:test";
import assert from "node:assert/strict";
import {
  purchasePlan,
  quantityOptions,
  stepQuantity,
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

test("supplier lot rules survive fitting and reviewed order verification", () => {
  const lot = { minimum: 3, multiple: 2 };
  const raw = {
    ...data,
    scope: { ...data.scope, budget: { ...data.scope.budget, lot } },
    presentation: {
      ...data.presentation,
      stats: [
        ["Budget", "350.00"],
        ["Estimated spend", "280.00"],
        ["Unallocated", "70.00"],
        ["Fully covered", "1 / 3"],
      ],
      rows: [
        ["Milk", 5, 6, "20.00", "120.00", "Covered"],
        ["Tea", 5, 4, "40.00", "160.00", "Partial"],
        ["Coffee", 5, 0, "60.00", "0.00", "Deferred"],
      ],
    },
  };
  const packed = purchasePlan(raw);
  assert.equal(quantityOptions(5, lot), "0 · 4 · 6");
  assert.equal(quantityOptions(16, lot), "0 · 4 · 6 · … · 16");
  for (const n of ["1", "2", "3", "5", "7", "8", "1.5"])
    assert.throws(() => selection(packed, [n, "0", "0"]));
  assert.deepEqual(fit(packed, ["6", "6", "6"]), ["6", "4", "0"]);
  assert.deepEqual(fit(packed, ["0", "6", "6"]), ["0", "6", "0"]);
  const values = ["0", "4", "0"];
  const draft = {
    ...budgetRequest(packed, branch, values).payload,
    skipped_without_supplier: [],
    orders: [
      {
        supplier_name: "Market",
        order_total_cents: 16000,
        line_totals_cents: [16000],
        items: [
          { item_id: ids[1], item_name: "Tea", qty_ordered: 4, unit_cost: 40 },
        ],
      },
    ],
  };
  assert.deepEqual(draft.budget.lot, lot);
  assert.equal(matchDraft(packed, values, draft)[0]?.order_total_cents, 16000);
  for (const changed of [
    undefined,
    { ...lot, minimum: 1 },
    { ...lot, multiple: 1 },
  ]) {
    assert.throws(() =>
      matchDraft(packed, values, {
        ...draft,
        budget: { ...draft.budget, lot: changed },
      }),
    );
  }
  for (const invalid of [
    { minimum: 0, multiple: 2 },
    { minimum: 1, multiple: 1.5 },
    null,
    { ...lot, unexpected: true },
  ])
    assert.throws(() =>
      purchasePlan({
        ...raw,
        scope: { ...raw.scope, budget: { ...raw.scope.budget, lot: invalid } },
      }),
    );
});

test("stepping reaches each allowed pack count and corrects invalid entries", () => {
  for (const minimum of [1, 3, 5, 10]) {
    for (const multiple of [1, 2, 4, 9]) {
      const lot = { minimum, multiple };
      for (const need of [1, 3, 8, 20]) {
        const choices = [0];
        for (let n = multiple; ; n += multiple) {
          if (n >= minimum) choices.push(n);
          if (n >= minimum && n >= need) break;
        }
        for (let n = 0; n <= need + multiple; n++) {
          assert.equal(
            stepQuantity(String(n), need, lot, 1),
            choices.find((x) => x > n),
          );
          assert.equal(
            stepQuantity(String(n), need, lot, -1),
            choices.filter((x) => x < n).pop(),
          );
        }
      }
    }
  }
});
