import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cashReturnLines,
  validCashSelection,
} from "../src/services/cashReturnLines";

const line = {
  name: "Tea",
  returnKey: "tea",
  quantity: 3,
  returnableQuantity: 1,
};
const input = { key: "tea", quantity: 1, damaged: false };
test("use only remaining whole units and reject inconsistent balances", () => {
  assert.equal(cashReturnLines([line])[0]?.quantity, 1);
  for (const returnableQuantity of [undefined, 0, -1, 0.5, 4]) {
    assert.deepEqual(cashReturnLines([{ ...line, returnableQuantity }]), []);
  }
  assert.deepEqual(cashReturnLines([line, line]), []);
  assert.deepEqual(cashReturnLines([{ ...line, quantity: 1.5 }]), []);
});
test("do not submit extra quantities, stale line keys, duplicates or unsupported damage", () => {
  const eligible = cashReturnLines([line]);
  const quick = cashReturnLines([{ ...line, quickSale: true }]);
  assert.equal(validCashSelection(quick, [input], true), true);
  assert.equal(
    validCashSelection(quick, [{ ...input, damaged: true }], true),
    false,
  );
  assert.equal(validCashSelection(eligible, [input]), true);
  assert.equal(
    validCashSelection(eligible, [{ ...input, damaged: true }], true),
    true,
  );
  assert.equal(
    validCashSelection(
      eligible,
      [{ ...input, damaged: true, quantity: 2 }],
      true,
    ),
    false,
  );
  for (const selection of [
    [],
    [input, input],
    [{ ...input, key: "other" }],
    [{ ...input, quantity: 2 }],
    [{ ...input, quantity: 0 }],
    [{ ...input, damaged: true }],
  ]) {
    assert.equal(validCashSelection(eligible, selection), false);
  }
});
