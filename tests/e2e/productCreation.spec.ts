import { labels, installRetailVideo } from "./retailVideo";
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
    itemWrite: true,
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
  await page.getByRole("tab", { name: "Menu", exact: true }).click();
  await page.getByRole("button", { name: "Create item", exact: true }).click();
}

for (const retry of [false, true])
  test(`create product with opening stock, supplier and ${retry ? "lost-response retry" : "add to sale"}`, async ({
    page,
  }) => {
    let writes: any[] = [];
    await page.route("http://192.168.50.4:5555/api/**", async (route) => {
      const url = route.request().url();
      let json: any = { token: "test-token" };
      const scope = {
        shopId: shop.id,
        branchId: shop.branchId,
        staffId: shop.staffId,
      };
      if (url.includes("runtime-info"))
        json = {
          edition: "community",
          apiSchema: 1,
          features: { mobilePosV1: true },
        };
      else if (url.includes("bootstrap"))
        json = {
          shop: { ...shop, snapshotVersion: writes.length ? "new-grant" : "1" },
          items: [
            product,
            ...(writes.length
              ? [
                  {
                    ...product,
                    id: "new-item",
                    name: writes[0].product.name,
                    price: writes[0].product.price,
                  },
                ]
              : []),
          ],
        };
      else if (url.includes("products/options"))
        json = {
          ...scope,
          categories: [{ id: "food", name: "Food" }],
          suppliers: [
            { id: "supplier", name: "Market supplier" },
            ...Array.from({ length: 12 }, (_, i) => ({
              id: "s" + i,
              name: "Warehouse " + i,
            })),
          ],
          taxes: [],
          units: [],
          trackStock: false,
          truncated: false,
        };
      else if (url.includes("products/lookup"))
        json = { ...scope, rows: [], truncated: false };
      else if (url.endsWith("/products")) {
        const body = route.request().postDataJSON();
        writes.push(body);
        if (retry && writes.length === 1) {
          await route.abort();
          return;
        }
        json = {
          ...scope,
          confirmedAt: new Date().toISOString(),
          item: {
            ...product,
            id: "new-item",
            name: body.product.name,
            price: body.product.price,
            barcode: body.product.barcode,
          },
        };
      }
      await route.fulfill({ json });
    });
    await login(page);
    await page
      .getByRole("textbox", { name: "Barcode", exact: true })
      .fill("8901234567890");
    await page
      .getByRole("button", { name: "Check barcode", exact: true })
      .click();
    await page
      .getByRole("textbox", { name: "Name", exact: true })
      .fill("New supermarket milk");
    await page
      .getByRole("textbox", { name: "Selling price", exact: true })
      .fill("65");
    await page.getByRole("button", { name: "Suppliers", exact: true }).click();
    const picker = page.getByRole("textbox", {
      name: "Search suppliers",
      exact: true,
    });
    await expect(
      page.getByRole("button", { name: "Warehouse 11", exact: true }),
    ).toBeVisible();
    await picker.fill("rKeT");
    await picker.press("ArrowDown");
    await picker.press("Escape");
    await page.getByRole("button", { name: "Suppliers", exact: true }).click();
    await picker.fill("rKeT");
    await picker.press("ArrowDown");
    await picker.press("Enter");
    await expect(
      page.getByRole("button", { name: "Market supplier", exact: true }),
    ).toBeVisible();
    await page.screenshot({
      path: test.info().outputPath("create-item.png"),
      fullPage: true,
    });
    await expect(
      page.getByText("Turn on Track stock to enter opening stock."),
    ).toBeVisible();
    await page
      .getByRole("switch", { name: "Track stock", exact: true })
      .click();
    await page
      .getByRole("textbox", { name: "Opening stock (optional)", exact: true })
      .fill("12");
    await page
      .getByRole("button", { name: "Review new item", exact: true })
      .click();
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(
      page.getByRole("textbox", {
        name: "Opening stock (optional)",
        exact: true,
      }),
    ).toHaveValue("12");
    await page
      .getByRole("button", { name: "Review new item", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Save & add to sale", exact: true })
      .click();
    if (retry) {
      await expect(
        page.getByRole("button", { name: "Retry", exact: true }),
      ).toBeEnabled();
      await page
        .getByRole("button", { name: "Save & add to sale", exact: true })
        .click();
      await expect.poll(() => writes.length).toBe(2);
      expect(writes[0]).toEqual(writes[1]);
    }
    await expect.poll(() => writes.length).toBe(retry ? 2 : 1);
    expect(writes[0].product.opening).toBe(12000);
    expect(writes[0].product.supplierId).toBe("supplier");
    expect(writes[0].product.price).toBe(6500);
    await expect(
      page.getByRole("textbox", { name: "Search items", exact: true }),
    ).toBeVisible();
  });

test("offline barcode and expired draft access recover without losing stock or posting twice", async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date());
  let days = 5;
  let offline = false,
    writes = 0;
  const scope = {
    shopId: shop.id,
    branchId: shop.branchId,
    staffId: shop.staffId,
  };
  await page.route("http://192.168.50.4:5555/api/**", async (route) => {
    const url = route.request().url();
    if (offline) return route.abort();
    let json: any = { token: "test-token" };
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
          offlineUntil: new Date(Date.now() + 86400000 * days).toISOString(),
        },
        items: [product],
      };
    else if (url.includes("products/options"))
      json = {
        ...scope,
        categories: [],
        suppliers: [],
        taxes: [],
        units: [],
        trackStock: false,
        truncated: false,
      };
    else if (url.includes("products/lookup"))
      json = { ...scope, rows: [], truncated: false };
    else if (url.endsWith("/products")) {
      writes++;
      json = {
        ...scope,
        confirmedAt: new Date().toISOString(),
        item: { ...product, id: "added" },
      };
    }
    await route.fulfill({ json });
  });
  await login(page);
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const field = (name: string) =>
    page.getByRole("textbox", { name, exact: true });
  await field("Barcode").fill("8901234567890");
  await field("Name").fill("Test milk");
  await field("Selling price").fill("3");
  await page.getByRole("switch", { name: "Track stock" }).click();
  await field("Opening stock (optional)").fill("12");
  offline = true;
  await button("Save draft on phone").click();
  await expect(page.getByText(/Draft saved on this phone only/)).toBeVisible();
  await field("Name").fill("Test milk updated");
  await expect(page.getByText(/Draft saved on this phone only/)).toHaveCount(0);
  await button("Check barcode").click();
  await expect
    .soft(page.getByRole("alert").first())
    .toContainText("Reconnect to your shop to check this barcode", {
      timeout: 2000,
    });
  await page.clock.setFixedTime(new Date(Date.now() + 86400000 * 6));
  await button("Save draft on phone").click();
  await expect(page.getByRole("alert").first()).toContainText(
    "Reconnect to your shop to continue adding items",
    { timeout: 2000 },
  );
  expect(writes).toBe(0);
  offline = false;
  // A reachable server with an expired grant must not unlock a write.
  await button("Reconnect to shop").click();
  await expect(button("Reconnect to shop")).toBeEnabled();
  await expect(page.getByRole("alert").first()).toContainText(
    "Reconnect to your shop to continue adding items",
  );
  await expect(page.getByText(/Draft saved on this phone/)).toHaveCount(0);
  await expect(
    page.getByText(
      /Keep taking sales|sell (online|offline)|Pending sales sync|networkError/,
    ),
  ).toHaveCount(0);
  expect(writes).toBe(0);
  days = 8;
  await button("Reconnect to shop").click();
  await expect(page.getByText(/New barcode/)).toBeVisible();
  await expect(field("Opening stock (optional)")).toHaveValue("12");
  await button("Back").click();
  await expect(button("Create item")).toBeVisible();
  offline = true;
  await page.clock.setFixedTime(new Date(Date.now() + 86400000 * 9));
  await button("Create item").click();
  await expect(page.getByRole("alert").first()).toContainText(
    "Reconnect to your shop to continue adding items",
  );
  await expect(field("Name")).toHaveCount(0);
  await button("Reconnect to shop").click();
  await expect(page.getByRole("alert").first()).toContainText("Cannot reach");
  offline = false;
  days = 12;
  await button("Reconnect to shop").click();
  await expect(field("Name")).toHaveValue("Test milk updated");
  await expect(field("Opening stock (optional)")).toHaveValue("12");
  await button("Review new item").click();
  await button("Save").click();
  await expect(
    page.getByRole("textbox", { name: "Search items", exact: true }),
  ).toBeVisible();
  expect(writes).toBe(1);
});

