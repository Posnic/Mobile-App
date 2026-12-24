import { z } from "zod";
import { reportCsv, type ReportView } from "./assistReport";
import { ApiError } from "./api";

export const catalogReviews = new Set([
  "missing_product_images",
  "missing_selling_prices",
  "missing_purchase_costs",
  "incomplete_catalog",
]);
const field = z.enum(["name", "sku", "price", "cost", "image"]);
const labels = {
  name: "Product name",
  sku: "SKU",
  price: "Selling price",
  cost: "Purchase cost",
  image: "Product image",
};
const filters = z
  .object({
    fields: z
      .array(field)
      .min(1)
      .max(5)
      .refine((xs) => new Set(xs).size === xs.length),
    match: z.enum(["any", "all"]),
  })
  .strict()
  .optional();
const page = z.object({
  data: z.object({
    columns: z.array(z.string()),
    costVisible: z.boolean(),
    rows: z
      .array(
        z
          .array(z.union([z.string(), z.number().finite()]))
          .min(2)
          .max(3),
      )
      .min(1)
      .max(200),
    after: z
      .string()
      .regex(/^[a-f0-9]{24}$/)
      .nullable(),
  }),
});
type Review = {
  intent?: string;
  presentation?: ReportView;
  catalog_branch?: string;
  gaps?: unknown;
  checks_purchase_cost?: boolean;
};

export async function catalogCsv(
  report: Review,
  branch: string,
  request: (body: Record<string, unknown>) => Promise<unknown>,
) {
  const { intent, presentation: view, checks_purchase_cost: cost } = report;
  const combined = intent === "incomplete_catalog";
  const columns = combined
    ? ["Product", "SKU", "Missing details"]
    : ["Product", "SKU"];
  const parsed = filters.safeParse(report.gaps);
  const changed = () => new ApiError("assistReportChanged", 409);
  if (
    !branch ||
    branch !== report.catalog_branch ||
    !intent ||
    !catalogReviews.has(intent) ||
    !view ||
    !view.rows.length ||
    view.rows.length > 50 ||
    JSON.stringify(view.columns) !== JSON.stringify(columns) ||
    !parsed.success
  )
    throw changed();
  const gaps = parsed.data;
  if (
    combined
      ? typeof cost !== "boolean" ||
        (gaps && gaps.fields.includes("cost") !== cost)
      : gaps !== undefined
  )
    throw changed();
  const allowed = new Set(
    (gaps?.fields ?? field.options)
      .filter((k) => k !== "cost" || cost)
      .map((k) => labels[k]),
  );
  // The preview is ordered by name, exports by item ID. Duplicate names and SKUs are valid.
  const preview = view.rows.map((r) => JSON.stringify(r));
  const rows: ReportView["rows"] = [];
  let after: string | null = null;
  let financials: boolean | undefined;
  do {
    const result = page.safeParse(
      await request({
        intent,
        report_branch: branch,
        after,
        ...(gaps ? { gaps } : {}),
      }),
    );
    if (!result.success) throw changed();
    const data = result.data.data;
    if (
      JSON.stringify(data.columns) !== JSON.stringify(columns) ||
      (financials !== undefined && financials !== data.costVisible) ||
      (combined && !gaps && data.costVisible !== cost) ||
      ((intent === "missing_purchase_costs" || cost) && !data.costVisible) ||
      (data.after &&
        (data.rows.length !== 200 || (after && data.after <= after)))
    )
      throw changed();
    financials = data.costVisible;
    for (const row of data.rows) {
      if (row.length !== columns.length || typeof row[0] !== "string")
        throw changed();
      if (combined) {
        const details = String(row[2]).split(", ");
        if (
          details.some((k) => !allowed.has(k)) ||
          new Set(details).size !== details.length ||
          (gaps?.match === "all" && details.length !== allowed.size)
        )
          throw changed();
      }
      const index = preview.indexOf(JSON.stringify(row));
      if (index >= 0) preview.splice(index, 1);
      rows.push(row);
    }
    after = data.after;
  } while (after);
  if (
    preview.length ||
    (view.rows.length < 50 && rows.length !== view.rows.length)
  )
    throw changed();
  return reportCsv(view, rows, "");
}
