import { test, expect } from "@playwright/test";
import { trainingShop } from "../../src/data/training";
for (const width of [320, 390, 430]) {
  test(
    "discounts, private notes and branch staff survive reopen " + width,
    async ({ page }, info) => {
      const percentSale = width === 390;
      await page.setViewportSize({ width, height: width === 320 ? 640 : 844 });
      const shop = {
        ...trainingShop,
        id: "actions-shop",
        mode: "live",
        countryCode: "GB",
        currency: "GBP",
        paymentMethods: ["cash"],
        capabilities: { ...trainingShop.capabilities, saleSync: true },
        saleActions: {
          discount: true,
          required: true,
          people: Array.from({ length: 15 }, (_, i) => ({
            id: "credit" + i,
            name: "Seller " + i,
          })),
        },
      };
      const server = "http://192.168.50.4:5555/api";
      const sent = new Set<string>();
      await page.route(server + "/**", async (route) => {
        const url = route.request().url();
        if (url.endsWith("/mobile/v1/sales")) {
          const { sale } = route.request().postDataJSON();
          expect(sale.total).toBe(percentSale ? 1440 : 1700);
          expect(sale.cart.details.sellerId).toBe("credit12");
          expect(sale.cart.details.receiptNote).toBe("Gift wrap");
          expect(sale.staffId).toBe(shop.staffId);
          sent.add(sale.id);
          return route.fulfill({
            json: {
              saleId: sale.id,
              shopId: shop.id,
              branchId: shop.branchId,
              serverId: "one",
            },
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
              ? {
                  shop,
                  items: [
                    {
                      id: "soap",
                      name: "Soap",
                      price: 1000,
                      code: "111",
                      category: "Bath",
                      visual: "box",
                      taxBps: 0,
                      taxInclusive: true,
                      active: true,
                    },
                    {
                      id: "bowl",
                      name: "Bowl",
                      price: 1000,
                      code: "222",
                      category: "Home",
                      visual: "box",
                      taxBps: 0,
                      taxInclusive: true,
                      active: true,
                    },
                  ],
                }
              : { token: "test-session-token" },
        });
      });
      const id = (name: string) => page.getByTestId(name),
        button = (name: string) =>
          page.getByRole("button", { name, exact: true });
      const shot = async (name: string) =>
        page.screenshot({ path: info.outputPath(name + ".png") });
      await page.goto("/");
      await button("Connect a local or Community shop").click();
      await id("manual-server").click();
      await id("server-input").fill("192.168.50.4:5555");
      await id("choose-server-next").click();
      await page
        .getByRole("textbox", { name: "Username", exact: true })
        .fill("cashier");
      await page
        .getByRole("textbox", { name: "Password", exact: true })
        .fill("test-password");
      await button("Sign in").click();
      await id("item-soap").click();
      await id("item-bowl").click();
      await expect(id("view-cart")).toContainText("20");
      const heading = page.getByRole("heading", {
        name: "Current sale",
        exact: true,
      });
      await expect(heading).toBeVisible();
      expect(
        await heading.evaluate((node) => {
          const style = getComputedStyle(node);
          return parseFloat(style.lineHeight) / parseFloat(style.fontSize);
        }),
      ).toBeGreaterThanOrEqual(1.2);
      await id("view-cart").click();
      await button("Item actions · Soap").click();
      await button("Item discount").click();
      if (!percentSale) await button("%").click();
      await page
        .getByRole("textbox", { name: "Discount", exact: true })
        .fill(percentSale ? "2" : "10");
      await button("Apply").click();
      await expect(id("take-payment")).toContainText(percentSale ? "18" : "19");
      await id("sale-discount").click();
      if (percentSale) await button("%").click();
      await page
        .getByRole("textbox", { name: "Discount", exact: true })
        .fill(percentSale ? "20" : "2");
      await button("Apply").click();
      await expect(id("take-payment")).toContainText(
        percentSale ? "14.40" : "17",
      );
      await id("sale-discount").click();
      await button("Clear").click();
      await expect(id("take-payment")).toContainText(percentSale ? "18" : "19");
      await expect(button("Item actions · Soap")).toBeVisible();
      await id("sale-discount").click();
      if (percentSale) await button("%").click();
      await page
        .getByRole("textbox", { name: "Discount", exact: true })
        .fill(percentSale ? "20" : "2");
      await button("Apply").click();
      await expect(id("take-payment")).toContainText(
        percentSale ? "14.40" : "17",
      );
      await id("sale-note").click();
      await page.getByLabel("Note on receipt").fill("Gift wrap");
      await page.getByLabel(/Staff only/).fill("PRIVATE948");
      await button("Apply").click();
      await expect(id("sale-note")).toContainText("✓");
      await id("sale-more").click();
      const seller = page.getByRole("button", { name: /Salesperson/ });
      await seller.hover();
      await shot("sale-more");
      await seller.click();
      const search = page.getByRole("textbox", { name: "Salesperson" });
      for (let i = 0; i < 14; i++) await search.press("ArrowDown");
      await expect(button("Seller 14")).toBeInViewport();
      await expect(search).toBeInViewport();
      await search.press("ArrowUp");
      await search.press("Escape");
      await expect(search).toBeHidden();
      await id("sale-more").click();
      await seller.click();
      await search.fill("LLER 1");
      await search.press("ArrowDown");
      await search.press("ArrowDown");
      await search.press("ArrowDown");
      await search.press("Enter");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(button("Seller 12")).toBeVisible();
      await expect(id("cart-item-discount")).toContainText(
        percentSale ? "−£2" : "−£1",
      );
      await expect(id("cart-sale-discount")).toContainText(
        percentSale ? "−£3.60" : "−£2",
      );
      await expect(id("cart-summary")).toContainText(
        percentSale ? "£14.40" : "£17",
      );
      await expect(id("sale-discount")).toHaveAttribute(
        "aria-label",
        percentSale ? "Sale discount · £3.60" : "Sale discount · £2",
      );
      await shot("assigned");
      await page.reload();
      await id("view-cart").click();
      await expect(button("Seller 12")).toBeVisible();
      await expect(id("saved-total")).toContainText(
        percentSale ? "£5.60" : "£3",
      );
      await expect(id("sale-note")).toContainText("✓");
      await expect(id("take-payment")).toBeInViewport();
      await shot("basket");
      await id("take-payment").click();
      await page.getByRole("button", { name: /^Cash ·/ }).click();
      await id("cash-received").fill("20");
      await shot("payment");
      await id("finish-cash").click();
      await expect(id("change-due")).toContainText(percentSale ? "5.60" : "3");
      await expect(page.getByText("PRIVATE948")).toHaveCount(0);
      await shot("receipt");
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
        await page
          .getByRole("button", { name: "Sign in", exact: true })
          .click();
      };
      await expect(page.getByText(/1 waiting to send/).first()).toBeVisible();
      await resume();
      await expect.poll(() => sent.size).toBe(1);
    },
  );
}

