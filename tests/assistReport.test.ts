import test from "node:test";
import assert from "node:assert/strict";
import {
  checkForecastReply,
  forecastBasis,
  checkReportReply,
  weekdayBreakdown,
  reportComposition,
  reportCalendar,
  reportTimeline,
  reportScatter,
  unverifiedShares,
  barScale,
  matchingRows,
  reportCsv,
  reportFields,
  reportValue,
  type ReportView,
} from "../src/services/assistReport";

test("stock adjustments retain reason and operator limits and reject incomplete rows", () => {
  const columns = [
    "Item",
    "Outlet time",
    "Reason",
    "Before",
    "After",
    "Change",
    "Item limit",
    "Result",
    "Reason limit",
    "Changed by",
    "Operator limit",
  ];
  const row = [
    "Oil",
    "10:00",
    "Damage",
    100,
    96,
    -4,
    23.5,
    "Above reason limit",
    1,
    "Owner",
    10,
  ];
  const parse = (labels: string[], values: (string | number)[]) =>
    reportFields.presentation.parse({
      version: 1,
      title: "Stock adjustment review",
      layout: "visitHistory",
      columns: labels,
      rows: [values],
    });
  for (const width of [9, 11]) {
    const values = row.slice(0, width);
    assert.deepEqual(parse(columns.slice(0, width), values)?.rows, [values]);
  }
  assert.equal(parse(columns, row.slice(0, 9)), undefined);
  assert.equal(parse([...columns, "Extra"], [...row, 0]), undefined);
});

test("inventory age validates all six cost bands and retains a zero-cost table", () => {
  const source = {
    version: 1,
    title: "Inventory ageing · FIFO estimate",
    currency: "INR",
    currencyDigits: 2,
    currencyColumn: 1,
    chartColumn: 1,
    distribution: true,
    columns: ["Age", "Cost (INR)", "Products"],
    rows: [
      ["0–30 days", 40, 1],
      ["31–60 days", 5.17, 2],
      ["61–90 days", 5.17, 2],
      ["91–180 days", 5.16, 2],
      ["181+ days", 40, 1],
      ["Unknown age", 30, 3],
    ],
    stats: [
      ["Included value", "INR 125.50"],
      ["Products", 5],
      ["Over 180 days", "INR 40.00"],
      ["Unknown age", "INR 30.00"],
    ],
  } as const;
  const parse = (v: unknown) =>
    checkReportReply({ intent: "stock_ageing", presentation: v }) as {
      intent: string;
      presentation?: ReportView;
    };
  assert.equal(parse(source).intent, "stock_ageing");
  const apiBands = JSON.parse(JSON.stringify(source).replaceAll("–", "-"));
  assert.equal(parse(apiBands).intent, "stock_ageing");
  const clean = JSON.parse(JSON.stringify(source));
  clean.chartColumn = null;
  for (const row of clean.rows) row[1] = 0;
  for (const i of [0, 2, 3]) clean.stats[i][1] = "INR 0.00";
  const retained = reportFields.presentation.parse(parse(clean).presentation);
  assert.equal(retained?.rows.length, 6);
  assert.equal(retained?.chartColumn, undefined);
  for (const change of [
    (v: any) => v.rows.pop(),
    (v: any) => (v.rows[3][1] = 5.17),
    (v: any) => (v.rows[2][2] = 0),
    (v: any) => (v.rows[4][0] = "Unknown age"),
    (v: any) => (v.stats[1][1] = 12),
    (v: any) => (v.stats[3][1] = "INR 0.00"),
    (v: any) => (v.currencyDigits = 3),
    (v: any) => (v.rows[0][1] = 40.001),
  ]) {
    const v = JSON.parse(JSON.stringify(source));
    change(v);
    const denied = parse(v);
    assert.equal(denied.intent, "report_unavailable");
    assert.equal(denied.presentation, undefined);
  }
});

