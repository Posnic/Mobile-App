import { z } from "zod";

const scalar = z.union([z.string().max(16000), z.number().finite(), z.null()]);
const rawView = z
  .object({
    version: z.literal(1),
    catalogCount: z.number().int().nonnegative().optional(),
    stockCount: z.number().int().nonnegative().optional(),
    itemIds: z
      .array(z.string().regex(/^[a-f0-9]{24}$/))
      .max(50)
      .optional()
      .catch(undefined),
    snapshot_at: z.string().datetime().optional(),
    orderIds: z.array(z.string()).max(1000).optional().catch(undefined),
    paymentRows: z.array(z.boolean()).max(50).optional().catch(undefined),
    reference: z
      .string()
      .regex(/^[\w/-]{1,120}$/)
      .optional()
      .catch(undefined),
    openPayment: z.boolean().optional().catch(undefined),
    amount: z.string().optional().catch(undefined),
    title: z.string().trim().min(1),
    columns: z.array(z.string().min(1)).min(2).max(11),
    rows: z.array(z.array(scalar).max(11)).max(1000),
    stats: z
      .array(z.tuple([z.string(), scalar]))
      .max(8)
      .optional(),
    note: z.string().optional(),
    warning: z.string().optional(),
    layout: z.string().optional(),
    groupColumns: z.array(z.number().int()).optional(),
    waterfall: z
      .object({
        start: z.number().finite(),
        end: z.number().finite(),
        unit: z.string(),
        period: z.string(),
      })
      .optional(),
    weekdayCounts: z
      .array(z.array(z.number().int().safe().positive().nullable()).length(7))
      .min(1)
      .max(24)
      .optional(),
    chartColumn: z.number().int().optional(),
    scatterColumn: z.number().int().optional().catch(undefined),
    currencyColumn: z.number().int().optional(),
    currencyColumns: z
      .array(z.number().int().positive())
      .min(1)
      .max(10)
      .optional(),
    currencyDigits: z.number().int().min(0).max(4).optional(),
    percentageColumn: z.number().int().optional(),
    composition: z.boolean().optional(),
    currency: z.string().optional(),
    timeAxis: z.string().optional(),
    calendar: z
      .object({
        from: z.string(),
        to: z.string(),
        preferred: z.boolean().optional(),
      })
      .optional()
      .catch(undefined),
    projection: z
      .object({
        month: z.string(),
        value: z.string(),
        low: z.string(),
        high: z.string(),
      })
      .optional(),
  })
  .refine((v) => v.rows.every((r) => r.length === v.columns.length));
export type ReportView = z.infer<typeof rawView>;
function reconciledHours(v: ReportView) {
  const matrix = v.weekdayCounts;
  if (!matrix) return true;
  if (
    v.chartColumn !== 1 ||
    v.columns.length !== 2 ||
    matrix.length !== v.rows.length
  )
    return false;
  let total = 0,
    peak = 0,
    last = "";
  for (const [i, days] of matrix.entries()) {
    const [hour, count] = v.rows[i]!;
    if (
      typeof hour !== "string" ||
      !/^(?:[01]\d|2[0-3]):00$/.test(hour) ||
      hour <= last ||
      typeof count !== "number" ||
      count <= 0 ||
      days.reduce<number>((sum, n) => sum + (n ?? 0), 0) !== count
    )
      return false;
    last = hour;
    total += count;
    peak = Math.max(peak, count);
  }
  const times = v.rows
    .filter((row) => row[1] === peak)
    .map((row) => row[0])
    .join(", ");
  return (
    Number.isSafeInteger(total) &&
    (!v.stats ||
      (v.stats[0]?.[1] === total &&
        v.stats[1]?.[1] === peak &&
        (!v.stats[2] || v.stats[2][1] === times)))
  );
}

const view = rawView
  .refine(verifiedForecast)
  .refine(reconciledHours)
  .refine((v) => {
    const columns = v.currencyColumns;
    if (!columns) return true;
    return (
      v.currencyDigits !== undefined &&
      v.currencyColumn === undefined &&
      new Set(columns).size === columns.length &&
      columns.every((i) => i < v.columns.length && i !== v.percentageColumn)
    );
  });

export function weekdayBreakdown(
  v: ReportView,
  t: (key: string) => string,
): ReportView | undefined {
  if (!v.weekdayCounts || !reconciledHours(v)) return;
  const rows: ReportView["rows"] = [];
  v.weekdayCounts.forEach((days, i) => {
    days.forEach((count, d) => {
      if (count !== null)
        rows.push([v.rows[i]![0]!, t("assistDay" + d), count]);
    });
  });
  return {
    version: 1,
    title: t("assistWeekday"),
    columns: [v.columns[0]!, t("assistWeekday"), v.columns[1]!],
    rows,
    layout: "checkoutWeekday",
  };
}