test("Quick sale More applies a percentage without creating a basket and keeps the staff field private", async ({
  page,
}, info) => {
  await page.goto("/");
  await page.getByTestId("start-training").click();
  await page.getByTestId("quick-sale").click();
  await page.getByTestId("quick-amount").fill("20");
  await page.getByTestId("quick-more").click();
  await page.getByRole("button", { name: "Sale discount" }).click();
  await page.getByRole("button", { name: "%", exact: true }).click();
  await page.getByRole("textbox", { name: "Discount", exact: true }).fill("10");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page.getByTestId("quick-record")).toContainText("18");
  await page.getByRole("tab", { name: "Staff note" }).click();
  await page.getByRole("textbox", { name: /Staff note/ }).fill("STAFF948");
  await page.getByTestId("quick-more").click();
  await page.getByRole("button", { name: "Sale note" }).click();
  await expect(page.getByLabel(/Staff only/)).toHaveValue("STAFF948");
  await page.getByLabel(/Note on receipt/).fill("Thank you");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("quick-sale.png") });
  await page.getByTestId("quick-record").click();
  await expect(page.getByTestId("receipt-number")).toBeVisible();
  await expect(page.getByText("STAFF948")).toHaveCount(0);
  await expect(page.getByText(/₹18/).first()).toBeVisible();
});
