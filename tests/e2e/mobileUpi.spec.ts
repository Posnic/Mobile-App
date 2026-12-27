import { test, expect } from "@playwright/test";
import { trainingShop } from "../../src/data/training";
const server = "http://192.168.50.4:5555/api";
for (const [countryCode, currency, active, shown, provider, unpaid] of [
  ["IN", "INR", true, true],
  ["IN", "INR", false, true, true],
  ["IN", "INR", false, true, true, true],
  ["US", "INR", false, false, true],
  ["IN", "INR", false, false],
  ["IN", "USD", true, false],
  ["SG", "INR", true, false],
  ["AE", "AED", true, false],
  [undefined, "INR", true, false],
] as const) {
  test(
    "checkout payment rows " +
      (countryCode ?? "legacy") +
      " " +
      currency +
      " active=" +
      active +
      " provider=" +
      !!provider +
      (unpaid ? " unpaid cancellation" : ""),
    async ({ page }) => {
      let confirmed = false;
      let unavailable = false;
      let attempts = 0;
      const cancellations: boolean[] = [];
      let qrExpires = Math.floor(Date.now() / 1000) + 900;
      let refunds = 0;
      let restrictedPending = false;
      let identity = "",
        localReceipt = "",
        wrongSale = true,
        noEligibleLines = false,
        tillOnly = false;
      const gatewayId = "a".repeat(64);
      const shop = {
        ...(provider ? { razorpay: { id: gatewayId, test: true } } : {}),
        ...trainingShop,
        id: "qa",
        name: "QA store",
        branchName: "QA branch",
        currency,
        countryCode,
        mode: "live",
        paymentMethods: ["cash", "card", "upi"],
        permissions: {
          ...trainingShop.permissions,
          manualUpi: true,
          splitUpi: true,
        },
        capabilities: { ...trainingShop.capabilities, saleSync: true },
        upiAccounts: [
          {
            id: "test",
            name: "QA",
            vpa: "qa@example",
            active,
            verification: "manual",
          },
        ],
      };
      await page.route(server + "/**", (route) => {
        const url = route.request().url();
        const receipt = "M-VERIFY-01",
          review = "a".repeat(24),
          journal = "d".repeat(64),
          amount = 500,
          cash = 100,
          digital = 400;
        if (url.includes("/mobile/v1/receipts?"))
          return route.fulfill({
            json: {
              shopId: shop.id,
              branchId: shop.branchId,
              staffId: shop.staffId,
              next: null,
              receipts: url.includes("EX-TEST")
                ? [
                    {
                      id: "exchange-test",
                      receipt: "EX-TEST",
                      exchangeFor: "M-VERIFY-01",
                      exchangeReturn: "RF1",
                      createdAt: new Date().toISOString(),
                      total: 1200,
                      tax: 0,
                      currency: "INR",
                      customer: "",
                      method: "cash",
                      received: 1200,
                      change: 0,
                      lines: [
                        { name: "Tea / Small", quantity: 1, price: 1200 },
                      ],
                    },
                  ]
                : [
                    {
                      id: wrongSale ? "another-device" : identity,
                      receipt: url.includes("M-VERIFY-01")
                        ? receipt
                        : localReceipt,
                      verifiedUpi: "pay_Sandbox1",
                      billNumber: "S-4I87-000019",
                      pendingRefund: restrictedPending
                        ? { review, amount, digital, cash }
                        : undefined,
                      returnJournal:
                        tillOnly || restrictedPending ? undefined : journal,
                      returnIds: restrictedPending
                        ? undefined
                        : url.includes("M-VERIFY-01")
                          ? ["R0"]
                          : [],
                      createdAt: new Date().toISOString(),
                      total: url.includes("M-VERIFY-01") ? amount * 2 : amount,
                      tax: 0,
                      currency: "INR",
                      customer: "",
                      method: "split",
                      cashAmount: url.includes("M-VERIFY-01")
                        ? cash + amount
                        : cash,
                      upiAmount: digital,
                      lines: [
                        {
                          name: url.includes("M-VERIFY-01")
                            ? "Tea"
                            : "Quick sale",
                          quickSale: !url.includes("M-VERIFY-01"),
                          quantity: url.includes("M-VERIFY-01") ? 2 : 1,
                          price: amount,
                          returnKey: noEligibleLines
                            ? undefined
                            : url.includes("M-VERIFY-01")
                              ? "tea"
                              : "quick",
                          returnableQuantity: noEligibleLines ? undefined : 1,
                        },
                      ],
                    },
                  ],
            },
          });
        if (url.endsWith("/returns/preview")) {
          const request = route.request().postDataJSON();
          expect(request.destination).toBe("original");
          const quick = request.selection[0].key === "quick";
          if (quick)
            expect(request.selection).toEqual([
              { key: "quick", quantity: 1, damaged: false },
            ]);
          return route.fulfill({
            json: {
              review,
              journal,
              receipt: quick ? localReceipt : receipt,
              currency: "INR",
              amount,
              digital,
              cash,
              reason: "Wrong size",
              items: [
                {
                  name: quick ? "Quick sale" : "Tea",
                  quantity: 1,
                  damaged: false,
                  quickSale: quick,
                },
              ],
            },
          });
        }
        if (url.endsWith("/returns/confirm")) {
          expect(route.request().postDataJSON()).toEqual({
            review,
            destination: "original",
          });
          return route.fulfill({
            json: {
              review,
              amount,
              digital,
              cash,
              returnId: "R1",
              status: refunds++ ? "processed" : "pending",
              reference:
                refunds === 2
                  ? undefined
                  : refunds === 3
                    ? "pay_Sandbox1"
                    : "rfnd_QA1",
            },
          });
        }
        if (url.endsWith("/mobile/v1/upi")) {
          const { sale } = route.request().postDataJSON();
          if (identity) expect(sale.id).toBe(identity);
          identity = sale.id;
          localReceipt = sale.receipt;
          attempts++;
          cancellations.push(route.request().postDataJSON().cancel);
          if (unavailable)
            return route.fulfill({
              status: 503,
              json: { error: "Unavailable" },
            });
          expect(sale.payment.status).toBe("awaiting-provider");
          if (unpaid && cancellations.at(-1))
            return route.fulfill({ json: { status: "cancelled" } });
          return route.fulfill({
            json: confirmed
              ? {
                  saleId: sale.id,
                  shopId: sale.shopId,
                  branchId: sale.branchId,
                  serverId: "server",
                  payment: {
                    status: "verified",
                    gatewayId,
                    reference: "pay_Sandbox1",
                  },
                }
              : {
                  status: "waiting",
                  image: "https://rzp.io/i/sample",
                  expires: qrExpires,
                },
          });
        }
        return route.fulfill({
          json: url.includes("runtime-info")
            ? {
                edition: "community",
                apiSchema: 1,
                features: { mobilePosV1: true },
              }
            : url.includes("bootstrap")
              ? { shop, items: [] }
              : { token: "test-session-token" },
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
      await page.getByTestId("server-input").fill("192.168.50.4:5555");
      await page.getByTestId("choose-server-next").click();
      await page
        .getByRole("textbox", { name: "Username", exact: true })
        .fill("cashier");
      await page
        .getByRole("textbox", { name: "Password", exact: true })
        .fill("test-password");
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      await page
        .getByRole("button", { name: "Custom amount", exact: true })
        .click({ timeout: 6000 });
      await page.getByRole("button", { name: "5", exact: true }).click();
      await page.getByRole("button", { name: "Add item", exact: true }).click();
      await page.getByTestId("take-payment").click();
      await expect(page.getByRole("button", { name: /^Cash/ })).toBeVisible();
      await expect(page.getByRole("button", { name: /^Card/ })).toBeVisible();
      await expect(page.getByText(/UPI/i)).toHaveCount(shown ? 1 : 0);
      const revokeSplit = async () => {
        const cash = page.getByTestId("split-cash");
        await cash.fill("1");
        await expect(page.getByText("₹4", { exact: true })).toBeVisible();
        shop.permissions.splitUpi = false;
        await page.context().setOffline(true);
        await page.context().setOffline(false);
        await expect(cash).toHaveCount(0);
        await page.screenshot({
          path: test.info().outputPath("split-revoked.png"),
          fullPage: true,
        });
        await expect(page.getByText(/Do not collect again/)).toBeVisible();
        await expect(page.getByTestId("create-upi")).toHaveCount(0);
        await expect(
          page.getByLabel("I checked the merchant account"),
        ).toHaveCount(0);
        await expect(page.getByText("₹1", { exact: true })).toBeVisible();
        shop.permissions.splitUpi = true;
        await page.context().setOffline(true);
        await page.context().setOffline(false);
        await expect(cash).toHaveValue("1");
        await expect(page.getByText("₹4", { exact: true })).toBeVisible();
      };
      if (provider && shown) {
        let imageFails = !!unpaid;
        const imageRequests: string[] = [];
        await page.route("https://rzp.io/**", (route) => {
          imageRequests.push(route.request().url());
          if (imageFails) return route.abort();
          // A local image fixture exercises download and decode without a payment.
          return route.fulfill({
            contentType: "image/svg+xml",
            body: '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128"><rect width="128" height="128" fill="white"/><text x="5" y="60">QA image only</text></svg>',
          });
        });
        await page.getByText(/Automatic verification/).click();
        if (!unpaid) await revokeSplit();
        await page.getByTestId("split-cash").fill("1");
        await page.getByTestId("create-upi").click();
        if (unpaid) {
          await expect.poll(() => imageRequests.length).toBeGreaterThan(0);
          const warning = page.getByText(/Could not load the QR code/);
          try {
            await expect(warning).toBeVisible();
          } finally {
            await page.screenshot({ path: "test-results/upi-image-error.png" });
          }
          await expect(
            page.getByText("Waiting for payment confirmation"),
          ).toHaveCount(0);
          imageFails = false;
          await page.getByRole("button", { name: "Check payment" }).click();
          await expect(warning).toHaveCount(0);
          expect(imageRequests.length).toBeGreaterThan(1);
          expect(new Set(imageRequests).size).toBe(1);
          expect(cancellations.every((cancel) => !cancel)).toBe(true);
        }
        await expect(
          page.getByText("Waiting for payment confirmation"),
        ).toBeVisible();
        const code = page.getByLabel("Razorpay UPI QR");
        await expect(code).toBeVisible();
        unavailable = true;
        await page.getByRole("button", { name: "Check payment" }).click();
        await expect(page.getByText(/Do not collect twice/)).toBeVisible();
        await expect(code).toHaveCount(0);
        const failedAt = attempts;
        await page.waitForTimeout(4600);
        expect(attempts).toBe(failedAt);
        await page.screenshot({ path: "test-results/upi-recovery.png" });
        unavailable = false;
        // The provider keeps one close_by timestamp across status polls.
        // A poll while the code is visible must not extend this deadline.
        qrExpires = Math.floor(Date.now() / 1000) + 3;
        await page.getByRole("button", { name: "Check payment" }).click();
        await expect(code).toBeVisible();
        await expect(code).toHaveCount(0);
        qrExpires = Math.floor(Date.now() / 1000) + 900;
        const reopen = async () => {
          await page.reload();
          await page
            .getByRole("textbox", { name: "Username", exact: true })
            .fill("cashier");
          await page
            .getByRole("textbox", { name: "Password", exact: true })
            .fill("test");
          await page
            .getByRole("button", { name: "Sign in", exact: true })
            .click();
        };
        await reopen();
        await expect(
          page.getByText("Waiting for payment confirmation"),
        ).toBeVisible();
        await expect(code).toBeVisible();
        expect(cancellations.at(-1)).toBe(false);
        unavailable = true;
        await page.getByRole("button", { name: "Cancel unpaid QR" }).click();
        await expect(page.getByText(/Do not collect twice/)).toBeVisible();
        expect(cancellations.at(-1)).toBe(true);
        const cancelAttempt = attempts;
        unavailable = false;
        await reopen();
        await expect.poll(() => attempts).toBeGreaterThan(cancelAttempt);
        expect(cancellations.slice(cancelAttempt).every(Boolean)).toBe(true);
        if (unpaid) {
          await expect(
            page.getByRole("button", { name: /^Cash/ }),
          ).toBeVisible();
          await expect(
            page.getByText("Sign in again to this server"),
          ).toHaveCount(0);
          await expect(code).toHaveCount(0);
          return;
        }
        await expect(
          page.getByText(/Checking payment with Razorpay/),
        ).toBeVisible();
        await expect(code).toHaveCount(0);
        if (process.env.QS_EVIDENCE)
          await page.screenshot({
            path: process.env.QS_EVIDENCE + "/cancel-restart.png",
          });
        // A payment that reached the provider before cancellation still wins.
        confirmed = true;
        await page.getByRole("button", { name: "Check payment" }).click();
        await expect(page.getByText(/pay_Sandbox1/)).toBeVisible();
        await page.getByRole("tab", { name: "Receipts", exact: true }).click();
        await page
          .getByRole("button", { name: localReceipt, exact: true })
          .click();
        await page.getByTestId("receipt-returns").click();
        await expect(page.getByText(/No matching receipt/)).toBeVisible();
        await expect(page.getByTestId("return-open")).toHaveCount(0);
        wrongSale = false;
        tillOnly = true;
        await page.getByTestId("receipt-returns").click();
        await expect(
          page.getByText(/Ask a manager to review it at the till/),
        ).toBeVisible();
        await expect(page.getByTestId("return-open")).toHaveCount(0);
        if (process.env.QS_EVIDENCE)
          await page.screenshot({
            path: process.env.QS_EVIDENCE + "/refund-at-till.png",
          });
        tillOnly = false;
        noEligibleLines = true;
        await page.getByTestId("receipt-returns").click();
        await expect(
          page.getByText(/Ask a manager to review it at the till/),
        ).toBeVisible();
        await expect(page.getByTestId("return-open")).toHaveCount(0);
        if (process.env.QS_EVIDENCE)
          await page.screenshot({
            path: process.env.QS_EVIDENCE + "/no-return-lines.png",
          });
        noEligibleLines = false;
        await page.getByRole("tab", { name: "Receipts", exact: true }).click();
        await page
          .getByRole("button", { name: localReceipt, exact: true })
          .click();
        await page.getByTestId("receipt-returns").click();
        await expect(page.getByTestId("return-open")).toBeVisible();
        const bill = page.getByTestId("bill-reference");
        await expect(bill).toHaveText("S-4I87-000019");
        await expect(bill).toHaveCSS("font-family", /monospace/);
        await expect(bill).toHaveCSS("user-select", "text");
        if (process.env.QS_EVIDENCE)
          await page.screenshot({
            path: process.env.QS_EVIDENCE + "/bill-reference.png",
          });
        await page.screenshot({ path: "test-results/receipt-direct.png" });
        await page.getByTestId("return-open").click();
        await expect(page.getByText(/Quick sale · .*0–1/)).toBeVisible();
        await page.getByTestId("return-qty-0").fill("1");
        await expect(page.getByText("Return to stock")).toHaveCount(0);
        await page.getByTestId("return-reason").fill("Wrong size");
        if (process.env.QS_EVIDENCE)
          await page.screenshot({
            path: process.env.QS_EVIDENCE + "/quick-sale-return.png",
          });
        await page.getByTestId("return-preview").click();
        await expect(page.getByTestId("return-confirm")).toBeVisible();
        await expect(page.getByText(/Return to stock/)).toHaveCount(0);
        if (process.env.QS_EVIDENCE)
          await page.screenshot({
            path: process.env.QS_EVIDENCE + "/quick-sale-review.png",
          });
        await page.getByRole("tab", { name: "Receipts", exact: true }).click();
        await page.getByText("Find an older receipt", { exact: true }).click();
        await page.getByRole("textbox").fill("M-VERIFY-01");
        await page
          .getByRole("button", { name: "Find an older receipt", exact: true })
          .click();
        await expect(
          page.getByText("Returns recorded · 1", { exact: true }),
        ).toBeVisible();
        await page
          .getByRole("button", { name: "M-VERIFY-01", exact: true })
          .click();
        await expect(
          page.getByText("Available to return · 1", { exact: true }),
        ).toBeVisible();
        await page.screenshot({
          path: test.info().outputPath("partial-return-remaining.png"),
        });
        await page
          .getByRole("button", { name: "Back", exact: true })
          .first()
          .click();
        await expect(page.getByRole("textbox")).toHaveValue("M-VERIFY-01", {
          timeout: 3000,
        });
        await page.screenshot({
          path: test.info().outputPath("receipt-search-back.png"),
        });
        await page
          .getByRole("button", { name: "M-VERIFY-01", exact: true })
          .click();
        await expect(page.getByText(/Verified by Razorpay/)).toBeVisible();
        await expect(page.getByText(/not verified by the bank/)).toHaveCount(0);
        await expect(
          page.getByText("Return · R0", { exact: true }),
        ).toBeVisible();
        await page.getByTestId("return-open").click();
        await page.getByTestId("return-qty-0").fill("2");
        await expect(page.getByText("Return to stock")).toBeVisible();
        await page.getByTestId("return-reason").fill("Wrong size");
        await expect(page.getByTestId("return-preview")).toBeDisabled();
        await page.getByTestId("return-qty-0").fill("1");
        await page.getByTestId("return-preview").click();
        await page.getByTestId("return-confirm").click();
        await expect(page.getByText(/UPI refund pending/)).toBeVisible();
        await expect(page.getByText(/Available to return/)).toHaveCount(0);
        await page.screenshot({ path: "test-results/upi-refund-wait.png" });
        for (const attempt of [2, 3]) {
          await page.getByTestId("refund-status").click();
          await expect.poll(() => refunds).toBe(attempt);
          try {
            await expect(
              page.getByText(/Confirmation uncertain/),
            ).toBeVisible();
          } finally {
            await page.screenshot({
              path: "test-results/refund-reference-" + attempt + ".png",
            });
          }
          await expect(
            page.getByText(/Refund processed|undefined|in cash$/),
          ).toHaveCount(0);
          await expect(
            page.getByText(/Do not pay the UPI portion/),
          ).toBeVisible();
        }
        await page.getByTestId("refund-status").click();
        await expect(
          page.getByText(/Refund processed.*rfnd_QA1.*in cash/),
        ).toBeVisible();
        await page.screenshot({ path: "test-results/upi-refund-done.png" });
        await page
          .getByRole("button", { name: "Back", exact: true })
          .last()
          .click();
        await expect(
          page.getByRole("button", {
            name: "Find an older receipt",
            exact: true,
          }),
        ).toBeVisible();
        await expect(
          page.getByRole("button", { name: "M-VERIFY-01", exact: true }),
        ).toHaveCount(0);
        await page.getByRole("textbox").fill("EX-TEST");
        await page
          .getByRole("button", { name: "Find an older receipt", exact: true })
          .click();
        await page
          .getByRole("button", { name: "EX-TEST", exact: true })
          .click();
        await expect(
          page.getByText(/Exchange · M-VERIFY-01 · RF1/),
        ).toBeVisible();
        await page.screenshot({
          path: test.info().outputPath("replacement.png"),
        });
        await expect(
          page.getByText("Cash received", { exact: true }),
        ).toHaveCount(0);
        await expect(page.getByText("Change", { exact: true })).toHaveCount(0);
        await expect(
          page.getByText("Replacement", { exact: true }),
        ).toBeVisible();
        // The till may still report a pending review when the original
        // gateway or the staff member's return permission is no longer active.
        restrictedPending = true;
        await page
          .getByRole("button", { name: "Back", exact: true })
          .last()
          .click();
        await page.getByRole("textbox").fill("M-VERIFY-01");
        await page
          .getByRole("button", { name: "Find an older receipt", exact: true })
          .click();
        await page
          .getByRole("button", { name: "M-VERIFY-01", exact: true })
          .click();
        await expect(page.getByText(/pay_Sandbox1/)).toBeVisible();
        await page.screenshot({ path: "test-results/restricted-pending.png" });
        await expect(page.getByText(/Confirmation uncertain/)).toBeInViewport({
          ratio: 1,
        });
        await expect(
          page.getByText(/Do not pay the UPI portion/),
        ).toBeInViewport({ ratio: 1 });
        await expect(page.getByTestId("return-open")).toHaveCount(0);
        await expect(page.getByTestId("refund-status")).toHaveCount(0);
        await expect(page.getByText(/Available to return/)).toHaveCount(0);
        expect(refunds).toBe(4);
      }
      await page.screenshot({
        path:
          "test-results/payment-" +
          (countryCode ?? "legacy") +
          "-" +
          currency +
          "-" +
          active +
          ".png",
      });
      if ((shown && !provider) || countryCode === "SG") {
        const card = countryCode === "SG";
        await page
          .getByRole("button", { name: card ? /^Card/ : /UPI/ })
          .click();
        const ref = page.getByRole("textbox", { name: /Payment reference/ });
        const check = page.getByLabel("I checked the merchant account");
        const submit = page.getByRole("button", {
          name: "Record staff-confirmed payment",
        });
        await ref.fill("000012");
        await check.click();
        await expect(submit).toBeEnabled();
        if (!card) {
          // A catalogue refresh can replace the receiving address without a tap.
          shop.upiAccounts[0]!.vpa = "replacement@example";
          await page.context().setOffline(true);
          await page.context().setOffline(false);
          await expect(page.getByText("replacement@example")).toBeVisible();
          await page.screenshot({
            path: test.info().outputPath("recipient-refresh.png"),
            fullPage: true,
          });
          await expect(submit).toBeDisabled();
          await expect(ref).toHaveValue("");
          await ref.fill("000012");
          await check.click();
          await expect(submit).toBeEnabled();
        }
        await ref.fill("000013");
        await expect(submit).toBeDisabled();
        await ref.fill("0".repeat(101));
        await expect(ref).toHaveValue("0".repeat(101));
        await expect(
          page.getByText("101 / 100", { exact: true }),
        ).toBeVisible();
        await check.click();
        await expect(submit).toBeDisabled();
        await page.screenshot({
          path: test
            .info()
            .outputPath(card ? "card-overflow.png" : "upi-overflow.png"),
          fullPage: true,
        });
        await ref.fill("0".repeat(100));
        await expect(submit).toBeDisabled();
        await check.click();
        await expect(submit).toBeEnabled();
        if (!card) {
          await revokeSplit();
          await page.getByRole("textbox", { name: /Cash received/i }).fill("1");
          await expect(ref).toHaveValue("");
          await expect(submit).toBeDisabled();
          await ref.fill("1".repeat(101));
          await expect(
            page.getByText("101 / 100", { exact: true }),
          ).toBeVisible();
          await expect(submit).toBeDisabled();
        }
      }
    },
  );
}