// Recalculate the provider-independent POS estimate from complete calendar
// months. Keep integer minor units through daily-rate and error rounding.
function verifiedForecast(v: ReportView) {
  const f = v.projection;
  if (!f) return true;
  const digits = v.currencyDigits,
    stats = v.stats;
  if (
    digits === undefined ||
    !v.currency?.trim() ||
    v.title !== "Sales outlook · " + v.currency ||
    v.columns[0] !== "Month" ||
    v.columns[1] !== "Actual (" + v.currency + ")" ||
    v.columns[2] !== "Bills" ||
    v.columns[3] !== "Past estimate" ||
    v.columns.length !== 4 ||
    v.chartColumn !== 1 ||
    v.timeAxis !== "month" ||
    v.composition ||
    v.percentageColumn !== undefined ||
    (v.currencyColumn !== undefined && v.currencyColumn !== 1) ||
    v.rows.length < 6 ||
    v.rows.length > 12 ||
    stats?.length !== 4
  )
    return false;
  const index = (s: unknown) =>
    typeof s === "string" && /^[1-9]\d{3}-(?:0[1-9]|1[0-2])$/.test(s)
      ? Number(s.slice(0, 4)) * 12 + Number(s.slice(5)) - 1
      : NaN;
  const days = (tick: number) =>
    new Date(Date.UTC(Math.floor(tick / 12), (tick % 12) + 1, 0)).getUTCDate();
  const target = index(f.month);
  if (
    !Number.isFinite(target) ||
    stats[0]?.[0] !== "Estimate · " + f.month ||
    stats[1]?.[0] !== "Mean absolute error" ||
    stats[2]?.[0] !== "Historical checks" ||
    stats[3]?.[0] !== "Days forecast" ||
    stats[0]?.[1] !== f.value ||
    stats[2]?.[1] !== v.rows.length - 4 ||
    stats[3]?.[1] !== days(target)
  )
    return false;
  const amounts: bigint[] = [],
    lengths: number[] = [];
  const units = (s: string) => BigInt(s.replace(".", ""));
  const valid = (x: unknown, n: bigint) =>
    typeof x === "string" &&
    x.length <= 18 &&
    /^\d+(?:\.\d+)?$/.test(x) &&
    Number(x).toFixed(digits) === x &&
    Number.isSafeInteger(Number(n)) &&
    units(x) === n;
  const round = (a: bigint, b: bigint) => (a + b / BigInt(2)) / b;
  function predict(i: number, span: number) {
    const start = i - 4;
    const total = amounts[start]! + amounts[start + 1]! + amounts[start + 2]!;
    return round(
      total * BigInt(span),
      BigInt(lengths[start]! + lengths[start + 1]! + lengths[start + 2]!),
    );
  }
  let largest = BigInt(0),
    sum = BigInt(0);
  for (const [i, row] of v.rows.entries()) {
    const [label, n, count, past] = row,
      tick = index(label);
    if (
      tick !== target - v.rows.length - 1 + i ||
      typeof n !== "number" ||
      n < 0 ||
      n * 10 ** digits > Number.MAX_SAFE_INTEGER ||
      Number(n.toFixed(digits)) !== n ||
      typeof count !== "number" ||
      !Number.isSafeInteger(count) ||
      count < 1
    )
      return false;
    const actual = units(n.toFixed(digits));
    amounts.push(actual);
    lengths.push(days(tick));
    if (i < 4) {
      if (past !== "—") return false;
      continue;
    }
    const expected = predict(i, days(tick));
    if (!valid(past, expected)) return false;
    const error = expected > actual ? expected - actual : actual - expected;
    sum += error;
    if (error > largest) largest = error;
  }
  const estimate = predict(amounts.length + 1, days(target));
  return (
    valid(stats[1]?.[1], round(sum, BigInt(amounts.length - 4))) &&
    valid(f.value, estimate) &&
    valid(f.low, estimate > largest ? estimate - largest : BigInt(0)) &&
    valid(f.high, estimate + largest)
  );
}

// The same skipped month separates the three input months from both a
// historical estimate and the next-month forecast. Never fill in a gap.
export function forecastBasis(v: ReportView, position: number) {
  const f = v.projection;
  if (
    !f ||
    !Number.isInteger(position) ||
    position < 4 ||
    position > v.rows.length ||
    !verifiedForecast(v)
  )
    return null;
  const future = position === v.rows.length;
  const end = future ? position : position - 1;
  const target = future ? f.month : String(v.rows[position]![0]);
  const digits = v.currencyDigits!;
  const span = (label: string) =>
    new Date(Date.UTC(+label.slice(0, 4), +label.slice(5), 0)).getUTCDate();
  const money = (minor: bigint) => {
    const s = String(minor).padStart(digits + 1, "0");
    return digits ? s.slice(0, -digits) + "." + s.slice(-digits) : s;
  };
  let total = BigInt(0);
  let days = 0;
  const samples = v.rows.slice(end - 3, end).map(([label, value]) => {
    const month = String(label);
    const amount = Number(value).toFixed(digits);
    const count = span(month);
    total += BigInt(amount.replace(".", ""));
    days += count;
    return { month, amount, count };
  });
  const omitted = new Date(
    Date.UTC(+target.slice(0, 4), +target.slice(5) - 2, 1),
  )
    .toISOString()
    .slice(0, 7);
  const result = future ? f.value : String(v.rows[position]![3]);
  let worst: { month: string; delta: bigint } | undefined;
  if (future) {
    for (const [label, actual, , prior] of v.rows.slice(4)) {
      const diff =
        BigInt(Number(actual).toFixed(digits).replace(".", "")) -
        BigInt(String(prior).replace(".", ""));
      const delta = diff < 0 ? -diff : diff;
      if (!worst || delta > worst.delta)
        worst = { month: String(label), delta };
    }
  }
  return {
    target,
    days,
    samples,
    omitted,
    result,
    total: money(total),
    targetDays: span(target),
    worst: worst && {
      amount: money(worst.delta),
      month: worst.delta > 0 ? worst.month : null,
    },
  };
}

// Validate all currencies before the normal report parser drops optional
// malformed views. A forecast without sufficient history can be prose only.
export function checkForecastReply(raw: unknown) {
  if (!raw || typeof raw !== "object") return raw;
  const r = raw as Record<string, unknown>;
  const parts = r.presentations ?? (r.presentation ? [r.presentation] : []);
  const projected = (x: unknown) =>
    !!x && typeof x === "object" && "projection" in x;
  if (
    r.intent !== "sales_forecast" &&
    !projected(r.presentation) &&
    !(Array.isArray(parts) && parts.some(projected))
  )
    return raw;
  if (
    r.intent === "sales_forecast" &&
    r.presentation == null &&
    (r.presentations == null ||
      (Array.isArray(r.presentations) && !r.presentations.length))
  )
    return raw;
  const codes = new Set<string>();
  if (
    r.intent === "sales_forecast" &&
    !(r.presentation && r.presentations) &&
    Array.isArray(parts) &&
    parts.length > 0 &&
    parts.length <= 20 &&
    parts.every((part) => {
      const result = view.safeParse(part);
      if (
        !result.success ||
        !result.data.projection ||
        result.data.projection.month !== r.period
      )
        return false;
      const currency = result.data.currency!.trim().toUpperCase();
      if (codes.has(currency)) return false;
      codes.add(currency);
      return true;
    })
  )
    return raw;
  return {
    conversation_id: r.conversation_id,
    intent: "forecast_unavailable",
    answer:
      "Forecast unavailable. The figures could not be verified. Run the report again.",
  };
}

