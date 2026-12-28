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
  await page.getByRole("tab", { name: "Menu", exact: true }).click();
  const inventory = page.getByRole("button", {
    name: "Inventory",
    exact: true,
  });
  await expect(inventory).toContainText("Inventory");
  await inventory.click();
}
for (const mode of ["Count stock", "Receive stock", "Damage", "Loss"])
  for (const outcome of [
    "local confirmation",
    "conflicting stock",
    "server status recovery",
    "discard confirmed",
  ])
    test(`${mode} review back works and clears completed drafts (${outcome})`, async ({
      page,
    }, testInfo) => {
      const completedElsewhere = outcome === "server status recovery";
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
          json =
            outcome === "conflicting stock"
              ? { ...prepared, state: "conflict", conflicts: [product.id] }
              : { ...prepared, state: "complete", applied: [product.id] };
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
      const search = page.getByRole("textbox", {
        name: "Search items",
        exact: true,
      });
      await search.fill("00123");
      await search.press("Enter");
      await page
        .getByRole("button")
        .filter({ hasText: "Warehouse beans" })
        .click();
      if (hint) await expect(page.getByText(hint)).toBeVisible();
      const quantityField = page.getByRole("textbox", {
        name: "Quantity",
        exact: true,
      });
      const saveLine = page.getByRole("button", { name: "Save", exact: true });
      await quantityField.fill("2");
      // GestureScroll reserves 84 pixels below the focused input on phones.
      const fieldBox = await quantityField.boundingBox();
      const saveBox = await saveLine.boundingBox();
      if (!fieldBox || !saveBox) throw new Error("Missing quantity or Save");
      expect(saveBox.y).toBeGreaterThanOrEqual(fieldBox.y + fieldBox.height);
      expect(
        saveBox.y + saveBox.height - fieldBox.y - fieldBox.height,
      ).toBeLessThanOrEqual(84);
      await saveLine.click();
      await expect(search).toHaveValue("");
      await expect(search).toBeFocused();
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
      const discard = page.getByRole("button", {
        name: "Discard draft",
        exact: true,
      });
      await discard.click();
      await expect(
        page.getByText("Discard draft?", { exact: true }),
      ).toBeVisible();
      await page.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(
        page.getByRole("textbox", { name: "Reason / reference" }),
      ).toHaveValue("Delivery 123");
      await expect(
        page.getByText("Warehouse beans · 2 piece", { exact: true }),
      ).toBeVisible();
      expect(writes).toBe(0);
      if (outcome === "discard confirmed") {
        await discard.click();
        const dialog = page.getByRole("dialog");
        await expect(dialog).toContainText(mode);
        await page.screenshot({
          path: testInfo.outputPath("discard-confirm.png"),
        });
        await dialog
          .getByRole("button", { name: "Discard draft", exact: true })
          .click();
        await expect(
          page.getByText("No drafts", { exact: true }),
        ).toBeVisible();
        await page.reload();
        await page.getByRole("tab", { name: "Menu", exact: true }).click();
        await page
          .getByRole("button", { name: "Inventory", exact: true })
          .click();
        await expect(
          page.getByText("No drafts", { exact: true }),
        ).toBeVisible();
        expect(prepared).toBeUndefined();
        expect(writes).toBe(0);
        return;
      }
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
        await page.getByRole("tab", { name: "Menu", exact: true }).click();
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
      if (outcome === "conflicting stock") {
        const label = mode === "Count stock" ? "Counted quantity" : "Quantity";
        await expect(
          page.getByText(`Warehouse beans · Conflict · ${label}: 2`),
        ).toBeVisible();
        await expect(
          page.getByText(/Stock changed or insufficient stock/),
        ).toHaveCount(1);
        await expect(page.getByText(/Warehouse beans.*→/)).toHaveCount(0);
        expect(writes).toBe(1);
        return;
      }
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
      await page.getByRole("tab", { name: "Menu", exact: true }).click();
      await page
        .getByRole("button", { name: "Inventory", exact: true })
        .click();
      await expect(
        page.getByRole("button", { name: new RegExp("^" + mode + " ·") }),
      ).toHaveCount(0);
      expect(writes).toBe(1);
    });
