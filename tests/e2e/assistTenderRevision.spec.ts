import { test, expect } from "@playwright/test";
import { trainingShop } from "../../src/data/training";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = process.env.MOBILE_TENDER_DIR;
for (const width of [320, 390, 768]) {
  test("Cash survives a quantity correction " + width, async ({ page }) => {
    test.skip(!dir, "Requires the isolated QuantityChat API capture");
    const proof = JSON.parse(
      readFileSync(join(dir!, "QuantityChat.json"), "utf8"),
    );
    const calls: unknown[] = [];
    let asks = 0;
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.setViewportSize({
      width,
      height: width === 320 ? 568 : width === 390 ? 844 : 1024,
    });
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
            cloud: true,
            state: "active",
            mode: "ask",
            restaurant: false,
          },
        };
      else if (path.endsWith("/ask")) {
        calls.push("ask");
        data = { data: asks++ === 0 ? proof.first : proof.steps[0].reply };
      } else if (path.endsWith("/cash-sales/preview")) {
        const body = req.postDataJSON();
        calls.push(body);
        data = { data: proof.steps[0].reply };
      } else if (path.endsWith("/confirm")) {
        calls.push("unexpected confirmation");
        return route.fulfill({ status: 409, json: {} });
      } else return route.fulfill({ status: 404, json: {} });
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
    const ask = async (q: string) => {
      await page.getByTestId("assist-question").fill(q);
      await page.getByRole("button", { name: "Send", exact: true }).click();
    };

    await ask("Sell one COLA-3 for cash");
    const cash = page.getByTestId("assist-tender");
    const approve = page.getByTestId("assist-checkout-confirm");
    await cash.fill("100");
    await expect(approve).toBeEnabled();
    if (width === 390) await cash.fill("");
    const expected: unknown[] = ["ask"];
    if (width === 320) {
      await ask(proof.steps[0].question);
      expected.push("ask");
    } else {
      await page
        .getByRole("button", { name: "Edit · Current sale", exact: true })
        .click();
      await page.getByTestId("assist-qty-0").fill("3");
      await page
        .getByRole("button", { name: "Review cash sale", exact: true })
        .click();
      expected.push({
        review_id: proof.first.cash_review,
        revision: 0,
        lines_text: "3 x " + proof.first.receipt_summary.lines[0].item_id,
        discount_percent: 0,
      });
    }
    const review = page.getByTestId("assist-payment-review");
    await expect(review).toContainText("120.00");
    await expect(cash).toHaveValue(width === 390 ? "" : "100");
    await expect(approve).toBeDisabled();
    if (width !== 390)
      await expect(review).toContainText("Balance due · INR 20.00");
    const states = [];
    for (const stage of ["blocked", "corrected"]) {
      if (stage === "corrected") {
        await cash.fill("150");
        await expect(review).toContainText("Change · INR 30.00");
        await expect(approve).toBeEnabled();
      }
      await cash.scrollIntoViewIfNeeded();
      await expect(cash).toBeInViewport();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - innerWidth,
      );
      expect(overflow).toBe(0);
      states.push({
        stage,
        overflow,
        amount: await cash.inputValue(),
        enabled: await approve.isEnabled(),
        review: await review.innerText(),
      });
      await page.screenshot({
        path: join(dir!, "TenderMobile-" + width + "-" + stage + ".png"),
      });
    }
    expect(errors).toEqual([]);
    expect(calls).toEqual(expected);
    writeFileSync(
      join(dir!, "TenderMobile-" + width + ".json"),
      JSON.stringify({ width, calls, errors, states }, null, 2),
    );
  });
}