test("inventory age accepts paired whole-day cutoffs and rejects mismatched bands", () => {
  const make = (recent: string, older: string) => ({
    version: 1,
    title: "Inventory ageing · FIFO estimate",
    currency: "INR",
    currencyDigits: 2,
    currencyColumn: 1,
    chartColumn: 1,
    distribution: true,
    columns: ["Age", "Cost (INR)", "Products"],
    rows: [
      [recent, 42.33, 2],
      [older, 41.17, 2],
      ["Unknown age", 10, 1],
    ],
    stats: [
      ["Included value", "INR 93.50"],
      ["Products", 3],
      [older, "INR 41.17"],
      ["Unknown age", "INR 10.00"],
    ],
  });
  const parse = (presentation: unknown) =>
    checkReportReply({ intent: "stock_ageing", presentation }) as {
      intent: string;
      presentation?: ReportView;
    };
  for (const [first, second] of [
    ["Up to 90 days", "Over 90 days"],
    ["Under 90 days", "At least 90 days"],
    ["Under 1 day", "At least 1 day"],
  ] as const) {
    const input = make(first, second);
    const result = parse(input);
    assert.equal(result.intent, "stock_ageing");
    const view = reportFields.presentation.parse(result.presentation);
    assert.ok(view);
    assert.deepEqual(view.rows, input.rows);
    assert.ok(reportCsv(view, view.rows, "N/A").includes(second));
  }
  const badTotal = make("Under 90 days", "At least 90 days");
  badTotal.rows[0]![1] = 42.34;
  const badLabel = make("Up to 90 days", "Over 90 days");
  badLabel.stats[2]![0] = "At least 90 days";
  for (const input of [
    badTotal,
    badLabel,
    make("Up to 90 days", "At least 90 days"),
    make("Under 90 days", "Over 90 days"),
    make("Under 90 days", "At least 91 days"),
    make("Up to 0 days", "Over 0 days"),
    make("Up to 1 days", "Over 1 days"),
  ]) {
    const result = parse(input);
    assert.equal(result.intent, "report_unavailable");
    assert.equal(result.presentation, undefined);
  }
});

test("daily and hourly transaction plots accept dated sales without monthly coverage flags", () => {
  for (const timeAxis of ["day", "hour"]) {
    const v: ReportView = {
      version: 1,
      title: "Sales",
      columns: ["Period", "Sales", "Transactions"],
      timeAxis,
      chartColumn: 1,
      scatterColumn: 2,
      rows: [1, 2, 4].map((i) => [
        timeAxis === "day" ? "2026-01-0" + i : "0" + i + ":00",
        i * 7,
        i,
      ]),
    };
    assert.deepEqual(
      reportScatter(v)?.points.map((p) => p.x),
      [0.25, 0.5, 1],
    );
    assert.equal(
      reportScatter({ ...v, rows: v.rows.map((row) => [...row, "Partial"]) }),
      null,
    );
    assert.equal(
      reportScatter({ ...v, rows: v.rows.map((row) => [row[0]!, row[1]!, 1]) }),
      null,
    );
  }
});

test("bill and sales comparison retains coincident periods and exact source rows", () => {
  const view: ReportView = {
    version: 1,
    title: "Sales",
    columns: ["Month", "Sales (KWD)", "Bills", "Period"],
    chartColumn: 1,
    scatterColumn: 2,
    timeAxis: "month",
    rows: [
      ["2026-01", 1.125, 2, "Full"],
      ["2026-02", 0, 0, "Full"],
      ["2026-03", 0, 0, "Full"],
      ["2026-04", 9, 2, "Full"],
      ["2026-05", -3, 1, "Full"],
    ],
  };
  const plot = reportScatter(view);
  assert.ok(plot);
  assert.deepEqual(
    plot.points.map((p) => p.x),
    [1, 0, 0, 1, 0.5],
  );
  assert.deepEqual(
    plot.points.map((p) => p.y),
    [0.65625, 0.75, 0.75, 0, 1],
  );
  assert.ok(plot.points.every((p) => !p.connected));
  assert.equal(plot.pick(200, 65, 200, 100), 0);
  assert.equal(plot.pick(200, 0, 200, 100), 3);
  assert.equal(plot.pick(0, 75, 200, 100), 1);
  assert.equal(plot.pick(0, 75, 200, 100, 1), 2);
  assert.equal(plot.pick(0, 75, 200, 100, 2), 1);
  assert.equal(plot.pick(NaN, 0, 200, 100), null);
  assert.equal(plot.pick(100, 100, 200, 100), 4);
});

