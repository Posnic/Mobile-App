import test from "node:test";
import assert from "node:assert/strict";
import { catalogCsv } from "../src/services/assistCatalogCsv";
import { ApiError } from "../src/services/api";

const branch = "a".repeat(24);
const cursor = "b".repeat(24);
const gaps = { fields: ["image", "price"], match: "all" };
const columns = ["Product", "SKU", "Missing details"];
const rows = Array.from({ length: 203 }, (_, i) => [
  "=Test " + i,
  "SKU" + i,
  "Selling price, Product image",
]);
const presentation = {
  version: 1 as const,
  title: "Incomplete",
  columns,
  rows: rows.slice(-50).reverse(),
};
const report = {
  catalog_branch: branch,
  intent: "incomplete_catalog",
  presentation,
  checks_purchase_cost: false,
  gaps,
};
const first = {
  data: { columns, rows: rows.slice(0, 200), after: cursor, costVisible: true },
};
const last = {
  data: { columns, rows: rows.slice(200), after: null, costVisible: true },
};
const conflict = { status: 409 };

test("exports all catalog pages in the original outlet and with the same filters", async () => {
  let calls = 0;
  const csv = await catalogCsv(report, branch, async (body) => {
    assert.deepEqual(body, {
      intent: report.intent,
      report_branch: branch,
      gaps,
      after: calls ? cursor : null,
    });
    return calls++ ? last : first;
  });
  assert.equal(calls, 2);
  assert.equal(csv.trim().split(/\r?\n/).length, 204);
  assert.match(csv, /"'=Test 202"/);
});

test("rejects a changed outlet, ambiguous filters and missing cost scope before requesting data", async () => {
  for (const bad of [
    { catalog_branch: cursor },
    { checks_purchase_cost: undefined },
    { checks_purchase_cost: true },
    { gaps: { ...gaps, match: "either" } },
    { gaps: { ...gaps, fields: ["price", "price"] } },
    { gaps: { ...gaps, fields: ["other"] } },
  ]) {
    await assert.rejects(
      catalogCsv({ ...report, ...bad }, branch, async () => assert.fail()),
      conflict,
    );
  }
});

test("never returns a partial CSV on a revoked grant, repeated cursor, stale preview or changed cost visibility", async () => {
  const denied = new ApiError("permissionDenied", 403);
  await assert.rejects(
    catalogCsv(report, branch, async (body) => {
      if (body.after) throw denied;
      return first;
    }),
    (e) => e === denied,
  );
  for (const data of [
    first.data,
    { ...last.data, costVisible: false },
    { ...last.data, rows: rows.slice(201) },
    { ...last.data, columns: columns.slice(0, 2) },
    { ...last.data, after: "f".repeat(24) },
  ]) {
    await assert.rejects(
      catalogCsv(report, branch, async (body) =>
        body.after ? { data } : first,
      ),
      conflict,
    );
  }
  await assert.rejects(
    catalogCsv({ ...report, gaps: undefined }, branch, async () => first),
    conflict,
  );
});

test("validates every row against all vs any, including rows outside the preview", async () => {
  const partial = {
    data: {
      ...first.data,
      rows: [["Only photo", "abc", "Product image"], ...rows.slice(1, 200)],
    },
  };
  const read = async (body: Record<string, unknown>) =>
    body.after ? last : partial;
  await assert.rejects(catalogCsv(report, branch, read), conflict);
  assert.match(
    await catalogCsv(
      { ...report, gaps: { ...gaps, match: "any" } },
      branch,
      read,
    ),
    /Only photo/,
  );
});

test("preserves duplicate products and requires financial access for the purchase cost list", async () => {
  const columns = ["Product", "SKU"];
  const twin = ["Tea", "42"];
  const view = { ...presentation, columns, rows: [twin, twin] };
  const single = {
    catalog_branch: branch,
    presentation: view,
    intent: "missing_product_images",
  };
  const read = async () => ({
    data: { columns, rows: view.rows, after: null, costVisible: false },
  });
  for (const intent of ["missing_product_images", "missing_selling_prices"]) {
    assert.equal(
      (await catalogCsv({ ...single, intent }, branch, read)).match(/Tea/g)
        ?.length,
      2,
    );
  }
  await assert.rejects(
    catalogCsv({ ...single, intent: "missing_purchase_costs" }, branch, read),
    conflict,
  );
  await assert.rejects(
    catalogCsv(single, branch, async () => ({
      data: { ...(await read()).data, rows: [twin, ["Coffee", "42"]] },
    })),
    conflict,
  );
});
