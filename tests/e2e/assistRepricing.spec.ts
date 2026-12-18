import { test, expect } from "@playwright/test";
import { trainingShop } from "../../src/data/training";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Replay scoped checkout responses captured with PERSONAL_CHAT_PROOF.
const dir = process.env.MOBILE_REPRICE_DIR;
for (const width of [320, 390, 768]) {
  test(
    "Credit checkout refresh and explicit approval " + width,
    async ({ page }) => {
      test.skip(!dir, "Requires isolated POS API response capture");
      const proof = JSON.parse(
        readFileSync(join(dir!, "CustomerChat-repriced.json"), "utf8"),
      );
      const id = proof.personal.cash_review;
      const calls: { path: string; body: unknown }[] = [];
      let offline = width === 320;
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
        else if (path.endsWith("/ask")) data = { data: proof.personal };
        else if (path.endsWith("/cash-sales/" + id + "/confirm")) {
          const body = req.postDataJSON();
          calls.push({ path: "confirm", body });
          if (body.revision !== 2)
            return route.fulfill({
              status: 400,
              json:
                body.revision === 0 ? proof.rejected : proof.secondRejection,
            });
          // Simulate a lost response after the API recorded the bill.
          if (width === 390)
            return route.fulfill({ status: 503, json: proof.rejected });
          data = { data: proof.paid };
        } else if (path.endsWith("/cash-sales/" + id + "/status")) {
          calls.push({ path: "status", body: req.postDataJSON() });
          data = {
            data: {
              state: "recorded",
              receipt: proof.paid,
              receipt_summary: proof.current.receipt_summary,
            },
          };
        } else if (path.endsWith("/cash-sales/preview")) {
          const body = req.postDataJSON();
          calls.push({ path: "preview", body });
          if (offline) {
            offline = false;
            return route.fulfill({ status: 503, json: { message: "Offline" } });
          }
          data = {
            data: body.revision === 0 ? proof.refreshed : proof.current,
          };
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

      await ask("Sell one Test pack on credit to customer Rina Shah");
      const approve = page.getByTestId("assist-checkout-confirm");
      const review = page.getByTestId("assist-payment-review");
      await expect(review).toContainText("Customer price");
      await expect(review).toContainText("Rina Shah");
      await expect(approve).toContainText("Record credit sale");
      const expected = [];
      for (const revision of [0, 1]) {
        await approve.click();
        expected.push({ path: "confirm", body: { revision } });
        const preview = { path: "preview", body: { revision, review_id: id } };
        if (width === 320 && revision === 0) {
          expected.push(preview);
          await expect(approve).toContainText("Refresh sale");
          await approve.click();
        }
        expected.push(preview);
        const notice = page.getByTestId("assist-sale-change");
        await expect(notice).toContainText(
          revision === 0
            ? "INR 110.00 → INR 100.00"
            : "INR 100.00 → INR 110.00",
        );
        await expect(approve).toContainText("Record credit sale");
        await expect(review).toContainText("Rina Shah");
        expect(calls).toEqual(expected);
        await expect(notice).toContainText("Rina Shah");
        await approve.scrollIntoViewIfNeeded();
        await expect(approve).toBeInViewport({ ratio: 0.95 });
        await expect(notice).toBeInViewport({ ratio: 0.95 });
        await page.screenshot({
          path: join(dir!, "MobileRefresh-" + width + "-" + revision + ".png"),
        });
      }
      await approve.click();
      expected.push({ path: "confirm", body: { revision: 2 } });
      if (width === 390) {
        const recovery = page.getByTestId("assist-recovery");
        await expect(recovery).toContainText("Review credit sale");
        await expect(recovery).toContainText("Do not charge again");
        expect(calls).toEqual(expected);
        await page.screenshot({
          path: join(dir!, "MobileRefresh-unknown.png"),
        });
        await recovery
          .getByRole("button", { name: "Refresh", exact: true })
          .click();
        expected.push({ path: "status", body: { revision: 2 } });
      }
      const saved = page
        .getByText(proof.paid.sale_number, { exact: false })
        .last();
      await expect(saved).toBeVisible();
      await expect(saved).toContainText("Credit sale");
      await saved.evaluate((el) => el.scrollIntoView({ block: "end" }));
      await page.screenshot({
        path: join(dir!, "MobileRefresh-" + width + "-saved.png"),
      });
      expect(calls).toEqual(expected);
      expect(errors).toEqual([]);
      writeFileSync(
        join(dir!, "MobileRefresh-" + width + ".json"),
        JSON.stringify({ width, errors, calls }, null, 2),
      );
    },
  );
}