test("monthly and weekly lines never join a partial period to a complete one", () => {
  for (const timeAxis of ["month", "week"] as const) {
    const v: ReportView = {
      version: 1,
      title: "Sales",
      columns: ["Period starting", "Sales", "Bills", "Period"],
      chartColumn: 1,
      timeAxis,
      rows: ["Partial", "Full", "Full", "Partial"].map((status, i) => [
        timeAxis === "month"
          ? "2026-0" + (i + 1)
          : "2026-01-" + String(5 + i * 7).padStart(2, "0"),
        [900, 0, 55, 300][i]!,
        i === 1 ? 0 : 1,
        status,
      ]),
    };
    const timeline = reportTimeline(v)!;
    assert.deepEqual(
      timeline.points.map((p) => p.connected),
      [false, false, true, false],
    );
    assert.deepEqual(
      timeline.points.map((p) => p.value),
      [900, 0, 55, 300],
    );
    assert.equal(timeline.inspect(0), 0);
    assert.equal(timeline.inspect(1), 3);
  }
});

test("incomplete or ambiguous bill comparisons fall back to the original timeline", () => {
  const v: ReportView = {
    version: 1,
    title: "Sales",
    columns: ["Month", "Sales", "Bills", "Period"],
    chartColumn: 1,
    scatterColumn: 2,
    timeAxis: "month",
    rows: [
      ["2026-01", 2, 1, "Full"],
      ["2026-02", 3, 2, "Full"],
      ["2026-03", 4, 3, "Full"],
    ],
  };
  for (const bad of [undefined, 0, 1, 3, 99])
    assert.equal(reportScatter({ ...v, scatterColumn: bad }), null);
  for (const count of [-1, 1.5, null, "2", Number.MAX_SAFE_INTEGER + 1]) {
    const invalid = {
      ...v,
      rows: [...v.rows.slice(0, 2), ["2026-03", 4, count, "Full"]],
    };
    assert.equal(reportScatter(invalid), null);
    assert.ok(reportTimeline(invalid));
  }
  assert.equal(
    reportScatter({ ...v, rows: v.rows.map((r) => [r[0]!, r[1]!, 1, "Full"]) }),
    null,
  );
  assert.equal(
    reportScatter({
      ...v,
      rows: v.rows.map((r) => [r[0]!, r[1]!, r[2]!, "Partial"]),
    }),
    null,
  );
  assert.equal(
    reportScatter({
      ...v,
      projection: { month: "2026-05", low: "1", high: "9", value: "4" },
    }),
    null,
  );
});

