import test from "node:test";
import assert from "node:assert/strict";
import {
  checkReportReply,
  comparisonScale,
  reportCsv,
  profitSteps,
  reportFields,
  reportValue,
} from "../src/services/assistReport";
const chart = {
  version: 1,
  title: "Profit",
  currencyDigits: 3,
  chartColumn: 1,
  columns: ["Component", "Impact"],
  rows: [
    ["Sales", 1.005],
    ["Costs", -2.005],
  ],
  stats: [
    ["Previous", "0.500"],
    ["Current", "-0.500"],
    ["Change", "-1.000"],
  ],
  waterfall: { start: 0.5, end: -0.5, unit: "KWD", period: "December" },
};
const table = {
  version: 1,
  title: "Breakdown",
  currencyDigits: 3,
  currency: "KWD",
  layout: "profitReconciliation",
  groupColumns: [1, 2],
  columns: ["Component", "Previous", "Current", "Impact"],
  rows: [
    ["Sales", 1, 2.005, 1.005],
    ["Costs", 0.5, 2.505, -2.005],
    ["Total", 0.5, -0.5, -1],
  ],
};
const profit = {
  scope: {
    previous_from: "2026-11-01",
    previous_to: "2026-11-30",
    from: "2026-12-01",
    to: "2026-12-31",
  },
  presentations: [chart, table],
};
const funnel = {
  presentation: {
    version: 1,
    title: "Conversion",
    layout: "funnel",
    columns: ["Stage", "Quotes", "Share"],
    chartColumn: 1,
    rows: [
      ["Quotes", 5000, "100.0%"],
      ["Invoices", 4999, "99.98%"],
      ["Sales", 1, "0.02%"],
      ["Paid", 0, "0.0%"],
    ],
    stats: [
      ["Sold", "0.02%"],
      ["Paid", "0.0%"],
    ],
  },
};
function rejected(v: object) {
  const reply = checkReportReply({
    ...v,
    answer: "bad",
    link: "/invalid",
  }) as any;
  assert.equal(reply.intent, "report_unavailable");
  assert.equal(reply.presentations, undefined);
  assert.equal(reply.presentation, undefined);
  assert.equal(reply.link, undefined);
  assert.notEqual(reply.answer, "bad");
}
test("profit steps connect across zero and preserve currency precision", () => {
  assert.equal(checkReportReply(profit), profit);
  const [a, b] = reportFields.presentations.parse(profit.presentations)!;
  assert.deepEqual(
    profitSteps(a!)?.map((s) => s.to),
    [0.5, 1.505, -0.5, -0.5],
  );
  assert.equal(reportValue(b!, 3, -1, "?"), "-1.000");
});
test("paired amounts share a zero axis across expenses, a loss and positive sales", () => {
  const b = reportFields.presentations.parse([table])![0]!;
  const scale = comparisonScale(b)!;
  assert.deepEqual(scale.indices, [1, 2]);
  assert.equal(scale.zero, (0.5 / 3.005) * 100);
  assert.deepEqual(scale.bar(-0.5), { start: 0, width: scale.zero });
  assert.equal(scale.bar(0).width, 0);
  assert.equal(scale.bar(2.505).start, scale.zero);
  assert.ok(Math.abs(scale.zero + scale.bar(2.505).width - 100) < 1e-10);
  assert.equal(reportValue(b, 2, -0.5, "?"), "-0.500");
  assert.equal(comparisonScale({ ...b, rows: [["Loss", -4, -1]] })?.zero, 100);
});
test("filtered profit export keeps signed amounts, currency and periods", () => {
  const b = reportFields.presentations.parse([table])![0]!;
  const note = 'Previous "October", current November';
  const csv = reportCsv({ ...b, note }, b.rows.slice(-1), "?");
  assert.ok(
    csv.includes(
      '"Total","0.500","-0.500","-1.000","KWD","Previous ""October"", current November"',
    ),
  );
  assert.ok(!csv.includes("Sales"));
});
test("paired charts reject missing, ambiguous and imprecise values", () => {
  const b = reportFields.presentations.parse([table])![0]!;
  for (const value of [
    null,
    "",
    "1",
    0.0001,
    Infinity,
    NaN,
    Number.MAX_SAFE_INTEGER,
  ])
    assert.equal(comparisonScale({ ...b, rows: [["Sales", value, 1]] }), null);
  for (const groupColumns of [[1, 1], [1], [2, 4], [0, 2], [-1, 2], [1, 2, 3]])
    assert.equal(comparisonScale({ ...b, groupColumns }), null);
  assert.equal(comparisonScale({ ...b, rows: [["Sales", 0, 0]] }), null);
  assert.equal(
    comparisonScale({ ...b, columns: ["Item", "Prior", "Prior"] }),
    null,
  );
  assert.equal(comparisonScale({ ...b, currency: "" }), null);
  assert.equal(comparisonScale({ ...b, chartColumn: 1 }), null);
});
test("profit rejects matching errors on both sides, invalid scope, duplicated currency and swapped expense signs", () => {
  for (const fail of [
    {
      presentations: [
        chart,
        {
          ...table,
          rows: [["Sales", 2, 3.005, 1.005], ...table.rows.slice(1)],
        },
      ],
    },
    { scope: { ...profit.scope, previous_to: profit.scope.from } },
    { presentations: [chart, table, chart, table] },
    { presentations: [chart] },
    {
      presentations: [
        chart,
        {
          ...table,
          rows: [table.rows[0], ["Costs", 0.5, 2.505, 2.005], table.rows[2]],
        },
      ],
    },
    { presentations: [{ ...chart, stats: [] }, table] },
  ])
    rejected({ ...profit, ...fail });
});
test("quote cohorts retain precision and reject false conversion or increasing stages including history", () => {
  assert.equal(checkReportReply(funnel), funnel);
  for (const rows of [
    [...funnel.presentation.rows.slice(0, 3), ["Paid", 2, "0.04%"]],
    [
      funnel.presentation.rows[0],
      ["Invoices", 4999, "100.0%"],
      ...funnel.presentation.rows.slice(2),
    ],
  ])
    rejected({ presentation: { ...funnel.presentation, rows } });
  rejected({ presentation: { ...funnel.presentation, stats: [] } });
});
test("performance summaries reconcile table-first currencies with and without missing costs", () => {
  const summary = {
    version: 1,
    title: "Performance",
    layout: "performanceReview",
    currency: "KWD",
    columns: table.columns,
    rows: [
      ["Sales before tax", "1.000", "2.005", "+1.005"],
      ["Cost of goods", "0.500", "2.505", "+2.005"],
      ["Net profit", "0.500", "-0.500", "-1.000"],
    ],
    stats: [
      ["Sales before tax", "2.005"],
      ["Net profit", "-0.500"],
    ],
  };
  const costGap = {
    ...summary,
    currency: "INR",
    rows: summary.rows.slice(0, 1),
    warning: "Missing costs",
    stats: [summary.stats[0], ["Net profit", "Unavailable"]],
  };
  const drivers = {
    ...chart,
    stats: undefined,
    rows: [
      ["Revenue", 1.005],
      ["Goods cost", -2.005],
    ],
  };
  const result = checkReportReply({
    ...profit,
    presentations: [costGap, summary, drivers],
  }) as any;
  assert.equal(result.presentations[0].warning, "Missing costs");
  assert.equal(result.presentations[2].stats[1][1], "-0.500");
  const health = {
    ...summary,
    columns: ["Measure", "Previous", "Current", "Change"],
  };
  const impact = { ...drivers, columns: ["Component", "Profit impact"] };
  const reviewed = checkReportReply({
    ...profit,
    presentations: [health, impact],
  }) as any;
  assert.equal(reviewed.presentations[1].columns[1], "Profit impact");
  assert.equal(reviewed.presentations[1].stats[1][1], "-0.500");
  rejected({
    ...profit,
    presentations: [
      health,
      {
        ...impact,
        rows: [
          ["Revenue", 1.005],
          ["Goods cost", -2.004],
        ],
      },
    ],
  });
  rejected({
    ...profit,
    presentations: [
      health,
      { ...impact, columns: ["Component", "Profit impact (USD)"] },
    ],
  });
  rejected({
    ...profit,
    presentations: [{ ...chart, columns: impact.columns }, table],
  });
  rejected({
    ...profit,
    presentations: [
      summary,
      {
        ...drivers,
        rows: [
          ["Revenue", 1.006],
          ["Goods cost", -2.006],
        ],
      },
    ],
  });
  rejected({ ...profit, presentations: [summary] });
});

