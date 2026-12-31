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
    await page.getByRole("tab", { name: "Quick amount" }).click();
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
