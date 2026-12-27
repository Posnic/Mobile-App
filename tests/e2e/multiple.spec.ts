import { test, expect } from "@playwright/test";
import { trainingShop } from "../../src/data/training";
const server = "http://192.168.50.4:5555/api";

test("record four payments after reopening a partially paid basket", async ({
  page,
}) => {
  const shop = {
    ...trainingShop,
    id: "qa",
    name: "QA store",
    branchName: "QA branch",
    countryCode: "GB",
    currency: "GBP",
    mode: "live",
    paymentMethods: ["cash", "card"],
    capabilities: { ...trainingShop.capabilities, saleSync: true },
    tenderMethods: [
      { id: "cash", label: "Cash", kind: "cash" },
      { id: "card", label: "Card", kind: "card" },
      { id: "bank:Bank Transfer", label: "Bank Transfer", kind: "transfer" },
    ],
  };
  const click = async (name: string | RegExp) =>
    page
      .getByRole("button", { name, exact: typeof name === "string" })
      .click({ timeout: 5000 });
  const sent = new Set<string>();
  await page.route(server + "/**", (route) => {
    const url = route.request().url();
    if (url.includes("/mobile/v1/sales")) {
      const { sale } = route.request().postDataJSON();
      expect(
        sale.payment.rows.map((r: { applied: number }) => r.applied),
      ).toEqual([3000, 4000, 2000, 1000]);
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
          ? { shop, items: [] }
          : { token: "test-session-token" },
    });
  });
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
    .fill("cashier");
  await page
    .getByRole("textbox", { name: "Password", exact: true })
    .fill("test-password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page
    .getByRole("button", { name: "Custom amount", exact: true })
    .click({ timeout: 6000 });
  for (const key of ["1", "0", "0"]) await click(key);
  await page.getByRole("button", { name: "Add item", exact: true }).click();
  await page.getByTestId("take-payment").click();

  await click(/^Split/);
  await click("Add payment");
  await click("Cancel");
  for (const [i, method] of [
    "Cash",
    "Card",
    "Bank Transfer",
    "Card",
  ].entries()) {
    await click("Add payment");
    await click(method);
    const amount = page.getByRole("textbox", { name: "Amount", exact: true });
    await expect(amount).toHaveValue(["100.00", "70.00", "30.00", "10.00"][i]!);
    await amount.fill(["30", "40", "20", "10"][i]!);
    await click("Save");
    if (i === 0) await click(/^Cash received/);
    else {
      await page
        .getByRole("textbox", { name: "Payment reference" })
        .fill("test-" + i);
      await page
        .getByRole("switch", { name: "I checked the merchant account" })
        .click();
      await click(/^Record staff-confirmed payment/);
    }
    await expect(page.getByText("Paid", { exact: true })).toHaveCount(i + 1);
    if (i === 1) {
      await page.reload();
      await expect(
        page.getByRole("button", { name: /^Remaining/ }),
      ).toBeVisible();
      await expect(page.getByTestId("view-cart")).toHaveCount(0);
      await click(/^Remaining/);
      await expect(page.getByText("Paid", { exact: true })).toHaveCount(2);
    }
  }
  await page.screenshot({
    path: test.info().outputPath("confirmed.png"),
    fullPage: true,
  });
  await click(/^Record sale/);
  await expect(page.getByRole("button", { name: "New sale" })).toBeVisible();

  await page.screenshot({
    path: test.info().outputPath("receipt.png"),
    fullPage: true,
  });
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
  await expect.poll(() => sent.size).toBe(1);
});
