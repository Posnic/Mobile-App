import { test, expect } from "@playwright/test";
import { trainingShop } from "../../src/data/training";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = process.env.MOBILE_HEALTH_DIR;
for (const width of [320, 390, 768, 1024]) {
  test(
    "Consolidated health snapshot and verified CSV " + width,
    async ({ page }) => {
      test.skip(!dir, "Requires isolated POS API response capture");
      const proof = JSON.parse(readFileSync(join(dir!, "health.json"), "utf8"));
      let response = proof.report;
      let code = 200;
      let canRead = true;
      const requests: number[] = [];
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
              branchId: response.scope.branch_id,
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
        else if (
          path.endsWith("/history/" + proof.report.conversation_id) &&
          new URL(req.url()).search === "?view=report_access"
        )
          data = {
            data: {
              _id: proof.report.conversation_id,
              exchanges: canRead ? [proof.report.exchange_id] : [],
            },
          };
        else if (path.endsWith("/reports/business-health")) {
          expect(req.postDataJSON()).toEqual({
            ...response.health_export,
            period: response.period,
            report_branch: response.scope.branch_id,
          });
          requests.push(code);
          if (code !== 200)
            return route.fulfill({ status: code, json: { type: "error" } });
          data = { data: proof.verified };
        } else if (path.endsWith("/ask")) data = { data: response };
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
      const ask = async (q: string) => {
        await page.getByTestId("assist-question").fill(q);
        await page.getByRole("button", { name: "Send", exact: true }).click();
      };

      await ask("Generate a complete business health report last month");
      const report = page.getByTestId("assist-report").last();
      const axe = process.env.AXE_CORE_PATH;
      const accessibility: unknown[] = [];
      if (axe) await page.addScriptTag({ path: axe });
      async function audit(state: string) {
        const check = await report.evaluate(async (el, scan) => {
          const clipped = Array.from(el.querySelectorAll('[role="button"]'))
            .filter(
              (b) =>
                b.scrollWidth > b.clientWidth + 1 ||
                b.getBoundingClientRect().height < 44 ||
                b.getBoundingClientRect().width < 44,
            )
            .map((b) => b.textContent);
          const { violations, passes, incomplete } = scan
            ? await (window as any).axe.run(el, {
                runOnly: {
                  type: "tag",
                  values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
                },
              })
            : { violations: [], passes: [], incomplete: [] };
          return {
            clipped,
            violations: violations.map((v: any) => ({
              id: v.id,
              failures: v.nodes.map((n: any) => n.failureSummary),
            })),
            passes: passes.map((v: any) => v.id),
            incomplete: incomplete.map((v: any) => ({
              id: v.id,
              items: v.nodes.map((node: any) => ({
                reason: node.failureSummary,
                html: node.html,
              })),
            })),
          };
        }, !!axe);
        accessibility.push({ state, ...check });
        writeFileSync(
          join(dir!, "ReportAudit-" + width + ".json"),
          JSON.stringify(accessibility, null, 2),
        );
        expect(check.clipped).toEqual([]);
        expect(check.violations).toEqual([]);
        expect(check.incomplete).toEqual([]);
        if (axe) expect(check.passes).toContain("button-name");
      }

      const pictures = [];
      for (const [index, view] of response.presentations.entries()) {
        await report.getByTestId("report-view-" + index).click();
        await expect(report.getByTestId("report-title")).toHaveText(view.title);
        if (view.snapshot_at)
          await expect(report.getByTestId("report-snapshot")).toContainText(
            response.scope.timezone,
          );
        expect(
          await report.evaluate((el) => el.scrollWidth - el.clientWidth),
        ).toBeLessThanOrEqual(1);
        await audit(view.title);
        const file = "health-" + width + "-" + index + ".png";
        await report
          .getByTestId("report-title")
          .evaluate((el) => el.scrollIntoView({ block: "start" }));
        await page.screenshot({ path: join(dir!, file) });
        pictures.push(file);
      }
      const downloads: string[] = [];
      page.on("download", (d) => downloads.push(d.suggestedFilename()));
      const save = report.getByTestId("report-export");
      await expect(save).toHaveText("Save full report as CSV");
      const downloading = page.waitForEvent("download");
      await save.click();
      const csv = readFileSync(await (await downloading).path(), "utf8");
      for (const entry of [
        '"Net profit","500.00","320.00","-180.00"',
        '"Purchase cost","","INR 250.00"',
        '"40.00"',
        '"75.00"',
      ])
        expect(csv).toContain(entry);
      writeFileSync(join(dir!, "health-" + width + ".csv"), csv);
      for (const [status, message] of [
        [409, "The figures changed."],
        [403, "Your role does not allow this action."],
      ] as const) {
        code = status;
        await save.click();
        if (status === 403) {
          await expect(page.getByTestId("assist-report")).toHaveCount(0);
          await expect(page.getByTestId("report-export")).toHaveCount(0);
          const notices = page.getByText(message, { exact: true });
          await expect(notices).toHaveCount(2);
          await notices.first().scrollIntoViewIfNeeded();
        } else {
          await expect(
            report.getByText(message, { exact: false }),
          ).toBeVisible();
          await report
            .getByText(message, { exact: false })
            .scrollIntoViewIfNeeded();
        }
        await page.screenshot({
          path: join(dir!, "health-" + width + "-" + status + ".png"),
        });
        if (status === 409) {
          await expect(save).toHaveCount(0);
          await ask("Refresh the complete business health report");
          await expect(page.getByTestId("assist-report")).toHaveCount(2);
          await expect(save).toHaveText("Save full report as CSV");
        }
      }
      code = 200;
      await ask("Refresh my health report after access is restored");
      await expect(page.getByTestId("assist-report")).toHaveCount(1);
      await expect(save).toHaveText("Save full report as CSV");
      await ask("Show another complete health report");
      await expect(page.getByTestId("assist-report")).toHaveCount(2);
      response = { ...proof.report, complete: false };
      await ask("Review business health again");
      await expect(page.getByTestId("assist-report")).toHaveCount(3);
      await expect(report.getByTestId("report-export")).toHaveCount(0);
      response = structuredClone(proof.report);
      const stock = response.presentations.find(
        (section: { title: string }) => section.title === "Current inventory",
      );
      expect(stock.rows[1]).toEqual(["Retail value", "INR 500.00"]);
      stock.rows[1][1] = "USD 500.00";
      response.answer = "Mixed inventory totals";
      await ask("Recheck the inventory valuation in my health report");
      const warning = page.getByText(/The figures could not be reconciled/);
      await expect(warning).toBeVisible();
      await expect(page.getByText("Mixed inventory totals")).toHaveCount(0);
      await expect(page.getByTestId("assist-report")).toHaveCount(3);
      await warning.scrollIntoViewIfNeeded();
      await page.screenshot({
        path: join(dir!, "health-" + width + "-currency.png"),
      });
      canRead = false;
      response = {
        intent: "help",
        answer: "Open Sales to record a cash sale.",
        conversation_id: proof.report.conversation_id,
      };
      await ask("How do I record a cash sale?");
      await expect(page.getByText(response.answer)).toBeVisible();
      await expect(page.getByTestId("assist-report")).toHaveCount(0);
      await expect(page.getByTestId("report-export")).toHaveCount(0);
      await expect(
        page
          .getByText("Generate a complete business health report last month", {
            exact: true,
          })
          .first(),
      ).toBeAttached();
      await page.screenshot({
        path: join(dir!, "health-" + width + "-access.png"),
      });
      response = {
        ...proof.report,
        scope: { ...proof.report.scope, branch_id: "another-outlet" },
        answer: "Wrong outlet response",
      };
      await ask("Check business health again");
      await expect(
        page.getByText(/This connection belongs to another shop/),
      ).toBeVisible();
      await expect(page.getByText("Wrong outlet response")).toHaveCount(0);
      await expect(page.getByTestId("assist-report")).toHaveCount(0);
      expect(requests).toEqual([200, 409, 403]);
      expect(downloads).toEqual(["posnic-report.csv"]);
      expect(errors).toEqual([]);
      writeFileSync(
        join(dir!, "web-" + width + ".json"),
        JSON.stringify({
          width,
          requests,
          downloads,
          pictures,
          accessibility,
          incompleteExportHidden: true,
          wrongOutletHidden: true,
          mixedInventoryHidden: true,
          revokedReportsHidden: true,
          deniedExportRemovedReports: true,
        }),
      );
    },
  );
}