test("profit comparisons and business summaries keep damaged returns separate from expenses", () => {
  const impact = {
    ...chart,
    rows: [
      ["Sales before tax", 1.005],
      ["Cost of goods sold", -2.005],
      ["Damaged returns", -0.125],
      ["Operating expenses", 0.125],
    ],
  };
  const detail = {
    ...table,
    rows: [
      ["Sales before tax", 1, 2.005, 1.005],
      ["Cost of goods sold", 0.5, 2.505, -2.005],
      ["Damaged returns", 0, 0.125, -0.125],
      ["Operating expenses", 0.125, 0, 0.125],
      ["Net profit", 0.375, -0.625, -1],
    ],
  };
  const drivers = {
    ...impact,
    waterfall: { ...chart.waterfall, start: 0.375, end: -0.625 },
    stats: [
      ["Previous", "0.375"],
      ["Current", "-0.625"],
      ["Change", "-1.000"],
    ],
  };
  const pair = { ...profit, presentations: [drivers, detail] };
  assert.deepEqual(checkReportReply(pair), pair);
  const summary = {
    ...table,
    layout: "performanceReview",
    groupColumns: undefined,
    rows: [
      ["Sales before tax", "1.000", "2.005", "+1.005"],
      ["Cost of goods", "0.500", "2.505", "+2.005"],
      ["Damaged returns", "0.000", "0.125", "+0.125"],
      ["Operating expenses", "0.125", "0.000", "-0.125"],
      ["Net profit", "0.375", "-0.625", "-1.000"],
    ],
    stats: [
      ["Sales before tax", "2.005"],
      ["Net profit", "-0.625"],
    ],
  };
  const bridge = {
    ...drivers,
    stats: undefined,
    rows: [["Revenue", 1.005], ["Goods cost", -2.005], ...impact.rows.slice(2)],
  };
  const review = checkReportReply({
    ...profit,
    presentations: [summary, bridge],
  }) as any;
  assert.equal(review.presentations[1].stats[1][1], "-0.625");
  detail.rows[2]![3] = -0.124;
  rejected(pair);
  summary.rows[2]![2] = "0.124";
  rejected({ ...profit, presentations: [summary, bridge] });
});

