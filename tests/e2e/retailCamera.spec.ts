import { test, expect } from "@playwright/test";
import { trainingItems } from "../../src/data/training";
import { signInToTestTill } from "./testTill";

import { labels, installRetailVideo } from "./retailVideo";
for (const label of labels) {
  test(
    "Each offline scan adds one unit for " + label.name,
    async ({ page, context }) => {
      await context.grantPermissions(["camera"]);
      const item = { ...trainingItems[0]!, barcode: label.barcode };
      await signInToTestTill(page, async () => [
        item,
        { ...trainingItems[1]!, barcode: label.barcode + "9" },
      ]);
      await installRetailVideo(page, label.rows);
      await context.setOffline(true);
      const cart = page.getByTestId("view-cart");
      for (const total of ["₹35", "₹70"]) {
        await page.evaluate(() => {
          delete document.body.dataset.showBarcode;
        });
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
        await expect(cart).toContainText(total);
        if (process.env.QS_EVIDENCE)
          await page.screenshot({
            path:
              process.env.QS_EVIDENCE +
              "/" +
              label.name +
              "-" +
              total.slice(1) +
              ".png",
          });
      }
      await cart.click();
      await expect(page.getByText(item.name, { exact: true })).toBeVisible();
      const quantity = page.getByRole("button", {
        name: "Quantity " + item.name,
        exact: true,
      });
      await expect(quantity).toHaveText("2");
      await page
        .getByRole("button", { name: "Remove one " + item.name, exact: true })
        .click();
      await expect(quantity).toHaveText("1");
    },
  );
}