export const reportFields = {
  presentation: view.optional().catch(undefined),
  presentations: z.array(view).min(1).max(20).optional().catch(undefined),
};
function conversionRate(count: number, total: number) {
  // The cohort limit is 5,000. Use hundredths when tenths would imply none or all.
  const tenths = Math.round((count * 1000) / total);
  if (count > 0 && count < total && (tenths === 0 || tenths === 1000))
    return (Math.round((count * 10000) / total) / 100).toFixed(2) + "%";
  return (tenths / 10).toFixed(1) + "%";
}

// Only quote_funnel has these fixed stage meanings in the v1 API.
// A generic funnel can have other labels and still needs numeric validation.
function validQuoteLabels(v: ReportView) {
  return (
    v.title === "Quote conversion" &&
    ["Stage", "Quotes", "Share of quotes"].every(
      (label, i) => v.columns[i] === label,
    ) &&
    [
      "Quotes created",
      "Invoiced or sold",
      "Sales posted",
      "Paid in full",
    ].every((label, i) => v.rows[i]?.[0] === label) &&
    ["Quote to sale", "Quote to paid"].every(
      (label, i) => v.stats?.[i]?.[0] === label,
    )
  );
}

function validCohort(v: ReportView) {
  const total = v.rows[0]?.[1];
  if (
    v.layout !== "funnel" ||
    v.columns.length !== 3 ||
    v.chartColumn !== 1 ||
    v.rows.length !== 4 ||
    v.stats?.length !== 2 ||
    typeof total !== "number" ||
    total < 1 ||
    total > 5000 ||
    v.currencyDigits !== undefined ||
    v.percentageColumn !== undefined
  )
    return false;
  let previous = total;
  const labels = new Set<string>();
  for (const [label, count, share] of v.rows) {
    if (
      typeof label !== "string" ||
      !label.trim() ||
      labels.has(label.trim()) ||
      typeof count !== "number" ||
      !Number.isInteger(count) ||
      count < 0 ||
      count > previous ||
      share !== conversionRate(count, total)
    )
      return false;
    previous = count;
    labels.add(label.trim());
  }
  return v.stats.every(
    ([label, value], i) => label.trim() && value === v.rows[i + 2]?.[2],
  );
}

function validBalances(
  views: ReportView[],
  scope: unknown,
  explanation?: Record<string, unknown>,
) {
  if (!scope || typeof scope !== "object" || views.length % 2) return false;
  const dates = ["previous_from", "previous_to", "from", "to"].map((key) => {
    const v = (scope as Record<string, unknown>)[key];
    return typeof v === "string" ? Date.parse(v) : NaN;
  });
  if (
    !dates.every(Number.isFinite) ||
    dates[0]! > dates[1]! ||
    dates[1]! >= dates[2]! ||
    dates[2]! > dates[3]!
  )
    return false;
  const seen = new Set<string>();
  for (let i = 0; i < views.length; i += 2) {
    const a = views[i]!,
      b = views[i + 1]!,
      bridge = a.waterfall,
      d = b.currencyDigits;
    if (
      !bridge ||
      !bridge.unit.trim() ||
      seen.has(bridge.unit) ||
      bridge.unit !== b.currency ||
      d === undefined ||
      a.currencyDigits !== d ||
      a.chartColumn !== 1 ||
      a.columns.length !== 2 ||
      b.columns.length !== 4 ||
      b.layout !== "profitReconciliation" ||
      b.groupColumns?.join(",") !== "1,2" ||
      ![2, 3, 4].includes(a.rows.length) ||
      (a.rows.length === 4 &&
        (b.rows[2]?.[0] !== "Damaged returns" ||
          b.rows[3]?.[0] !== "Operating expenses" ||
          b.rows[4]?.[0] !== "Net profit")) ||
      b.rows.length !== a.rows.length + 1 ||
      !a.stats ||
      a.stats.length < 3 ||
      b.waterfall ||
      a.layout ||
      [a, b].some(
        (v) =>
          v.percentageColumn !== undefined ||
          v.composition ||
          v.projection ||
          v.timeAxis,
      )
    )
      return false;
    seen.add(bridge.unit);
    const factor = 10 ** d;
    const minor = (v: unknown) => {
      if (typeof v !== "number") return NaN;
      const m = Math.round(v * factor);
      return Number.isSafeInteger(m) && m / factor === v ? m : NaN;
    };
    let prior = 0,
      current = 0,
      running = minor(bridge.start);
    for (const [j, row] of b.rows.entries()) {
      const x = minor(row[1]),
        y = minor(row[2]),
        delta = minor(row[3]),
        total = j === a.rows.length;
      const sign = j === 0 || total ? 1 : -1;
      if (
        typeof row[0] !== "string" ||
        !row[0].trim() ||
        ![x, y, delta].every(Number.isSafeInteger) ||
        (y - x) * sign !== delta
      )
        return false;
      if (total) {
        if (
          prior !== x ||
          current !== y ||
          running !== y ||
          bridge.start !== row[1] ||
          bridge.end !== row[2] ||
          !row
            .slice(1)
            .every((n, k) => a.stats?.[k]?.[1] === Number(n).toFixed(d))
        )
          return false;
        if (
          explanation ||
          a.stats.length > 3 ||
          a.columns[1]?.startsWith("Profit impact")
        ) {
          const basis =
            row[0] === "Net profit"
              ? "Net"
              : row[0] === "Gross profit"
                ? "Gross"
                : null;
          if (
            !basis ||
            (basis === "Gross" && a.rows.length !== 2) ||
            a.columns[0] !== "Component" ||
            a.columns[1] !== "Profit impact (" + bridge.unit + ")" ||
            b.columns.join("|") !== "Component|Previous|Current|Impact" ||
            a.stats[0]?.[0] !== "Previous " + basis.toLowerCase() + " profit" ||
            a.stats[1]?.[0] !== "Current " + basis.toLowerCase() + " profit" ||
            a.stats[2]?.[0] !== "Change"
          )
            return false;
          if (explanation) {
            const labels = ["Sales before tax", "Cost of goods sold"];
            if (b.rows[2]?.[0] === "Damaged returns")
              labels.push("Damaged returns");
            if (explanation.includes_cash_book)
              labels.push("Operating expenses");
            if (
              explanation.comparison_metric !==
                (basis === "Gross" ? "gross_profit" : "profit") ||
              labels.length !== a.rows.length ||
              labels.some((label, i) => label !== b.rows[i]?.[0])
            )
              return false;
          }
          const revenue = b.rows[0]!;
          if (minor(revenue[1]) <= 0 || minor(revenue[2]) <= 0) {
            if (a.stats.length !== 3) return false;
            continue;
          }
          const margin = (k: number) => {
            const profit = minor(row[k]),
              sales = BigInt(minor(revenue[k]));
            const scaled = BigInt(Math.abs(profit)) * BigInt(10000);
            const rounded =
              scaled / sales + BigInt((scaled % sales) * BigInt(2) >= sales);
            return (
              (profit < 0 && rounded ? "-" : "") +
              String(rounded / BigInt(100)) +
              "." +
              String(rounded % BigInt(100)).padStart(2, "0") +
              "%"
            );
          };
          if (
            a.stats.length !== 4 ||
            a.stats[3]?.[0] !== basis + " margin" ||
            a.stats[3][1] !== margin(1) + " → " + margin(2)
          )
            return false;
        }
      } else {
        if (row[0] !== a.rows[j]?.[0] || row[3] !== a.rows[j]?.[1])
          return false;
        prior += x * sign;
        current += y * sign;
        running += delta;
        if (![prior, current, running].every(Number.isSafeInteger))
          return false;
      }
    }
  }
  return true;
}

