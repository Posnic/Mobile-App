import { test, expect } from "@playwright/test";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const dir = process.env.MOBILE_BUDGET_DIR;
test("Mobile budget edits and approved orders through the isolated POS API", async ({
  page,
}) => {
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
  const lost = process.env.ASSIST_BUDGET_RECOVERY === "lost";
  const partial = process.env.ASSIST_BUDGET_RECOVERY === "partial";
  let writes = 0;
  let reads = 0;
  const requests: string[] = [];
  page.on("pageerror", (e) => console.log(e.message));
  await page.route("https://assist.example/api/**", async (route) => {
    const path = new URL(route.request().url());
    const response = await route.fetch({
      url: url + path.pathname + path.search,
      maxRedirects: 0,
    });
    requests.push(path.pathname + " " + response.status());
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
  try {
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
    const fit = page.getByTestId("assist-budget-fit");
    const field = (index: number) => page.getByTestId("assist-budget-" + index);
    await expect(field(0)).toHaveValue("5");
    for (const [i, n] of ["0", "4", "5"].entries()) await field(i).fill(n);
    const review = page.getByTestId("assist-budget-review");
    await expect(review).toBeDisabled();
    await fit.scrollIntoViewIfNeeded();
    await screen("over");
    await fit.click();
    await expect(field(2)).toHaveValue("3");
    await fit.click();
    await expect(field(2)).toHaveValue("5");
    await fit.click();
    await expect(field(0)).toHaveValue("0");
    await expect(field(1)).toHaveValue("4");
    await expect(field(2)).toHaveValue("3");
    await expect(review).toBeEnabled();
    await screen("fit");
    await review.click();
    const approve = page.getByTestId("assist-purchase-save");
    await expect(approve).toBeVisible();
    await approve.scrollIntoViewIfNeeded();
    await expect(page.getByTestId("assist-purchase-review")).toContainText(
      "340.00 / 350.00",
    );
    await screen("review");
    writeFileSync(file("preview"), "1");
    await expect.poll(() => existsSync(file("checked"))).toBeTruthy();
    await approve.click();
    if (lost) {
      await expect(approve).toContainText(/refresh/i);
      await expect(approve).toBeEnabled();
      await approve.scrollIntoViewIfNeeded();
      await expect(page.getByTestId("assist-purchase-uncertain")).toBeVisible();
      await expect(page.getByText(/Check the server status before retrying/)).toHaveCount(1);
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
      await approve.click();
      await expect(approve).toContainText("Save purchase drafts · 1");
      await approve.scrollIntoViewIfNeeded();
      await screen("remaining");
      writeFileSync(file("reviewed"), "1");
      await expect.poll(() => existsSync(file("approvedCheck"))).toBeTruthy();
      await approve.click();
      await expect(approve).toHaveCount(0);
      const result = await page.getByTestId("assist-latest-turn").innerText();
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
    await screen("saved");
    writeFileSync(
      file("result.json"),
      JSON.stringify(
        {
          question,
          requests,
          result: await page.getByTestId("assist-latest-turn").innerText(),
        },
        null,
        2,
      ),
    );
    writeFileSync(file("finish"), "1");
  } catch (error) {
    console.log(requests);
    await page.screenshot({ path: file("failure.png") });
    writeFileSync(file("abort"), "1");
    throw error;
  }
});
