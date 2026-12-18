import { test } from "node:test";
import assert from "node:assert/strict";
import { splitPreview, balancedAllocation } from "../src/services/assistSplit";
import { tenderPreview } from "../src/services/assistTender";

test("split tenders balance exactly at the outlet precision", () => {
  const bill = { currencyDigits: 2, currency: "INR", total: 0.3 };
  assert.equal(splitPreview(bill, { Cash: "0,1", Card: "0.2" })?.parts?.length, 2);
  assert.equal(splitPreview(bill, { Cash: "0.01", Card: "" })?.remaining, "0.29");
  for (const amount of ["", "0", "0.001", "-1", "1e-1", "0.31", "0.21"]) {
    assert.equal(splitPreview(bill, { Cash: "0.10", Card: amount })?.parts, undefined);
  }
  const over = splitPreview({ total: 301.5, currencyDigits: 2 }, { Cash: "135", Card: "200" });
  assert.equal(over?.over, true);
  assert.equal(over?.remaining, "33.50");
  assert.equal(over?.parts, undefined);
  assert.equal(balancedAllocation({ ...bill, allocation: { Cash: 0.3 } }), false);
  assert.equal(tenderPreview({ ...bill, split_draft: { Cash: 1, Card: 2 } }), undefined);
  assert.ok(splitPreview({total: 92, currencyDigits: 0}, {Cash:"51", Card:"41"})?.parts);
  assert.ok(splitPreview({total: 1, currencyDigits: 4}, {Cash:"0.0001", Card:"0.9999"})?.parts);
});
