import { test, expect } from "@playwright/test";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const dir = process.env.MOBILE_BUDGET_DIR;
test("Mobile budget edits and approved orders through the isolated POS API", async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(60000);
  test.skip(!dir, "Requires the POS purchase budget fixture");
  const width = Number(process.env.BUDGET_WIDTH || 390);
  await page.setViewportSize({
    width,
    height: width === 320 ? 640 : width === 390 ? 844 : 1024,
  });
  const file = (name: string) => join(dir!, name);
  const { url, question } = JSON.parse(
    readFileSync(file("ready.json"), "utf8"),
  );
  expect(new URL(url).hostname).toBe("127.0.0.1");
  const cancel = process.env.ASSIST_BUDGET_RECOVERY?.startsWith("cancel");
  const checkOnly = process.env.ASSIST_BUDGET_RECOVERY === "cancel-refresh";
  const retryCancel =
    checkOnly || process.env.ASSIST_BUDGET_RECOVERY === "cancel-retry";
  const lostCancel =
    retryCancel || process.env.ASSIST_BUDGET_RECOVERY === "cancel-lost";
  const lost = process.env.ASSIST_BUDGET_RECOVERY === "lost";
  const restart = process.env.ASSIST_BUDGET_RECOVERY === "restart";
  const partial = restart || process.env.ASSIST_BUDGET_RECOVERY === "partial";
  const stale = restart && process.env.ASSIST_STALE_READ === "1";
  let afterApproval = false;
  let snapshot: Record<string, unknown> | undefined;
  let writes = 0;
  let reads = 0;
  const requests: string[] = [];
  const setup = async () => {
    page.on("pageerror", (e) => console.log(e.message));
    await page.route("https://assist.example/api/**", async (route) => {
      const path = new URL(route.request().url());
      const progress = /\/actions\/[a-f0-9]{24}$/.test(path.pathname);
      if (stale && afterApproval && progress) {
        reads++;
        if (reads === 1) {
          requests.push("Simulated status timeout after approval");
          return route.fulfill({ status: 504, json: {} });
        }
        if (reads === 2) {
          requests.push("Simulated stale status missing confirmed order");
          return route.fulfill({
            json: {
              data: {
                ...snapshot,
                saved: [],
                remaining: 2,
                status: "pending",
                resumable: false,
                reopenable: true,
              },
            },
          });
        }
      }
      const response = await route.fetch({
        url: url + path.pathname + path.search,
        maxRedirects: 0,
      });
      requests.push(path.pathname + " " + response.status());
      if (stale && progress && !afterApproval)
        snapshot = (await response.json()).data;
      if (
        lostCancel &&
        path.pathname.endsWith("/cancel") &&
        ++writes === 1 &&
        response.ok()
      ) {
        requests.push("Simulated loss after cancellation");
        return route.fulfill({ status: 504, json: {} });
      }
      if (retryCancel && progress && ++reads === 1) {
        requests.push("Simulated status timeout");
        return route.fulfill({ status: 504, json: {} });
      }
      if (stale && path.pathname.endsWith("/actions/confirm") && snapshot) {
        afterApproval = true;
        writes++;
      }
      if (lost && path.pathname.endsWith("/actions/confirm")) {
        writes++;
        if (response.ok()) {
          requests.push("Simulated loss after commit");
          return route.fulfill({ status: 504, json: {} });
        }
      }
      if (
        lost &&
        /\/actions\/[a-f0-9]{24}$/.test(path.pathname) &&
        ++reads === 1
      ) {
        requests.push("Simulated status timeout");
        return route.fulfill({ status: 504, json: {} });
      }
      await route.fulfill({ response });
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
    await page.getByLabel("Username", { exact: true }).fill("mobileqa");
    await page.getByLabel("Password", { exact: true }).fill("fixture209");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.getByTestId("open-ai-assist").click();
  };
  try {
    await setup();
    const ask = async (q: string) => {
      await page.getByTestId("assist-question").fill(q);
      await page.getByRole("button", { name: "Send", exact: true }).click();
    };

    await ask(question);
    const screen = async (name: string) => {
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBeTruthy();
      await page.screenshot({ path: file(name + ".png") });
    };
    const quotation = process.env.ASSIST_MOBILE_QUOTE === "1";
    let output = page.getByTestId("assist-latest-turn");
    let approve = quotation
      ? output.getByRole("button", { name: "Save", exact: true })
      : page.getByTestId("assist-purchase-save");
    if (quotation) {
      await expect(page.getByTestId("quotation-review")).toContainText("90.00");
      await expect(approve).toBeEnabled();
      await approve.scrollIntoViewIfNeeded();
    } else {
      const fit = page.getByTestId("assist-budget-fit");
      const field = (index: number) =>
        page.getByTestId("assist-budget-" + index);
      const packed = process.env.ASSIST_MOBILE_PACKS === "1";
      await expect(field(0)).toHaveValue(packed ? "6" : "5");
      for (const [i, n] of ["0", "4", packed ? "6" : "5"].entries())
        await field(i).fill(n);
      const review = page.getByTestId("assist-budget-review");
      await expect(review).toBeDisabled();
      if (packed) {
        await field(2).fill("5");
        await expect(review).toBeDisabled();
        await expect(fit).toHaveCount(0);
        await expect(field(2)).toHaveAccessibleName(/0 · 4 · 6/);
        await field(2).scrollIntoViewIfNeeded();
        await screen("incomplete-pack");
        const minus = page.getByTestId("assist-budget-minus-2");
        const plus = page.getByTestId("assist-budget-plus-2");
        await minus.click();
        await expect(field(2)).toHaveValue("4");
        await expect(review).toBeEnabled();
        await minus.click();
        await expect(field(2)).toHaveValue("0");
        await expect(minus).toBeDisabled();
        await plus.click();
        await expect(field(2)).toHaveValue("4");
        await plus.click();
        await expect(field(2)).toHaveValue("6");
        await expect(plus).toBeDisabled();
        const editor = (await page.getByTestId("assist-budget").boundingBox())!;
        const boxes = [];
        for (const control of [minus, field(2), plus]) {
          const box = await control.boundingBox();
          expect(box!.height).toBeGreaterThanOrEqual(44);
          expect(box!.width).toBeGreaterThanOrEqual(44);
          expect(box!.x).toBeGreaterThanOrEqual(editor.x + 10);
          expect(box!.x + box!.width).toBeLessThanOrEqual(
            editor.x + editor.width - 10,
          );
          boxes.push(box);
        }
        writeFileSync(
          file("geometry.json"),
          JSON.stringify({ width, editor, boxes }),
        );
      }
      await fit.scrollIntoViewIfNeeded();
      await screen("over");
      await fit.click();
      await expect(field(2)).toHaveValue(packed ? "4" : "3");
      await fit.click();
      await expect(field(2)).toHaveValue(packed ? "6" : "5");
      await fit.click();
      await expect(field(0)).toHaveValue("0");
      await expect(field(1)).toHaveValue("4");
      await expect(field(2)).toHaveValue(packed ? "4" : "3");
      await expect(review).toBeEnabled();
      await screen("fit");
      await review.click();
      await expect(approve).toBeVisible();
      await approve.scrollIntoViewIfNeeded();
      await expect(page.getByTestId("assist-purchase-review")).toContainText(
        packed ? "400.00 / 400.00" : "340.00 / 350.00",
      );
    }
    await screen("review");
    writeFileSync(file("preview"), "1");
    await expect.poll(() => existsSync(file("checked"))).toBeTruthy();
    if (cancel) {
      const cancelButton = output.getByRole("button", {
        name: "Cancel",
        exact: true,
      });
      await expect(cancelButton).toBeEnabled();
      await cancelButton.scrollIntoViewIfNeeded();
      expect((await cancelButton.boundingBox())!.height).toBeGreaterThanOrEqual(
        44,
      );
      await screen("decision");
      await cancelButton.click();
      if (retryCancel) {
        const retry = output.getByRole("button", { name: /Retry.*Cancel/i });
        await expect(retry).toBeEnabled();
        await expect(approve).toHaveCount(0);
        const refresh = output.getByRole("button", {
          name: "Refresh",
          exact: true,
        });
        await expect(refresh).toBeEnabled();
        await retry.scrollIntoViewIfNeeded();
        await screen("interrupted");
        await (checkOnly ? refresh : retry).click();
        if (checkOnly) {
          await expect.poll(() => reads).toBe(2);
          expect(writes).toBe(1);
        }
      }
      await expect(
        output.getByText("Cancelled", { exact: true }),
      ).toBeVisible();
      await expect(approve).toHaveCount(0);
      await expect(cancelButton).toHaveCount(0);
      await expect(output).not.toContainText(
        /saved|review purchase order|review quotation/i,
      );
      await output
        .getByText("Cancelled", { exact: true })
        .scrollIntoViewIfNeeded();
      await screen("cancelled");
      writeFileSync(
        file("result.json"),
        JSON.stringify(
          { question, requests, result: await output.innerText() },
          null,
          2,
        ),
      );
      writeFileSync(file("finish"), "1");
      return;
    }
    await approve.click();
    if (lost) {
      await expect(approve).toContainText(/refresh/i);
      await expect(approve).toBeEnabled();
      await approve.scrollIntoViewIfNeeded();
      await expect(page.getByTestId("assist-purchase-uncertain")).toBeVisible();
      await expect(
        page.getByText(/Check the server status before retrying/),
      ).toHaveCount(1);
      await screen("uncertain");
      await approve.click();
    }
    if (partial) {
      const progress = page.getByTestId("assist-partial-orders");
      await expect(progress).toContainText("PO-000001");
      await expect(approve).toContainText("Review remaining · 1");
      await approve.scrollIntoViewIfNeeded();
      await screen("partial");
      writeFileSync(file("interrupted"), "1");
      await expect.poll(() => existsSync(file("restored"))).toBeTruthy();
      if (restart) {
        // Web preview drops credentials on close. Reconnect as the same operator
        // from a fresh browser context with no shared chat or local records.
        await page.close();
        page = await browser.newPage({
          baseURL,
          viewport: { width, height: width === 320 ? 640 : 844 },
        });
        await setup();
        await page
          .getByRole("button", { name: "Chat history", exact: true })
          .click();
        await page.getByTestId("assist-orders-open").click();
        output = page.getByTestId("assist-orders-list");
        const check = page.getByTestId("assist-orders-check-0");
        await expect(check).toBeVisible();
        await screen("history");
        await check.click();
        await expect(output).toContainText("PO-000001");
        const prepare = page.getByTestId("assist-orders-prepare");
        await prepare.click();
        approve = page.getByTestId("assist-orders-approve");
        await expect(output).toContainText("Coffee Supply");
        await expect(output).toContainText("INR 180.00");
        await expect(output).not.toContainText("Tea Supply");
        await screen("first-review");
        await page.getByTestId("assist-orders-cancel").click();
        await expect(approve).toHaveCount(0);
        await screen("dismissed");
        writeFileSync(file("dismissed"), "1");
        await expect
          .poll(() => existsSync(file("dismissChecked")))
          .toBeTruthy();
        await page
          .getByRole("button", { name: "Chat history", exact: true })
          .click();
        await ask("Show my unfinished purchase orders");
        await expect(check).toBeVisible();
        await check.click();
        await expect(output).toContainText("PO-000001");
        await prepare.click();
        await expect(output).toContainText("Coffee Supply");
        await expect(output).not.toContainText("Tea Supply");
      } else await approve.click();
      await expect(approve).toContainText("Save purchase drafts · 1");
      await approve.scrollIntoViewIfNeeded();
      await screen("remaining");
      writeFileSync(file("reviewed"), "1");
      await expect.poll(() => existsSync(file("approvedCheck"))).toBeTruthy();
      await approve.click();
      await expect(approve).toHaveCount(0);
      if (stale) {
        const retry = page.getByTestId("assist-orders-check-0");
        for (const state of ["timeout", "stale"]) {
          await expect(retry).toBeEnabled();
          await expect(retry).toHaveText(/^Refresh · #[a-f0-9]{6}$/);
          await expect(output).toContainText("PO-000001");
          await expect(output).not.toContainText("PO-000002");
          await expect(page.getByTestId("assist-orders-prepare")).toHaveCount(
            0,
          );
          await expect(approve).toHaveCount(0);
          if (state === "stale") {
            await expect(output).toContainText(
              "Save unconfirmed. Retry this request to check it.",
            );
            await expect(
              page.getByText(/Cannot reach the shop server/),
            ).toHaveCount(0);
          }
          await retry.scrollIntoViewIfNeeded();
          await screen(state);
          await retry.click();
          await expect.poll(() => reads).toBe(state === "timeout" ? 2 : 3);
        }
        expect(writes).toBe(1);
      }
      await expect(output).toContainText("PO-000002");
      const result = await output.innerText();
      expect(new Set(result.match(/PO-\d+/g)).size).toBe(2);
      expect(result).toContain("PO-000001");
    } else {
      await expect(page.getByTestId("assist-latest-turn")).toContainText(
        "PO-000002",
      );
    }
    if (lost) {
      expect(writes).toBe(1);
      expect(reads).toBe(2);
      await expect(page.getByTestId("assist-latest-turn")).toContainText(
        "PO-000001",
      );
      await expect(approve).toHaveCount(0);
    }
    if (restart) {
      await expect(
        page.getByText("Unfinished AI Assist actions in this outlet"),
      ).toHaveCount(0);
      await output.scrollIntoViewIfNeeded();
    }
    await screen("saved");
    writeFileSync(
      file("result.json"),
      JSON.stringify(
        {
          question,
          requests,
          result: await output.innerText(),
        },
        null,
        2,
      ),
    );
    writeFileSync(file("finish"), "1");
  } catch (error) {
    console.log(requests);
    writeFileSync(file("abort"), "1");
    await page.screenshot({ path: file("failure.png") }).catch(() => {});
    throw error;
  }
});