// Business reviews put a formatted summary before each chart. Convert just
// the monetary rows to the same signed bridge used for profit comparisons.
function reviewCharts(views: ReportView[], scope: unknown) {
  const pairs: ReportView[] = [],
    seen = new Set<string>();
  for (let i = 0; i < views.length; i++) {
    const table = views[i]!;
    if (
      table.layout !== "performanceReview" ||
      table.waterfall ||
      !table.currency ||
      seen.has(table.currency) ||
      table.columns.length !== 4
    )
      return null;
    seen.add(table.currency);
    const rows = new Map(table.rows.map((row) => [row[0], row]));
    if (rows.size !== table.rows.length) return null;
    if (!rows.has("Net profit")) {
      if (!table.warning || table.stats?.[1]?.[1] !== "Unavailable")
        return null;
      continue;
    }
    const chart = views[++i],
      digits = chart?.currencyDigits;
    if (
      !chart?.waterfall ||
      digits === undefined ||
      chart.stats ||
      chart.columns[0] !== "Component" ||
      !["Impact", "Profit impact"].includes(chart.columns[1] ?? "") ||
      chart.waterfall.unit !== table.currency
    )
      return null;
    const components = ["Sales before tax", "Cost of goods"];
    const expected = ["Revenue", "Goods cost"];
    for (const label of ["Damaged returns", "Operating expenses"]) {
      if (rows.has(label)) {
        components.push(label);
        expected.push(label);
      }
    }
    const amounts: ReportView["rows"] = [];
    for (const [j, label] of [...components, "Net profit"].entries()) {
      const row = rows.get(label),
        total = j === components.length;
      if (!row || (!total && chart.rows[j]?.[0] !== expected[j])) return null;
      const [x, y, z] = row.slice(1).map((n) => Number(n));
      if (
        x === undefined ||
        y === undefined ||
        z === undefined ||
        row[1] !== x.toFixed(digits) ||
        row[2] !== y.toFixed(digits) ||
        row[3] !== (z > 0 ? "+" : "") + z.toFixed(digits)
      )
        return null;
      amounts.push([
        total ? label : expected[j]!,
        x,
        y,
        total || j === 0 ? z : -z,
      ]);
    }
    const net = amounts[amounts.length - 1]!;
    if (
      table.stats?.[1]?.[1] !== rows.get("Net profit")?.[2] ||
      table.stats?.[0]?.[1] !== rows.get("Sales before tax")?.[2]
    )
      return null;
    chart.stats = net
      .slice(1)
      .map((n, k) => [table.columns[k + 1]!, Number(n).toFixed(digits)]);
    // Validate the derived three-stat pair as a reconciliation. Keep the
    // original review heading for display and export. Standalone profit
    // explanations still require currency and margin statistics.
    pairs.push(
      { ...chart, columns: ["Component", "Impact"] },
      {
        version: 1,
        title: table.title,
        columns: table.columns,
        currency: table.currency,
        currencyDigits: digits,
        layout: "profitReconciliation",
        groupColumns: [1, 2],
        rows: amounts,
      },
    );
  }
  return pairs.length && !validBalances(pairs, scope) ? null : views;
}

const ageingView = z.object({
  version: z.literal(1),
  distribution: z.literal(true),
  currency: z.string(),
  currencyDigits: z.number(),
  currencyColumn: z.number(),
  chartColumn: z.number().nullable(),
  columns: z.array(z.string()),
  stats: z.array(z.tuple([z.string(), z.union([z.string(), z.number()])])),
  rows: z.array(z.tuple([z.string(), z.number(), z.number()])),
});
function verifiedAgeBands(v: z.infer<typeof ageingView>) {
  let bands = [
    "0–30 days",
    "31–60 days",
    "61–90 days",
    "91–180 days",
    "181+ days",
    "Unknown age",
  ];
  let olderLabel = "Over 180 days";
  if (v.rows.length === 3) {
    const match = /^(Up to|Under) ([1-9]\d{0,3}) days?$/.exec(v.rows[0]![0]);
    if (!match) return false;
    const duration = match[2] + (match[2] === "1" ? " day" : " days");
    olderLabel = (match[1] === "Under" ? "At least " : "Over ") + duration;
    bands = [match[1] + " " + duration, olderLabel, "Unknown age"];
  }
  const digits = v.currencyDigits,
    currency = v.currency;
  if (
    v.version !== 1 ||
    v.distribution !== true ||
    v.currencyColumn !== 1 ||
    typeof currency !== "string" ||
    !/^[A-Z]{3}$/.test(currency) ||
    !Number.isInteger(digits) ||
    digits < 0 ||
    digits > 4 ||
    JSON.stringify(v.columns) !==
      JSON.stringify(["Age", "Cost (" + currency + ")", "Products"]) ||
    !Array.isArray(v.rows) ||
    v.rows.length !== bands.length ||
    !Array.isArray(v.stats) ||
    v.stats.length !== 4
  )
    return false;
  const products = v.stats[1]?.[1];
  if (
    typeof products !== "number" ||
    !Number.isInteger(products) ||
    products < 1 ||
    products > 5000
  )
    return false;
  let total = 0n,
    memberships = 0;
  for (const [i, row] of v.rows.entries()) {
    if (
      !Array.isArray(row) ||
      row.length !== 3 ||
      row[0].replace("-", "–") !== bands[i]
    )
      return false;
    const [, cost, count] = row;
    if (
      !Number.isFinite(cost) ||
      cost < 0 ||
      cost > Number.MAX_SAFE_INTEGER ||
      !Number.isInteger(count) ||
      count < 0 ||
      count > products ||
      (!count && cost !== 0)
    )
      return false;
    const fixed = cost.toFixed(digits);
    if (Number(fixed) !== cost) return false;
    total += BigInt(fixed.replace(".", ""));
    memberships += count;
  }
  // A product can occupy several bands, but each included product must appear.
  if (
    memberships < products ||
    total > BigInt(Number.MAX_SAFE_INTEGER) ||
    v.chartColumn !== (total === 0n ? null : 1)
  )
    return false;
  const amount = String(total).padStart(digits + 1, "0");
  const money =
    currency +
    " " +
    (digits ? amount.slice(0, -digits) + "." + amount.slice(-digits) : amount);
  return (
    JSON.stringify(v.stats) ===
    JSON.stringify([
      ["Included value", money],
      ["Products", products],
      [
        olderLabel,
        currency + " " + v.rows[bands.length - 2]![1].toFixed(digits),
      ],
      [
        "Unknown age",
        currency + " " + v.rows[bands.length - 1]![1].toFixed(digits),
      ],
    ])
  );
}

