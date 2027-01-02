import { installRetailVideo, labels } from "./retailVideo";
import { test, expect, type Page } from "@playwright/test";
const product = {
  id: "a".repeat(24),
  name: "Warehouse beans",
  price: 1000,
  code: "",
  barcode: "00123",
  category: "Food",
  visual: "■",
  taxBps: 0,
  taxInclusive: true,
  active: true,
  tracked: true,
  quantity: 10000,
  revision: "b".repeat(64),
  supplierId: "supplier",
  supplierName: "Market",
  categoryId: "food",
  sku: "BEAN",
  unit: "piece",
};
const shop = {
  id: "inventory-shop",
  branchId: "main",
  name: "Inventory test shop",
  branchName: "Main",
  currency: "INR",
  staffId: "owner",
  staffName: "Owner",
  snapshotVersion: "1",
  offlineUntil: new Date(Date.now() + 86400000).toISOString(),
  quickTaxBps: 0,
  quickTaxInclusive: true,
  permissions: {
    sell: true,
    quickSale: true,
    customerWrite: false,
    itemWrite: false,
    priceOverride: false,
    manualUpi: false,
    inventoryWrite: true,
    supplierRead: true,
  },
  upiAccounts: [],
  capabilities: {
    saleSync: true,
    devicePairing: true,
    tillPrint: false,
    terminal: false,
    inventory: true,
  },
};
async function login(page: Page) {
  await page.goto("/");
  await page
    .getByRole("button", {
      name: "Connect a local or Community shop",
      exact: true,
    })
    .click();
  await page.getByTestId("manual-server").click();
  await page.getByTestId("server-input").fill("192.168.50.4:5555");
  await page.getByTestId("choose-server-next").click();
  await page
    .getByRole("textbox", { name: "Username", exact: true })
    .fill("owner");
  await page
    .getByRole("textbox", { name: "Password", exact: true })
    .fill("test-password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  const inventory = page.getByRole("button", {
    name: "Inventory",
    exact: true,
  });
  await expect(inventory).toContainText("Inventory");
  await inventory.click();
}
for (const mode of ["Count stock", "Receive stock", "Damage", "Loss"])
  for (const completedElsewhere of [false, true])
    test(`${mode} review back works and clears completed drafts (${completedElsewhere ? "server status recovery" : "local confirmation"})`, async ({
      page,
    }) => {
      let writes = 0,
        prepared: any;
      await page.route("http://192.168.50.4:5555/api/**", async (route) => {
        const url = route.request().url();
        let json: any = { token: "test-token" };
        if (url.includes("runtime-info"))
          json = {
            edition: "community",
            apiSchema: 1,
            features: { mobilePosV1: true },
          };
        else if (url.includes("bootstrap")) json = { shop, items: [product] };
        else if (url.includes("inventory/catalogue"))
          json = {
            shopId: shop.id,
            branchId: shop.branchId,
            staffId: shop.staffId,
            asOf: new Date().toISOString(),
            permissions: { read: true, write: true, approvalActions: [] },
            rows: [product],
            next: null,
          };
        else if (url.endsWith("/" + "c".repeat(64))) json = prepared;
        else if (url.endsWith("/confirm")) {
          if (completedElsewhere && mode === "Count stock")
            return route.abort();
          writes++;
          json = { ...prepared, state: "complete", applied: [product.id] };
        } else if (url.endsWith("inventory/operations")) {
          const body = route.request().postDataJSON();
          prepared = {
            ...body,
            operationId: "c".repeat(64),
            state: "prepared",
            approvalRequired: false,
            conflicts: [],
            applied: [],
            lines: body.lines.map((l: any) => ({
              ...l,
              name: product.name,
              expected: 10000,
            })),
          };
          json = prepared;
        }
        await route.fulfill({ json });
      });
      await login(page);
      const hint =
        mode === "Count stock"
          ? "Set the total on hand"
          : mode === "Receive stock"
            ? "Add a new delivery"
            : null;
      if (hint) await expect(page.getByText(hint)).toBeVisible();
      await page.getByRole("button", { name: mode, exact: true }).click();
      await expect(
        page.getByText("Tap an item to enter the quantity."),
      ).toBeVisible();
      await page
        .getByRole("button")
        .filter({ hasText: "Warehouse beans" })
        .click();
      if (hint) await expect(page.getByText(hint)).toBeVisible();
      await page
        .getByRole("textbox", { name: "Quantity", exact: true })
        .fill("2");
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await page
        .getByRole("button", { name: "Review · 1", exact: true })
        .click();
      // Back must navigate immediately, without recursively acquiring the action lock.
      await page.getByRole("button", { name: "Back", exact: true }).click();
      await expect(
        page.getByRole("textbox", { name: "Search items", exact: true }),
      ).toBeVisible();
      await page
        .getByRole("button", { name: "Review · 1", exact: true })
        .click();
      await page
        .getByRole("textbox", { name: "Reason / reference", exact: true })
        .fill("Delivery 123");
      await page
        .getByRole("button", { name: "Submit for review", exact: true })
        .click();
      await expect(
        page.getByRole("button", {
          name: "Confirm stock changes",
          exact: true,
        }),
      ).toBeVisible();
      expect(writes).toBe(0);
      await expect(page.getByText(/Reconnect to your shop/)).toHaveCount(0);
      await expect(page.getByText(/Check the server status/)).toHaveCount(0);
      expect(prepared.lines[0].quantity).toBe(2000);
      if (completedElsewhere) {
        if (mode === "Count stock") {
          await page
            .getByRole("button", { name: "Confirm stock changes", exact: true })
            .click();
          await expect(page.getByText(/Check the server status/)).toBeVisible();
        }
        prepared = { ...prepared, state: "complete", applied: [product.id] };
        await page.getByRole("button", { name: "Back", exact: true }).click();
        await expect(
          page.getByRole("button", { name: "Find stock", exact: true }),
        ).toBeVisible();
        await expect(
          page.getByRole("button", { name: new RegExp("^" + mode + " ·") }),
        ).toHaveCount(0);
        await page.reload();
        await page
          .getByRole("button", { name: "Inventory", exact: true })
          .click();
        await expect(
          page.getByRole("button", { name: new RegExp("^" + mode + " ·") }),
        ).toHaveCount(0);
        expect(writes).toBe(0);
        return;
      }
      await page
        .getByRole("button", { name: "Confirm stock changes", exact: true })
        .click();
      await expect(
        page.getByText("Complete", { exact: true }).first(),
      ).toBeVisible();
      expect(writes).toBe(1);
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({
        path: "test-results/inventory-confirmed.png",
        fullPage: true,
      });
      await page.getByRole("button", { name: "Back", exact: true }).click();
      await expect(
        page.getByRole("button", { name: "Find stock", exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: new RegExp("^" + mode + " ·") }),
      ).toHaveCount(0);
      await page.reload();
      await page
        .getByRole("button", { name: "Inventory", exact: true })
        .click();
      await expect(
        page.getByRole("button", { name: new RegExp("^" + mode + " ·") }),
      ).toHaveCount(0);
      expect(writes).toBe(1);
    });
