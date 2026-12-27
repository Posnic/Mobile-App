import { test, expect } from "@playwright/test";
import { receiptHtml } from "../../src/services/receipt";
import type { Sale } from "../../src/domain/types";

test("long notes leave line totals visible at both thermal widths", async ({
  page,
}) => {
  const sale: Sale = {
    id: "sale",
    shopId: "shop",
    branchId: "branch",
    staffId: "staff",
    receipt: "QA110",
    createdAt: "2026-12-27T11:00:00Z",
    timeZone: "Europe/London",
    training: false,
    sync: "synced",
    currency: "GBP",
    total: 12700,
    tax: 0,
    payment: { method: "cash", received: 12700, change: 0 },
    cart: {
      id: "cart",
      createdAt: "2026-12-27T11:00:00Z",
      lines: [
        {
          id: "milk",
          name: "Milk",
          price: 6500,
          taxBps: 0,
          taxInclusive: true,
          quantity: 2,
          unit: "bottle",
          details: { receiptNote: "A".repeat(80), staffNote: "PRIVATE948" },
          savings: { item: 100, sale: 200 },
        },
      ],
    },
  };
  await page.emulateMedia({ media: "print" });
  for (const width of [189, 272]) {
    await page.setViewportSize({ width, height: 500 });
    await page.setContent(receiptHtml(sale, "Market", (key) => key, "en-GB"));
    await expect(page.locator("body")).not.toContainText("PRIVATE948");
    await expect(page.locator("td").last()).toContainText("127");
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    const cells = await page
      .locator("td")
      .evaluateAll((nodes) =>
        nodes.map((cell) => cell.getBoundingClientRect().right),
      );
    expect(cells[1]).toBeLessThanOrEqual(width);
  }
});
