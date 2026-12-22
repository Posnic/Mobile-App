import { test, expect } from "@playwright/test";
import { trainingShop } from "../../src/data/training";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = process.env.MOBILE_PAIR_DIR;
for (const width of [320, 390, 768, 1024]) {
  test(
    "Profit comparison, source drill and reconciliation " + width,
    async ({ page }) => {
      test.skip(!dir, "Requires isolated POS API response capture");
      const proof = JSON.parse(
        readFileSync(join(dir!, "GroupProfit.json"), "utf8"),
      );
      let response = proof.mixed;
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
              branchId: proof.mixed.scope.branch_id,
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
        else if (path.endsWith("/ask")) data = { data: response };
        else if (
          path.endsWith("/history/" + response.conversation_id) &&
          new URL(req.url()).searchParams.get("view") === "report_access"
        )
          data = {
            data: {
              _id: response.conversation_id,
              exchanges: [response.exchange_id],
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
      const ask = async (q: string) => {
        await page.getByTestId("assist-question").fill(q);
        await page.getByRole("button", { name: "Send", exact: true }).click();
      };

      await ask(proof.question);
      const report = page.getByTestId("assist-report").last();
      const results = [];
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
      for (const n of [1, 3]) {
        const view = proof.mixed.presentations[n];
        await report.getByTestId("report-view-" + n).click();
        const pairs = report.getByTestId("report-pair");
        await expect(pairs).toHaveCount(view.rows.length);
        const currency = view.currency;
        const max = Math.max(
          ...view.rows.flatMap((row: number[]) => row.slice(1, 3)),
        );
        const measurements = [];
        for (let i = 0; i < view.rows.length; i++) {
          const pair = pairs.nth(i),
            row = view.rows[i];
          await expect(pair).toContainText(row[0]);
          const impact =
            view.columns[3] +
            " · " +
            currency +
            " " +
            (row[3] > 0 ? "+" : "") +
            row[3].toFixed(view.currencyDigits);
          await expect(pair.getByTestId("report-impact")).toHaveText(impact);
          await expect(pair).toHaveAccessibleName(
            [
              row[0],
              ...[1, 2].map(
                (j) =>
                  view.columns[j] +
                  " " +
                  currency +
                  " " +
                  row[j].toFixed(view.currencyDigits),
              ),
              impact,
              "Table",
            ].join(" · "),
          );
          for (const j of [0, 1]) {
            const amount = row[j + 1];
            await expect(pair).toContainText(
              currency + " " + amount.toFixed(view.currencyDigits),
            );
            const box = await pair
              .getByTestId("report-pair-track")
              .nth(j)
              .evaluate((e) => {
                const r = e.getBoundingClientRect(),
                  b = e.children[0]!.getBoundingClientRect();
                return {
                  track: r.width,
                  width: b.width,
                  start: b.left - r.left,
                };
              });
            expect(box.track).toBeGreaterThan(0);
            expect(Math.abs(box.start)).toBeLessThan(1);
            expect(
              Math.abs(box.width - (box.track * amount) / max),
            ).toBeLessThan(1);
            measurements.push(box);
          }
        }
        await pairs.last().evaluate((e) => e.scrollIntoView({ block: "end" }));
        await page.screenshot({
          path: join(dir!, "MobilePairs-" + width + "-" + currency + ".png"),
        });
        await audit(currency + " chart");
        for (const i of [3, 0, 1, 2]) {
          if (i === 3) await pairs.nth(i).press("Enter");
          else await pairs.nth(i).click();
          const selected = report.getByTestId("report-selected-row");
          await expect(selected).toBeFocused();
          await expect(selected).toBeInViewport();
          await expect(
            selected.getByTestId("report-return-chart"),
          ).toHaveAccessibleName("Back to chart");
          await expect(selected).toContainText(view.rows[i][0]);
          await expect(selected).toContainText(
            view.rows[i][3].toFixed(view.currencyDigits),
          );
          if (i === 3)
            await page.screenshot({
              path: join(
                dir!,
                "MobilePairs-" + width + "-" + currency + "-table.png",
              ),
            });
          if (i === 3) {
            await audit(currency + " table");
            await page.keyboard.press("Tab");
            await expect(
              selected.getByTestId("report-return-chart"),
            ).toBeFocused();
            await page.keyboard.press("Space");
          } else {
            await selected.getByTestId("report-return-chart").click();
          }
          await expect(pairs.nth(i)).toBeFocused();
          await expect(pairs.nth(i)).toBeInViewport();
        }
        const large = await page.addStyleTag({
          content:
            '[data-testid="assist-report"] div {font-size: 24px !important; line-height: 32px !important;}',
        });
        await audit(currency + " enlarged");
        await expect(report).toBeVisible();
        expect(
          await report.evaluate((el) => el.scrollWidth - el.clientWidth),
        ).toBeLessThanOrEqual(1);
        await large.evaluate((el) => el.parentNode?.removeChild(el));
        const downloading = page.waitForEvent("download");
        await report.getByTestId("report-export").click();
        const csv = readFileSync(await (await downloading).path(), "utf8");
        expect(csv).toContain('"Currency","Report note"');
        for (const row of view.rows) {
          const fields = [
            row[0],
            ...row.slice(1).map((n: number) => n.toFixed(view.currencyDigits)),
            currency,
            view.note,
          ];
          expect(csv).toContain(fields.map((x) => '"' + x + '"').join(","));
        }
        results.push({ currency, measurements, csv });
      }
      for (const bad of [null, 999]) {
        response = structuredClone(proof.mixed);
        response.presentations[1].rows[0][2] = bad;
        await ask(proof.question);
        await expect(
          page.getByText(/Report unavailable. The figures/),
        ).toHaveCount(bad === null ? 1 : 2);
        await expect(page.getByTestId("assist-report")).toHaveCount(1);
      }
      await page.screenshot({
        path: join(dir!, "MobilePairs-" + width + "-rejected.png"),
      });
      expect(errors).toEqual([]);
      writeFileSync(
        join(dir!, "MobilePairs-" + width + ".json"),
        JSON.stringify({ width, results, errors }, null, 2),
      );
    },
  );
}