function validHealthInventory(section: ReportView, complete: boolean) {
  if (section.title !== "Current inventory" || section.rows.length !== 4)
    return false;
  let currency: string | undefined;
  let digits: number | undefined;
  for (const [index, full, partial, excluded] of [
    [0, "Purchase cost", "Known cost", "Excluded from cost"],
    [1, "Retail value", "Known retail", "Excluded from retail"],
  ] as const) {
    const [label, amount] = section.rows[index]!;
    const [reason, count] = section.rows[index + 2]!;
    if (
      reason !== excluded ||
      typeof count !== "string" ||
      !/^(0|[1-9]\d*)$/.test(count) ||
      !Number.isSafeInteger(Number(count))
    )
      return false;
    const missing = count !== "0";
    if ((complete && missing) || label !== (missing ? partial : full))
      return false;
    if (missing && amount === "Unavailable") continue;
    if (typeof amount !== "string") return false;
    const money = /^([A-Z]{3}) (?:0|[1-9]\d*)(?:\.(\d{1,4}))?$/.exec(amount);
    if (!money) return false;
    const precision = money[2]?.length ?? 0;
    if (
      currency !== undefined &&
      (money[1] !== currency || digits !== precision)
    )
      return false;
    currency = money[1];
    digits = precision;
  }
  return true;
}

// Health reports combine completed or current reporting windows with a
// separate live inventory and accounts snapshot from the same outlet.
function healthReview(r: Record<string, unknown>) {
  const parsed = z.array(view).min(1).max(20).safeParse(r.presentations);
  if (
    !parsed.success ||
    r.presentation != null ||
    !z.string().datetime().safeParse(r.snapshot_at).success
  )
    return null;
  const parts = parsed.data;
  const first = parts.findIndex((v) => v.snapshot_at !== undefined);
  const historical = first < 0 ? parts : parts.slice(0, first);
  const live = parts.slice(historical.length);
  if (!reviewCharts(historical, r.scope)) return null;
  const seen = new Set<string>();
  for (const section of live) {
    if (
      section.snapshot_at !== r.snapshot_at ||
      section.layout !== "visitHistory" ||
      section.waterfall ||
      section.projection ||
      section.chartColumn !== undefined ||
      section.groupColumns ||
      section.timeAxis ||
      section.composition
    )
      return null;
    const columns = section.columns.join("|");
    if (seen.has(columns)) return null;
    seen.add(columns);
    if (columns === "Measure|Value") {
      if (!validHealthInventory(section, r.complete === true)) return null;
    } else if (
      columns === "Age|Currency|Sales bills|Receivable|Purchases|Payable"
    ) {
      if (!validOpenBalances(section)) return null;
    } else return null;
  }
  if (
    r.complete === true &&
    (!historical.length ||
      !seen.has("Age|Currency|Sales bills|Receivable|Purchases|Payable"))
  )
    return null;
  return parts;
}

function validOpenBalances(section: ReportView) {
  const totals = new Map<string, { units: bigint; digits: number }>();
  const precisions = new Map<string, number>();
  const bands = new Set<string>();
  for (const [age, code, bills, due, purchases, owed] of section.rows) {
    if (
      typeof age !== "string" ||
      !age.trim() ||
      typeof code !== "string" ||
      !code.trim() ||
      ![bills, purchases].every(
        (n) => typeof n === "number" && Number.isSafeInteger(n) && n >= 0,
      ) ||
      bands.has(age + "|" + code)
    )
      return false;
    bands.add(age + "|" + code);
    for (const [name, value, count] of [
      ["Receivable", due, bills],
      ["Payable", owed, purchases],
    ] as const) {
      if (typeof value !== "string" || !/^\d{1,16}(?:\.\d{1,4})?$/.test(value))
        return false;
      const digits = value.split(".")[1]?.length ?? 0;
      const key = name + " · " + code,
        previous = totals.get(key);
      if (precisions.has(code) && precisions.get(code) !== digits) return false;
      precisions.set(code, digits);
      const units = BigInt(value.replace(".", ""));
      if (!count && units !== BigInt(0)) return false;
      totals.set(key, {
        digits,
        units: (previous?.units ?? BigInt(0)) + units,
      });
    }
  }
  if (!section.stats) return totals.size > 8;
  if (section.stats.length !== totals.size) return false;
  for (const [name, value] of section.stats) {
    const total = totals.get(name);
    if (!total) return false;
    const str = total.units.toString().padStart(total.digits + 1, "0");
    if (
      value !==
      (total.digits
        ? str.slice(0, -total.digits) + "." + str.slice(-total.digits)
        : str)
    )
      return false;
    totals.delete(name);
  }
  return !totals.size;
}