test("profit cards verify the signed margin, labels and currency before display", () => {
  const series = {
    ...chart,
    columns: ["Component", "Profit impact (KWD)"],
    stats: [
      ["Previous net profit", "0.500"],
      ["Current net profit", "-0.500"],
      ["Change", "-1.000"],
      ["Net margin", "50.00% → -24.94%"],
    ],
  };
  const values = {
    ...table,
    rows: [...table.rows.slice(0, 2), ["Net profit", 0.5, -0.5, -1]],
  };
  const reply = { ...profit, presentations: [series, values] };
  assert.equal(checkReportReply(reply), reply);
  for (const [index, label, value] of [
    [0, "Current net profit", "0.500"],
    [3, "Gross margin", "50.00% → -24.94%"],
    [3, "Net margin", "50.00% → 24.94%"],
    [4, "Bonus", "90%"],
  ] as const) {
    const stats = series.stats.slice();
    stats[index] = [label, value];
    rejected({ ...profit, presentations: [{ ...series, stats }, values] });
  }
  rejected({
    ...profit,
    presentations: [
      { ...series, columns: ["Component", "Profit impact (USD)"] },
      values,
    ],
  });
  rejected({
    ...profit,
    presentations: [
      series,
      { ...values, columns: ["Component", "Current", "Previous", "Impact"] },
    ],
  });
});
