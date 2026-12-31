import { test, expect } from "@playwright/test";
import { trainingShop } from "../../src/data/training";
const server = "http://192.168.50.4:5555/api";

test("check an interrupted cash refund without submitting another payout", async ({
  page,
}) => {
  const shop = {
    ...trainingShop,
    id: "qa",
    mode: "live",
    capabilities: { ...trainingShop.capabilities, saleSync: true },
  };
  const journal = "a".repeat(64),
    returnId = "RFS" + "b".repeat(24),
    amount = 1050;
  const proof = { returnId, amount };
  const prior = { returnId: "RFS" + "c".repeat(24), amount: 1050 };
  const receipt = {
    id: "qa-sale",
    receipt: "QA-052",
    createdAt: new Date().toISOString(),
    method: "cash",
    currency: "INR",
    total: 2100,
    tax: 100,
    customer: "",
    lines: [{ name: "Tea", quantity: 2, price: 1050 }],
    pendingRefund: { review: "private" },
    returnJournal: journal,
    returnIds: [returnId],
  };
  let attempts = 0,
    confirmed = 0;
  await page.route(server + "/**", async (route) => {
    const url = route.request().url();
    if (url.includes("/returns/confirm")) confirmed++;
    if (url.endsWith("/returns/status")) {
      expect(route.request().postDataJSON()).toEqual({ journal, ...proof });
      attempts++;
      return route.fulfill({
        json: { journal, ...proof, amount: attempts === 1 ? 1049 : 1050 },
      });
    }
    if (url.includes("/receipts?"))
      return route.fulfill({
        json: {
          shopId: shop.id,
          branchId: shop.branchId,
          staffId: shop.staffId,
          next: null,
          receipts: [
            { ...receipt, cashStatus: proof },
            {
              ...receipt,
              id: "over",
              receipt: "QA-OVER",
              returnIds: [prior.returnId, returnId],
              recordedCash: [{ ...prior, amount: 1051 }],
              cashStatus: proof,
            },
            {
              ...receipt,
              id: "partial",
              receipt: "QA-PARTIAL",
              returnIds: [prior.returnId, returnId],
              recordedCash: [prior],
              cashStatus: proof,
            },
            { ...receipt, id: "old", receipt: "QA-OLD" },
          ],
        },
      });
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

  await page.getByRole("tab", { name: "Receipts", exact: true }).click();
  await page.getByText("Find an older receipt", { exact: true }).click();
  await page
    .getByRole("button", { name: "Find an older receipt", exact: true })
    .click();
  await page.getByRole("button", { name: "QA-OLD" }).click();
  const check = page.getByTestId("check-cash-refund");
  await expect(page.getByText(/Confirmation uncertain/)).toBeVisible();
  await expect(check).toHaveCount(0);
  await page
    .getByRole("button", { name: "Find an older receipt", exact: true })
    .click();
  await page.getByRole("button", { name: "QA-OVER" }).click();
  await expect(page.getByText(/Confirmation uncertain/)).toBeVisible();
  await expect(check).toHaveCount(0);
  await page
    .getByRole("button", { name: "Find an older receipt", exact: true })
    .click();
  await page.getByRole("button", { name: "QA-052" }).click();
  await check.click();
  await expect(check).toBeEnabled();
  await expect(page.getByText(/Confirmation uncertain/)).toBeVisible();
  await expect(page.getByTestId("recorded-return-history")).toHaveCount(0);
  await check.click();
  const history = page.getByTestId("recorded-return-history");
  await expect(history).toContainText(returnId);
  await expect(history).toContainText("₹10.50");
  await expect(check).toHaveCount(0);
  expect(attempts).toBe(2);
  await page
    .getByRole("button", { name: "Find an older receipt", exact: true })
    .click();
  await page.getByRole("button", { name: "QA-PARTIAL" }).click();
  await expect(history).toContainText(prior.returnId);
  await expect(history).not.toContainText(returnId);
  await expect(page.getByText(/Confirmation uncertain/)).toBeVisible();
  if (process.env.QS_EVIDENCE)
    await page.screenshot({ path: process.env.QS_EVIDENCE + "/pending.png" });
  await check.click();
  await expect(history).toContainText(returnId);
  await expect(history).toContainText(prior.returnId);
  await expect(
    history.getByText("Cash refund recorded", { exact: true }),
  ).toHaveCount(2);
  await expect(check).toHaveCount(0);
  expect(attempts).toBe(3);
  expect(confirmed).toBe(0);
});