test("Create item checks both UPC encodings after reopening and clears the scan on edit", async ({
  page,
  context,
}) => {
  const upc = labels.find((label) => label.name === "UPC-A")!;
  const existing = { ...product, barcode: upc.barcode };
  const scope = {
    shopId: shop.id,
    branchId: shop.branchId,
    staffId: shop.staffId,
  };
  let writes = 0;
  await page.route("http://192.168.50.4:5555/api/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/products")) {
      writes++;
      return route.abort();
    }
    const json = url.pathname.endsWith("/runtime-info")
      ? { edition: "community", apiSchema: 1, features: { mobilePosV1: true } }
      : url.pathname.includes("bootstrap")
        ? { shop, items: [existing] }
        : url.pathname.endsWith("/products/options")
          ? {
              ...scope,
              categories: [],
              suppliers: [],
              taxes: [],
              units: [],
              trackStock: false,
              truncated: false,
            }
          : url.pathname.endsWith("/products/lookup")
            ? {
                ...scope,
                rows:
                  url.searchParams.get("barcode") === upc.barcode
                    ? [existing]
                    : [],
                truncated: false,
              }
            : { token: "test-token" };
    await route.fulfill({ json });
  });
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const field = (name: string) =>
    page.getByRole("textbox", { name, exact: true });
  const warning = page.getByText(/already belongs to an item/);
  await context.grantPermissions(["camera"]);
  await login(page);
  await installRetailVideo(page, upc.rows);
  await button("Scan item barcode").click();
  await expect(page.locator("video")).toHaveCount(1);
  await page.evaluate(() => {
    document.body.dataset.showBarcode = "1";
  });
  await expect(warning).toBeVisible({ timeout: 15000 });
  await button("Check barcode").click();
  await expect(warning).toBeVisible();
  await expect(button("Review new item")).toBeDisabled();
  await field("Name").fill("QA draft");
  await field("Selling price").fill("15");
  await button("Save draft on phone").click();
  await expect(page.getByText(/Draft saved on this phone/)).toBeVisible();
  await button("Back").click();
  await page.getByRole("tab", { name: "Menu", exact: true }).click();
  await button("Create item").click();
  await expect(field("Name")).toHaveValue("QA draft");
  await expect(field("Barcode")).toHaveValue(
    new RegExp("^0?" + upc.barcode + "$"),
  );
  await button("Review new item").click();
  await button("Save & add to sale").click();
  await expect(warning).toBeVisible();
  await expect(button("Review new item")).toBeDisabled();
  await field("Barcode").fill("0000999");
  await button("Check barcode").click();
  await expect(page.getByText(/New barcode/)).toBeVisible();
  await expect(button("Review new item")).toBeEnabled();
  expect(writes).toBe(0);
});
