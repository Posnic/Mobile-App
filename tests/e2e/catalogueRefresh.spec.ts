import { trainingItems, trainingShop } from "../../src/data/training";
import { signInToTestTill } from "./testTill";
import { test, expect } from "@playwright/test";

test("background catalogue updates keep product cards, images and scroll stable while applying real changes", async ({
  page,
}) => {
  test.setTimeout(75000);
  let items = Array.from({ length: 40 }, (_, n) => ({
    ...trainingItems[0]!,
    id: "stable" + String(n).padStart(2, "0"),
    name: "Product " + String(n).padStart(2, "0"),
    image: "/uploads/product.png",
  }));
  let refreshes = 0;
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
    "base64",
  );
  await page.route("**/uploads/product.png", (route) =>
    route.fulfill({ contentType: "image/png", body: png }),
  );
  await page.clock.install();
  await signInToTestTill(page, async () => {
    refreshes++;
    return items;
  });
  await page.getByTestId("all-items").click();
  const card = page.getByTestId("item-stable39"),
    image = card.locator("img");
  await expect(image).toHaveAttribute("src", /^data:image/);
  await expect(page.locator('[data-testid^="item-"]')).toHaveCount(40);
  await card.scrollIntoViewIfNeeded();
  const scroll = page.getByTestId("screen-scroll");
  const top = await scroll.evaluate((el) => el.scrollTop);
  expect(top).toBeGreaterThan(1000);
  await page.evaluate(() => {
    const card = document.querySelector('[data-testid="item-stable39"]')!;
    const image = card.querySelector("img")!;
    (window as any).catalogueFlashes = 0;
    new MutationObserver((records) => {
      for (const r of records)
        for (const node of r.removedNodes) {
          if (
            node === card ||
            node === image ||
            node.contains(card) ||
            node.contains(image)
          )
            (window as any).catalogueFlashes++;
        }
    }).observe(document.body, { childList: true, subtree: true });
  });
  // Wait for the previous sync to commit before advancing the next interval.
  const refresh = page.getByRole("button", { name: "Refresh", exact: true });
  await expect(refresh).toBeEnabled();
  async function reloadCatalogue() {
    await expect(refresh).toBeEnabled();
    const before = refreshes;
    await refresh.dispatchEvent("click");
    await expect.poll(() => refreshes).toBeGreaterThan(before);
    await expect(refresh).toBeEnabled({ timeout: 15000 });
  }
  for (let n = 0; n < 3; n++) {
    const before = refreshes;
    await page.clock.fastForward(30000);
    await expect.poll(() => refreshes).toBeGreaterThan(before);
    await expect(refresh).toBeEnabled();
    await expect(image).toHaveAttribute("src", /^data:image/);
    expect(await scroll.evaluate((el) => el.scrollTop)).toBeCloseTo(top, 0);
    expect(await page.evaluate(() => (window as any).catalogueFlashes)).toBe(0);
  }
  items = items.map((item) =>
    item.id === "stable39" ? { ...item, price: 99 } : item,
  );
  await reloadCatalogue();
  await expect(card).toHaveAccessibleName(/99/);
  items = items.map((item) =>
    item.id === "stable39" ? { ...item, active: false } : item,
  );
  await reloadCatalogue();
  await expect(card).toHaveCount(0);
});
test("checkout during catalogue refresh uploads once without waiting for the next timer", async ({
  page,
}) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let hold = false,
    blocked = false;
  const uploads: string[] = [];
  await signInToTestTill(page, async () => {
    if (hold) {
      blocked = true;
      await gate;
    }
    return trainingItems;
  });
  await page.route("**/mobile/v1/sales", async (route) => {
    const { sale } = route.request().postDataJSON();
    uploads.push(sale.id);
    await route.fulfill({
      json: {
        saleId: sale.id,
        serverId: "sale1",
        shopId: sale.shopId,
        branchId: sale.branchId,
      },
    });
  });
  const refresh = page.getByRole("button", { name: "Refresh", exact: true });
  await expect(refresh).toBeEnabled();
  hold = true;
  try {
    await refresh.dispatchEvent("click");
    await expect.poll(() => blocked).toBe(true);
    await page.getByTestId("item-coffee").click();
    await page.getByTestId("view-cart").click();
    await page.getByTestId("take-payment").click();
    await page.getByRole("button", { name: /^Cash / }).click();
    await page.getByTestId("cash-received").fill("200");
    await page.getByTestId("finish-cash").click();
    await expect(page.getByTestId("receipt-number")).toBeVisible();
    expect(uploads).toHaveLength(0);
  } finally {
    hold = false;
    release();
  }
  await expect.poll(() => uploads.length).toBe(1);
  await expect(page.getByText("Saved to shop", { exact: true })).toBeVisible();
  expect(uploads).toHaveLength(1);
});

