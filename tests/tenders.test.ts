import { test } from "node:test";
import assert from "node:assert/strict";
import {
  editTender,
  removeTender,
  confirmTender,
  tenderBalance,
  type TenderPlan,
} from "../src/domain/tenders";
const cash = { id: "cash", kind: "cash", label: "Cash" } as const;
const card = { id: "card", kind: "card", label: "Card" } as const;
const transfer = {
  id: "bank",
  kind: "transfer",
  label: "Bank transfer",
} as const;
const enabled = [cash, card, transfer];
const start = (total: number): TenderPlan => ({
  cartId: "basket",
  shopId: "shop",
  branchId: "branch",
  staffId: "operator",
  currency: "GBP",
  total,
  rows: [],
});
test("two cards and bank transfer remain separate after failed later tender and retry", () => {
  let plan = start(10000);
  for (const [id, method, amount, ref] of [
    ["1", cash, 3000, ""],
    ["2", card, 4000, "a"],
    ["3", transfer, 2000, "b"],
    ["4", card, 1000, "c"],
  ] as const) {
    plan = editTender(plan, id, method, id === "4" ? undefined : amount);
    const row = plan.rows.at(-1)!;
    assert.equal(row.received, amount);
    if (id === "4") {
      assert.throws(() => confirmTender(plan, row, [cash], "c"));
      assert.throws(() => confirmTender(plan, row, enabled, "a"));
      plan = JSON.parse(JSON.stringify(plan));
      assert.equal(tenderBalance(plan).remaining, 1000);
    }
    plan = confirmTender(plan, row, enabled, ref);
    assert.equal(confirmTender(plan, row, enabled, ref), plan);
    assert.throws(() => removeTender(plan, id));
    assert.throws(() => editTender(plan, id, cash, 1));
  }
  assert.deepEqual(tenderBalance(plan), {
    remaining: 0,
    change: 0,
    complete: true,
  });
  assert.deepEqual(
    plan.rows.map((r) => r.confirmation!.applied),
    [3000, 4000, 2000, 1000],
  );
});
test("£3.45 takes £3 and 45p with only cash change", () => {
  let p = editTender(start(345), "a", card, 300);
  const stale = p.rows[0]!;
  p = editTender(p, "a", card, 200);
  assert.throws(() => confirmTender(p, stale, enabled, "ref"));
  p = removeTender(p, "a");
  assert.deepEqual(p, start(345));
  p = editTender(p, "a", cash, 300);
  p = confirmTender(p, p.rows[0]!, enabled, "");
  assert.throws(() => editTender(p, "b", card, 46));
  for (const amount of [NaN, Infinity, 0, -1, 0.5, Number.MAX_SAFE_INTEGER + 1])
    assert.throws(() => editTender(p, "b", cash, amount));
  const exact = editTender(p, "b", card);
  assert.equal(exact.rows[1]?.received, 45);
  assert.equal(
    tenderBalance(confirmTender(exact, exact.rows[1]!, enabled, "txn"))
      .complete,
    true,
  );
  p = editTender(p, "b", cash, 100);
  assert.deepEqual(tenderBalance(confirmTender(p, p.rows[1]!, enabled, "")), {
    remaining: 0,
    change: 55,
    complete: true,
  });
});
