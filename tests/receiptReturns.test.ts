import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import {
  cashPreviewLimit,
  isClosedCashReview,
  cashStatusRequest,
  checkedHistory,
  receiptReturnFields,
  linkedReturnIds,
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

test("invalid references without amounts still require a till check", () => {
  const sale = { method: "cash", total: 2100, returnJournal: "a".repeat(64) };
  for (const ids of [[ref, ref], ["bad"], null, "bad", [ref, ""]]) {
    const receipt = checkedHistory({
      ...sale,
      pendingRefund: false,
      returnIds: linkedReturnIds.parse(ids),
    });
    assert.equal(receipt.pendingRefund, true);
    assert.equal(receipt.returnJournal, undefined);
    assert.equal(receipt.returnIds, undefined);
    assert.equal(cashPreviewLimit(receipt), 0);
    assert.equal(cashStatusRequest(receipt), null);
  }
  assert.equal(linkedReturnIds.parse(undefined), undefined);
  assert.deepEqual(linkedReturnIds.parse([]), []);
});

test("an incomplete cash history cannot appear clear for another payment", () => {
  const fresh = {
    method: "cash",
    total: 2100,
    returnJournal: "a".repeat(64),
    returnIds: [],
  };
  for (const evidence of [
    { returnIds: [ref] },
    { cashStatus: { returnId: ref, amount: 1050 } },
    { cashStatus: { returnId: ref, amount: "1050" } },
    { cashStatus: null },
  ]) {
    const held = checkedHistory({ ...fresh, ...history.parse(evidence) });
    assert.equal(held.pendingRefund, true);
    assert.equal(held.returnJournal, undefined);
    assert.equal(cashPreviewLimit(held), 0);
    assert.equal(cashStatusRequest(held), null);
  }
  assert.equal(cashPreviewLimit(checkedHistory(fresh)), 2100);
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
    assert.equal(row.cashStatus, null);
    assert.equal(row.pendingRefund, true);
  }
});

test("cash status accepts only a distinct posting within the remaining balance", () => {
  const second = "RFS" + "1".repeat(24);
  const first = { returnId: ref, amount: 1051 };
  const pending = { returnId: second, amount: 1049 };
  const receipt = {
    total: 2100,
    method: "cash",
    returnJournal: "a".repeat(64),
    ...history.parse({
      returnIds: [ref, second],
      pendingRefund: {},
      cashStatus: pending,
      recordedCash: [first],
    }),
  };
  assert.deepEqual(cashStatusRequest(receipt), {
    journal: receipt.returnJournal,
    ...pending,
  });
  assert.equal(
    cashStatusRequest({ ...receipt, cashStatus: { ...pending, amount: 1050 } }),
    null,
  );
  assert.equal(
    cashStatusRequest({ ...receipt, cashStatus: { returnId: ref, amount: 1 } }),
    null,
  );
  for (const entries of [
    [first, first],
    [first, { ...pending, amount: 1050 }],
    [{ ...first, returnId: "RFS" + "2".repeat(24) }],
    [{ ...first, amount: 0 }],
  ]) {
    const invalid = checkedHistory({
      ...receipt,
      pendingRefund: false,
      ...history.parse({ recordedCash: entries }),
    });
    assert.equal(invalid.pendingRefund, true);
    assert.equal(invalid.returnJournal, undefined);
    assert.equal(invalid.recordedCash, undefined);
    assert.equal(invalid.returnIds, undefined);
    assert.equal(cashStatusRequest(invalid), null);
  }
  const complete = {
    ...receipt,
    pendingRefund: false,
    recordedCash: [first, pending],
    cashStatus: undefined,
  };
  assert.deepEqual(checkedHistory(complete), complete);
  const incomplete = checkedHistory({ ...complete, recordedCash: [pending] });
  assert.equal(incomplete.pendingRefund, true);
  assert.equal(incomplete.returnJournal, undefined);
  assert.deepEqual(incomplete.returnIds, [pending.returnId]);
  assert.deepEqual(incomplete.recordedCash, [pending]);
  assert.equal(cashStatusRequest(incomplete), null);
  assert.equal(cashPreviewLimit(incomplete), 0);
});

