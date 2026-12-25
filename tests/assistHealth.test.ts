import test from "node:test";
import assert from "node:assert/strict";
import { checkReportReply, reportFields } from "../src/services/assistReport";
import { verifiedHealthCsv } from "../src/services/assistHealthCsv";

const snapshot_at = "2026-08-01T01:02:03.000Z";
const check = "a".repeat(64);
const summary = {
  version: 1,
  title: "Business performance",
  layout: "performanceReview",
  currency: "KWD",
  columns: ["Measure", "Previous", "Current", "Change"],
  rows: [["Sales before tax", "1.000", "3.000", "+2.000"]],
  stats: [
    ["Sales before tax", "3.000"],
    ["Net profit", "Unavailable"],
  ],
  warning: "Missing purchase costs",
};
const stock = {
  version: 1,
  layout: "visitHistory",
  title: "Current inventory",
  snapshot_at,
  columns: ["Measure", "Value"],
  rows: [
    ["Purchase cost", "KWD 5.000"],
    ["Retail value", "KWD 8.000"],
    ["Excluded from cost", "0"],
    ["Excluded from retail", "0"],
  ],
};
const balances = {
  version: 1,
  layout: "visitHistory",
  title: "Receivables and payables",
  snapshot_at,
  columns: [
    "Age",
    "Currency",
    "Sales bills",
    "Receivable",
    "Purchases",
    "Payable",
  ],
  rows: [
    ["1-30 days", "KWD", 1, "0.101", 0, "0.000"],
    ["31-60 days", "KWD", 1, "0.209", 1, "0.400"],
  ],
  stats: [
    ["Receivable · KWD", "0.310"],
    ["Payable · KWD", "0.400"],
  ],
};
const reply = {
  intent: "business_health",
  snapshot_at,
  complete: true,
  presentations: [summary, stock, balances],
};
const intent = (input: unknown) =>
  (checkReportReply(input) as { intent: string }).intent;
test("health reports keep live balances separate when profit costs are missing", () => {
  assert.equal(intent(reply), "business_health");
  assert.equal(
    intent({
      ...reply,
      presentations: [summary, { ...balances, rows: [], stats: [] }],
    }),
    "business_health",
  );
  assert.equal(
    intent({ ...reply, complete: false, presentations: [summary, stock] }),
    "business_health",
  );
});
test("health reports suppress stale and inconsistent sections as a unit", () => {
  for (const presentations of [
    [summary, stock],
    [summary, stock, { ...balances, snapshot_at: "2026-08-01T02:02:03.000Z" }],
    [summary, stock, stock, balances],
    [summary, { ...stock, rows: stock.rows.slice(1) }, balances],
    [
      summary,
      stock,
      {
        ...balances,
        stats: [["Receivable · KWD", "0.311"], balances.stats[1]],
      },
    ],
    [
      summary,
      stock,
      { ...balances, rows: [...balances.rows, balances.rows[0]] },
    ],
    [
      summary,
      stock,
      { ...balances, rows: [["1-30 days", "KWD", 0, "0.310", 1, "0.400"]] },
    ],
  ])
    assert.equal(intent({ ...reply, presentations }), "report_unavailable");
});
test("inventory figures retain their currency, precision and exclusion labels", () => {
  const inventory = (rows: string[][], complete = true) =>
    intent({
      ...reply,
      complete,
      presentations: [summary, { ...stock, rows }, balances],
    });
  const rows = (cost: string, retail: string) => [
    ["Purchase cost", cost],
    ["Retail value", retail],
    ...stock.rows.slice(2),
  ];
  for (const values of [
    rows("KWD 5.000", "USD 8.000"),
    rows("KWD 5.000", "KWD 8.00"),
    rows("KWD 5.000", "KWD -8.000"),
    rows("Unavailable", "KWD 8.000"),
    rows("KWD 5.000", "KWD 8.0000x"),
    [stock.rows[1]!, stock.rows[0]!, ...stock.rows.slice(2)],
  ])
    assert.equal(inventory(values), "report_unavailable");
  const partial = [
    ["Known cost", "Unavailable"],
    ["Known retail", "KWD 8.000"],
    ["Excluded from cost", "3"],
    ["Excluded from retail", "1"],
  ];
  assert.equal(inventory(partial, false), "business_health");
  assert.equal(inventory(partial), "report_unavailable");
  assert.equal(
    inventory([stock.rows[0]!, ...partial.slice(1)], false),
    "report_unavailable",
  );
  assert.equal(inventory(rows("JPY 5", "JPY 8")), "business_health");
  assert.equal(inventory(rows("CLF 5.0000", "CLF 8.0000")), "business_health");
});
test("receivables and payables use the same precision within each currency", () => {
  const mixed = {
    ...balances,
    rows: [["1-30 days", "KWD", 1, "0.310", 1, "0.40"]],
    stats: [balances.stats[0], ["Payable · KWD", "0.40"]],
  };
  assert.equal(
    intent({ ...reply, presentations: [summary, stock, mixed] }),
    "report_unavailable",
  );
});
test("health CSV requires the checked table values and the original verification code", () => {
  const views = reportFields.presentations.parse(reply.presentations)!;
  const tables = views.map(({ snapshot_at, ...v }) => v);
  const data = { tables, check, checkedAt: snapshot_at };
  const csv = verifiedHealthCsv({ data }, check, views);
  assert.ok(csv.includes('"KWD","31-60 days · Receivable","","0.209"'));
  assert.ok(csv.includes('"KWD","31-60 days · Payable","","0.400"'));
  assert.throws(() => verifiedHealthCsv({ data }, "b".repeat(64), views));
  assert.throws(() =>
    verifiedHealthCsv(
      { data: { ...data, tables: tables.slice(1) } },
      check,
      views,
    ),
  );
  assert.throws(() =>
    verifiedHealthCsv(
      {
        data: {
          ...data,
          tables: [...tables.slice(0, 2), { ...tables[2], rows: [] }],
        },
      },
      check,
      views,
    ),
  );
});