test("count requires explicit quantity and a saved zero survives app restart", async ({
  page,
}) => {
  await page.route("http://192.168.50.4:5555/api/**", async (route) => {
    const url = route.request().url();
    await route.fulfill({
      json: url.includes("runtime-info")
        ? {
            edition: "community",
            apiSchema: 1,
            features: { mobilePosV1: true },
          }
        : url.includes("bootstrap")
          ? { shop, items: [product] }
          : url.includes("inventory/catalogue")
            ? {
                shopId: shop.id,
                branchId: shop.branchId,
                staffId: shop.staffId,
                asOf: new Date().toISOString(),
                permissions: { read: true, write: true, approvalActions: [] },
                rows: [product],
                next: null,
              }
            : { token: "test-token" },
    });
  });
  await login(page);
  await page.getByRole("button", { name: "Count stock", exact: true }).click();
  await page.getByRole("button").filter({ hasText: "Warehouse beans" }).click();
  await expect(
    page.getByRole("textbox", { name: "Quantity", exact: true }),
  ).toHaveValue("");
  await page.getByRole("textbox", { name: "Quantity", exact: true }).fill("0");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Review · 1", exact: true }),
  ).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Inventory", exact: true }).click();
  await page.getByRole("button", { name: /Count stock · 1/ }).click();
  await expect(
    page.getByText("Warehouse beans · 0 piece", { exact: true }),
  ).toBeVisible();
});

