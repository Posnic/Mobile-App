import { test, expect, type Page } from "@playwright/test";
import { trainingShop } from "../../src/data/training";

async function openAssist(page: Page, revision: () => string) {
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
          accessRevision: revision(),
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
  return composer;
}

test("changed access closes the transcript with a visible explanation", async ({
  page,
}) => {
  let revision = "a".repeat(64);
  await page.clock.install();
  const composer = await openAssist(page, () => revision);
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

test("report choices keep the current chat and fit narrow screens", async ({
  page,
}) => {
  test.setTimeout(90000);
  const composer = await openAssist(page, () => "a".repeat(64));
  const conversation = "1".repeat(24);
  const earnings = ["Show total sales today", "Show net profit today"];
  const groups = ["customer", "employee", "branch", "category"].map(
    (key) => "Show sales by " + key,
  );
  const question = "How much did I earn today?";
  const grouping = "Show sales by customer, employee, branch or category.";
  const sent: { question: string; conversation_id?: string }[] = [];
  await page.route(
    "https://assist.example/api/ask-posnic/ask",
    async (route) => {
      const body = route.request().postDataJSON();
      sent.push(body);
      const reply =
        body.question === question
          ? {
              intent: "earnings_choice",
              answer: "Sales or net profit?",
              period: "today",
              suggestions: earnings,
            }
          : body.question === grouping
            ? {
                intent: "clarification",
                sales_grouping: true,
                answer: "Choose a grouping",
                suggestions: groups,
              }
            : { intent: "help", answer: "Selection " + sent.length };
      await route.fulfill({
        json: { data: { conversation_id: conversation, ...reply } },
      });
    },
  );
  for (const [i, label] of [...earnings, ...groups].entries()) {
    const width = [320, 390, 320, 390, 768, 1024][i] ?? 320;
    await page.setViewportSize({ width, height: 844 });
    await composer.fill(i < 2 ? question : grouping);
    await page.getByRole("button", { name: "Send", exact: true }).click();
    for (const name of i < 2 ? earnings : groups) {
      const option = page.getByRole("button", { name, exact: true });
      await expect(option).toBeVisible();
      const bounds = await option.boundingBox();
      expect(bounds!.x).toBeGreaterThanOrEqual(0);
      expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width + 1);
    }
    const button = page.getByRole("button", { name: label, exact: true });
    await button.click();
    await expect(
      page.getByText("Selection " + 2 * (i + 1), { exact: true }),
    ).toBeVisible();
    expect(sent).toHaveLength(2 * (i + 1));
    expect(sent.at(-1)).toMatchObject({
      question: label,
      conversation_id: conversation,
    });
    await expect(button).toHaveCount(0);
  }
});
