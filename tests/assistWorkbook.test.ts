import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { unzipSync, zipSync, strFromU8, strToU8 } from "fflate";
import { readAssistWorkbook } from "../src/services/assistWorkbook";

const original = readFileSync("tests/fixtures/assist-prices.xlsx");
function modify(part: string, update: (xml: string) => string) {
  const archive = unzipSync(original);
  archive[part] = strToU8(update(strFromU8(archive[part]!)));
  return zipSync(archive);
}

test("Excel price review keeps a text SKU and excludes private columns", () => {
  const selection = readAssistWorkbook(original);
  assert.deepEqual(selection.kinds, ["prices"]);
  assert.equal(selection.count, 1);
  assert.equal(
    Buffer.from(selection.encode("prices"), "base64").toString(),
    'itemid,selling_price\r\n"0007","70"',
  );
});

test("refuses ambiguous worksheets, formula prices, styled numeric identifiers and large expanded XML", () => {
  const sheet = "xl/worksheets/sheet1.xml";
  for (const workbook of [
    modify("xl/workbook.xml", (text) =>
      text.replace("</sheets>", "<sheet/></sheets>"),
    ),
    modify(sheet, (text) => text.replace("<v>70</v>", "<f>35+35</f><v>70</v>")),
    modify(sheet, (text) =>
      text.replace(/<c r="C2".*?<\/c>/, '<c r="C2" s="1"><v>7</v></c>'),
    ),
    modify(sheet, (text) => text + " ".repeat(4 * 1024 * 1024)),
  ])
    assert.throws(() => readAssistWorkbook(workbook), /assistWorkbookInvalid/);
});

test("Excel ignores empty formatting rows and preserves original row numbers", () => {
  const bytes = modify("xl/worksheets/sheet1.xml", (text) =>
    text
      .replace(/r="([A-Z]*)2"/g, (_, col) => 'r="' + col + '8"')
      .replace('<row r="8">', '<row r="3"><c r="B3" s="1"/></row><row r="8">'),
  );
  const selection = readAssistWorkbook(bytes);
  assert.equal(selection.count, 1);
  assert.deepEqual(selection.rowNumbers, [8]);
  assert.equal(
    selection.encode("prices"),
    readAssistWorkbook(original).encode("prices"),
  );
});

test("Excel blocks percentages, dates, and unsafe numeric SKUs before upload", () => {
  for (const [column, format, number] of [
    ["B", 9, "0.5"],
    ["B", 10, "0.5"],
    ["B", 14, "45850"],
    ["B", 165, "0.25"],
    ["C", 0, "1234567890123456"],
    ["C", 0, "3E+1"],
    ["C", 0, "1.25"],
  ] as const) {
    const archive = unzipSync(original);
    archive["xl/styles.xml"] = strToU8(
      '<styleSheet><numFmts><numFmt numFmtId="165" formatCode="0.0%"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="' +
        format +
        '"/></cellXfs></styleSheet>',
    );
    const sheet = "xl/worksheets/sheet1.xml";
    archive[sheet] = strToU8(
      strFromU8(archive[sheet]!).replace(
        new RegExp('<c r="' + column + '2".*?</c>'),
        '<c r="' + column + '2" s="1"><v>' + number + "</v></c>",
      ),
    );
    assert.throws(
      () => readAssistWorkbook(zipSync(archive)),
      /assistWorkbookInvalid/,
    );
  }
});

test("sparse Excel prices retain worksheet coordinates for review errors", () => {
  const bytes = modify("xl/worksheets/sheet1.xml", (xml) =>
    xml.replace(/r="([A-Z]*)2"/g, (_, column) => 'r="' + column + '19"'),
  );
  assert.deepEqual(readAssistWorkbook(bytes).rowNumbers, [19]);
});