for (const width of [320, 360, 390]) {
  test(`cash confirmation stays put through network loss and recovery at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 780 });
    await page.clock.install();
    let connected = true;
    await signInToTestTill(page, async () =>
      connected ? trainingItems : null,
    );
    await page.getByTestId("item-coffee").click();
    await page.getByTestId("view-cart").click();
    await page.getByTestId("take-payment").click();
    await page.getByRole("button", { name: /^Cash / }).click();
    const cash = page.getByTestId("cash-received");
    await cash.fill("200");
    const done = page.getByTestId("finish-cash");
    await expect(done).toBeEnabled();
    const wifi = page.getByTestId("route-wifi");
    const initialWifi = await wifi.boundingBox();
    const start = await done.boundingBox();
    expect(start).toBeTruthy();
    for (const online of [false, true]) {
      connected = online;
      await page.clock.fastForward(30000);
      await expect(
        page.getByText(online ? "Ready" : "Working offline", { exact: true }),
      ).toBeVisible();
      await expect(cash).toHaveValue("200");
      const brand = await page
        .getByLabel("Posnic", { exact: true })
        .boundingBox();
      const button = await wifi.boundingBox();
      expect(brand!.x + brand!.width).toBeLessThan(button!.x);
      expect(button!.x).toBeCloseTo(initialWifi!.x, 0);
      await page.screenshot({
        path: test.info().outputPath(online ? "recovered.png" : "offline.png"),
      });
      expect((await done.boundingBox())!.y).toBeCloseTo(start!.y, 0);
    }
    await expect(page.getByTestId("receipt-number")).toHaveCount(0);
  });
}

test("rejected sale stays visibly distinct from automatic retries after reopening", async ({
  page,
}) => {
  let uploads = 0;
  await signInToTestTill(page, async () => trainingItems);
  await page.route("**/mobile/v1/sales", async (route) => {
    uploads++;
    await route.fulfill({
      status: 409,
      json: { message: "Review this receipt" },
    });
  });
  await page.getByTestId("item-coffee").click();
  await page.getByTestId("view-cart").click();
  await page.getByTestId("take-payment").click();
  await page.getByRole("button", { name: /^Cash / }).click();
  await page.getByTestId("cash-received").fill("200");
  await page.getByTestId("finish-cash").click();
  await expect(page.getByTestId("receipt-number")).toBeVisible();
  await expect.poll(() => uploads).toBe(1);
  await expect(
    page.getByRole("heading", { name: "Needs attention", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Sale saved", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByText("Saved on this phone · Needs attention", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText(/Needs attention · 1/)).toBeVisible();
  const connection = page.getByRole("button", {
    name: "Connection & sync",
    exact: true,
  });
  await connection.click();
  const sync = page.getByRole("button", { name: "Sync now", exact: true });
  const refreshed = page.waitForResponse(
    (r) => r.url().includes("/bootstrap") && r.ok(),
  );
  await sync.click();
  await refreshed;
  await expect(sync).toBeEnabled();
  await expect(connection).toContainText("Needs attention");
  expect(uploads).toBe(1);
  await page.reload();
  await expect(connection).toBeVisible();
  await expect(connection).toContainText("Needs attention");
  await expect(
    page.getByText(/0 waiting to send|Pending sales sync automatically/),
  ).toHaveCount(0);
  await expect(page.getByText(/Needs attention · 1/)).toBeVisible();
  await connection.click();
  await page.getByRole("button", { name: "Sync now", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Sync now", exact: true }),
  ).toBeEnabled();
  await expect(page.getByText(/Pending sales sync automatically/)).toHaveCount(
    0,
  );
  expect(uploads).toBe(1);
});

test("sale survives restart during refresh and reuses its identity after a lost reply", async ({
  page,
}) => {
  let unblock!: () => void;
  const gate = new Promise<void>((resolve) => {
    unblock = resolve;
  });
  let hold = false;
  let blocked = false;
  await signInToTestTill(page, async () => {
    if (hold) {
      blocked = true;
      await gate;
    }
    return trainingItems;
  });
  const uploads: { id: string; shopId: string; branchId: string }[] = [];
  await page.route("**/mobile/v1/sales", async (route) => {
    const { sale } = route.request().postDataJSON();
    uploads.push(sale);
    if (uploads.length === 1) return route.abort("connectionreset");
    await route.fulfill({
      json: {
        saleId: sale.id,
        serverId: uploads.length === 2 ? "   " : "recovered",
        shopId: sale.shopId,
        branchId: sale.branchId,
      },
    });
  });
  const refresh = page.getByRole("button", { name: "Refresh", exact: true });
  await expect(refresh).toBeEnabled();
  hold = true;
  try {
    await refresh.dispatchEvent("click");
    await expect.poll(() => blocked).toBe(true);
    await page.getByTestId("item-coffee").click();
    await page.getByTestId("view-cart").click();
    await page.getByTestId("take-payment").click();
    await page.getByRole("button", { name: /^Cash / }).click();
    await page.getByTestId("cash-received").fill("200");
    await page.getByTestId("finish-cash").click();
    await expect(page.getByTestId("receipt-number")).toBeVisible();
    expect(uploads).toHaveLength(0);
    hold = false;
    await page.reload({ waitUntil: "domcontentloaded" });
  } finally {
    unblock();
  }
  // The browser intentionally drops its session token on reload.
  const resume = async () => {
    await page
      .getByRole("button", { name: "Connection & sync", exact: true })
      .click();
    if (!(await page.getByTestId("connection-panel").count()))
      await page
        .getByRole("button", { name: "Server settings", exact: true })
        .click();
    await page
      .getByRole("button", {
        name: "Other ways to connect",
        exact: true,
      })
      .click();
    await page
      .getByRole("button", { name: "Server address", exact: true })
      .click();
    await page
      .getByRole("textbox", { name: "Server address", exact: true })
      .fill("http://192.168.50.4:5555/api");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page
      .getByRole("textbox", { name: "Username", exact: true })
      .fill("cashier");
    await page
      .getByRole("textbox", { name: "Password", exact: true })
      .fill("test-password");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
  };
  await expect(page.getByText(/1 waiting to send/).first()).toBeVisible();
  await resume();
  await expect.poll(() => uploads.length).toBe(1);
  await page.reload();
  await expect(page.getByText(/1 waiting to send/).first()).toBeVisible();
  await resume();
  await expect(refresh).toBeEnabled();
  // Real offline/online events trigger the retry. A large clock jump
  // can expire a live bootstrap request before its response is delivered.
  await page.context().setOffline(true);
  await page.context().setOffline(false);
  await expect.poll(() => uploads.length).toBe(2);
  expect(uploads[0]).toMatchObject({
    id: expect.stringMatching(/.+/),
    shopId: trainingShop.id,
    branchId: trainingShop.branchId,
  });
  expect(uploads[1]).toEqual(uploads[0]);
  await expect(
    page.getByText(/Saved on this phone · 1 waiting to send/),
  ).toBeVisible();
  await expect(
    page.getByText("Waiting to sync", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Needs attention", { exact: true })).toHaveCount(
    0,
  );
  await expect(refresh).toBeEnabled();
  await page.context().setOffline(true);
  await page.context().setOffline(false);
  await expect.poll(() => uploads.length).toBe(3);
  expect(uploads[2]).toEqual(uploads[0]);
  await expect(refresh).toBeEnabled();
  await page.reload();
  await expect(refresh).toBeVisible();
  await expect(page.getByText(/1 waiting to send/)).toHaveCount(0);
  await resume();
  await expect(refresh).toBeEnabled();
  const nextRefresh = page.waitForResponse(
    (response) => response.url().includes("/bootstrap") && response.ok(),
  );
  await refresh.click();
  await nextRefresh;
  await expect(refresh).toBeEnabled();
  expect(uploads).toHaveLength(3);
});

test("connection loss updates checkout before the next sync timer", async ({
  page,
  context,
}) => {
  await signInToTestTill(page, async () => trainingItems);
  await page.getByTestId("item-coffee").click();
  await page.getByTestId("view-cart").click();
  await page.getByTestId("take-payment").click();
  await page.getByRole("button", { name: /^Cash / }).click();
  const cash = page.getByTestId("cash-received");
  await cash.fill("200");
  const finish = page.getByTestId("finish-cash");
  await expect(finish).toBeEnabled();
  const chip = page.getByRole("button", {
    name: "Connection & sync",
    exact: true,
  });
  await expect(chip).toHaveText(/Ready/);
  const before = await finish.boundingBox();
  await context.setOffline(true);
  try {
    await expect(chip).toContainText("Working offline", { timeout: 3000 });
  } finally {
    await page.screenshot({ path: test.info().outputPath("network-drop.png") });
  }
  await expect(cash).toHaveValue("200");
  expect((await finish.boundingBox())!.y).toBeCloseTo(before!.y, 0);
  await context.setOffline(false);
  await expect(chip).toContainText("Ready");
  await expect(cash).toHaveValue("200");
  await expect(page.getByTestId("receipt-number")).toHaveCount(0);
});

test("reconnection during a pending upload retries after the failed request settles", async ({
  page,
  context,
}) => {
  await signInToTestTill(page, async () => trainingItems);
  let unblock!: () => void;
  const gate = new Promise<void>((resolve) => {
    unblock = resolve;
  });
  const attempts: string[] = [];
  await page.route("**/mobile/v1/sales", async (route) => {
    const { sale } = route.request().postDataJSON();
    attempts.push(sale.id);
    if (attempts.length === 1) {
      await gate;
      return route.abort("connectionreset");
    }
    await route.fulfill({
      json: {
        saleId: sale.id,
        serverId: "recovered",
        shopId: sale.shopId,
        branchId: sale.branchId,
      },
    });
  });
  try {
    await page.getByTestId("item-coffee").click();
    await page.getByTestId("view-cart").click();
    await page.getByTestId("take-payment").click();
    await page.getByRole("button", { name: /^Cash / }).click();
    await page.getByTestId("cash-received").fill("200");
    await page.getByTestId("finish-cash").click();
    await expect.poll(() => attempts.length).toBe(1);
    await context.setOffline(true);
    await page.waitForFunction(() => !navigator.onLine);
    await context.setOffline(false);
    await page.waitForFunction(() => navigator.onLine);
  } finally {
    unblock();
  }
  await expect.poll(() => attempts.length, { timeout: 7000 }).toBe(2);
  await expect(page.getByText("Saved to shop", { exact: true })).toBeVisible({
    timeout: 7000,
  });
  expect(attempts).toEqual([attempts[0], attempts[0]]);
});

test.describe("receipts across time zones", () => {
  test.use({ timezoneId: "America/Los_Angeles" });
  test("a branch sale after midnight retains its date on a phone a day behind", async ({
    page,
  }) => {
    const instant = "2026-10-18T18:45:00.000Z";
    await page.clock.setFixedTime(new Date(instant));
    await signInToTestTill(
      page,
      async () => trainingItems,
      undefined,
      "Asia/Kolkata",
    );
    await page.route("**/mobile/v1/sales", async (route) => {
      const { sale } = route.request().postDataJSON();
      expect(sale.createdAt).toBe(instant);
      expect(sale).not.toHaveProperty("timeZone");
      await route.fulfill({
        json: {
          saleId: sale.id,
          serverId: "one",
          shopId: sale.shopId,
          branchId: sale.branchId,
        },
      });
    });
    await page.getByTestId("item-coffee").click();
    await page.getByTestId("view-cart").click();
    await page.getByTestId("take-payment").click();
    await page.getByRole("button", { name: /^Cash / }).click();
    await page.getByTestId("cash-received").fill("200");
    await page.getByTestId("finish-cash").click();
    await expect(
      page.getByText("Saved to shop", { exact: true }),
    ).toBeVisible();
    const id = (await page.getByTestId("receipt-number").innerText()).trim();
    await page.reload();
    await page.getByRole("tab", { name: "Receipts", exact: true }).click();
    const row = page.getByRole("button", { name: id, exact: true });
    await expect(row).toContainText("Oct 19");
    await expect(row).toContainText("12:15");
    await page.screenshot({ path: "test-results/branch-clock-list.png" });
    await row.click();
    await expect(page.getByTestId("sale-lines")).toContainText("Oct 19, 2026");
    await expect(page.getByTestId("sale-lines")).toContainText("12:15");
    await page.screenshot({ path: "test-results/branch-clock-detail.png" });
  });
});

test("quick staff notes stay local while the named item uploads once", async ({
  page,
}, info) => {
  await signInToTestTill(page, async () => trainingItems);
  const uploads: string[] = [];
  await page.route("**/mobile/v1/sales", async (route) => {
    const { sale } = route.request().postDataJSON();
    uploads.push(route.request().postData()!);
    await route.fulfill({
      json: {
        saleId: sale.id,
        serverId: "staff-test",
        shopId: sale.shopId,
        branchId: sale.branchId,
      },
    });
  });
  await page.getByTestId("quick-sale").click();
  await page.getByTestId("quick-amount").fill("3.45");
  await page
    .getByRole("textbox", { name: /Description/ })
    .fill("Named service");
  await page.getByRole("tab", { name: "Staff note" }).click();
  await page.getByRole("textbox", { name: /Staff note/ }).fill("PRIVATE-937");
  await page.screenshot({ path: info.outputPath("staff-entry.png") });
  await page.getByTestId("quick-record").click();
  await expect(page.getByTestId("receipt-number")).toBeVisible();
  await expect.poll(() => uploads.length).toBe(1);
  expect(uploads[0]).toContain("Named service");
  expect(uploads[0]).not.toContain("PRIVATE-937");
  await expect(page.getByText(/PRIVATE-937/)).toHaveCount(0);
  const ref = await page.getByTestId("receipt-number").innerText();
  await page.getByRole("tab", { name: "Receipts", exact: true }).click();
  await page.getByText(ref, { exact: true }).click();
  await expect(page.getByTestId("sale-lines")).toContainText("PRIVATE-937");
  await page.screenshot({ path: info.outputPath("staff-history.png") });
});
