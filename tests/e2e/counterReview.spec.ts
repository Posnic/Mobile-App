import { test, expect } from "@playwright/test";

for (const [width, height] of [
  [320, 640],
  [390, 750],
  [412, 840],
] as const) {
  test("quick amount without scrolling " + width, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/");
    await page.getByTestId("start-training").click();
    await page.getByRole("button", { name: "Custom amount" }).click();
    for (const name of ["2", "5", ".", "0", "5"]) {
      const key = page.getByRole("button", { name, exact: true });
      await expect(key).toBeInViewport({ ratio: 0.99 });
      await key.click();
    }
    const add = page.getByRole("button", { name: "Add item", exact: true });
    await expect(add).toBeInViewport({ ratio: 0.99 });
    await add.click();
    await expect(page.getByTestId("take-payment")).toContainText("25.05");
  });
}
test("change remains visible and the local receipt lists the original items", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByTestId("start-training").click();
  for (const id of ["item-coffee", "item-coffee", "item-bun"])
    await page.getByTestId(id).click();
  await expect(page.getByTestId("view-cart")).toContainText("100");
  await page.getByTestId("view-cart").click();
  await page.getByTestId("take-payment").click();
  await expect(page.getByText("3 Items", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: /^Cash ·/ }).click();
  await page.getByTestId("cash-received").fill("500");
  await page.getByTestId("finish-cash").click();
  await expect(page.getByTestId("change-due")).toContainText("400");
  const reference = await page.getByTestId("receipt-number").innerText();
  await page.getByRole("tab", { name: "Receipts", exact: true }).click();
  await page.getByText(reference, { exact: true }).click();
  await expect(page.getByTestId("sale-lines")).toContainText("Filter coffee");
  await expect(page.getByTestId("sale-lines")).toContainText("Butter bun");
  await expect(page.getByTestId("change-due")).toContainText("400");
  await expect(page.getByTestId("next-receipt")).toHaveCount(0);
});

test("a repeat cash tap cannot dismiss change or print a receipt", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByTestId("start-training").click();
  await page.getByTestId("item-coffee").click();
  await page.getByTestId("view-cart").click();
  await page.getByTestId("take-payment").click();
  await page.getByRole("button", { name: /^Cash ·/ }).click();
  await page.getByTestId("cash-received").fill("50");
  await page.getByTestId("finish-cash").click();
  const next = page.getByTestId("new-sale");
  const print = page.getByRole("button", {
    name: "Print receipt",
    exact: true,
  });
  await expect(page.getByTestId("change-due")).toContainText("15");
  // Send a real second pointer press without waiting for the next action to enable.
  const box = await next.boundingBox();
  if (!box) throw Error("Missing new sale target");
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(next).toBeDisabled();
  await expect(print).toBeDisabled();
  await expect(page.getByTestId("change-due")).toContainText("15");
  const id = await page.getByTestId("receipt-number").innerText();
  await expect(next).toBeEnabled({ timeout: 2000 });
  await expect(print).toBeEnabled();
  await next.click();
  await expect(page.getByTestId("view-cart")).toBeDisabled();
  await page.getByRole("tab", { name: "Receipts", exact: true }).click();
  await expect(page.getByText(/^TRAIN-/)).toHaveCount(1);
  await page.getByText(id, { exact: true }).click();
  await expect(page.getByTestId("change-due")).toContainText("15");
  await expect(next).toBeEnabled();
});

for (const width of [320, 390, 430]) {
  test(
    "direct exact cash and mixed custom amounts at " + width,
    async ({ page }, info) => {
      await page.setViewportSize({ width, height: width === 320 ? 640 : 844 });
      await page.goto("/");
      await page.getByTestId("start-training").click();
      const launch = page.getByTestId("quick-sale");
      await expect(launch).toBeVisible();
      const shot = async (name: string) => {
        await page.screenshot({ path: info.outputPath(name + ".png") });
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth - innerWidth,
          ),
        ).toBe(0);
      };
      await expect(
        page.getByText("Popular items", { exact: true }),
      ).toBeVisible();
      await expect(page.getByTestId("all-items")).toContainText("View all");
      await expect(page.getByTestId("item-coffee")).toBeInViewport();
      await expect(page.getByTestId("view-cart")).toBeDisabled();
      await shot("sell");
      await launch.click();
      const amount = page.getByTestId("quick-amount");
      await amount.fill("3.45");
      await amount.press("Tab");
      await expect(
        page.getByRole("textbox", { name: /Description/ }),
      ).toBeFocused();
      await expect(page.getByTestId("quick-record")).toContainText("3.45");
      const details = page.getByRole("textbox", { name: /Description/ });
      const zero = page.getByRole("button", { name: "0", exact: true });
      await expect(details).toBeInViewport({ ratio: 0.99 });
      const keyBox = await zero.boundingBox();
      expect((await details.boundingBox())!.y).toBeGreaterThanOrEqual(
        keyBox!.y + keyBox!.height,
      );
      await expect(page.getByTestId("quick-record")).toBeInViewport({
        ratio: 0.99,
      });
      await shot("quick");
      await page.keyboard.press("Enter");
      await expect(page.getByTestId("receipt-number")).toBeVisible();
      await shot("receipt");
      await page.getByTestId("new-sale").click();
      await page.getByTestId("item-coffee").click();
      await expect(launch).toHaveCount(0);
      await page.getByTestId("custom-amount").click();
      await amount.fill("2.50");
      await expect(page.getByTestId("quick-record")).toHaveCount(0);
      await page.getByTestId("quick-add").click();
      await expect(
        page.getByText("Custom amount", { exact: true }),
      ).toBeVisible();
      await shot("mixed");
    },
  );
}