test("supplier selection filters later catalogue pages and preserves the receiving draft", async ({
  page,
}) => {
  let offline = false;
  const other = {
    ...product,
    id: "d".repeat(24),
    name: "Other supplier item",
    supplierId: "other",
  };
  await page.route("http://192.168.50.4:5555/api/**", async (route) => {
    const url = new URL(route.request().url());
    if (offline && url.pathname.includes("inventory/catalogue"))
      return route.abort("failed");
    let json: any = { token: "test-token" };
    if (url.pathname.includes("runtime-info"))
      json = {
        edition: "community",
        apiSchema: 1,
        features: { mobilePosV1: true },
      };
    else if (url.pathname.includes("bootstrap"))
      json = { shop, items: [product] };
    else if (url.pathname.includes("inventory/catalogue")) {
      const kind = url.searchParams.get("kind");
      const first = kind === "items" && !url.searchParams.get("after");
      json = {
        shopId: shop.id,
        branchId: shop.branchId,
        staffId: shop.staffId,
        asOf: new Date().toISOString(),
        permissions: { read: true, write: true, approvalActions: [] },
        rows:
          kind === "suppliers"
            ? [
                { id: "supplier", name: "Market", active: true },
                { id: "other", name: "Another supplier", active: true },
              ]
            : kind === "categories"
              ? [{ id: "food", name: "Food", active: true }]
              : first
                ? [other]
                : [product],
        next: first ? "1".repeat(24) : null,
      };
    }
    await route.fulfill({ json });
  });
  await login(page);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: "test-results/inventory-modern-home.png",
    fullPage: true,
  });
  await page.getByRole("button", { name: "Suppliers", exact: true }).click();
  await page.getByRole("textbox").fill("Market");
  await page.getByRole("button", { name: "Search items", exact: true }).click();
  await expect(
    page.getByRole("button").filter({ hasText: "Another supplier" }),
  ).toHaveCount(0);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: "test-results/inventory-modern-suppliers.png",
    fullPage: true,
  });
  await page.getByRole("button").filter({ hasText: "Market" }).click();
  await expect(
    page.getByRole("button").filter({ hasText: "Warehouse beans" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button").filter({ hasText: "Other supplier item" }),
  ).toHaveCount(0);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: "test-results/inventory-modern-products.png",
    fullPage: true,
  });
  await page
    .getByRole("button", { name: "Receive stock", exact: true })
    .click();
  await page.getByRole("button").filter({ hasText: "Warehouse beans" }).click();
  await page.getByRole("textbox", { name: "Quantity", exact: true }).fill("2");
  await page.evaluate(() => window.scrollTo(0, 0));
  const quantityBox = await page
    .getByRole("textbox", { name: "Quantity", exact: true })
    .boundingBox();
  expect(quantityBox!.x + quantityBox!.width).toBeLessThanOrEqual(390);
  await page.getByRole("textbox", { name: "Quantity", exact: true }).blur();
  await page.screenshot({
    path: "test-results/inventory-modern-quantity.png",
    fullPage: true,
  });
  await page.getByRole("button", { name: "Save", exact: true }).click();
  offline = true;
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(
    page.getByText("Offline: only downloaded records are shown."),
  ).toBeVisible();
  await expect(
    page.getByRole("button").filter({ hasText: "Other supplier item" }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Review · 1", exact: true }).click();
  await page
    .getByRole("textbox", { name: "Reason / reference", exact: true })
    .fill("Delivery note 1042");
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: "test-results/inventory-modern-review.png",
    fullPage: true,
  });
  await page.reload();
  await page.getByRole("button", { name: "Inventory", exact: true }).click();
  await expect(page.getByText("Market", { exact: false }).last()).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: "test-results/inventory-modern-drafts.png",
    fullPage: true,
  });
});

