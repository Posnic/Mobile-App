import { test } from "node:test";
import assert from "node:assert/strict";
import { trainingShop } from "../src/data/training";
import type { Cart } from "../src/domain/types";
import { reprice } from "../src/domain/saleActions";
import { saleBreakdown, totals } from "../src/domain/money";
const make = (): Cart => ({
  id: "checkout",
  createdAt: "",
  details: { discount: { kind: "fixed", value: 200 } },
  lines: ["soap", "bowl"].map((name, i) => ({
    id: name,
    name,
    price: 1000,
    quantity: 1,
    taxInclusive: false,
    taxBps: 500,
    ...(!i ? { details: { discount: { kind: "percent", value: 1000 } } } : {}),
  })),
});
test("item before sale, no price override, tax follows allocated savings", () => {
  const c = make();
  reprice(c, trainingShop);
  assert.deepEqual(totals(c.lines), { total: 1785, tax: 85 });
  assert.deepEqual(
    c.lines.map((l) => l.savings),
    [
      { item: 100, sale: 95 },
      { item: 0, sale: 105 },
    ],
  );
  assert.deepEqual(
    c.lines.map((l) => l.price),
    [1000, 1000],
  );
  delete c.details;
  reprice(c, trainingShop);
  assert.equal(totals(c.lines).total, 1995);
  delete c.lines[0]!.details;
  reprice(c, trainingShop);
  assert.equal(totals(c.lines).total, 2100);
});
test("combined caps, permissions, promotions and old servers fail closed", () => {
  assert.throws(
    () => reprice(make(), { ...trainingShop, discountLimit: 15 }),
    /discountDenied/,
  );
  assert.throws(
    () =>
      reprice(make(), { ...trainingShop, saleActions: { discount: false } }),
    /discountDenied/,
  );
  assert.throws(
    () => reprice(make(), { ...trainingShop, saleActions: undefined }),
    /serverUpgrade/,
  );
  const c = make();
  c.lines[0]!.cataloguePriced = true;
  assert.throws(() => reprice(c, trainingShop), /discountConflict/);
});
test("seller must belong to the current branch and never substitutes the cashier", () => {
  const shop = {
    ...trainingShop,
    saleActions: {
      discount: true,
      required: true,
      people: [{ id: "active", name: "Test" }],
    },
  };
  const c = make();
  assert.throws(() => reprice(c, shop, true), /sellerRequired/);
  c.details!.sellerId = "inactive";
  assert.throws(() => reprice(c, shop, true), /sellerUnavailable/);
  c.details!.sellerId = "active";
  reprice(c, shop, true);
  assert.equal(shop.staffId, trainingShop.staffId);
});
test("rounded fixed savings remain exact across weighed lines", () => {
  const c = make();
  for (const l of c.lines) {
    l.quantityScale = 1000;
    l.quantity = 0.333;
    l.price = 999;
    delete l.details;
    l.taxBps = 0;
  }
  for (let i = 1; i <= 665; i++) {
    c.details!.discount!.value = i;
    reprice(c, trainingShop);
    assert.equal(totals(c.lines).total, 666 - i);
  }
});

test("sale options show shelf prices and add only exclusive tax after discounts", () => {
  for (const [first, second, addedTax] of [
    [false, false, 85],
    [true, false, 45],
    [false, true, 40],
    [true, true, 0],
  ] as const) {
    const cart = make();
    cart.lines[0]!.taxInclusive = first;
    cart.lines[1]!.taxInclusive = second;
    reprice(cart, trainingShop);
    const b = saleBreakdown(cart.lines);
    assert.deepEqual(b, { items: 2000, item: 100, sale: 200, addedTax });
    assert.equal(
      b.items - b.item - b.sale + b.addedTax,
      totals(cart.lines).total,
    );
  }
});
