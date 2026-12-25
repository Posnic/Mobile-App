import assert from "node:assert/strict";
import test from "node:test";
import { transferReview, transferResult } from "../src/services/assistTransfer";

const branch = "a".repeat(24);
const id = "b".repeat(24);
const source = {
  branch,
  item: "c".repeat(24),
  outlet: "Test outlet",
  before: 100,
  after: 50,
};
const destination = {
  branch: "d".repeat(24),
  item: "e".repeat(24),
  outlet: "River",
  before: 10,
  after: 60,
};
const plan = {
  source,
  destination,
  name: "Green rice",
  sku: "T-04",
  unit: "packs",
  quantity: 50,
};
const reply = {
  intent: "stock_transfer",
  transfer_review: id,
  transfer_snapshot: { version: 1, plan },
};
test("stock transfer review requires a single action and current source branch", () => {
  assert.ok(transferReview(reply, branch));
  assert.equal(transferReview(reply, destination.branch), undefined);
  for (const patch of [
    { intent: "sales" },
    { transfer_review: "unknown" },
    { cash_review: id },
    { proposal: {} },
    { refund_request: {} },
    { action: "save" },
    { transfer_snapshot: { version: 2, plan } },
  ]) {
    assert.equal(transferReview({ ...reply, ...patch }, branch), undefined);
  }
});
test("stock transfer review requires different branches and items and conserves whole units", () => {
  for (const patch of [
    { quantity: 50.5 },
    { quantity: -50 },
    { source: { ...source, after: 60 } },
    { destination: { ...destination, branch } },
    { destination: { ...destination, item: source.item } },
    { destination: { ...destination, after: 61 } },
    { source: { ...source, after: -10 } },
  ]) {
    assert.equal(
      transferReview(
        {
          ...reply,
          transfer_snapshot: { version: 1, plan: { ...plan, ...patch } },
        },
        branch,
      ),
      undefined,
    );
  }
});
test("stock transfer confirmations must match the displayed review and intended decision", () => {
  const r = transferReview(reply, branch)!;
  const saved = { reference: id, plan, cancelled: false, replay: false };
  const cancelled = { reference: id, cancelled: true };
  assert.equal(transferResult({ data: saved }, r, false), "saved");
  assert.equal(
    transferResult({ data: { ...saved, replay: true } }, r, false),
    "already",
  );
  assert.equal(transferResult({ data: cancelled }, r, true), "cancelled");
  assert.equal(transferResult({ data: cancelled }, r, false), undefined);
  assert.equal(transferResult({ data: saved }, r, true), undefined);
  for (const patch of [
    { plan: { ...plan, sku: "wrong" } },
    { reference: branch },
    { replay: undefined },
    { plan: undefined },
  ]) {
    assert.equal(
      transferResult({ data: { ...saved, ...patch } }, r, false),
      undefined,
    );
  }
});
