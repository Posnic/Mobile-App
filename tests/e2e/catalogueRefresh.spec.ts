import { trainingItems } from "../../src/data/training";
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

test("a sale saved during catalogue refresh uploads once without waiting for the timer", async ({
  page,
}) => {
  let refreshes = 0;
  let resume!: () => void;
  const held = new Promise<void>((resolve) => {
    resume = resolve;
  });
  const sent: string[] = [];
  await page.clock.install();
  await signInToTestTill(page, async () => {
    if (++refreshes === 2) await held;
    return [trainingItems.find((item) => item.id === "coffee")!];
  });
  await page.route("**/mobile/v1/sales", async (route) => {
    const { sale, idempotencyKey } = route.request().postDataJSON();
    expect(idempotencyKey).toBe(sale.id);
    sent.push(sale.id);
    await route.fulfill({
      json: {
        saleId: sale.id,
        serverId: "saved-coffee",
        shopId: sale.shopId,
        branchId: sale.branchId,
      },
    });
  });
  try {
    await expect(
      page.getByRole("button", { name: "Refresh", exact: true }),
    ).toBeEnabled();
    await page.clock.fastForward(30000);
    await expect.poll(() => refreshes).toBe(2);
    await page.getByTestId("item-coffee").click();
    await page.getByTestId("view-cart").click();
    await page.getByTestId("take-payment").click();
    await page.getByRole("button", { name: /^Cash/ }).click();
    await page.getByTestId("cash-received").fill("100");
    await page.getByTestId("finish-cash").click();
    await expect(page.getByTestId("receipt-number")).toBeVisible();
    expect(sent).toHaveLength(0);
  } finally {
    resume();
  }
  await expect.poll(() => sent.length).toBe(1);
  await expect(page.getByText("Waiting to sync", { exact: true })).toHaveCount(
    0,
  );
  await page.getByRole("button", { name: "New sale", exact: true }).click();
  await expect(page.getByTestId("item-coffee")).toBeVisible();
  const refresh = page.getByRole("button", { name: "Refresh", exact: true });
  await expect(refresh).toBeEnabled();
  const before = refreshes;
  await refresh.dispatchEvent("click");
  await expect.poll(() => refreshes).toBeGreaterThan(before);
  await expect(refresh).toBeEnabled();
  // Browser sessions deliberately forget the bearer token on reload.
  await page.reload();
  await expect(page.getByTestId("item-coffee")).toBeVisible();
  await expect(page.getByText(/waiting to send/i)).toHaveCount(0);
  expect(sent).toHaveLength(1);
});