test("conflicting reviews show the till warning and preserve earlier proven postings only", () => {
  const other = "RFS" + "1".repeat(24);
  const previous = { returnId: ref, amount: 1050 };
  for (const marker of [true, "unknown", null]) {
    const raw = {
      method: "cash",
      total: 2100,
      returnJournal: "a".repeat(64),
      ...history.parse({
        refundReviewRequired: marker,
        pendingRefund: {},
        cashStatus: { returnId: other, amount: 1050 },
        recordedCash: [previous],
        returnIds: [ref, other],
      }),
    };
    assert.equal(cashStatusRequest(raw), null);
    const held = checkedHistory(raw);
    assert.equal(held.pendingRefund, true);
    assert.equal(held.returnJournal, undefined);
    assert.equal(held.cashStatus, undefined);
    assert.deepEqual(held.recordedCash, [previous]);
    assert.deepEqual(held.returnIds, [ref]);
  }
  const flagOnly = checkedHistory({
    method: "cash",
    total: 2100,
    ...history.parse({ refundReviewRequired: true }),
  });
  assert.equal(flagOnly.pendingRefund, true);
  assert.equal(cashStatusRequest(flagOnly), null);
});

test("verified exchanges reduce the remaining return value without a second cash handover", () => {
  const next = "RFS" + "1".repeat(24);
  const exchange = { returnId: ref, amount: 131, replacementTotal: 1050 };
  const receipt = {
    method: "cash",
    total: 315,
    returnJournal: "source",
    returnIds: [ref],
    recordedExchanges: [exchange],
  };
  assert.equal(cashPreviewLimit(receipt), 184);
  assert.deepEqual(linkedReturnIds.parse([ref, next]), [ref, next]);
  const duplicated = checkedHistory({
    ...receipt,
    returnIds: linkedReturnIds.parse([ref, ref]),
  });
  assert.equal(duplicated.returnJournal, undefined);
  assert.equal(cashPreviewLimit(duplicated), 0);
  const overlapping = checkedHistory({
    ...receipt,
    recordedCash: [{ returnId: ref, amount: 131 }],
  });
  assert.equal(overlapping.returnJournal, undefined);
  assert.equal(cashPreviewLimit(overlapping), 0);
  assert.equal(
    cashPreviewLimit({ ...receipt, recordedExchanges: undefined }),
    0,
  );
  assert.equal(
    cashPreviewLimit({
      ...receipt,
      returnIds: [ref, next],
      recordedCash: [{ returnId: next, amount: 184 }],
    }),
    0,
  );
  assert.equal(
    cashStatusRequest({
      ...receipt,
      pendingRefund: true,
      cashStatus: { returnId: ref, amount: 131 },
    }),
    null,
  );
  for (const entries of [
    [exchange, exchange],
    [{ ...exchange, amount: 316 }],
    [{ ...exchange, returnId: next }],
    [{ ...exchange, replacementTotal: 0 }],
    [{ ...exchange, review: "unexpected" }],
  ]) {
    const row = checkedHistory({
      ...receipt,
      ...history.parse({ recordedExchanges: entries }),
    });
    assert.equal(row.returnJournal, undefined);
    assert.equal(row.recordedExchanges, undefined);
    assert.equal(cashPreviewLimit(row), 0);
  }
});

test("only an exact closed cash review can retire the retry button", () => {
  const path = "/mobile/v1/returns/confirm";
  const review = "a".repeat(24);
  const body = { review };
  const error = { code: "cash_review_closed", review, message: "ignored" };
  assert.equal(isClosedCashReview(path, 409, body, { error }), true);
  for (const details of [
    {},
    null,
    { error: { code: "cash_review_closed" } },
    { error: { ...error, review: "b".repeat(24) } },
    { error: { ...error, code: "another_conflict" } },
    { error, returnId: ref },
    { error: { ...error, amount: 100 } },
  ])
    assert.equal(isClosedCashReview(path, 409, body, details), false);
  for (const status of [200, 400, 403, 500, 503])
    assert.equal(isClosedCashReview(path, status, body, { error }), false);
  assert.equal(
    isClosedCashReview(path, 409, { ...body, other: true }, { error }),
    false,
  );
  assert.equal(
    isClosedCashReview("/mobile/v1/returns/preview", 409, body, { error }),
    false,
  );
});
