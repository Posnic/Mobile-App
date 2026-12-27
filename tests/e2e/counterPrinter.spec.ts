import { test, expect } from "@playwright/test";
import { trainingShop } from "../../src/data/training";
const server = "http://192.168.50.4:5555/api";

test("check a selected counter with no paper and preserve the previous choice on failure", async ({
  page,
}) => {
  const shop = {
    ...trainingShop,
    mode: "live",
    id: "qa",
    name: "QA shop",
    branchName: "North",
    capabilities: {
      ...trainingShop.capabilities,
      tillPrint: true,
      printStatus: true,
      receiptCounters: true,
      saleSync: true,
    },
  };
  const counters = Array.from({ length: 15 }, (_, i) => ({
    id: (i + 1).toString(16).padStart(64, "0"),
    name: "Desk " + (i + 1),
  }));
  let copies = 0,
    saleId = "",
    chosen = "",
    prints: string[] = [];
  const click = (name: string | RegExp) =>
    page
      .getByRole("button", { name, exact: typeof name === "string" })
      .click({ timeout: 5000 });
  await page.route(server + "/**", (route) => {
    const url = route.request().url();
    if (url.endsWith("/sales")) {
      saleId = route.request().postDataJSON().sale.id;
      return route.fulfill({
        json: {
          saleId,
          shopId: shop.id,
          branchId: shop.branchId,
          serverId: "one",
        },
      });
    }
    if (saleId && url.endsWith("/print-jobs/" + saleId))
      return route.fulfill({
        json: {
          saleId,
          state: "done",
          counter: counters[13]!.id,
          completedJob: "a".repeat(24),
        },
      });
    if (saleId && url.endsWith("/" + counters[13]!.id + "/reprint/" + saleId)) {
      expect(route.request().postDataJSON()).toEqual({
        confirm: true,
        completedJob: "a".repeat(24),
      });
      copies++;
      return route.fulfill({ json: { id: "b".repeat(24) } });
    }
    if (url.endsWith("/receipt-counters"))
      return route.fulfill({ json: { branchId: shop.branchId, counters } });
    if (url.endsWith("/check")) {
      chosen = route.request().postDataJSON().counter;
      return route.fulfill({
        json: { id: "82c6b87d-d56a-414f-aef0-b05ff4b30715" },
      });
    }
    if (url.endsWith("/print-jobs")) {
      prints.push(url);
      return route.fulfill({ json: { status: "queued" } });
    }
    if (url.includes("/receipt-counters/"))
      return route.fulfill({
        json: { state: chosen === counters[13]!.id ? "ready" : "failed" },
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

  await page.getByRole("tab", { name: "Menu", exact: true }).click();
  await click("Receipt printer");
  await page.getByText("Shop printer", { exact: true }).click();
  const picker = async (value: string) => {
    await click(/^Select a counter ·/);
    const input = page.getByRole("textbox", { name: "Search counters" });
    await input.fill("sK " + value);
    await input.press("ArrowDown");
    await input.press("Enter");
    await click("Check and save");
  };
  await picker("14");
  await expect(page.getByText("Desk 14", { exact: true })).toBeVisible();
  expect(prints).toHaveLength(0);
  await page.getByText("Shop printer", { exact: true }).click();
  await picker("12");
  await expect(page.getByText(/Counter did not confirm/)).toBeVisible();
  await expect(page.getByText("Desk 14", { exact: true })).toBeVisible();
  expect(prints).toHaveLength(0);
  await page.screenshot({ path: test.info().outputPath("preserved.png") });
  await click("Test print");
  await expect.poll(() => prints.length).toBe(1);
  expect(prints[0]).toContain("/" + counters[13]!.id + "/print-jobs");
  await page.getByRole("tab", { name: "Sell", exact: true }).click();
  await click("Custom amount");
  await click("2");
  await click("Add item");
  await page.getByTestId("take-payment").click();
  await click(/^Cash ·/);
  await page.getByTestId("finish-cash").click();
  await click("Print receipt");
  await expect.poll(() => prints.length).toBe(2);
  const print = page.getByRole("button", {
    name: "Print receipt",
    exact: true,
  });
  await expect(print).toBeDisabled();
  await page.getByTestId("refresh-print-status").click();
  await page.getByRole("switch", { name: "Allow another copy" }).click();
  await expect(print).toBeEnabled();
  await expect(
    page.getByRole("switch", { name: "Allow another copy" }),
  ).toBeChecked();
  await page.screenshot({
    path: test.info().outputPath("copy.png"),
    animations: "disabled",
  });
  await print.click();
  await expect.poll(() => copies).toBe(1);
  await expect(print).toBeDisabled();
  expect(prints.length).toBe(2);
});