test("checkout weekday report reconciles every hour and peak before display and export", () => {
  const base = {
    version: 1,
    title: "Traffic",
    columns: ["Hour", "Count"],
    chartColumn: 1,
    rows: [
      ["00:00", 2],
      ["22:00", 2],
    ],
    stats: [
      ["Total", 4],
      ["Peak", 2],
      ["Hours", "00:00, 22:00"],
    ],
    weekdayCounts: [
      [2, null, null, null, null, null, null],
      [null, 1, null, null, null, null, 1],
    ],
  };
  const reply = { intent: "busy_hours", presentation: base };
  assert.equal(checkReportReply(reply), reply);
  const saved = reportFields.presentation.parse(base)!;
  const v = weekdayBreakdown(saved, (k) => k)!;
  assert.deepEqual(v.rows, [
    ["00:00", "assistDay0", 2],
    ["22:00", "assistDay1", 1],
    ["22:00", "assistDay6", 1],
  ]);
  assert.equal(
    weekdayBreakdown(v, (k) => k),
    undefined,
  );
  for (const bad of [
    {
      rows: [
        ["24:00", 2],
        ["22:00", 2],
      ],
    },
    {
      rows: [
        ["00:00", 2],
        ["00:00", 2],
      ],
    },
    {
      rows: [
        ["00:00", 2],
        ["22:00", 3],
      ],
    },
    {
      stats: [
        ["Total", 5],
        ["Peak", 2],
      ],
    },
    {
      stats: [
        ["Total", 4],
        ["Peak", 3],
      ],
    },
    {
      stats: [
        ["Total", 4],
        ["Peak", 2],
        ["Hours", "22:00"],
      ],
    },
    { weekdayCounts: base.weekdayCounts.slice(1) },
    { weekdayCounts: base.weekdayCounts.map((row) => row.slice(0, 6)) },
    ...[0, -1, 1.5, "2"].map((n) => ({
      weekdayCounts: [
        [n, null, null, null, null, null, null],
        base.weekdayCounts[1],
      ],
    })),
  ]) {
    const presentation = { ...base, ...bad };
    assert.equal(reportFields.presentation.parse(presentation), undefined);
    assert.deepEqual(
      checkReportReply({ ...reply, presentation }),
      assertUnavailable(),
    );
  }
  function assertUnavailable() {
    return {
      intent: "report_unavailable",
      conversation_id: undefined,
      answer:
        "Report unavailable. The figures could not be reconciled. Refresh the report before using these numbers.",
    };
  }
});

const outlook: ReportView = {
  version: 1,
  title: "Sales outlook · INR",
  currency: "INR",
  currencyDigits: 2,
  timeAxis: "month",
  chartColumn: 1,
  columns: ["Month", "Actual (INR)", "Bills", "Past estimate"],
  rows: [
    ["2024-08", 310, 1, "—"],
    ["2024-09", 300, 1, "—"],
    ["2024-10", 310, 1, "—"],
    ["2024-11", 300, 1, "—"],
    ["2024-12", 310, 1, "310.00"],
    ["2025-01", 318, 1, "310.00"],
  ],
  stats: [
    ["Estimate · 2025-03", "312.70"],
    ["Mean absolute error", "4.00"],
    ["Historical checks", 2],
    ["Days forecast", 31],
  ],
  projection: {
    month: "2025-03",
    value: "312.70",
    low: "304.70",
    high: "320.70",
  },
};
test("forecast details verify the skipped month and reject incomplete evidence", () => {
  const next = forecastBasis(outlook, 6)!;
  assert.deepEqual(
    next.samples.map((s) => s.month),
    ["2024-11", "2024-12", "2025-01"],
  );
  assert.equal(next.total, "928.00");
  assert.equal(next.days, 92);
  assert.equal(next.targetDays, 31);
  assert.equal(next.omitted, "2025-02");
  assert.equal(next.result, "312.70");
  assert.deepEqual(next.worst, { month: "2025-01", amount: "8.00" });
  const past = forecastBasis(outlook, 4)!;
  assert.equal(past.omitted, "2024-11");
  assert.equal(past.total, "920.00");
  assert.equal(past.result, "310.00");
  for (const position of [-1, 0, 1, 2, 3, 4.5, 7])
    assert.equal(forecastBasis(outlook, position), null);
  const tampered = structuredClone(outlook);
  tampered.rows[0]![1] = null;
  assert.equal(forecastBasis(tampered, 6), null);
});

