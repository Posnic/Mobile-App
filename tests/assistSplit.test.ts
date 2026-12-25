import { test } from "node:test";
import assert from "node:assert/strict";
import {
  splitInputError,
  splitPreview,
  balancedAllocation,
} from "../src/services/assistSplit";
import { tenderPreview } from "../src/services/assistTender";

test("split tenders balance exactly at the outlet precision", () => {
  const bill = { currencyDigits: 2, currency: "INR", total: 0.3 };
  assert.equal(
    splitPreview(bill, { Cash: "0,1", Card: "0.2" })?.parts?.length,
    2,
  );
  assert.equal(
    splitPreview(bill, { Cash: "0.01", Card: "" })?.remaining,
    "0.29",
  );
  for (const amount of ["", "0", "0.001", "-1", "1e-1", "0.31", "0.21"]) {
    assert.equal(
      splitPreview(bill, { Cash: "0.10", Card: amount })?.parts,
      undefined,
    );
  }
  const over = splitPreview(
    { total: 301.5, currencyDigits: 2 },
    { Cash: "135", Card: "200" },
  );
  assert.equal(over?.over, true);
  assert.equal(over?.remaining, "33.50");
  assert.equal(over?.parts, undefined);
  assert.equal(
    balancedAllocation({ ...bill, allocation: { Cash: 0.3 } }),
    false,
  );
  assert.equal(
    tenderPreview({ ...bill, split_draft: { Cash: 1, Card: 2 } }),
    undefined,
  );
  assert.ok(
    splitPreview({ total: 92, currencyDigits: 0 }, { Cash: "51", Card: "41" })
      ?.parts,
  );
  assert.ok(
    splitPreview(
      { total: 1, currencyDigits: 4 },
      { Cash: "0.0001", Card: "0.9999" },
    )?.parts,
  );
});

test("split remainders use minor units and preserve local entries", () => {
  const bill = { currencyDigits: 2, total: 90.02, currency: "INR" };
  for (const [Cash, expected] of [
    ["", ["30.01", "30.01", "30.00"]],
    ["20,25", ["34.89", "34.88"]],
  ] as const) {
    const fields = { Cash, Card: "", Upi: "" };
    const preview = splitPreview(bill, fields)!;
    assert.equal(preview.parts, undefined);
    assert.deepEqual(
      preview.suggestion.map((p) => p.amount),
      expected,
    );
    const filled = Object.fromEntries(
      preview.suggestion.map((p) => [p.method, p.amount]),
    );
    assert.ok(splitPreview(bill, { ...fields, ...filled })?.parts);
  }
  for (const start of [0xde6, 0x1040, 0x17e0]) {
    const Cash = String.fromCodePoint(start + 2, start);
    assert.equal(tenderPreview(bill, Cash)?.amount, "20.00");
    assert.deepEqual(
      splitPreview(bill, { Cash, Card: "30", Upi: "" })?.suggestion,
      [{ method: "Upi", amount: "40.02" }],
    );
  }
  for (const Cash of ["0", "90.01", "91", "5,0.0", "1.999", "1e2"]) {
    assert.ok(
      !splitPreview(bill, { Cash, Card: "", Upi: "" })?.suggestion.length,
    );
  }
  assert.equal(
    splitPreview(
      { currencyDigits: 2, total: 90071992547409.9 },
      { Cash: "0.01", Card: "" },
    )?.remaining,
    "90071992547409.89",
  );
  for (const currencyDigits of [-1, 1.5, 5, Infinity]) {
    assert.equal(
      splitPreview({ ...bill, currencyDigits }, { Cash: "", Card: "" }),
      undefined,
    );
  }
});

test("explain why a split cannot be reviewed without flagging unused methods", () => {
  const bill = { currencyDigits: 2, total: 90.02 };
  assert.equal(splitInputError(" ", 2), undefined);
  assert.equal(splitInputError("0.00", 2), "assistSplitPositive");
  assert.equal(splitInputError("90.021", 2), "assistTenderPrecision");
  assert.equal(splitInputError("1.0", 0), "assistTenderPrecision");
  assert.equal(splitInputError("0.0001", 4), undefined);
  const single = splitPreview(bill, { Cash: "90.02", Card: "" });
  assert.equal(single?.singleMethod, true);
  assert.equal(single?.parts, undefined);
  assert.equal(
    splitPreview(bill, { Cash: "90.01", Card: "0.01" })?.singleMethod,
    false,
  );
});

test("a short split offers an exact last-tender adjustment without submitting it", () => {
  for (const currencyDigits of [0, 1, 2, 3, 4]) {
    const bill = { currencyDigits, total: 200 };
    const fields = Object.freeze({
      Cash: "100",
      Card: "50",
      Upi: (50 - 10 ** -currencyDigits).toFixed(currencyDigits),
    });
    const preview = splitPreview(bill, fields)!;
    assert.equal(preview.parts, undefined);
    assert.deepEqual(preview.suggestion, [
      { method: "Upi", amount: (50).toFixed(currencyDigits) },
    ]);
    const adjusted = { ...fields, Upi: preview.suggestion[0]!.amount };
    const balanced = splitPreview(bill, adjusted)!;
    assert.equal(balanced.parts?.length, 3);
    assert.deepEqual(balanced.suggestion, []);
    assert.deepEqual(
      splitPreview(bill, { ...fields, Upi: "51" })?.suggestion,
      [],
    );
  }
  const bill = { total: 12.34, currencyDigits: 2 };
  assert.deepEqual(
    splitPreview(bill, { Cash: "10,2", Card: "2" })?.suggestion,
    [{ method: "Card", amount: "2.14" }],
  );
  assert.equal(splitPreview(bill, { Cash: "10", Card: "0.001" }), undefined);
});
