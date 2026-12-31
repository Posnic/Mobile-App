import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import {
  cashStatusRequest,
  receiptReturnFields,
} from "../src/services/receiptReturns";

const history = z.object(receiptReturnFields);
const ref = "RFS" + "0".repeat(24);

test("receipt history keeps unique references without enabling a refund", () => {
  const row = history.parse({
    returnIds: [ref, ref],
    returnJournal: "unneeded",
    canExchange: true,
  });
  assert.deepEqual(row.returnIds, [ref]);
  assert.ok(!row.pendingRefund);
  assert.ok(!("returnJournal" in row));
  assert.ok(!("canExchange" in row));
});

test("unknown refund outcomes stay visible without storing review details", () => {
  const row = history.parse({ pendingRefund: { review: "unneeded" } });
  assert.deepEqual(row, { pendingRefund: true });
  assert.ok(!history.parse({}).pendingRefund);
  assert.equal(history.parse({ returnIds: [""] }).returnIds, undefined);
});

test("only an exact posted cash reference permits a status check", () => {
  const journal = "a".repeat(64);
  const data = {
    pendingRefund: { review: "sensitive" },
    returnIds: [ref],
    cashStatus: { amount: 1050, returnId: ref },
  };
  const receipt = {
    method: "cash",
    total: 2100,
    returnJournal: journal,
    ...history.parse(data),
  };
  assert.deepEqual(cashStatusRequest(receipt), {
    journal,
    returnId: ref,
    amount: 1050,
  });
  for (const patch of [
    { method: "card" },
    { pendingRefund: false },
    { returnJournal: undefined },
    { returnIds: [] },
    { total: 1049 },
    { cashStatus: undefined },
  ]) {
    assert.equal(cashStatusRequest({ ...receipt, ...patch }), null);
  }
  for (const amount of [0, -1, 1.2, "1050", Number.MAX_SAFE_INTEGER + 1]) {
    const row = history.parse({
      ...data,
      cashStatus: { amount, returnId: ref },
    });
    assert.equal(row.cashStatus, undefined);
    assert.equal(row.pendingRefund, true);
  }
});