test("forecast skips unfinished month and keeps actuals separate in exports", () => {
  const raw = {
    intent: "sales_forecast",
    period: "2025-03",
    presentation: outlook,
  };
  assert.equal(checkForecastReply(raw), raw);
  const sparse = {
    intent: "sales_forecast",
    presentations: [],
    answer: "Insufficient history",
  };
  assert.equal(checkForecastReply(sparse), sparse);
  const series = reportTimeline(outlook)!;
  assert.equal(series.points[5]!.x, 5 / 7);
  assert.deepEqual(series.inspect(6 / 7), {
    label: "2025-02",
    x: 6 / 7,
    next: 6,
  });
  assert.equal(series.inspect(1), 6);
  assert.deepEqual(series.points[6], {
    value: 312.7,
    label: "2025-03",
    x: 1,
    y: (320.7 - 312.7) / 320.7,
    connected: false,
  });
  assert.equal(series.interval!.top, 0);
  const csv = reportCsv(outlook, outlook.rows, "N/A");
  assert.match(csv, /2025-03.*312.70.*304.70.*320.70/);
  assert.doesNotMatch(
    reportCsv(outlook, outlook.rows.slice(0, 1), "N/A"),
    /2025-03|Forecast/,
  );
});
test("an inconsistent forecast suppresses the whole reply", () => {
  for (const change of [
    (v: ReportView) => (v.projection!.low = "0.00"),
    (v: ReportView) => (v.stats![0]![0] = "Estimate · 2025-02"),
    (v: ReportView) => (v.rows[5]![3] = "311.00"),
    (v: ReportView) => (v.rows[3]![2] = 0),
    (v: ReportView) => (v.rows[1]![0] = "2024-08"),
    (v: ReportView) => (v.rows[3]![1] = -1),
    (v: ReportView) => (v.stats![1]![1] = "3.99"),
  ]) {
    const v = structuredClone(outlook);
    change(v);
    assert.equal(reportTimeline(v), null);
    assert.throws(() => reportCsv(v, v.rows, "N/A"));
    assert.equal(reportFields.presentation.parse(v), undefined);
  }
  for (const raw of [
    { period: "2025-02", presentation: outlook },
    { period: "2025-03", presentations: [outlook, outlook] },
  ]) {
    assert.deepEqual(
      checkForecastReply({ ...raw, intent: "sales_forecast", answer: "Wrong" }),
      {
        conversation_id: undefined,
        intent: "forecast_unavailable",
        answer:
          "Forecast unavailable. The figures could not be verified. Run the report again.",
      },
    );
  }
});

const view: ReportView = {
  version: 1,
  title: "Sales",
  columns: ["Day", "Value"],
  chartColumn: 1,
  currencyColumn: 1,
  currencyDigits: 2,
  rows: [
    ["Monday", -5],
    ["Tuesday", 0],
    ["Wednesday", 15],
  ],
};

test("calendar distances preserve gaps, signed values and genuine zeroes", () => {
  const series = reportTimeline({
    ...view,
    timeAxis: "day",
    rows: [
      ["2024-02-28", -5],
      ["2024-02-29", 0],
      ["2024-03-02", 15],
    ],
  });
  assert.deepEqual(
    series?.points.map((p) => [p.x, p.y, p.connected]),
    [
      [0, 1, false],
      [1 / 3, 0.75, true],
      [1, 0, false],
    ],
  );
  assert.equal(series?.zero, 0.75);
  assert.equal(series?.inspect(1 / 3), 1);
  assert.deepEqual(series?.inspect(2 / 3), {
    label: "2024-03-01",
    x: 2 / 3,
    next: 2,
  });
  assert.equal(series?.inspect(NaN), null);
  for (const [timeAxis, labels] of [
    ["month", ["2025-12", "2026-01", "2026-03"]],
    ["week", ["2026-01-05", "2026-01-12", "2026-01-26"]],
    ["hour", ["01:00", "02:00", "04:00"]],
  ] as const) {
    const line = reportTimeline({
      ...view,
      timeAxis,
      rows: labels.map((day, i) => [day, i + 1]),
    });
    const missing = { month: "2026-02", week: "2026-01-19", hour: "03:00" };
    assert.deepEqual(line?.inspect(2 / 3), {
      label: missing[timeAxis],
      x: 2 / 3,
      next: 2,
    });
    assert.equal(line?.inspect(1), 2);
    assert.deepEqual(
      line?.points.map((p) => p.connected),
      [false, true, false],
    );
  }
});
test("invalid and missing series never invent a timeline", () => {
  for (const labels of [
    ["2026-02-28", "2026-02-29", "2026-03-01"],
    ["2026-03-01", "2026-03-01", "2026-03-05"],
    ["2026-03-01", "2026-03-05", "2026-03-04"],
    ["2026-03-01", "2026-03-02", null],
  ])
    assert.equal(
      reportTimeline({
        ...view,
        timeAxis: "day",
        rows: labels.map((day, i) => [day, i + 1]),
      }),
      null,
    );
  assert.equal(
    reportTimeline({
      ...view,
      timeAxis: "hour",
      rows: [
        ["00:00", 1],
        ["01:00", null],
        ["02:00", 3],
      ],
    }),
    null,
  );
  assert.equal(reportTimeline(view), null);
});

