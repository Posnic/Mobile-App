import assert from "node:assert/strict";
import test from "node:test";
import { stockReview, stockResult } from "../src/services/assistTransfer";
const branch = "a".repeat(24);
const id = "d".repeat(64);
const snapshot = {
  version: 1,
  branch,
  outlet: "North",
  itemId: "b".repeat(24),
  name: "Rice",
  sku: "R",
  unit: "kg",
  mode: "damage",
  quantity: 500,
  before: 2000,
  after: 1500,
};
const turn = {
  intent: "physical_stock",
  manager: false,
  stock_review: id,
  stock_snapshot: snapshot,
};
test("only a single branch-bound adjustment can be reviewed", () => {
  for (const change of [
    { manager: null },
    { stock_review: "195fe6e7-c223-431d-8c2f-04002d7bb191" },
    { action: {} },
    { transfer_snapshot: {} },
    { budget_review: "x" },
    { intent: "stock_transfer" },
  ])
    assert.equal(stockReview({ ...turn, ...change }, branch), undefined);
  assert.equal(stockReview(turn, "c".repeat(24)), undefined);
});
test("allow empty counts, reject inconsistent balances and fractional thousandths", () => {
  const review = (change: object) =>
    stockReview(
      { ...turn, stock_snapshot: { ...snapshot, ...change } },
      branch,
    );
  assert.ok(review({ mode: "count", quantity: 0, after: 0 }));
  assert.ok(review({ mode: "loss" }));
  for (const change of [
    { after: 20 },
    { quantity: 0, after: 2000 },
    { mode: "count", quantity: 0.5, after: 0.5 },
    { quantity: 3000, after: -1000 },
  ])
    assert.equal(review(change), undefined);
});
test("receipts must match review, authority and decision", () => {
  const review = stockReview(turn, branch)!;
  const data = { reference: id, state: "complete", stock_snapshot: snapshot };
  assert.equal(stockResult({ data }, review, false), "saved");
  assert.equal(
    stockResult({ data }, { ...review, manager: true }, false),
    undefined,
  );
  assert.equal(
    stockResult(
      { data: { ...data, stock_snapshot: { ...snapshot, name: "Corn" } } },
      review,
      false,
    ),
    undefined,
  );
  assert.equal(stockResult({ data }, review, true), undefined);
  assert.equal(
    stockResult(
      { data: { reference: id, state: "cancelled" } },
      { ...review, manager: true },
      true,
    ),
    "cancelled",
  );
});
