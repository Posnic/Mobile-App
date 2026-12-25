import test from "node:test";
import assert from "node:assert/strict";
import {
  readProgress,
  readReview,
  recheckReview,
  purchasePage,
} from "../src/services/purchaseHistory";
const id = "a".repeat(24),
  other = "b".repeat(24),
  type = "purchase_order";
const row = { id: other, po_id: "PO-A", step: 0 };
const data = {
  id,
  type,
  expected: 2,
  remaining: 1,
  saved: [row],
  status: "partial",
  resumable: true,
};
const state = readProgress({ data }, id);
const order = {
  supplier_name: "Supplier",
  items: [{ item_name: "Tea", qty_ordered: 2, unit_cost: 4 }],
  order_total_cents: 800,
  line_totals_cents: [800],
};
const payload = { orders: [order] };
const accepts = (branch: string, user: string) =>
  branch === "shop" && user === "operator";
const response = (change: object = {}) => ({
  data: {
    id,
    type,
    payload,
    recovery: { saved: [row], remaining: 1 },
    token:
      Buffer.from(
        JSON.stringify({
          draft_id: id,
          type,
          branch_id: "shop",
          user_id: "operator",
          payload,
          expires: Date.now() + 30000,
          resume_steps: [1],
          ...change,
        }),
      ).toString("base64url") +
      "." +
      "x".repeat(43),
  },
});
test("fresh history review binds operator, outlet, supplier, price and precise remaining steps", () => {
  const review = readReview(response(), state, accepts);
  recheckReview(state, review, accepts);
  for (const change of [
    { branch_id: "wrong" },
    { user_id: "another" },
    { draft_id: other },
    { expires: 1 },
    { resume_steps: [0] },
    { resume_steps: undefined },
    { payload: { orders: [{ ...order, supplier_name: "Other" }] } },
  ])
    assert.throws(() => readReview(response(change), state, accepts));
  const altered = response();
  altered.data.recovery.saved = [{ ...row, po_id: "PO-B" }];
  assert.throws(() => readReview(altered, state, accepts));
  review.orders[0]!.items[0]!.unit_cost = 5;
  assert.throws(() => recheckReview(state, review, accepts));
});
test("an active worker, a missing record or an inconsistent history cannot release a save", () => {
  for (const change of [
    { status: "executing" },
    { resumable: false },
    { reopenable: true },
  ]) {
    const blocked = readProgress({ data: { ...data, ...change } }, id);
    assert.equal(blocked.reviewable, false);
    assert.throws(() => readReview(response(), blocked, accepts));
  }
  for (const change of [
    { id: other },
    { expected: 3 },
    { saved: [row, row] },
    { status: "completed" },
    { saved: [{ ...row, step: 2 }] },
  ])
    assert.throws(() => readProgress({ data: { ...data, ...change } }, id));
});
test("new pending reviews can reopen without recovery steps only before any records exist", () => {
  const initial = readProgress(
    {
      data: {
        ...data,
        status: "pending",
        expected: 1,
        saved: [],
        resumable: false,
        reopenable: true,
      },
    },
    id,
  );
  const original = response({ resume_steps: undefined });
  original.data.recovery.saved = [];
  assert.equal(readReview(original, initial, accepts).orders.length, 1);
  assert.throws(() => readReview(response(), initial, accepts));
});
test("history pagination requires a unique list and a cursor matching the last entry", () => {
  const entry = {
    id,
    type,
    created_at: new Date().toISOString(),
    status: "pending",
  };
  const page = {
    version: 1,
    branch_id: other,
    filter: type,
    unfinished: true,
    next: id,
    entries: [entry],
  };
  purchasePage.parse(page);
  for (const change of [
    { next: other },
    { entries: [entry, entry] },
    { entries: [{ ...entry, type: "sale_draft" }] },
  ])
    assert.throws(() => purchasePage.parse({ ...page, ...change }));
});

test("cancelled reviews keep other purchase history visible and cannot resume", () => {
  const created_at = new Date().toISOString();
  const page = purchasePage.parse({
    version: 1,
    branch_id: other,
    filter: type,
    unfinished: false,
    next: null,
    entries: [
      { id, created_at, type, status: "cancelled" },
      { id: other, created_at, type, status: "pending" },
    ],
  });
  assert.equal(page.entries.length, 2);
  const stopped = {
    ...data,
    status: "cancelled",
    remaining: 2,
    saved: [],
    resumable: false,
  };
  assert.equal(readProgress({ data: stopped }, id).reviewable, false);
  for (const change of [
    { resumable: true },
    { reopenable: true },
    { saved: [row], remaining: 1 },
  ])
    assert.throws(() => readProgress({ data: { ...stopped, ...change } }, id));
});

test("blocked purchase reviews preserve verified progress without offering approval", () => {
  const blocked = { ...data, resumable: false, review_blocked: "read_only" };
  for (const status of ["partial", "pending"]) {
    const review = readProgress({ data: { ...blocked, status } }, id);
    assert.equal(review.reviewable, false);
    assert.equal(review.review_blocked, "read_only");
    assert.deepEqual(review.saved, [row]);
  }
  const expired = {
    ...blocked,
    status: "pending",
    saved: [],
    remaining: 2,
    review_blocked: "expired",
  };
  assert.equal(readProgress({ data: expired }, id).review_blocked, "expired");
  for (const invalid of [
    { ...blocked, resumable: true },
    { ...expired, reopenable: true },
    { ...blocked, review_blocked: "expired" },
    { ...expired, status: "completed" },
    { ...blocked, review_blocked: "unknown" },
  ])
    assert.throws(() => readProgress({ data: invalid }, id));
});