test("composition verifies minor units, individual shares and rounding", () => {
  const v: ReportView = {
    ...view,
    columns: ["Mode", "Paid", "Share"],
    composition: true,
    currency: "KWD",
    currencyDigits: 3,
    chartColumn: 2,
    percentageColumn: 2,
    rows: ["Card", "Cash", "Credit"].map((x) => [x, "0.015", 33.33]),
  };
  assert.equal(unverifiedShares(v), false);
  assert.equal(
    unverifiedShares({ ...v, rows: [["Cash", "0.015", 100]] }),
    false,
  );
  assert.equal(
    unverifiedShares({ ...v, rows: [["Cash", "0.000", 100]] }),
    true,
  );
  assert.equal(
    barScale({
      ...v,
      rows: [
        ["Cash", "90.000", 10],
        ["Card", "10.000", 90],
      ],
    }),
    null,
  );
  assert.equal(
    unverifiedShares({
      ...v,
      currencyDigits: undefined,
      currencyColumn: undefined,
      percentageColumn: undefined,
    }),
    false,
  );
  const tiny = {
    ...v,
    rows: [
      ["Cash", "0.001", 0],
      ["Card", "99.999", 100],
    ],
  };
  assert.match(reportCsv(tiny, tiny.rows, "—"), /<0\.01%[\s\S]+>99\.99%/);
  const ring = reportComposition(v);
  assert.ok(ring);
  assert.equal(ring.total, "0.045");
  assert.equal(ring.slices[2]?.start, 2 / 3);
  for (const amount of [
    "0.0159",
    "0.016",
    null,
    "-1",
    "1e2",
    "99999999999999999999",
  ]) {
    assert.equal(
      reportComposition({
        ...v,
        rows: [...v.rows.slice(1), ["Cash", amount, 33.33]],
      }),
      null,
    );
  }
  assert.equal(
    reportComposition({
      ...v,
      rows: [
        ["Cash", 1, 90],
        ["Card", 1, 10],
      ],
    }),
    null,
  );
  assert.equal(
    reportComposition({
      ...v,
      rows: [
        ["Cash", 1, 100],
        ["Card", 0, 0],
      ],
    }),
    null,
  );
});
test("report scale keeps credits and debits on opposite sides", () => {
  const scale = barScale(view);
  assert.ok(scale);
  assert.equal(scale.zero, 25);
  assert.deepEqual(scale.bar(-5), { start: 0, width: 25 });
  assert.deepEqual(scale.bar(15), { start: 25, width: 75 });
  for (const x of [null, 0, "1"])
    assert.equal(barScale({ ...view, rows: [["Friday", x]] }), null);
});
test("unsupported or malformed report leaves prose available", () => {
  for (const change of [
    { projection: {} },
    { version: 2 },
    { rows: [["Friday"]] },
    { rows: [["x", Infinity]] },
  ])
    assert.equal(
      reportFields.presentation.parse({ ...view, ...change }),
      undefined,
    );
  assert.deepEqual(
    reportFields.presentation.parse({ ...view, privateField: true }),
    view,
  );
});
test("monetary columns preserve product revenue and cost without rounding counts or percentages", () => {
  const data = {
    version: 1,
    title: "Product gross margin",
    currencyDigits: 3,
    columns: ["Product", "Units", "Revenue", "Cost", "Margin"],
    rows: [["Tea", 2, 20, 19.8, 1]],
    chartColumn: 4,
    percentageColumn: 4,
    currencyColumns: [2, 3],
  };
  const report = reportFields.presentation.parse(data)!;
  assert.deepEqual(
    report.rows[0]!.map((cell, i) => reportValue(report, i, cell, "?")),
    ["Tea", "2", "20.000", "19.800", "1%"],
  );
  assert.deepEqual(matchingRows(report, "19.800", "?"), data.rows);
  for (const change of [
    { currencyColumn: 2 },
    { currencyDigits: undefined },
    ...[[], [0], [1.5], [2, 2], [2, 4], [5]].map((currencyColumns) => ({
      currencyColumns,
    })),
  ]) {
    assert.equal(
      reportFields.presentation.parse({ ...data, ...change }),
      undefined,
    );
  }
});