async function startCountBeforeStockChange(page: Page) {
  let balance = product.quantity;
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
                rows: [
                  {
                    ...product,
                    quantity: balance,
                    revision:
                      balance === product.quantity
                        ? product.revision
                        : "e".repeat(64),
                  },
                ],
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
  const quantity = page.getByRole("textbox", { name: "Quantity", exact: true });
  // Hold the first checkpoint read so a fast reload cannot hide the race.
  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (key) {
      const request = original.call(this, key);
      if (String(key).includes(":draft:")) {
        IDBObjectStore.prototype.get = original;
        const setter = Object.getOwnPropertyDescriptor(
          IDBRequest.prototype,
          "onsuccess",
        )!.set!;
        Object.defineProperty(request, "onsuccess", {
          set(callback) {
            setter.call(request, (event: Event) => {
              window.addEventListener(
                "resume-draft-read",
                () => callback.call(request, event),
                { once: true },
              );
              document.body.dataset.draftHeld = "yes";
            });
          },
        });
      }
      return request;
    };
  });
  await quantity.fill("1");
  await page.waitForFunction(() => document.body.dataset.draftHeld === "yes");
  await quantity.fill("7");
  await quantity.blur();
  const card = page.getByTestId("count-quantity-card");
  await expect(card).toHaveAttribute("aria-busy", "true");
  const mayLeave = () =>
    page.evaluate(() =>
      window.dispatchEvent(new Event("beforeunload", { cancelable: true })),
    );
  expect(await mayLeave()).toBe(false);
  await page.evaluate(() =>
    window.dispatchEvent(new Event("resume-draft-read")),
  );
  await expect(card).not.toHaveAttribute("aria-busy", "true");
  expect(await mayLeave()).toBe(true);
  balance = 12000;
  return quantity;
}

test("count requires explicit quantity and a saved zero survives app restart", async ({
  page,
}) => {
  const quantity = await startCountBeforeStockChange(page);
  // The browser does not persist credentials across a cold start.
  await page.reload();
  await page.getByRole("tab", { name: "Menu", exact: true }).click();
  await page.getByRole("button", { name: "Inventory", exact: true }).click();
  const resume = page.getByRole("button", {
    name: "Review · Count stock · Warehouse beans · 7 piece",
    exact: true,
  });
  await expect(resume).toBeInViewport({ ratio: 1 });
  // Simulate opening a new count by mistake after a cold start.
  await page.getByRole("button", { name: "Count stock", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Review · 0", exact: true }),
  ).toBeVisible();
  await page.reload();
  await page.getByRole("tab", { name: "Menu", exact: true }).click();
  await page.getByRole("button", { name: "Inventory", exact: true }).click();
  await expect(resume).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: "test-results/inventory-resume-count.png" });
  await resume.click();
  await expect(
    page.getByText("Warehouse beans · 7 piece", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(quantity).toHaveValue("7");
  await expect(page.getByText("Stock at start: 10 piece")).toBeVisible();
  await expect(page.getByText("On hand: —")).toBeVisible();
  await page.getByRole("textbox", { name: "Quantity", exact: true }).fill("0");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Review · 1", exact: true }),
  ).toBeVisible();
  await page.reload();
  await page.getByRole("tab", { name: "Menu", exact: true }).click();
  await page.getByRole("button", { name: "Inventory", exact: true }).click();
  await expect(
    page.getByRole("button", {
      name: "Review · Count stock · Warehouse beans · 0 piece",
      exact: true,
    }),
  ).toBeVisible();
  await page.getByRole("button", { name: /Count stock · 1/ }).click();
  await expect(
    page.getByText("Warehouse beans · 0 piece", { exact: true }),
  ).toBeVisible();
});

test("resumed count ignores a reassigned barcode and finds the original item by name", async ({
  page,
}) => {
  const quantity = await startCountBeforeStockChange(page);
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("Back").click();
  await button("Review · 1").click();
  await page.route("**/inventory/catalogue**", async (route) => {
    const params = new URL(route.request().url()).searchParams;
    if (params.get("q") === product.name) return route.fallback();
    const reassigned = params.get("barcode") === product.barcode;
    await route.fulfill({
      json: {
        shopId: shop.id,
        branchId: shop.branchId,
        staffId: shop.staffId,
        asOf: new Date().toISOString(),
        permissions: { read: true, write: true, approvalActions: [] },
        rows: reassigned
          ? [{ ...product, id: "c".repeat(24), quantity: 77000 }]
          : [],
        next: null,
      },
    });
  });
  const lookup = page.waitForRequest(
    (req) => new URL(req.url()).searchParams.get("q") === product.name,
  );
  await button("Edit").click();
  await lookup;
  await expect(page.getByText("On hand: 12 piece")).toBeVisible();
  await expect(quantity).toHaveValue("7");
  await button("Recount this item").click();
  await expect(quantity).toHaveValue("");
  await expect(page.getByText("On hand: 12 piece")).toBeVisible();
});

test("resumed count shows fresh stock but retains its original revision for conflict detection", async ({
  page,
}) => {
  const quantity = await startCountBeforeStockChange(page);
  const review = page.getByRole("button", { name: "Review · 1", exact: true });
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await review.click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(page.getByText("Stock at start: 10 piece")).toBeVisible();
  await expect(page.getByText("On hand: 12 piece")).toBeVisible();
  await page.screenshot({ path: "test-results/inventory-changed-count.png" });
  await expect(quantity).toHaveValue("7");
  await quantity.fill("0");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await review.click();
  await page
    .getByRole("textbox", { name: "Reason / reference" })
    .fill("Stock changed during count");
  await page.route("**/inventory/operations", (route) =>
    route.fulfill({ status: 409, json: { message: "inventoryConflict" } }),
  );
  const prepared = page.waitForRequest(
    (r) => r.url().endsWith("/inventory/operations") && r.method() === "POST",
  );
  await page
    .getByRole("button", { name: "Submit for review", exact: true })
    .click();
  expect((await prepared).postDataJSON().lines).toEqual([
    { itemId: product.id, quantity: 0, revision: product.revision },
  ]);
});

