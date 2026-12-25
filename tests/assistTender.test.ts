import { test } from "node:test";
import assert from "node:assert/strict";
import { revisedTender, tenderPreview } from "../src/services/assistTender";

import { pendingCheckout } from "../src/services/assistCheckoutMarker";

test("unreadable checkout markers cannot become retry requests", () => {
  const valid = {
    cash_review: "abcd".repeat(6),
    revision: 2,
    cash_received: "100.50",
  };
  assert.deepEqual(pendingCheckout(JSON.stringify(valid)), valid);
  for (const raw of [
    "{",
    "null",
    "[]",
    "",
    ...[
      { revision: -1 },
      { cash_review: "" },
      { cash_received: "1e4" },
      { currencyDigits: 300 },
    ].map((fields) => JSON.stringify({ ...valid, ...fields })),
  ]) {
    assert.equal(pendingCheckout(raw), null);
  }
});
import { prepareCart, quantityValue } from "../src/services/assistCart";
test("cart edits keep exact IDs, normalize quantities and never send names or prices", () => {
  const row = { id: "a".repeat(24), name: "1 x Other", qty: "१,२५", price: 10 };
  assert.deepEqual(prepareCart([row], "١٠٫٢٥"), {
    lines_text: "1.25 x " + row.id,
    discount_percent: 10.25,
  });
  for (const v of ["0", "-1", "1e2", "1.0005", "1000", "1\n2", ""])
    assert.equal(quantityValue(v), undefined);
  for (const v of ["-1", "101", "10.001", "", "10%"])
    assert.equal(prepareCart([row], v), undefined);
  for (const rows of [
    [],
    [row, row],
    [{ ...row, id: "123" }],
    [{ ...row, qty: "0" }],
  ])
    assert.equal(prepareCart(rows, "0"), undefined);
});
const bill = { currency: "INR", currencyDigits: 2, total: 301.5 };
test("cash revisions preserve corrections and recheck the total in minor units", () => {
  const prior = { cash_review: "a", receipt_summary: { ...bill, total: 40 } };
  const next = {
    ...prior,
    revision: 1,
    receipt_summary: { ...bill, total: 120 },
  };
  for (const text of ["", "100", "١٥٠٫٠٠", "1e5", "40.00"]) {
    const input = revisedTender(prior, next, text);
    assert.equal(input, text);
    const result = tenderPreview(next.receipt_summary, input);
    assert.equal(
      result?.problem,
      !text || text === "1e5"
        ? "invalidAmount"
        : text === "١٥٠٫٠٠"
          ? undefined
          : "insufficientCash",
    );
  }
  assert.equal(revisedTender(prior, next), undefined);
  const spoken = { ...prior, receipt_summary: { ...bill, proposed_cash: 500 } };
  assert.equal(revisedTender(spoken, next), "500");
  assert.equal(revisedTender(spoken, next, ""), "");
});

test("cash never follows another cart, customer, currency, payment type or skipped revision", () => {
  const cash = {
    cash_review: "a",
    receipt_summary: { ...bill, customer_id: "one" },
  };
  const next = { ...cash, revision: 1 };
  for (const patch of [
    { cash_review: "b" },
    { revision: 0 },
    { revision: 2 },
    { receipt_summary: undefined },
  ])
    assert.equal(revisedTender(cash, { ...next, ...patch }, "500"), undefined);
  for (const patch of [
    { currencyDigits: 3 },
    { currency: "EUR" },
    { customer_id: "two" },
    { credit: true },
    { payment_method: "Card" as const },
    { allocation: { Cash: 20 } },
    { split_draft: { Cash: 10 } },
  ]) {
    const receipt_summary = { ...cash.receipt_summary, ...patch };
    assert.equal(
      revisedTender(cash, { ...next, receipt_summary }, "500"),
      undefined,
    );
    assert.equal(
      revisedTender({ ...cash, receipt_summary }, next, "500"),
      undefined,
    );
  }
});

test("cash preview uses exact decimal amounts and local keyboards", () => {
  for (const raw of ["500", "५००.००", "٥٠٠٫٠٠", "500,00"]) {
    const p = tenderPreview(bill, raw);
    assert.equal(p?.amount, "500.00");
    assert.equal(p?.change, "198.50");
  }
  assert.equal(tenderPreview(bill)?.amount, "301.50");
  assert.equal(tenderPreview(bill, "")?.problem, "invalidAmount");
  assert.equal(tenderPreview(bill, "")?.amount, undefined);
  assert.equal(tenderPreview(bill, "301.50")?.change, "0.00");
  assert.equal(tenderPreview({ ...bill, total: 0.29 }, "0.30")?.change, "0.01");
  assert.equal(
    tenderPreview({ ...bill, total: 3, currencyDigits: 0 }, "4")?.change,
    "1",
  );
  assert.equal(
    tenderPreview({ ...bill, total: 3.467, currencyDigits: 3 }, "4")?.change,
    "0.533",
  );
  assert.equal(
    tenderPreview({ ...bill, total: 1.0123, currencyDigits: 4 }, "2")?.change,
    "0.9877",
  );
});
test("invalid and short payments stay unconfirmed", () => {
  for (const raw of [
    "-1",
    "5e3",
    "500.000",
    "1,000.00",
    "500.",
    "9007199254740992",
    " ",
  ])
    assert.equal(tenderPreview(bill, raw)?.problem, "invalidAmount");
  assert.equal(tenderPreview(bill, "301.49")?.problem, "insufficientCash");
  assert.equal(tenderPreview(bill, "301.49")?.change, "0.01");
  assert.equal(
    tenderPreview({ ...bill, total: 300, currencyDigits: 0 }, "300.0")?.problem,
    "invalidAmount",
  );
  assert.equal(
    tenderPreview({ ...bill, total: 1.234 })?.problem,
    "invalidAmount",
  );
});
test("cash proposed in chat is visible and editable, never added to credit or split payments", () => {
  const proposal = { ...bill, proposed_cash: 500 };
  assert.equal(tenderPreview(proposal)?.raw, "500");
  assert.equal(tenderPreview(proposal, "")?.problem, "invalidAmount");
  assert.equal(tenderPreview(proposal, "400")?.change, "98.50");
  assert.equal(tenderPreview({ ...bill, credit: true }, "400"), undefined);
  assert.equal(
    tenderPreview({ ...bill, allocation: [100, 201.5] }, "400"),
    undefined,
  );
});