test("report preserves monetary precision and missing values", () => {
  assert.equal(reportValue(view, 1, 10, "—"), "10.00");
  assert.equal(reportValue(view, 1, 10.123, "—"), "10.123");
  assert.equal(reportValue(view, 1, null, "—"), "—");
  assert.equal(
    reportValue({ ...view, percentageColumn: 1 }, 1, 20, "—"),
    "20%",
  );
});
test("filtered CSV escapes quotes and formula-like labels while preserving signed numbers", () => {
  assert.deepEqual(matchingRows(view, " MON ", "—"), [["Monday", -5]]);
  assert.match(
    reportCsv(view, [[' =SUM("x")', -5]], "—"),
    /"' =SUM\(""x""\)","-5.00"/,
  );
});

test("calendar preserves outlet dates, missing days, explicit zeros and negative values", () => {
  const base: ReportView = {
    version: 1,
    title: "Daily sales",
    columns: ["Date", "Amount"],
    timeAxis: "day",
    chartColumn: 1,
    calendar: { from: "2024-01-31", to: "2024-03-01", preferred: true },
    rows: [
      ["2024-01-31", 0],
      ["2024-02-29", -3.5],
      ["2024-03-01", 1],
    ],
  };
  const parsed = reportFields.presentation.parse(base)!;
  const result = reportCalendar(parsed)!;
  assert.equal(result.preferred, true);
  assert.equal(result.peak, 3.5);
  assert.deepEqual(
    result.months.map((m) => [m.key, m.offset, m.days.length]),
    [
      ["2024-01", 2, 1],
      ["2024-02", 3, 29],
      ["2024-03", 4, 1],
    ],
  );
  assert.deepEqual(result.months[0]!.days[0], { date: "2024-01-31", index: 0 });
  assert.equal(result.months[1]!.days[27]!.index, null);
  assert.equal(result.months[1]!.days[28]!.index, 1);
  for (const change of [
    { calendar: { from: "2024-02-30", to: "2024-03-01" } },
    { calendar: { from: "2022-02-01", to: "2024-03-01" } },
    { timeAxis: "month" },
    { rows: [["2024-03-02", 1]] },
    { rows: [["2024-02-31", 1]] },
    {
      rows: [
        ["2024-02-29", 1],
        ["2024-02-29", 2],
      ],
    },
    { rows: [...base.rows].reverse() },
  ]) {
    const invalid = reportFields.presentation.parse({ ...base, ...change })!;
    assert.equal(reportCalendar(invalid), null);
  }
});
