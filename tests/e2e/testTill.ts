import { expect, type Page } from "@playwright/test";
import { trainingShop } from "../../src/data/training";
import type { Item } from "../../src/domain/types";

// Authenticate through the UI. Direct IndexedDB inserts cannot recreate a session.
export async function signInToTestTill(
  page: Page,
  catalogue: () => Promise<Item[] | null>,
  base = "http://192.168.50.4:5555/api",
  timeZone?: string,
) {
  let revision = 0;
  await page.route(base + "/**", async (route) => {
    const url = route.request().url();
    if (url.includes("/uploads/")) return route.fallback();
    if (url.includes("bootstrap")) {
      expect(route.request().headers().authorization).toBe("Bearer test-token");
      const items = await catalogue();
      if (!items) return route.abort();
      return route.fulfill({
        json: {
          shop: {
            ...trainingShop,
            timeZone,
            mode: "live",
            snapshotVersion: String(++revision),
            capabilities: {
              ...trainingShop.capabilities,
              saleSync: true,
              devicePairing: true,
            },
          },
          items,
        },
      });
    }
    return route.fulfill({
      json: url.endsWith("runtime-info")
        ? {
            edition: "community",
            apiSchema: 1,
            features: { mobilePosV1: true },
          }
        : { token: "test-token" },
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
  await page.getByTestId("server-input").fill(base);
  await page.getByTestId("choose-server-next").click();
  await page
    .getByRole("textbox", { name: "Username", exact: true })
    .fill("cashier");
  await page
    .getByRole("textbox", { name: "Password", exact: true })
    .fill("test-password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(
    page.getByRole("textbox", { name: "Search items", exact: true }),
  ).toBeVisible();
}