// Validate the complete reply before optional fields can discard a malformed half of a report.
export function checkReportReply(raw: unknown) {
  if (!raw || typeof raw !== "object") return raw;
  const r = raw as Record<string, unknown>;
  if (r.intent === "business_health") {
    const parts = healthReview(r);
    return parts ? { ...r, presentations: parts } : unavailableReport(r);
  }
  const many = Array.isArray(r.presentations) ? r.presentations : [];
  const views = [r.presentation, ...many];
  if (r.intent === "stock_ageing") {
    if (r.presentations != null) return unavailableReport(r);
    if (r.presentation == null) return raw;
    const result = ageingView.safeParse(r.presentation);
    if (!result.success || !verifiedAgeBands(result.data))
      return unavailableReport(r);
    // Zero cost has a valid table, without a plottable chart column.
    const presentation = {
      ...(r.presentation as Record<string, unknown>),
      chartColumn: result.data.chartColumn ?? undefined,
    };
    if (!view.safeParse(presentation).success) return unavailableReport(r);
    return { ...r, presentation };
  }
  const funnel =
    r.intent === "quote_funnel" || views.some((v) => v?.layout === "funnel");
  const profit =
    r.explain_profit ||
    views.some((v) => v?.layout === "performanceReview") ||
    views.some((v) => v?.waterfall || v?.layout === "profitReconciliation");
  if (!funnel && !profit) {
    if (
      !views.some(
        (v) => v?.weekdayCounts !== undefined && !view.safeParse(v).success,
      )
    )
      return checkForecastReply(raw);
    return unavailableReport(r);
  }
  if (
    r.presentation == null &&
    (r.presentations == null ||
      (Array.isArray(r.presentations) && !many.length))
  )
    return raw;
  if (funnel && !profit && r.presentations == null) {
    const v = view.safeParse(r.presentation);
    if (
      v.success &&
      validCohort(v.data) &&
      (r.intent !== "quote_funnel" || validQuoteLabels(v.data))
    )
      return raw;
  }
  if (profit && !funnel && r.presentation == null) {
    const v = z.array(view).min(1).max(20).safeParse(r.presentations);
    if (v.success) {
      if (v.data[0]?.layout === "performanceReview") {
        const normalized = reviewCharts(v.data, r.scope);
        if (normalized) return { ...r, presentations: normalized };
      } else if (
        validBalances(v.data, r.scope, r.explain_profit ? r : undefined)
      )
        return raw;
    }
  }
  return unavailableReport(r);
}

function unavailableReport(r: Record<string, unknown>) {
  return {
    conversation_id: r.conversation_id,
    intent: "report_unavailable",
    answer:
      "Report unavailable. The figures could not be reconciled. Refresh the report before using these numbers.",
  };
}

export function profitSteps(v: ReportView) {
  const w = v.waterfall;
  if (!w || v.currencyDigits === undefined || !v.stats?.[0] || !v.stats[1])
    return null;
  const factor = 10 ** v.currencyDigits;
  let balance = Math.round(w.start * factor);
  const steps = [
    {
      label: v.stats[0][0],
      from: 0,
      to: w.start,
      amount: w.start,
      total: true,
    },
  ];
  for (const row of v.rows) {
    const from = balance / factor,
      amount = Number(row[1]);
    balance += Math.round(amount * factor);
    steps.push({
      label: String(row[0]),
      from,
      to: balance / factor,
      amount,
      total: false,
    });
  }
  steps.push({
    label: v.stats[1][0],
    from: 0,
    to: w.end,
    amount: w.end,
    total: true,
  });
  const values = [0, ...steps.map((s) => s.to)],
    lo = Math.min(...values),
    span = Math.max(...values) - lo || 1;
  return steps.map((s) => ({
    ...s,
    zero: (100 * -lo) / span,
    left: (100 * (Math.min(s.from, s.to) - lo)) / span,
    width: (100 * Math.abs(s.to - s.from)) / span,
  }));
}

export function unverifiedShares(v: ReportView) {
  if (!v.composition || !v.rows.length) return false;
  if (
    v.columns.length === 2 &&
    v.chartColumn === 1 &&
    v.currencyColumn === undefined &&
    (v.percentageColumn ?? 1) === 1
  ) {
    return (
      v.rows.some(
        (r) =>
          typeof r[0] !== "string" ||
          !r[0].trim() ||
          typeof r[1] !== "number" ||
          r[1] < 0 ||
          r[1] > 100,
      ) || Math.abs(v.rows.reduce((n, r) => n + Number(r[1]), 0) - 100) > 0.05
    );
  }
  return !checkedShares(v);
}
export function barScale(v: ReportView) {
  if (unverifiedShares(v)) return null;
  const k = v.chartColumn;
  if (
    k === undefined ||
    k <= 0 ||
    k >= v.columns.length ||
    !v.rows.length ||
    !v.rows.every(
      (r) => typeof r[k] === "number" && r[0] != null && String(r[0]).trim(),
    )
  )
    return null;
  const values = v.rows.map((r) => Number(r[k]));
  return signedScale(values, k);
}

// Compute one domain for every visible series before filtering or paging.
// A missing observation must never become a zero-length bar.
export function comparisonScale(v: ReportView) {
  const indices = v.groupColumns;
  if (
    v.chartColumn !== undefined ||
    indices?.length !== 2 ||
    v.composition ||
    v.timeAxis ||
    v.projection ||
    v.waterfall ||
    v.percentageColumn !== undefined ||
    !v.rows.length ||
    !v.currency?.trim() ||
    v.currencyDigits === undefined ||
    !indices.every(
      (k) =>
        Number.isInteger(k) &&
        k > 0 &&
        k < v.columns.length &&
        !!v.columns[k]?.trim(),
    ) ||
    new Set(indices.map((k) => v.columns[k]?.trim())).size !== 2
  )
    return null;
  const amounts: number[] = [];
  for (const row of v.rows) {
    if (typeof row[0] !== "string" || !row[0].trim()) return null;
    for (const k of indices) {
      const n = row[k];
      if (
        typeof n !== "number" ||
        !Number.isFinite(n) ||
        !Number.isSafeInteger(Math.round(n * 10 ** v.currencyDigits)) ||
        Number(n.toFixed(v.currencyDigits)) !== n
      )
        return null;
      amounts.push(n);
    }
  }
  const scale = signedScale(amounts, indices[0]!);
  return scale && { ...scale, indices };
}

