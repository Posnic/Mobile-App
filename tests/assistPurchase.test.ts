import test from "node:test";
import assert from "node:assert/strict";
import {
  documentOrders,
  purchaseGroups,
  savedPurchaseNumbers,
  savedPurchase,
  partialPurchase,
  checkRemaining,
  verifyPurchase,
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

test("supplier lines reconcile independently of the order sum and support sub-cent costs", () => {
  const { order_total_cents, line_totals_cents, ...legacy } = group;
  assert.deepEqual(documentOrders([legacy])[0], group);
  assert.throws(() =>
    purchaseGroups.parse([{ ...group, line_totals_cents: [100, 101, 101] }]),
  );
  assert.throws(() =>
    purchaseGroups.parse([
      { ...group, order_total_cents: 301, line_totals_cents: [100, 101, 100] },
    ]),
  );
  assert.equal(
    documentOrders([
      {
        ...legacy,
        items: [{ qty_ordered: 100000, item_name: "Seeds", unit_cost: 5e-8 }],
      },
    ])[0]?.order_total_cents,
    1,
  );
});
const action = "a".repeat(24),
  other = "b".repeat(24);
test("purchase approval binds the displayed supplier, products, prices, operator and action", () => {
  const body = {
    draft_id: action,
    branch_id: "outlet",
    user_id: "operator",
    type: "purchase_order",
    expires: Date.now() + 60000,
    payload: { orders: [group] },
  };
  const token = (fields: object) =>
    Buffer.from(JSON.stringify({ ...body, ...fields })).toString("base64url") +
    "." +
    "x".repeat(43);
  const reply = {
    purchase_action_id: action,
    purchase_order_count: 1,
    purchase_groups: [group],
    purchase_review: token({}),
  };
  const matches = (branch: string, user: string) =>
    branch === "outlet" && user === "operator";
  assert.equal(verifyPurchase(reply, matches), action);
  for (const fields of [
    { branch_id: "other" },
    { user_id: "other" },
    { draft_id: other },
    { type: "sale_draft" },
    { expires: 1 },
    { resume_steps: [0] },
  ])
    assert.throws(() =>
      verifyPurchase({ ...reply, purchase_review: token(fields) }, matches),
    );
  for (const change of [
    { supplier_name: "Another" },
    { items: group.items.map((row) => ({ ...row, item_name: "Other" })) },
  ])
    assert.throws(() =>
      verifyPurchase(
        { ...reply, purchase_groups: [{ ...group, ...change }] },
        matches,
      ),
    );
  assert.equal(
    verifyPurchase(
      { ...reply, purchase_review: token({ expires: 1 }) },
      matches,
      true,
    ),
    action,
  );
});
test("supplier acknowledgements and readbacks belong to the same completed order set", () => {
  const rows = [
    { po_id: "A", id: other },
    { po_id: "B", id: "c".repeat(24) },
  ];
  const data = {
    id: action,
    type: "purchase_order",
    status: "completed",
    output: { purchase_orders: rows },
  };
  assert.deepEqual(
    savedPurchase({ data }, action, 2).output.purchase_orders,
    rows,
  );
  for (const fields of [
    { id: other },
    { type: "sale_draft" },
    { status: "pending" },
    { output: { purchase_orders: [rows[0], { id: other, po_id: "C" }] } },
    { output: { purchase_orders: [rows[0]] } },
  ])
    assert.throws(() =>
      savedPurchase({ data: { ...data, ...fields } }, action, 2),
    );
  const state = {
    ...data,
    remaining: 0,
    expected: 2,
    resumable: false,
    saved: rows.map((row, step) => ({ ...row, step })),
  };
  assert.equal(
    savedPurchase({ data: state }, action, 2, true).output.purchase_orders
      .length,
    2,
  );
  for (const change of [
    { resumable: true },
    { remaining: 1 },
    { saved: state.saved.slice().reverse() },
  ])
    assert.throws(() =>
      savedPurchase({ data: { ...state, ...change } }, action, 2, true),
    );
});

test("supplier recovery only approves the original missing lines within the same budget", () => {
  const data = {
    type: "purchase_order",
    id: action,
    expected: 2,
    remaining: 1,
    resumable: true,
    status: "partial",
    saved: [{ step: 0, id: other, po_id: "PO-1" }],
  };
  const part = partialPurchase({ data }, action, 2);
  assert.deepEqual(part.steps, [1]);
  for (const bad of [
    { id: other },
    { expected: 3 },
    { remaining: 0 },
    { resumable: false },
    { saved: [{ ...data.saved[0], step: 2 }] },
    { saved: [...data.saved, ...data.saved] },
  ])
    assert.throws(() =>
      partialPurchase({ data: { ...data, ...bad } }, action, 2),
    );
  const token = (fields: object) =>
    Buffer.from(
      JSON.stringify({
        draft_id: action,
        branch_id: "shop",
        user_id: "user",
        expires: Date.now() + 60000,
        type: "purchase_order",
        ...fields,
      }),
    ).toString("base64url") +
    "." +
    "x".repeat(43);
  const second = { ...group, supplier_id: other };
  const original = token({
    payload: { budget: 800, orders: [group, second] },
    expires: 1,
  });
  const next = {
    payload: { budget: 800, orders: [second] },
    resume_steps: [1],
  };
  const check = (change: object) =>
    checkRemaining(
      original,
      action,
      part,
      token({ ...next, ...change }),
      (b, u) => b === "shop" && u === "user",
    );
  check({});
  for (const change of [
    { resume_steps: undefined },
    { resume_steps: [0] },
    { expires: 1 },
    { branch_id: "elsewhere" },
    { user_id: "other" },
    { payload: { budget: 900, orders: [second] } },
    { payload: { budget: 800, orders: [group] } },
  ])
    assert.throws(() => check(change));
});
