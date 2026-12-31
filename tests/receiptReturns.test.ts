import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { receiptReturnFields } from "../src/services/receiptReturns";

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