function signedScale(values: number[], column: number) {
  const min = Math.min(0, ...values),
    max = Math.max(0, ...values);
  const span = max - min;
  if (!Number.isFinite(span) || span === 0) return null;
  return {
    column,
    zero: (-min / span) * 100,
    bar: (value: number) => ({
      start: ((Math.min(value, 0) - min) / span) * 100,
      width: (Math.abs(value) / span) * 100,
    }),
  };
}

// UTC ordinals preserve the POS outlet's date labels across device time zones.
export function reportCalendar(v: ReportView) {
  const range = v.calendar;
  if (
    !range ||
    v.timeAxis !== "day" ||
    v.chartColumn !== 1 ||
    !barScale(v) ||
    v.composition ||
    v.projection ||
    v.waterfall
  )
    return null;
  const ordinal = (label: unknown) => {
    if (typeof label !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(label))
      return NaN;
    const date = new Date(label);
    return Number.isFinite(+date) && date.toISOString().startsWith(label)
      ? +date / 86400000
      : NaN;
  };
  const start = ordinal(range.from),
    end = ordinal(range.to);
  if (
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start > end ||
    end - start > 368
  )
    return null;
  const positions = new Map<number, number>();
  let last = start - 1,
    peak = 0;
  for (const [i, row] of v.rows.entries()) {
    const day = ordinal(row[0]);
    if (
      !Number.isInteger(day) ||
      day <= last ||
      day > end ||
      !Number.isFinite(row[1])
    )
      return null;
    last = day;
    positions.set(day, i);
    peak = Math.max(peak, Math.abs(Number(row[1])));
  }
  const months: {
    key: string;
    offset: number;
    days: { date: string; index: number | null }[];
  }[] = [];
  for (let day = start; day <= end; day++) {
    const stamp = new Date(day * 86400000);
    const date = stamp.toISOString().slice(0, 10),
      key = date.slice(0, 7);
    if (months.at(-1)?.key !== key)
      months.push({ key, offset: (stamp.getUTCDay() + 6) % 7, days: [] });
    months.at(-1)!.days.push({ date, index: positions.get(day) ?? null });
  }
  return {
    months,
    peak,
    preferred: range.preferred === true || v.rows.length > 31,
  };
}

export function salesPeriod(v: ReportView, index: number) {
  if (
    (v.timeAxis !== "month" && v.timeAxis !== "week") ||
    v.columns[3] !== "Period"
  )
    return;
  const period = v.rows[index]?.[3];
  if (period === "Full" || period === "Partial") return period;
}

// Distances come from outlet calendar labels, never the device's timezone.
// Missing periods create gaps. Only explicit numeric zeroes touch the baseline.
export function reportTimeline(v: ReportView) {
  const scale = barScale(v);
  if (!scale || v.composition || v.rows.length < 3 || !v.timeAxis) return null;
  const axis = v.timeAxis;
  function tick(label: unknown) {
    if (typeof label !== "string") return NaN;
    if (axis === "hour")
      return /^(?:[01]\d|2[0-3]):00$/.test(label)
        ? Number(label.slice(0, 2))
        : NaN;
    if (axis === "month")
      return /^\d{4}-(0[1-9]|1[012])$/.test(label)
        ? Number(label.slice(0, 4)) * 12 + Number(label.slice(5))
        : NaN;
    if (!["day", "week"].includes(axis) || !/^\d{4}-\d{2}-\d{2}$/.test(label))
      return NaN;
    const date = new Date(label);
    if (!Number.isFinite(+date) || !date.toISOString().startsWith(label))
      return NaN;
    return +date / 86400000 / (axis === "week" ? 7 : 1);
  }
  const ticks = v.rows.map((r) => tick(r[0]));
  if (
    ticks.some(
      (n, i) =>
        !Number.isFinite(n) ||
        (i > 0 &&
          (n <= ticks[i - 1]! ||
            Math.abs(n - ticks[i - 1]! - Math.round(n - ticks[i - 1]!)) >
              1e-7)),
    )
  )
    return null;
  const values = v.rows.map((r) => Number(r[scale.column]));
  const f = v.projection;
  if (f && !verifiedForecast(v)) return null;
  const min = Math.min(...values, 0),
    max = Math.max(...values, f ? Number(f.high) : 0);
  const end = ticks[ticks.length - 1]! + (f ? 2 : 0);
  const points = values.map((value, i) => ({
    value,
    label: String(v.rows[i]![0]),
    x: (ticks[i]! - ticks[0]!) / (end - ticks[0]!),
    y: (max - value) / (max - min),
    connected:
      i > 0 &&
      ticks[i]! - ticks[i - 1]! < 1.0000001 &&
      salesPeriod(v, i) !== "Partial" &&
      salesPeriod(v, i - 1) !== "Partial",
  }));
  if (f)
    points.push({
      label: f.month,
      value: Number(f.value),
      x: 1,
      y: (max - Number(f.value)) / (max - min),
      connected: false,
    });
  const interval = f
    ? {
        top: (max - Number(f.high)) / (max - min),
        bottom: (max - Number(f.low)) / (max - min),
      }
    : null;
  // A missing period is a position on the axis, never a synthetic sale.
  // Round relative ticks so weekly offsets stay exact across year boundaries.
  const offsets = points.map((point) =>
    Math.round(point.x * (end - ticks[0]!)),
  );
  const span = Math.round(end - ticks[0]!);
  function inspect(ratio: number) {
    if (!Number.isFinite(ratio)) return null;
    const offset = Math.round(Math.min(1, Math.max(0, ratio)) * span);
    const index = offsets.indexOf(offset);
    if (index >= 0) return index;
    const tick = ticks[0]! + offset;
    const label =
      axis === "hour"
        ? String(tick).padStart(2, "0") + ":00"
        : axis === "month"
          ? Math.floor((tick - 1) / 12) +
            "-" +
            String(((tick - 1) % 12) + 1).padStart(2, "0")
          : new Date(Math.round(tick * (axis === "week" ? 7 : 1)) * 86400000)
              .toISOString()
              .slice(0, 10);
    return {
      label,
      x: offset / span,
      next: offsets.findIndex((n) => n > offset),
    };
  }
  return {
    inspect,
    span,
    points,
    interval,
    min,
    max,
    zero: max / (max - min),
    column: scale.column,
  };
}

