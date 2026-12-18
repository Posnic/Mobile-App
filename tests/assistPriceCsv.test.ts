import { test } from "node:test";
import assert from "node:assert/strict";
import { readAssistCsv } from "../src/services/assistCsv";

test("price CSV keeps Unicode and leading zeros, and discards unrelated quoted columns", () => {
  const result = readAssistCsv(
    '\uFEFFnotes,selling_price,itemid\r\n"private,\r\nnote",0,"00茶""A"\r\n',
  );
  assert.equal(result.count, 1);
  assert.equal(
    Buffer.from(result.encode("prices"), "base64").toString("utf8"),
    'itemid,selling_price\r\n"00茶""A","0"',
  );
});

test("the review must identify every selected item, price and worksheet row", () => {
  const sheet = readAssistCsv(
    "itemid,selling_price,available_quantity\n003,42,0\n3,80,6",
  );
  const rows = [
    { sku: "003", after: 42, row: 8, stockAfter: 0 },
    { sku: "3", after: 80, row: 14, stockAfter: 6 },
  ];
  assert.ok(sheet.matchesReview(rows, [8, 14]));
  assert.ok(!sheet.matchesReview(rows));
  assert.ok(!sheet.matchesReview(rows.slice(0, 1), [8, 14]));
  for (const patch of [
    { row: 2 },
    { sku: "3" },
    { stockAfter: 1 },
    { after: 24 },
  ])
    assert.ok(
      !sheet.matchesReview([{ ...rows[0]!, ...patch }, rows[1]!], [8, 14]),
    );
});

test("regional Excel prices stay exact and unrelated fields stay local", () => {
  for (const prefix of ["", "\uFEFFsep=;\r\n"]) {
    const sheet = readAssistCsv(
      prefix +
        'itemid;selling_price;"internal;note"\r\n0007;70,50;"omit, this"',
    );
    assert.equal(
      Buffer.from(sheet.encode("prices"), "base64").toString(),
      'itemid,selling_price\r\n"0007","70.50"',
    );
  }
  assert.throws(
    () => readAssistCsv("itemid;selling_price\n0007;1,234"),
    /assistCsvInvalid/,
  );
});

test("ambiguous columns, malformed CSV and oversized imports fail locally", () => {
  for (const csv of [
    "itemid,itemid,selling_price\n1,2,3",
    "itemid,cost\n1,2",
    'itemid,selling_price\n"A"x,5',
    'itemid,selling_price\n"A,5',
    "itemid,selling_price\nA,5,private",
    "itemid,selling_price\nA",
    "itemid,selling_price\n" + "A,5\n".repeat(501),
  ]) {
    assert.throws(() => readAssistCsv(csv), /assistCsvInvalid/);
  }
  assert.equal(
    readAssistCsv("itemid,selling_price\n" + "A,1\n".repeat(500)).count,
    500,
  );
});
