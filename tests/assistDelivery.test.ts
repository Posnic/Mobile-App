import test from "node:test";
import assert from "node:assert/strict";
import {
  deliveryLines,
  pendingDelivery,
  reviewedDelivery,
  deliveryResult,
  deliveryChoices,
} from "../src/services/assistDelivery";
const choice = {
  reference: "P-125",
  supplier: "Town",
  signature: "b".repeat(64),
  id: "d".repeat(24),
};
const first = {
  sku: "TEA",
  item_id: "a".repeat(24),
  remaining: 2.75,
  name: "Tea",
};
const other = { ...first, sku: "MILK", name: "Milk", item_id: "c".repeat(24) };
const pending = [first, other];
test("delivery allows an omitted product and a fractional quantity within the outstanding amount", () => {
  for (const qty of ["", "0", "-1", "1.0012", "2.751", "2e0", "1,0.5"])
    assert.equal(deliveryLines(pending, { [first.item_id]: qty }), null);
  assert.deepEqual(deliveryLines(pending, { [other.item_id]: " 2,750 " }), [
    { ...other, qty: "2.750" },
  ]);
  assert.equal(deliveryChoices.safeParse([choice, choice]).success, false);
  assert.throws(() =>
    pendingDelivery(choice, { data: { ...choice, pending: [first, first] } }),
  );
});
test("delivery review must preserve the purchase, selected products and precise quantities", () => {
  const selected = [{ ...other, qty: "2.75" }];
  const review = {
    ...choice,
    items: [{ ...other, qty: 2.75 }],
    token: "fixture",
  };
  for (const change of [
    { items: [] },
    { supplier: "Revised" },
    { reference: "P-2" },
    { items: [{ ...first, qty: 2.75 }] },
    { items: [{ ...other, qty: 2.74 }] },
    { items: [{ ...other, remaining: 3, qty: 2.75 }] },
  ])
    assert.throws(() =>
      reviewedDelivery(choice, selected, { data: { ...review, ...change } }),
    );
  const checked = reviewedDelivery(choice, selected, { data: review });
  const result = {
    type: "success",
    data: { verified: true, receiving_status: "Received" },
  };
  assert.throws(() => deliveryResult(pending, checked, result));
  for (const verified of [undefined, false, 1, "true", null]) {
    assert.throws(() =>
      deliveryResult([other], checked, {
        ...result,
        data: { ...result.data, verified },
      }),
    );
  }
  assert.equal(deliveryResult([other], checked, result), "Received");
  assert.equal(
    deliveryResult(pending, checked, {
      type: "success",
      data: { verified: true, receiving_status: "Partial" },
    }),
    "Partial",
  );
  assert.throws(() =>
    deliveryResult([other], checked, { ...result, type: "error" }),
  );
});

test("pending stock must have representable thousandths", () => {
  for (const remaining of [0.0001, 1.1234, Number.MAX_SAFE_INTEGER]) {
    assert.throws(() =>
      pendingDelivery(choice, {
        data: { ...choice, pending: [{ ...first, remaining }] },
      }),
    );
  }
  assert.deepEqual(
    pendingDelivery(choice, { data: { ...choice, pending } }),
    pending,
  );
});