test("two taps in the same place add the same item twice without moving the grid", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByTestId("start-training").click();
  const tile = page.getByTestId("item-coffee");
  await expect(tile).toBeVisible();
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  const box = await tile.boundingBox();
  if (!box) throw Error("missing coffee");
  for (let count = 1; count <= 2; count++) {
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(page.getByTestId("view-cart")).toContainText("₹" + 35 * count);
    const updated = await tile.boundingBox();
    expect(updated?.y).toBeCloseTo(box.y, 0);
    expect(updated?.x).toBeCloseTo(box.x, 0);
    await page.screenshot({
      path: test.info().outputPath("tap-" + count + ".png"),
    });
  }
});

test("Menu keeps a basket intact at 320px", async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 680 });
  await page.goto("/");
  await page.getByTestId("start-training").click();
  await page.getByTestId("item-coffee").click();
  await page.getByRole("tab", { name: "Menu", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Receipt printer", exact: true }),
  ).toBeInViewport();
  await page.screenshot({ path: info.outputPath("menu.png") });
  await page.getByRole("tab", { name: "Sell", exact: true }).click();
  await expect(page.getByTestId("view-cart")).toContainText("35");
  await page.getByTestId("view-cart").click();
  await expect(page.getByTestId("take-payment")).toContainText("35");
});

test("a branch card default opens confirmation and cannot silently record cash", async ({
  page,
}, info) => {
  await page.goto("/");
  await page.getByTestId("start-training").click();
  await expect(page.getByTestId("quick-sale")).toBeVisible();
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("posnic-preview");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("records", "readwrite");
      const store = tx.objectStore("records");
      const shop = store.get("shop");
      shop.onsuccess = () =>
        store.put(
          {
            ...shop.result,
            quickDefaults: { name: "Lunch", method: "card" },
            paymentMethods: ["cash", "card"],
          },
          "shop",
        );
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
    db.close();
  });
  await page.reload();
  await page.getByTestId("quick-sale").click();
  const amount = page.getByTestId("quick-amount");
  await amount.fill("3.45");
  await expect(page.getByTestId("quick-record")).toHaveCount(0);
  await expect(page.getByTestId("quick-payment")).toContainText("Card");
  await amount.press("Tab");
  const details = page.getByPlaceholder(/Lunch/);
  await expect(details).toBeFocused();
  await details.press("Enter");
  const submit = page.getByRole("button", {
    name: "Record staff-confirmed payment",
  });
  await expect(submit).toBeDisabled();
  await expect(page.getByTestId("receipt-number")).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("card-default.png") });
  await page
    .getByRole("switch", { name: "I checked the merchant account" })
    .click();
  await submit.click();
  await expect(page.getByTestId("receipt-number")).toBeVisible();
  const reference = await page.getByTestId("receipt-number").innerText();
  await page.getByRole("tab", { name: "Receipts", exact: true }).click();
  await page.getByText(reference, { exact: true }).click();
  await expect(page.getByTestId("sale-lines")).toContainText("Lunch");
  await page.screenshot({ path: info.outputPath("card-receipt.png") });
});

test("Enter on Quick sale records exact cash once and Tab twice reaches payment", async ({
  page,
}, info) => {
  await page.goto("/");
  await page.getByTestId("start-training").click();
  await page.getByTestId("quick-sale").click();
  const amount = page.getByTestId("quick-amount");
  await amount.fill("100");
  await amount.press("Tab");
  const details = page.getByRole("textbox", { name: /Description/ });
  await expect(details).toBeFocused();
  await details.fill("Repair");
  await page.screenshot({ path: info.outputPath("repair.png") });
  await details.press("Tab");
  await expect(page.getByTestId("quick-payment")).toBeFocused();
  await amount.press("Enter");
  await expect(page.getByTestId("receipt-number")).toBeVisible();
  await expect(page.getByTestId("new-sale")).toBeEnabled();
  await page.getByRole("tab", { name: "Receipts", exact: true }).click();
  await expect(page.getByText(/TRAIN-.*-1$/)).toHaveCount(1);
});
