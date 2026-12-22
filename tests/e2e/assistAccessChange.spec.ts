import { test, expect } from "@playwright/test";
import { trainingShop } from "../../src/data/training";

test("changed access closes the transcript with a visible explanation", async ({
  page,
}) => {
  let revision = "a".repeat(64);
  await page.clock.install();
  await page.route("https://assist.example/api/**", async (route) => {
    const req = route.request(),
      path = new URL(req.url()).pathname;
    let data;
    if (path.endsWith("/runtime-info"))
      data = {
        edition: "cloud",
        apiSchema: 1,
        features: { mobilePosV1: true },
      };
    else if (path.endsWith("/users/kioskMobileLogin"))
      data = { token: "handset-test" };
    else if (path.endsWith("/mobile/v1/bootstrap"))
      data = {
        shop: {
          ...trainingShop,
          id: "shop1",
          capabilities: {
            ...trainingShop.capabilities,
            saleSync: true,
            aiAssist: true,
          },
        },
        items: [],
      };
    else if (path.endsWith("/access"))
      data = {
        data: {
          accessRevision: revision,
          cloud: true,
          state: "active",
          mode: "ask",
          restaurant: false,
        },
      };
    else return route.fulfill({ status: 404, json: {} });
    await route.fulfill({ json: data });
  });
  await page.goto("/");
  await page
    .getByRole("button", {
      name: "Connect a local or Community shop",
      exact: true,
    })
    .click();
  await page.getByTestId("manual-server").click();
  await page.getByTestId("server-input").fill("https://assist.example");
  await page.getByTestId("choose-server-next").click();
  await page.getByLabel("Username", { exact: true }).fill("cashier");
  await page.getByLabel("Password", { exact: true }).fill("fixture");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByTestId("open-ai-assist").click();

  const composer = page.getByTestId("assist-question");
  await expect(composer).toBeVisible();
  await composer.fill("Draft for the current outlet");
  revision = "b".repeat(64);
  await page.clock.fastForward(31000);
  await expect(composer).toHaveCount(0);
  const alert = page
    .getByRole("alert")
    .filter({ hasText: "AI Assist · Your role does not allow this action." });
  await expect(alert).toBeVisible();
  await expect(page.getByTestId("open-ai-assist")).toBeVisible();
  await page.getByTestId("open-ai-assist").click();
  await expect(composer).toHaveValue("");
  await expect(alert).toHaveCount(0);
});