// Monthly comparisons require a coverage flag. Daily and hourly reports
// supply three cells per observed period. Preserve source order so
// every dot, including overlapping idle periods, can open its own table row.
export function reportScatter(v: ReportView, timeline = reportTimeline(v)) {
  const k = v.scatterColumn;
  if (
    !timeline ||
    k === undefined ||
    !Number.isInteger(k) ||
    k <= 0 ||
    k >= v.columns.length ||
    k === timeline.column ||
    v.projection ||
    !v.rows.every(
      (r) =>
        (r[3] === "Full" ||
          ((v.timeAxis === "day" || v.timeAxis === "hour") &&
            k === 2 &&
            v.columns.length === 3 &&
            r.length === 3)) &&
        typeof r[k] === "number" &&
        Number.isSafeInteger(r[k]) &&
        r[k] >= 0,
    )
  )
    return null;
  const counts = v.rows.map((r) => Number(r[k]));
  const limit = Math.max(...counts);
  if (!limit || Math.min(...counts) === limit) return null;
  const points = timeline.points.map((point, i) => ({
    ...point,
    x: counts[i]! / limit,
    connected: false,
  }));
  function pick(
    x: number,
    y: number,
    width: number,
    height: number,
    current?: number,
  ) {
    if (
      ![x, y, width, height].every(Number.isFinite) ||
      width <= 0 ||
      height <= 0
    )
      return null;
    const distances = points.map((p) =>
      Math.hypot(x - p.x * width, y - p.y * height),
    );
    const nearest = distances.indexOf(Math.min(...distances));
    const target = points[nearest]!;
    const same = points.flatMap((p, i) =>
      p.x === target.x && p.y === target.y ? [i] : [],
    );
    const index = current === undefined ? -1 : same.indexOf(current);
    return same[(index + 1) % same.length]!;
  }
  return { ...timeline, points, limit, pick, xColumn: k };
}

// Draw complete compositions only. Derive angles from amounts so rounded
// shares (e.g. three equal payments) cannot leave a gap in the ring.
export function reportComposition(v: ReportView) {
  if (!v.currency || v.currencyDigits === undefined || v.rows.length > 8)
    return null;
  const verified = checkedShares(v);
  return verified && verified.slices.filter((s) => s.fraction > 0).length >= 2
    ? verified
    : null;
}
function checkedShares(v: ReportView) {
  const money = v.currencyColumn ?? 1,
    share = v.percentageColumn ?? 2,
    digits = v.currencyDigits ?? 4;
  if (!v.composition || money !== 1 || share !== 2 || share !== v.chartColumn)
    return null;
  const unit = 10 ** digits;
  const amounts: number[] = [];
  let total = 0;
  for (const row of v.rows) {
    const amount = row[money],
      part = row[share];
    if (
      typeof row[0] !== "string" ||
      !row[0].trim() ||
      typeof part !== "number" ||
      part < 0 ||
      part > 100 ||
      amount == null ||
      !/^\d+(?:\.\d+)?$/.test(String(amount))
    )
      return null;
    const minor = Math.round(Number(amount) * unit);
    if (!Number.isSafeInteger(minor) || minor / unit !== Number(amount))
      return null;
    amounts.push(minor);
    total += minor;
  }
  if (!Number.isSafeInteger(total) || total <= 0) return null;
  let used = 0;
  const slices = amounts.map((amount, i) => {
    const start = used / total;
    used += amount;
    return {
      start,
      fraction: amount / total,
      share: v.rows[i]![share] as number,
    };
  });
  if (slices.some((s) => Math.abs(s.fraction * 100 - s.share) > 0.00500001))
    return null;
  return { money, share, slices, total: (total / unit).toFixed(digits) };
}
export function reportValue(
  v: ReportView,
  i: number,
  value: ReportView["rows"][number][number],
  missing: string,
  row?: ReportView["rows"][number],
) {
  if (value === null) return missing;
  if (typeof value !== "number") return value;
  if (
    v.composition &&
    row &&
    v.chartColumn === 2 &&
    i === 2 &&
    (value === 0 || value === 100) &&
    !unverifiedShares(v)
  ) {
    if (value === 0 && Number(row[1]) > 0) return "<0.01%";
    if (
      value === 100 &&
      v.rows.some((other) => other !== row && Number(other[1]) > 0)
    )
      return ">99.99%";
  }
  if (v.percentageColumn === i) return String(value) + "%";
  const digits = v.currencyDigits;
  if (
    ((v.layout === "profitReconciliation" && i > 0) ||
      v.groupColumns?.includes(i) ||
      (v.currencyColumns?.includes(i) ??
        i === (v.currencyColumn ?? v.chartColumn))) &&
    digits !== undefined
  ) {
    const fixed = value.toFixed(digits);
    if (Number(fixed) === value) return fixed;
  }
  return String(value);
}
export function matchingRows(v: ReportView, query: string, missing: string) {
  const q = query.trim().toLocaleLowerCase();
  return q
    ? v.rows.filter((row) =>
        row.some((cell, i) =>
          reportValue(v, i, cell, missing, row).toLocaleLowerCase().includes(q),
        ),
      )
    : v.rows;
}
export function reportCsv(
  v: ReportView,
  rows: ReportView["rows"],
  missing: string,
) {
  function field(
    value: string | number | null,
    i: number,
    row: ReportView["rows"][number],
  ) {
    const text = reportValue(v, i, value, missing, row);
    const prefix =
      typeof value === "string" && /^[\s\u0000-\u001f]*[=+@\-]/.test(text)
        ? "'"
        : "";
    return '"' + prefix + text.replace(/"/g, '""') + '"';
  }
  const f = v.projection;
  if (f && !verifiedForecast(v)) throw Error("Invalid forecast");
  const data: ReportView["rows"] =
    f && rows === v.rows
      ? [
          [...v.columns, "Forecast (" + v.currency + ")", "Low", "High"],
          ...rows.map((r) => [...r, "", "", ""]),
          [f.month, "", "", "", f.value, f.low, f.high],
        ]
      : v.layout === "profitReconciliation" && v.currency
        ? [
            [...v.columns, "Currency", "Report note"],
            ...rows.map((row) => [...row, v.currency!, v.note ?? ""]),
          ]
        : [v.columns, ...rows];
  return (
    "\uFEFF" + data.map((row) => row.map(field).join(",")).join("\r\n") + "\r\n"
  );
}
