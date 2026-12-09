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