test("availability review hides selected duplicate and restores with server confirmation", async ({
  page,
}) => {
  const products = [
    { ...product, availableForSale: true, availabilityRevision: "" },
    {
      ...product,
      id: "c".repeat(24),
      name: "Premium beans",
      price: 2000,
      availableForSale: true,
      availabilityRevision: "",
    },
  ];
  let writes = 0;
  await page.route("http://192.168.50.4:5555/api/**", async (route) => {
    const url = route.request().url();
    let json: any = { token: "test-token" };
    if (url.includes("runtime-info"))
      json = {
        edition: "community",
        apiSchema: 1,
        features: { mobilePosV1: true },
      };
    else if (url.includes("bootstrap")) json = { shop, items: products };
    else if (url.includes("inventory/catalogue"))
      json = {
        shopId: shop.id,
        branchId: shop.branchId,
        staffId: shop.staffId,
        asOf: new Date().toISOString(),
        permissions: { read: true, write: true, approvalActions: [] },
        rows: products,
        next: null,
      };
    else if (url.endsWith("inventory/availability")) {
      writes++;
      const body = route.request().postDataJSON();
      expect(body.changes).toHaveLength(1);
      json = {
        confirmedAt: new Date().toISOString(),
        results: body.changes.map((x: any) => {
          const row = products.find((p) => p.id === x.itemId)!;
          row.availableForSale = x.available;
          row.active = x.available;
          row.availabilityRevision = body.id;
          return { itemId: row.id, state: "confirmed", item: row };
        }),
      };
    }
    await route.fulfill({ json });
  });
  await login(page);
  await page.getByRole("button", { name: "Find stock", exact: true }).click();
  await page
    .getByRole("button", { name: "Review product availability", exact: true })
    .click();
  await expect(
    page.getByText("Different selling prices — check carefully"),
  ).toBeVisible();
  await page
    .getByRole("switch", {
      name: "Available for sale: Warehouse beans",
      exact: true,
    })
    .click();
  expect(writes).toBe(0);
  await page.getByText("Review 1 changes", { exact: true }).click();
  await expect(
    page.getByText("Available → Hidden from sales", { exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: "test-results/availability-review.png",
    fullPage: true,
  });
  await page.getByText("Confirm changes", { exact: true }).click();
  await expect.poll(() => writes).toBe(1);
  await expect(
    page.getByRole("switch", {
      name: "Available for sale: Warehouse beans",
      exact: true,
    }),
  ).not.toBeChecked();
  await page
    .getByRole("switch", {
      name: "Available for sale: Warehouse beans",
      exact: true,
    })
    .click();
  await page.getByText("Review 1 changes", { exact: true }).click();
  await page.getByText("Confirm changes", { exact: true }).click();
  await expect.poll(() => writes).toBe(2);
  expect(products[0]!.quantity).toBe(10000);
  expect(products[1]!.availableForSale).toBe(true);
});

for (const silent of [false, true])
  test(`stock count shows offline recovery instead of false empty stock and retries safely (${silent ? "silent till" : "network error"})`, async ({
    page,
  }, info) => {
    let online = false,
      writes = 0;
    await page.route("http://192.168.50.4:5555/api/**", async (route) => {
      const url = route.request().url();
      if (url.includes("inventory/") && route.request().method() !== "GET")
        writes++;
      if (url.includes("inventory/catalogue") && !online)
        // Leave the request unanswered to exercise the actual fetch deadline.
        return silent ? undefined : route.abort("failed");
      await route.fulfill({
        json: url.includes("runtime-info")
          ? {
              edition: "community",
              apiSchema: 1,
              features: { mobilePosV1: true },
            }
          : url.includes("bootstrap")
            ? { shop, items: [product] }
            : url.includes("inventory/catalogue")
              ? {
                  shopId: shop.id,
                  branchId: shop.branchId,
                  staffId: shop.staffId,
                  asOf: new Date().toISOString(),
                  permissions: { read: true, write: true, approvalActions: [] },
                  rows: [product],
                  next: null,
                }
              : { token: "test-token" },
      });
    });
    await login(page);
    await page
      .getByRole("button", { name: "Count stock", exact: true })
      .click();
    await expect(page.getByText(/No matching stock downloaded/)).toBeVisible({
      timeout: 8000,
    });
    await expect(page.getByText("No items", { exact: true })).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Internet", exact: true }),
    ).toBeEnabled();
    await page.screenshot({ path: info.outputPath("recovery.png") });
    online = true;
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await expect(page.getByText(product.name, { exact: true })).toBeVisible();
    expect(writes).toBe(0);
  });

