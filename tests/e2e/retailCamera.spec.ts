import { test, expect } from "@playwright/test";
import { trainingItems } from "../../src/data/training";
import { signInToTestTill } from "./testTill";

import { labels, installRetailVideo } from "./retailVideo";
for (const label of labels) {
  test(
    "Sell scans one offline " + label.name + " label",
    async ({ page, context }) => {
      await context.grantPermissions(["camera"]);
      const item = { ...trainingItems[0]!, barcode: label.barcode };
      await signInToTestTill(page, async () => [
        item,
        { ...trainingItems[1]!, barcode: label.barcode + "9" },
      ]);
      await installRetailVideo(page, label.rows);
      await context.setOffline(true);
      await page
        .getByRole("button", { name: "Scan item barcode", exact: true })
        .click();
      await page.waitForFunction(
        () => (document.querySelector("video")?.currentTime ?? 0) > 1,
      );
      await expect(page.locator("video")).toHaveCount(1);
      await page.evaluate(() => {
        document.body.dataset.showBarcode = "1";
      });
      await expect(page.locator("video")).toHaveCount(0, { timeout: 15000 });
      const cart = page.getByTestId("view-cart");
      await expect(cart).toContainText("₹35");
      await cart.click();
      await expect(page.getByText(item.name, { exact: true })).toBeVisible();
    },
  );
}