test("finding a saved count again must not silently accept another till's stock change", async ({
  page,
}) => {
  const quantity = await startCountBeforeStockChange(page);
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("Save").click();
  await button("Review · 1").waitFor();
  const search = page.getByRole("textbox", {
    name: "Search items",
    exact: true,
  });
  await search.fill(product.barcode);
  const loaded = page.waitForResponse(
    (response) =>
      response.url().includes("inventory/catalogue") &&
      response.url().includes(product.barcode),
  );
  await search.press("Enter");
  await loaded;
  await page
    .getByRole("button")
    .filter({ hasText: product.name })
    .first()
    .click();
  await expect(quantity).toHaveValue("7");
  await expect(page.getByText("On hand: 12 piece")).toBeVisible();
  await expect(page.getByText("Stock at start: 10 piece")).toBeVisible();
  await expect(button("Recount this item")).toBeVisible();
  await button("Save").click();
  await button("Review · 1").click();
  await page
    .getByRole("textbox", { name: "Reason / reference" })
    .fill("Reopened count");
  await page.route("**/inventory/operations", (route) =>
    route.fulfill({ status: 409, json: { message: "inventoryConflict" } }),
  );
  const request = page.waitForRequest(
    (r) => r.url().endsWith("/inventory/operations") && r.method() === "POST",
  );
  await button("Submit for review").click();
  expect((await request).postDataJSON().lines).toEqual([
    { itemId: product.id, quantity: 7000, revision: product.revision },
  ]);
});