test("Quick Stock scans a leading zero and restores focus after receiving", async ({
  page,
}) => {
  const scope = {
    shopId: shop.id,
    branchId: shop.branchId,
    staffId: shop.staffId,
  };
  let writes = 0;
  let interruptedId: string | undefined;
  const rice = {
    ...product,
    id: "d".repeat(24),
    name: "Rice",
    barcode: "00090",
    price: 550,
    quantity: 1500,
    unit: "kg",
    quantityScale: 1000,
  };
  await page.route("http://192.168.50.4:5555/api/**", async (route) => {
    const request = route.request(),
      url = new URL(request.url());
    let json: unknown = { token: "test-token" };
    if (url.pathname.includes("runtime-info"))
      json = {
        edition: "community",
        apiSchema: 1,
        features: { mobilePosV1: true },
      };
    else if (url.pathname.includes("bootstrap"))
      json = {
        shop: {
          ...shop,
          permissions: { ...shop.permissions, quickStock: true },
          snapshotVersion: writes === 2 ? "2" : "1",
        },
        items: writes === 2 ? [product, rice] : [product],
      };
    else if (url.pathname.includes("inventory/catalogue"))
      json = {
        ...scope,
        asOf: new Date().toISOString(),
        permissions: { read: true, write: true, approvalActions: [] },
        rows: [product],
        next: null,
      };
    else if (url.pathname.endsWith("inventory/quick-stock")) {
      if (request.method() === "POST") {
        const body = request.postDataJSON();
        expect(body.scope).toEqual(scope);
        if (body.product) {
          expect(body.product).toMatchObject({
            supplierId: "depot-12",
            barcode: "00090",
            name: "Rice",
            opening: 1500,
            weighed: true,
            unit: "kg",
            categoryId: "food",
            taxId: "vat",
            taxInclusive: true,
            price: 550,
          });
          writes++;
          await route.fulfill({
            json: { item: rice },
          });
          return;
        }
        expect(body.quantity).toBe(2000);
        if (!interruptedId) {
          interruptedId = body.id;
          expect(interruptedId).toBeTruthy();
          writes++;
          return route.abort("failed");
        }
        expect(body.id).toBe(interruptedId);
        json = {
          ...body,
          operationId: "c".repeat(64),
          state: "complete",
          approvalRequired: false,
          conflicts: [],
          applied: [product.id],
          lines: [
            {
              itemId: product.id,
              name: product.name,
              expected: 10000,
              quantity: 2000,
              actualClosing: 12000,
            },
          ],
        };
      } else {
        const q = url.searchParams.get("q");
        if (q === "00090") {
          await route.fulfill({
            json: {
              scope,
              branch: "Main",
              digits: 2,
              prices: true,
              exact: false,
              rows: [],
            },
          });
          return;
        }
        if (q) expect(["00123", "beans"]).toContain(q);
        json = {
          scope,
          branch: "Main",
          digits: 2,
          prices: true,
          ...(q
            ? {
                exact: q === "00123",
                rows: [
                  {
                    ...product,
                    selling: 10,
                    cost: 5,
                    requiresConfiguration: false,
                  },
                ],
              }
            : {
                options: {
                  suppliers: Array.from({ length: 13 }, (_, i) => ({
                    id: "depot-" + (i + 1),
                    name: "Depot " + (i + 1),
                  })),
                  categories: [{ id: "food", name: "Food" }],
                  units: [{ id: "k", name: "kg" }],
                  taxes: [{ id: "vat", name: "VAT", rate: 10 }],
                },
              }),
        };
      }
    }
    await route.fulfill({ json });
  });
  await login(page);
  await page.getByRole("button", { name: "Quick Stock", exact: true }).click();
  const scan = page.getByLabel("Barcode", { exact: true });
  await expect(scan).toBeFocused();
  await page.keyboard.type("beans");
  await page.keyboard.press("Enter");
  await page
    .getByRole("button", { name: "Warehouse beans · 00123", exact: true })
    .click();
  if (process.env.QS_EVIDENCE)
    await page.screenshot({ path: process.env.QS_EVIDENCE + "/selected.png" });
  await expect(
    page.getByText("00123 · Food · BEAN", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(scan).toBeFocused();
  await page.keyboard.type("00123");
  await scan.press("Enter");
  const qty = page.getByPlaceholder("Quantity", { exact: true });
  await expect(qty).toBeFocused();
  await qty.fill("2");
  await expect(
    page.getByRole("button", { name: "+", exact: true }),
  ).toBeInViewport();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  if (process.env.QS_EVIDENCE)
    await page.screenshot({
      path: process.env.QS_EVIDENCE + "/mobile-pos.png",
    });
  await qty.press("Enter");
  await expect(page.getByText(/Stock update unconfirmed/)).toBeVisible();
  await expect(
    page.getByText("Working offline", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Ready", { exact: true })).toHaveCount(0);
  await expect(qty).toHaveValue("2");
  await page.reload();
  await page.getByRole("button", { name: "Inventory", exact: true }).click();
  await page.getByRole("button", { name: "Quick Stock", exact: true }).click();
  await page.reload();
  await page.getByRole("tab", { name: "More", exact: true }).click();
  await page
    .getByRole("button", { name: "Sign out / switch user", exact: true })
    .click();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Sign in", exact: true }),
  ).toBeVisible();
  await login(page);
  await page.getByRole("button", { name: "Quick Stock", exact: true }).click();
  await expect(page.getByText(/Stock update unconfirmed/)).toBeVisible();
  await expect(scan).toHaveCount(0);
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(page.getByText("Ready", { exact: true })).toBeVisible();
  await expect(scan).toBeFocused();
  expect(writes).toBe(1);
  await page.keyboard.type("00090");
  await expect(scan).toHaveValue("00090");
  await scan.press("Enter");
  await page.getByPlaceholder("Item name", { exact: true }).fill("Rice");
  await qty.fill("1.5");
  const choose = async (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await choose("Fractional quantities");
  await page.getByLabel("Selling price", { exact: true }).fill("5.50");
  await choose("Create Item & Scan Next");
  await expect(page.getByText("Choose a tax or select No tax.")).toBeVisible();
  expect(writes).toBe(1);
  await choose("Category · No category ▾");
  await choose("Food");
  await choose("Unit · piece ▾");
  await choose("kg");
  await choose("Tax · Select ▾");
  await choose("VAT");
  await choose("Tax exclusive");
  const supplier = page.getByRole("button", { name: /^Suppliers ·/ });
  await expect(supplier).toBeVisible();
  await supplier.click();
  await choose("Next");
  await choose("Next");
  await choose("Depot 13");
  await supplier.click();
  const search = page.getByPlaceholder("Search suppliers");
  await expect(search).toBeFocused();
  await page.keyboard.type("PoT 1");
  await search.press("ArrowDown");
  await search.press("Escape");
  await expect(search).toBeHidden();
  await expect(supplier).toContainText("Depot 13");
  await supplier.click();
  await expect(search).toHaveValue("");
  await search.fill("no matches here");
  await expect(page.getByText("No matches", { exact: true })).toBeVisible();
  await search.fill("pOT 1");
  await search.press("ArrowUp");
  await search.press("ArrowUp");
  if (process.env.QS_EVIDENCE)
    await page.screenshot({ path: process.env.QS_EVIDENCE + "/supplier.png" });
  await search.press("Enter");
  await expect(supplier).toContainText("Depot 12");
  expect(writes).toBe(1);
  await choose("Create Item & Scan Next");
  await expect(scan).toBeFocused();
  expect(writes).toBe(2);
  await choose("Back");
  await expect(page.getByTestId("item-" + rice.id)).toContainText("Rice");
  if (process.env.QS_EVIDENCE)
    await page.screenshot({ path: process.env.QS_EVIDENCE + "/sell-rice.png" });
  expect(writes).toBe(2);
});

for (const entry of ["Count stock", "Find stock"])
  test(`untracked item explains disabled quantity and empty history via ${entry}`, async ({
    page,
  }) => {
    let writes = 0;
    await page.route("http://192.168.50.4:5555/api/**", async (route) => {
      const url = route.request().url();
      if (url.includes("/inventory/") && route.request().method() === "POST")
        writes++;
      if (url.includes("/history"))
        return route.fulfill({ json: { rows: [], next: null } });
      await route.fulfill({
        json: url.includes("runtime-info")
          ? {
              edition: "community",
              apiSchema: 1,
              features: { mobilePosV1: true },
            }
          : url.includes("bootstrap")
            ? { shop, items: [product] }
            : url.includes("inventory/catalogue")
              ? {
                  shopId: shop.id,
                  branchId: shop.branchId,
                  staffId: shop.staffId,
                  asOf: new Date().toISOString(),
                  permissions: { read: true, write: true, approvalActions: [] },
                  rows: [{ ...product, tracked: false, quantity: 0 }],
                  next: null,
                }
              : { token: "test-token" },
      });
    });
    await login(page);
    await page.getByRole("button", { name: entry, exact: true }).click();
    await expect(page.getByText(/Stock is not tracked · Market/)).toBeVisible();
    await page
      .getByRole("button")
      .filter({ hasText: "Warehouse beans" })
      .click();
    await expect(page.getByText("Barcode: 00123")).toBeVisible();
    await expect(page.getByText(/Stock: 0 piece/)).toHaveCount(0);
    await expect(
      page.getByText(/Turn on Track stock quantities/),
    ).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Quantity" })).toHaveCount(
      0,
    );
    await expect(page.getByText(/On hand:/)).toHaveCount(0);
    await page
      .getByRole("button", { name: "Stock history", exact: true })
      .click();
    await expect(
      page.getByText("No stock changes recorded for this item."),
    ).toBeVisible();
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(
      page.getByText("Stock is not tracked", { exact: true }),
    ).toBeVisible();
    expect(writes).toBe(0);
  });

for (const scenario of [
  "edit",
  "sell after rename",
  "read only",
  "stale",
  "old server",
  "no suppliers",
]) {
  test("Find stock item actions · " + scenario, async ({ page }) => {
    const write = scenario !== "read only";
    const scope = {
      shopId: shop.id,
      branchId: shop.branchId,
      staffId: shop.staffId,
    };
    const detailsRevision = "d".repeat(64);
    const current = {
      ...product,
      ...(write && scenario !== "old server" ? { detailsRevision } : {}),
      quantityScale: 1000,
      quantity: 10100,
    };
    const writes: any[] = [];
    const supplierId = "e".repeat(24);
    await page.route("http://192.168.50.4:5555/api/**", async (route) => {
      const url = route.request().url();
      let json: unknown = { token: "test-token" };
      if (url.includes("runtime-info"))
        json = {
          edition: "community",
          apiSchema: 1,
          features: { mobilePosV1: true },
        };
      else if (url.includes("bootstrap"))
        json = {
          shop: {
            ...shop,
            snapshotVersion: writes.length ? "2" : "1",
            permissions: {
              ...shop.permissions,
              inventoryWrite: write,
              supplierRead: scenario !== "no suppliers",
            },
          },
          items:
            writes.length && scenario === "sell after rename"
              ? [{ ...product, name: "New beans" }]
              : [product],
        };
      else if (url.includes("inventory/catalogue"))
        json = {
          ...scope,
          asOf: new Date().toISOString(),
          permissions: { read: true, write, approvalActions: [] },
          rows: url.includes("kind=suppliers")
            ? [{ id: supplierId, name: "New supplier", active: true }]
            : [current],
          next: null,
        };
      else if (
        url.includes("/inventory/") &&
        route.request().method() === "POST"
      ) {
        writes.push(route.request().postDataJSON());
        if (scenario === "stale")
          return route.fulfill({
            status: 409,
            json: { error: { message: "Item changed" } },
          });
        if (url.endsWith("/items/" + product.id + "/details"))
          json = {
            ...scope,
            item: {
              ...current,
              name: "New beans",
              supplierId,
              supplierName: "New supplier",
              detailsRevision: "f".repeat(64),
            },
          };
      }
      return route.fulfill({ json });
    });
    await login(page);
    const btn = (name: string) =>
      page.getByRole("button", { name, exact: true });
    await btn("Find stock").click();
    await page.getByRole("button").filter({ hasText: product.name }).click();
    await expect(page.getByText("On hand: 10.1 piece")).toBeVisible();
    if (!write) {
      await expect(btn("Adjust stock")).toHaveCount(0);
      await expect(btn("Edit item")).toHaveCount(0);
      return;
    }
    if (scenario === "old server") {
      await expect(btn("Edit item")).toHaveCount(0);
      await expect(btn("Adjust stock")).toBeVisible();
      return;
    }
    await btn("Edit item").click();
    if (scenario === "no suppliers") {
      await expect(btn("Change supplier")).toHaveCount(0);
      await btn("Cancel").click();
      expect(writes).toHaveLength(0);
      return;
    }
    await page.getByRole("textbox", { name: "Item name" }).fill("New beans");
    await btn("Change supplier").click();
    await btn("New supplier").click();
    await btn("Save").click();
    if (scenario === "stale") {
      await expect(page.getByText(/Item or supplier changed/)).toBeVisible();
      await expect(btn("Cancel")).toBeVisible();
      return;
    }
    await expect(page.getByText(/Item details saved/)).toBeVisible();
    expect(writes).toEqual([
      { scope, name: "New beans", supplierId, detailsRevision },
    ]);
    await expect(
      page.getByText("New beans", { exact: true }).first(),
    ).toBeVisible();
    if (scenario === "sell after rename") {
      await btn("Back").click();
      await btn("Back").click();
      await btn("Back").click();
      await expect(page.getByTestId("item-" + product.id)).toContainText(
        "New beans",
      );
      expect(writes).toHaveLength(1);
      return;
    }
    await btn("Adjust stock").click();
    const qty = page.getByRole("textbox", { name: "Quantity", exact: true });
    await expect(qty).toHaveValue("10.1");
    await btn("Increase quantity").click();
    await expect(qty).toHaveValue("11.1");
    await btn("Decrease quantity").click();
    await expect(btn("Review")).toBeDisabled();
    await btn("Decrease quantity").click();
    await btn("Review").click();
    await expect(page.getByText(/New beans · 9.1 piece/)).toBeVisible();
    expect(writes).toHaveLength(1);
  });
}

for (const mode of ["Quick Stock", "Find stock"])
  test(
    mode + " looks up both camera encodings without creating a second item",
    async ({ page, context }) => {
      const upc = labels[0]!,
        item = {
          ...product,
          barcode: upc.barcode,
          selling: 10,
          cost: 5,
          requiresConfiguration: false,
        };
      const scope = {
        shopId: shop.id,
        branchId: shop.branchId,
        staffId: shop.staffId,
      };
      const seen: string[] = [];
      let writes = 0;
      await page.route("http://192.168.50.4:5555/api/**", async (route) => {
        const url = new URL(route.request().url());
        let json: unknown = { token: "test-token" };
        if (url.pathname.includes("runtime-info"))
          json = {
            edition: "community",
            apiSchema: 1,
            features: { mobilePosV1: true },
          };
        else if (url.pathname.includes("bootstrap"))
          json = {
            shop: {
              ...shop,
              permissions: { ...shop.permissions, quickStock: true },
            },
            items: [item],
          };
        else if (url.pathname.includes("/inventory/")) {
          if (route.request().method() !== "GET") {
            writes++;
            return route.abort();
          }
          const quick = url.pathname.endsWith("quick-stock"),
            q = url.searchParams.get(quick ? "q" : "barcode");
          if (q) seen.push(q);
          const match = q === item.barcode,
            rows = match ? [item] : [];
          json = quick
            ? {
                scope,
                branch: "Main",
                digits: 2,
                prices: true,
                ...(q
                  ? { exact: match, rows }
                  : { options: { suppliers: [] } }),
              }
            : {
                ...scope,
                rows,
                asOf: new Date().toISOString(),
                permissions: { read: true, write: true, approvalActions: [] },
                next: null,
              };
        }
        await route.fulfill({ json });
      });
      await context.grantPermissions(["camera"]);
      await login(page);
      await installRetailVideo(page, upc.rows);
      await page.getByRole("button", { name: mode, exact: true }).click();
      await page
        .getByRole("button", { name: "Scan item barcode", exact: true })
        .click();
      await page.waitForFunction(
        () => (document.querySelector("video")?.currentTime ?? 0) > 0.6,
      );
      expect(seen).toEqual([]);
      await page.evaluate(() => {
        document.body.dataset.showBarcode = "1";
      });
      await expect(page.locator("video")).toHaveCount(0, { timeout: 15000 });
      await expect
        .poll(() => seen.slice().sort())
        .toEqual(["0" + upc.barcode, upc.barcode]);
      await expect(
        page.getByText(item.name, { exact: false }).first(),
      ).toBeVisible();
      if (mode === "Quick Stock")
        await expect(
          page.getByPlaceholder("Quantity", { exact: true }),
        ).toBeFocused();
      expect(writes).toBe(0);
      if (process.env.QS_EVIDENCE)
        await page.screenshot({
          path: process.env.QS_EVIDENCE + "/" + mode.replace(" ", "-") + ".png",
        });
    },
  );
