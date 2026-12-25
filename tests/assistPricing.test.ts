import test from "node:test";
import assert from "node:assert/strict";
import { reconcilesPricing } from "../src/services/assistPricing";

const basket = {
  pricing_version: 1,
  currencyDigits: 2,
  total: 71,
  tax: 6.24,
  rounding: -0.09,
  line_adjustment: 0,
  lines: [
    { qty: 3, unit_price: 19.95, line_total: 65.84, line_tax: 5.99 },
    { qty: 1, unit_price: 5.25, line_total: 5.25, line_tax: 0.25 },
  ],
};

test("mixed taxes reconcile once and whole-unit rounding follows discounts", () => {
  assert.ok(reconcilesPricing(basket));
  assert.ok(
    reconcilesPricing({
      ...basket,
      subtotal: 71.09,
      discount_percent: 10,
      discount_value: 7.11,
      rounding: 0.02,
      total: 64,
    }),
  );
  assert.ok(
    reconcilesPricing({ ...basket, line_adjustment: -0.01, rounding: -0.08 }),
  );
});

test("reject inconsistent or incomplete totals before tender review", () => {
  for (const patch of [
    { pricing_version: 2 },
    { pricing_version: undefined },
    { lines: [] },
    { total: 71.01 },
    { tax: 6.2 },
    { subtotal: 71 },
    { rounding: undefined },
    { rounding: 0.91, total: 72 },
    { discount_value: 1, total: 70 },
    { discount_percent: 5 },
    { line_adjustment: 0.02, rounding: -0.11 },
    { lines: [{ ...basket.lines[0]!, qty: 0 }, basket.lines[1]!] },
    { lines: [{ ...basket.lines[0]!, line_tax: 0 }, basket.lines[1]!] },
    { lines: [{ ...basket.lines[0]!, line_total: 65.841 }, basket.lines[1]!] },
  ])
    assert.equal(
      reconcilesPricing({ ...basket, ...patch }),
      false,
      JSON.stringify(patch),
    );
});

test("allow legacy summaries without pricing and preserve three-decimal amounts", () => {
  assert.ok(reconcilesPricing({ currencyDigits: 2, total: 10 }));
  const bill = {
    ...basket,
    currencyDigits: 3,
    tax: 0,
    rounding: 0,
    total: 1.125,
    lines: [{ qty: 0.5, unit_price: 2.25, line_total: 1.125, line_tax: 0 }],
  };
  assert.ok(reconcilesPricing(bill));
  assert.equal(reconcilesPricing({ ...bill, currencyDigits: 2 }), false);
});
