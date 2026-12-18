import { test, expect } from "@playwright/test";
import { trainingShop } from "../../src/data/training";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Supply the JSON from the POS workflow test "mobile chat preserves".
// Browser calls replay the isolated API responses, including the saved turn.
const dir = process.env.MOBILE_SALES_DIR;
for (const width of [320, 390, 768]) {
  test(
    "AI Assist sale detail, pagination and history " + width,
    async ({ page }) => {
      test.skip(!dir, "Requires isolated POS API response capture");
      const proof = JSON.parse(
        readFileSync(join(dir!, "HandsetSales.json"), "utf8"),
      );
      const id = proof.single.conversation_id;
      const evidence: string[] = [];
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
        else if (path.endsWith("/history/manage"))
          data = {
            data: { chats: [{ id, title: "Previous receipt" }], next: null },
          };
        else if (path.endsWith("/history/" + id))
          data = { data: { _id: id, messages: proof.history } };
        else if (path.endsWith("/ask")) {
          const { question, client } = req.postDataJSON();
          expect(client.surface).toBe("mobile");
          data = {
            data:
              question === "latest sale details"
                ? proof.single
                : question === "show last 7 sales"
                  ? proof.list
                  : {
                      answer: "Plain answer",
                      recent_sales: { entries: [null] },
                    },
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
      const cards = page.getByTestId("assist-receipts");
      async function capture(stage: string) {
        const card = cards.last();
        await card.scrollIntoViewIfNeeded();
        expect(
          await card.evaluate((e) => e.scrollWidth - e.clientWidth),
        ).toBeLessThanOrEqual(1);
        await card.evaluate((e) => e.scrollIntoView({ block: "center" }));
        await expect
          .poll(() =>
            card.evaluate((e) => {
              const r = e.getBoundingClientRect();
              return [r.top + 8, r.bottom - 8].every((y) =>
                e.contains(document.elementFromPoint(r.left + r.width / 2, y)),
              );
            }),
          )
          .toBe(true);
        evidence.push(await card.innerText());
        await card.screenshot({
          path: join(dir!, "Handset-" + width + "-" + stage + ".png"),
        });
      }
      await ask("latest sale details");
      await expect(cards).toContainText("7 × INR 45.50");
      await expect(cards).toContainText("INR 358.50");
      await capture("single");
      await ask("show last 7 sales");
      await expect(cards).toHaveCount(2);
      const list = cards.last(),
        next = list.getByRole("button", { name: "Next" }),
        prev = list.getByRole("button", { name: "Previous" });
      await expect(prev).toBeDisabled();
      await capture("first");
      let pages = 1;
      while (await next.isEnabled()) {
        await next.click();
        expect(++pages).toBeLessThanOrEqual(7);
        if (await next.isEnabled()) await capture("page" + pages);
      }
      await expect(next).toBeDisabled();
      await expect(list).toContainText("BILL-101");
      await capture("last");
      for (let j = 1; j < pages; j++) await prev.click();
      await expect(prev).toBeDisabled();
      await expect(list).toContainText("BILL-107");
      await ask("invalid report");
      await expect(
        page.getByText("Plain answer", { exact: true }),
      ).toBeVisible();
      await page
        .getByRole("button", { name: "Chat history", exact: true })
        .click();
      await page.getByText("Previous receipt", { exact: true }).click();
      await expect(cards).toHaveCount(1);
      await expect(cards).toContainText("Cold Brew Coffee");
      await capture("history");
      expect(evidence.at(-1)).toBe(evidence[0]);
      expect(errors).toEqual([]);
      writeFileSync(
        join(dir!, "Handset-" + width + ".json"),
        JSON.stringify(evidence, null, 2),
      );
    },
  );
}