test("explicit recount requires a new quantity and uses the current stock revision", async ({
  page,
}) => {
  const quantity = await startCountBeforeStockChange(page);
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("Back").click();
  await button("Review · 1").click();
  await button("Edit").click();
  await expect(quantity).toHaveValue("7");
  await button("Recount this item").click();
  await expect(quantity).toHaveValue("");
  await expect(quantity).toBeFocused();
  await expect(button("Save")).toBeDisabled();
  await button("Back").click();
  await button("Review · 1").click();
  await button("Edit").click();
  await expect(quantity).toHaveValue("7");
  await button("Recount this item").click();
  await expect(page.getByText("On hand: 12 piece")).toBeVisible();
  await quantity.fill("3");
  await button("Save").click();
  await button("Review · 1").click();
  await page
    .getByRole("textbox", { name: "Reason / reference" })
    .fill("Recount");
  await page.route("**/inventory/operations", (route) =>
    route.fulfill({ status: 409, json: { message: "inventoryConflict" } }),
  );
  const request = page.waitForRequest(
    (r) => r.url().endsWith("/inventory/operations") && r.method() === "POST",
  );
  await button("Submit for review").click();
  expect((await request).postDataJSON().lines).toEqual([
    { itemId: product.id, quantity: 3000, revision: "e".repeat(64) },
  ]);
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
  await page.getByRole("tab", { name: "Menu", exact: true }).click();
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
    .getByRole("button", { name: "Review item availability", exact: true })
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
    await expect(
      page.getByText("Working offline", { exact: true }),
    ).toBeVisible();
    await expect(page.getByText("Ready", { exact: true })).toHaveCount(0);
    await page.screenshot({ path: info.outputPath("recovery.png") });
    online = true;
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await expect(page.getByText(product.name, { exact: true })).toBeVisible();
    await expect(page.getByText("Ready", { exact: true })).toBeVisible();
    await expect(
      page.getByText("Working offline", { exact: true }),
    ).toHaveCount(0);
    await page.screenshot({ path: info.outputPath("reconnected.png") });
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
  const unsafeRequests: string[] = [];
  page.on("request", (request) => {
    if (
      decodeURIComponent(request.url()).includes("reject-qa") ||
      request.postData()?.includes("reject-qa")
    )
      unsafeRequests.push(request.method());
  });
  let writes = 0;
  const lookups: string[] = [];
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
          snapshotVersion: String(1 + writes),
        },
        items:
          writes >= 2
            ? [
                product,
                {
                  ...product,
                  id: "c".repeat(24),
                  name: "Rice",
                  barcode: "00090",
                },
              ]
            : [product],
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
            barcode: "00090",
            name: "Rice",
            supplierId: "s11",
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
            json: { item: { ...product, quantity: 1500 } },
          });
          return;
        }
        expect(body.quantity).toBe(2000);
        writes++;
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
        if (q) lookups.push(q);
        if (q) expect(["00123", "beans"]).toContain(q);
        json = {
          scope,
          branch: "Main",
          digits: 2,
          prices: true,
          ...(q
            ? {
                exact: q === product.barcode,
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
                    id: "s" + i,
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
  // Exercise the controls with a blank stream, without opening a real camera.
  await installBarcodeStream(page);
  const external: string[] = [];
  // Only the shop API is fulfilled locally. No camera decoder is mocked.
  page.on("request", (req) => {
    if (
      /^https?:/.test(req.url()) &&
      !/^(localhost|127\.0\.0\.1|192\.168\.50\.4)$/.test(
        new URL(req.url()).hostname,
      )
    )
      external.push(new URL(req.url()).hostname);
  });
  const open = page.getByRole("button", { name: "Scan item barcode" });
  await page.context().setOffline(true);
  await open.click();
  const close = page.getByRole("button", { name: "Close", exact: true });
  await expect(close).toBeVisible();
  await page.waitForFunction(
    () => (document.querySelector("video")?.currentTime ?? 0) > 0,
  );

  if (process.env.QS_EVIDENCE)
    await page.screenshot({
      path: process.env.QS_EVIDENCE + "/quick-stock-camera.png",
    });
  const originalSize = page.viewportSize();
  await page.setViewportSize({ width: 320, height: 640 });
  await expect(close).toBeInViewport({ ratio: 0.99 });
  await expect(page.locator("video")).toBeInViewport({ ratio: 0.99 });
  if (originalSize) await page.setViewportSize(originalSize);
  await expect(page.locator("video")).toBeInViewport({ ratio: 0.99 });
  await expect(page.locator("video")).toHaveCSS("height", "220px");
  await close.click();
  await expect(page.locator("video")).toHaveCount(0);
  await expect(open).toBeVisible();
  await expect(scan).toBeFocused();
  await page.context().setOffline(false);
  for (const invalid of [
    "upi://pay?pa=reject-qa@invalid",
    "  https://reject-qa.invalid",
    "posnic://reject-qa",
  ]) {
    await scan.fill(invalid);
    await scan.press("Enter");
    await expect(page.getByText(/Scan a product barcode/)).toBeVisible();
    await expect(scan).toHaveValue("");
    await expect(scan).toBeFocused();
    expect(unsafeRequests).toEqual([]);
  }
  await page.context().setOffline(true);
  await open.click();
  await page.waitForFunction(
    () => (document.querySelector("video")?.currentTime ?? 0) > 1,
  );
  expect(lookups).toEqual([]);
  await page.evaluate(() => {
    document.body.dataset.showBarcode = "1";
  });
  const qty = page.getByPlaceholder("Quantity", { exact: true });
  await expect(qty).toBeFocused({ timeout: 15000 });
  await expect(page.locator("video")).toHaveCount(0);
  expect(lookups).toEqual(["00123"]);
  expect(external).toEqual([]);
  await expect(page.getByText(product.name, { exact: true })).toBeVisible();
  await page.context().setOffline(false);
  await qty.fill("2");
  await expect(
    page.getByRole("button", { name: "+", exact: true }),
  ).toBeInViewport();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(await page.evaluate(() => window.innerWidth));
  if (process.env.QS_EVIDENCE)
    await page.screenshot({
      path: process.env.QS_EVIDENCE + "/mobile-pos.png",
    });
  await qty.press("Enter");
  await expect(scan).toBeFocused();
  expect(writes).toBe(1);
  expect(lookups).toEqual(["00123"]);
  // Use the actual focus after Enter. Locator.fill would silently refocus the field.
  await page.keyboard.type("beans");
  await expect(scan).toHaveValue("beans");
  await page.keyboard.press("Enter");
  await page
    .getByRole("button", { name: "Warehouse beans · 00123", exact: true })
    .click();
  await expect(qty).toBeFocused();
  await expect(
    page.getByText("00123 · Food · BEAN", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("beans · Food · BEAN", { exact: true }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(scan).toBeFocused();
  await page.keyboard.type("00090");
  await expect(scan).toHaveValue("00090");
  await scan.press("Enter");
  await expect(page.getByText("00090", { exact: true })).toBeVisible();
  await page.getByPlaceholder("Item name", { exact: true }).fill("Rice");
  await qty.fill("1.5");
  const choose = async (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await choose("Fractional quantities");
  await page.getByLabel("Selling price", { exact: true }).fill("5.50");
  await choose("Create Item & Scan Next");
  const taxWarning = page.getByText("Choose a tax or select No tax.");
  await expect(taxWarning).toBeInViewport({ ratio: 1 });
  await expect(
    page.getByRole("button", { name: "Create Item & Scan Next", exact: true }),
  ).toBeInViewport({ ratio: 1 });
  if (process.env.QS_EVIDENCE)
    await page.screenshot({
      path: process.env.QS_EVIDENCE + "/tax-warning.png",
    });
  expect(writes).toBe(1);
  await choose("Category · No category ▾");
  await choose("Food");
  await choose("Unit · piece ▾");
  await choose("kg");
  await qty.focus();
  const taxChoice = page.getByRole("button", {
    name: "Tax · Select ▾",
    exact: true,
  });
  await taxChoice.scrollIntoViewIfNeeded();
  await expect(qty).toBeFocused();
  await taxChoice.click();
  await expect(page.getByPlaceholder("Search Tax")).toBeFocused();
  await expect(
    page.getByRole("button", { name: "VAT", exact: true }),
  ).toBeInViewport();
  await choose("VAT");
  await expect(taxWarning).toHaveCount(0);
  await choose("Tax exclusive");
  const supplier = page.getByRole("button", { name: /^Supplier/ });
  await supplier.click();
  await choose("More options");
  await choose("More options");
  await choose("Depot 13");
  await supplier.click();
  const search = page.getByPlaceholder("Search Supplier");
  await expect(search).toHaveValue("");
  await expect(search).toBeFocused();
  await page.keyboard.type("PoT 1");
  await expect(search).toHaveValue("PoT 1");
  await search.press("ArrowDown");
  await search.press("Escape");
  await expect(search).toBeHidden();
  await expect(supplier).toContainText("Depot 13");
  await supplier.click();
  await search.fill("pOT 1");
  await search.press("ArrowUp");
  await search.press("ArrowUp");
  await search.press("Enter");
  await expect(supplier).toContainText("Depot 12");
  expect(writes).toBe(1);
  await choose("Create Item & Scan Next");
  await expect(scan).toBeFocused();
  expect(writes).toBe(2);
  await page.keyboard.type("00123");
  await expect(scan).toHaveValue("00123");
  await page.keyboard.press("Enter");
  await expect(qty).toBeFocused();
  await qty.fill("2");
  const addStock = page.getByRole("button", {
    name: "Add Stock & Scan Next",
    exact: true,
  });
  await addStock.scrollIntoViewIfNeeded();
  await expect(qty).toBeFocused();
  await addStock.click();
  await expect(scan).toBeFocused();
  expect(writes).toBe(3);
  await page.keyboard.type("beans");
  await expect(scan).toHaveValue("beans");
  await page.keyboard.press("Enter");
  await page
    .getByRole("button", { name: "Warehouse beans · 00123", exact: true })
    .click();
  await expect(qty).toBeFocused();
  await qty.fill("2");
  await page.keyboard.press("Enter");
  await expect(scan).toBeFocused();
  await expect(scan).toHaveValue("");
  await page.keyboard.type("00123");
  await expect(scan).toHaveValue("00123");
  expect(writes).toBe(4);
  await page.getByRole("tab", { name: "Sell", exact: true }).click();
  await expect(page.getByTestId("item-" + "c".repeat(24))).toBeVisible();
});

for (const entry of ["Count stock", "Find stock"])
  test(`untracked item explains disabled quantity and empty history via ${entry}`, async ({
    page,
  }) => {
    let writes = 0;
    const historyReads: string[] = [];
    await page.route("http://192.168.50.4:5555/api/**", async (route) => {
      const url = route.request().url();
      if (url.includes("/inventory/") && route.request().method() === "POST")
        writes++;
      if (url.includes("/history")) {
        historyReads.push(route.request().method() + " " + url);
        if (entry === "Find stock" && historyReads.length === 1)
          return route.fulfill({ status: 502, body: "Bad Gateway" });
        return route.fulfill({ json: { rows: [], next: null } });
      }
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
    expect(historyReads).toHaveLength(entry === "Find stock" ? 2 : 1);
    expect(new Set(historyReads).size).toBe(1);
    expect(historyReads[0]).toMatch(/^GET /);
    expect(writes).toBe(0);
  });

for (const scenario of [
  "edit",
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
            permissions: {
              ...shop.permissions,
              inventoryWrite: write,
              supplierRead: scenario !== "no suppliers",
            },
          },
          items: [product],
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

for (const entry of ["Count stock", "Find stock"])
  test(
    entry + " shows independent item edits at zero stock",
    async ({ page }, info) => {
      const scope = {
        shopId: shop.id,
        branchId: shop.branchId,
        staffId: shop.staffId,
      };
      let current = {
        ...product,
        unit: entry === "Find stock" ? "" : product.unit,
        quantity: 0,
        editIdentifiers: true,
        editCategory: true,
        detailsRevision: "a".repeat(64),
      };
      const writes: string[] = [];
      await page.route("http://192.168.50.4:5555/api/**", async (route) => {
        const url = route.request().url();
        if (
          url.includes("/inventory/") &&
          route.request().method() === "POST"
        ) {
          writes.push(url);
          const body = route.request().postDataJSON();
          expect(body.scope).toEqual(scope);
          expect(body.detailsRevision).toBe(current.detailsRevision);
          expect(Object.keys(body).sort()).toEqual(
            [
              body.supplierId
                ? "supplierId"
                : body.categoryId
                  ? "categoryId"
                  : body.sku
                    ? "sku"
                    : "barcode",
              "scope",
              "detailsRevision",
            ].sort(),
          );
          if (body.sku === "99999")
            return route.fulfill({
              status: 409,
              json: { error: { message: "Stale" } },
            });
          if (body.barcode === "00111")
            return route.fulfill({
              status: 422,
              json: { error: { message: "Already used" } },
            });
          const previousRevision = current.revision;
          current = {
            ...current,
            supplierId: body.supplierId ?? current.supplierId,
            supplierName:
              body.supplierId === "s12" ? "Depot 12" : current.supplierName,
            categoryId: body.categoryId ?? current.categoryId,
            category:
              body.categoryId === "cat12" ? "Pantry 12" : current.category,
            sku: body.sku ?? current.sku,
            barcode: body.barcode ?? current.barcode,
            detailsRevision: String(writes.length).repeat(64),
            revision: String(writes.length).repeat(64),
          };
          return route.fulfill({
            json: { ...scope, previousRevision, item: current },
          });
        }
        return route.fulfill({
          json: url.includes("runtime-info")
            ? {
                edition: "community",
                apiSchema: 1,
                features: { mobilePosV1: true },
              }
            : url.includes("bootstrap")
              ? { shop, items: [current] }
              : url.includes("inventory/catalogue")
                ? {
                    ...scope,
                    asOf: new Date().toISOString(),
                    permissions: {
                      read: true,
                      write: true,
                      approvalActions: [],
                    },
                    rows: url.includes("kind=suppliers")
                      ? Array.from({ length: 7 }, (_, i) => {
                          const index = i + (url.includes("after=") ? 7 : 0);
                          return {
                            id: "s" + index,
                            name: "Depot " + index,
                            active: index !== 11,
                          };
                        })
                      : url.includes("kind=categories")
                        ? Array.from({ length: 14 }, (_, i) => ({
                            id: "cat" + i,
                            name: "Pantry " + i,
                            active: true,
                          }))
                        : [current],
                    next:
                      url.includes("kind=suppliers") && !url.includes("after=")
                        ? "b".repeat(24)
                        : null,
                  }
                : { token: "test-token" },
        });
      });
      await login(page);
      const btn = (name: string) =>
        page.getByRole("button", { name, exact: true });
      const field = (name: string) =>
        page.getByRole("textbox", { name, exact: true });
      // Reserve room for native safe areas and bottom tabs before the keypad opens.
      await page.setViewportSize({ width: 390, height: 750 });
      await btn(entry).click();
      await page.getByRole("button").filter({ hasText: product.name }).click();
      await expect(
        page.getByText(
          entry === "Find stock" ? "On hand: 0" : "On hand: 0 piece",
          { exact: true },
        ),
      ).toBeVisible();
      for (const label of [
        "Edit item name",
        "Edit item code",
        "Edit barcode",
        "Category",
        "Change supplier",
        "Stock history",
      ])
        await expect(btn(label)).toBeVisible();
      const count = entry === "Count stock";
      const supplierBox = await btn("Change supplier").boundingBox();
      const historyBox = await btn("Stock history").boundingBox();
      if (!supplierBox || !historyBox) throw new Error("Missing item actions");
      // A wrapped label can make one button taller than its neighbour.
      const rowCenter = (box: { y: number; height: number }) =>
        box.y + box.height / 2;
      expect(
        Math.abs(rowCenter(supplierBox) - rowCenter(historyBox)),
      ).toBeLessThan(2);
      if (count) {
        await expect(btn("Save")).toBeInViewport({ ratio: 1 });
        await page.setViewportSize({ width: 320, height: 640 });
        await expect(field("Quantity")).toBeInViewport({ ratio: 1 });
        await expect(btn("Save")).toBeInViewport({ ratio: 1 });
        await page.screenshot({
          path: info.outputPath("count-compact.png"),
        });
        await page.setViewportSize({ width: 390, height: 750 });
        await field("Quantity").fill("4");
      }
      await page.screenshot({
        path: info.outputPath("item-actions.png"),
        fullPage: true,
      });
      await btn("Change supplier").click();
      await expect(btn("Depot 0")).toBeVisible();
      await expect(page.getByText("Drafts do not change stock.")).toHaveCount(
        count ? 1 : 0,
      );
      const searchSupplier = field("Search suppliers");
      await searchSupplier.fill("pOt 1");
      await expect(btn("Depot 12")).toBeVisible();
      await expect(btn("Depot 11")).toHaveCount(0);
      await page.screenshot({
        path: info.outputPath("supplier-results.png"),
        fullPage: true,
      });
      await searchSupplier.press("ArrowDown");
      await searchSupplier.press("Escape");
      await expect(searchSupplier).toBeHidden();
      await btn("Suppliers · Market ▾").click();
      await expect(searchSupplier).toHaveValue("");
      await searchSupplier.fill("pot 1");
      await searchSupplier.press("ArrowUp");
      await searchSupplier.press("Enter");
      await expect(btn("Suppliers · Depot 13 ▾")).toBeVisible();
      await btn("Cancel").click();
      expect(writes).toHaveLength(0);
      if (count) {
        await expect(field("Quantity")).toHaveValue("4");
        await expect(field("Quantity")).toBeFocused();
      }
      await btn("Change supplier").click();
      await expect(btn("Suppliers · Market ▾")).toBeVisible();
      await searchSupplier.fill("pot 12");
      await btn("Depot 12").click();
      await btn("Save").click();
      await expect(page.getByText(/Item details saved/)).toBeVisible();
      await expect(
        page.getByText(
          entry === "Find stock" ? "On hand: 0" : "On hand: 0 piece",
          { exact: true },
        ),
      ).toBeVisible();
      if (count) {
        await expect(field("Quantity")).toHaveValue("4");
        await expect(field("Quantity")).toBeFocused();
      }
      await btn("Change supplier").click();
      await expect(btn("Suppliers · Depot 12 ▾")).toBeVisible();
      await btn("Cancel").click();
      await btn("Category").click();
      const searchCategory = field("Search Category");
      await searchCategory.fill("Try 12");
      await btn("Pantry 12").click();
      await btn("Cancel").click();
      expect(writes).toHaveLength(1);
      await btn("Category").click();
      await searchCategory.fill("nTRY 12");
      await searchCategory.press("ArrowDown");
      await searchCategory.press("Enter");
      await btn("Save").click();
      await expect(page.getByText(/Pantry 12/)).toBeVisible();
      await expect(
        page.getByText(
          entry === "Find stock" ? "On hand: 0" : "On hand: 0 piece",
          { exact: true },
        ),
      ).toBeVisible();
      if (count) {
        await expect(field("Quantity")).toHaveValue("4");
        await expect(field("Quantity")).toBeFocused();
        await expect(btn("Save")).toBeInViewport({ ratio: 1 });
      }
      await page.screenshot({
        path: info.outputPath("category-saved.png"),
        fullPage: true,
      });
      if (!count) {
        await btn("Increase quantity").click();
        await expect(
          page.getByText("Counted quantity", { exact: true }),
        ).toBeVisible();
        await expect(page.getByText("()", { exact: true })).toHaveCount(0);
        await expect(field("Quantity")).toHaveValue("1");
        await btn("Decrease quantity").click();
        await expect(field("Quantity")).toHaveValue("0");
        await btn("Back").click();
      }
      await btn("Edit item name").click();
      await field("Item name").fill("Cancelled");
      await btn("Cancel").click();
      await btn("Edit item code").click();
      await field("SKU").fill("99999");
      await btn("Save").click();
      await expect(page.getByText(/Item or supplier changed/)).toBeVisible();
      await expect(field("SKU")).toHaveValue("99999");
      await expect(field("SKU")).toBeFocused();
      await field("SKU").fill("00008");
      await btn("Save").click();
      await expect(page.getByText(/Item details saved/)).toBeVisible();
      await btn("Edit barcode").click();
      await expect(field("Barcode")).toHaveValue("00123");
      await field("Barcode").fill("00111");
      await btn("Save").click();
      await expect(page.getByText(/Already in use/)).toBeVisible();
      await expect(field("Barcode")).toBeFocused();
      await field("Barcode").fill("00002");
      await btn("Save").click();
      await expect(page.getByText(/Item details saved/)).toBeVisible();
      if (count) {
        await expect(field("Quantity")).toHaveValue("4");
        await expect(field("Quantity")).toBeFocused();
        await btn("Save").click();
        await expect(btn("Review · 1")).toBeVisible();
        await page.reload();
        await page.getByRole("tab", { name: "Menu", exact: true }).click();
        await btn("Inventory").click();
        await page.getByRole("button", { name: /Count stock · 1/ }).click();
        await expect(
          page.getByText("Warehouse beans · 4 piece", { exact: true }),
        ).toBeVisible();
      } else {
        await page.reload();
        await btn("Connection & sync").first().click();
        if (!(await page.getByTestId("connection-panel").count()))
          await btn("Server settings").click();
        await btn("Other ways to connect").click();
        await btn("Server address").click();
        await field("Server address").fill("192.168.50.4:5555");
        await btn("Next").click();
        await field("Username").fill("owner");
        await field("Password").fill("test-password");
        await btn("Sign in").click();
        // Menu is already present on the previous connection screen.
        // Wait until the selected branch has actually reopened Sell.
        await expect(field("Search items")).toBeVisible();
        await page.getByRole("tab", { name: "Menu", exact: true }).click();
        await btn("Inventory").click();
        await btn(entry).click();
        await page
          .getByRole("button")
          .filter({ hasText: product.name })
          .click();
        await expect(page.getByText(/00008/).first()).toBeVisible();
        await expect(page.getByText(/00002/).first()).toBeVisible();
      }
      expect(current.quantity).toBe(0);
      expect(current.categoryId).toBe("cat12");
      expect(current.supplierId).toBe("s12");
      expect(writes).toHaveLength(6);
      expect(writes.every((url) => url.endsWith("/details"))).toBe(true);
    },
  );

async function installBarcodeStream(page: Page) {
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const canvas = document.createElement("canvas");
      canvas.width = 640;
      canvas.height = 360;
      const ctx = canvas.getContext("2d")!;
      const stream = canvas.captureStream(15);
      const paint = () => {
        if (!stream.active) return;
        ctx.fillStyle = document.body.dataset.showBarcode ? "white" : "#d6e1ea";
        ctx.fillRect(0, 0, 640, 360);
        if (document.body.dataset.showBarcode) {
          // Code 128 for 00123. Alternate bar and space widths, including stop.
          let x = 80;
          ctx.fillStyle = "black";
          [..."2112322122221122321141312211321113412331112"].forEach((w, i) => {
            const width = Number(w) * 6;
            if (i % 2 === 0) ctx.fillRect(x, 60, width, 240);
            x += width;
          });
        }
        requestAnimationFrame(paint);
      };
      paint();
      return stream;
    };
  });
}

test("offline count scans an exact alternate barcode after 201 partial matches", async ({
  page,
}, info) => {
  test.setTimeout(65000);
  const partial = Array.from({ length: 201 }, (_, i) => ({
    ...product,
    id: (i + 1).toString(16).padStart(24, "0"),
    name: "Similar " + i,
    barcode: "00123-" + i,
  }));
  const target = {
    ...product,
    barcode: "98765",
    barcodes: ["98765", "00123"],
    quantity: 0,
  };
  const other = {
    ...product,
    id: "c".repeat(24),
    name: "Other supplier beans",
    supplierId: "other",
    supplierName: "Other",
  };
  const cursor = "b".repeat(24);
  let disconnected = false;
  await page.route("http://192.168.50.4:5555/api/**", async (route) => {
    if (disconnected) return route.abort("internetdisconnected");
    const url = new URL(route.request().url());
    let json: unknown = { token: "test-token" };
    if (url.pathname.includes("runtime-info"))
      json = {
        edition: "community",
        apiSchema: 1,
        features: { mobilePosV1: true },
      };
    else if (url.pathname.includes("bootstrap"))
      json = { shop, items: [target] };
    else if (url.pathname.includes("inventory/catalogue")) {
      const items = url.searchParams.get("kind") === "items";
      const more = url.searchParams.get("after") === cursor;
      json = {
        shopId: shop.id,
        branchId: shop.branchId,
        staffId: shop.staffId,
        asOf: new Date().toISOString(),
        permissions: { read: true, write: true, approvalActions: [] },
        rows: items
          ? more
            ? [partial[200], other, target]
            : partial.slice(0, 200)
          : url.searchParams.get("kind") === "suppliers"
            ? [
                {
                  id: product.supplierId,
                  name: product.supplierName,
                  active: true,
                },
              ]
            : [],
        next: items && !more ? cursor : null,
      };
    }
    await route.fulfill({ json });
  });
  await login(page);
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("Offline data · Refresh").click();
  await expect(page.getByText("Complete", { exact: true })).toBeVisible();
  await button("Count stock").click();
  await expect(page.getByText("Similar 0", { exact: true })).toBeVisible();
  await button("Suppliers").click();
  await page.getByText("Market", { exact: true }).click();
  await expect(page.getByText("Similar 0", { exact: true })).toBeVisible();
  await installBarcodeStream(page);
  disconnected = true;
  await page.context().setOffline(true);
  await button("Scan item barcode").click();
  await page.waitForFunction(
    () => (document.querySelector("video")?.currentTime ?? 0) > 1,
  );
  await expect(page.locator("video")).toHaveCount(1);
  await page.evaluate(() => {
    document.body.dataset.showBarcode = "1";
  });
  await expect(page.locator("video")).toHaveCount(0, { timeout: 15000 });
  await expect(page.getByText(/only downloaded records/)).toBeVisible();
  await expect(
    page.getByText("Working offline", { exact: true }),
  ).toBeVisible();
  await page.screenshot({ path: info.outputPath("offline-exact.png") });
  await expect(page.getByText(target.name, { exact: true })).toBeVisible();
  await expect(page.getByText(/^Similar /)).toHaveCount(0);
  await expect(page.getByText(other.name, { exact: true })).toHaveCount(0);
  await expect(button("Load more")).toHaveCount(0);
  await page.context().setOffline(false);
});
