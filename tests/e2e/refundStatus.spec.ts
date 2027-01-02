import { test, expect } from "@playwright/test";
import { trainingShop } from "../../src/data/training";
const server = "http://192.168.50.4:5555/api";

const flows = [
  "status",
  "weighed",
  "first confirmation",
  "lost confirmation",
  "damaged",
  "no stock rights",
  "quick sale",
  "wrong line",
  "missing line",
  "returned sibling",
  "keyed sibling",
  "changed condition",
  "invalid capability",
  "over balance",
  "exact balance",
  "reused reference",
  "edited quantity",
  "edited reason",
  "wrong item",
  "wrong type",
] as const;
for (const flow of flows)
  test("cash refund handover · " + flow, async ({ page }) =>
    checkRefund(page, flow),
  );

async function checkRefund(
  page: import("@playwright/test").Page,
  flow: (typeof flows)[number],
) {
  const custom =
    flow === "quick sale" || flow === "wrong line" || flow === "missing line";
  const weighed = flow === "weighed";
  const sibling = flow === "returned sibling" || flow === "keyed sibling";
  const partial =
    sibling ||
    flow === "over balance" ||
    flow === "exact balance" ||
    flow === "reused reference";
  const edited = flow === "edited quantity" || flow === "edited reason";
  const damage = flow === "damaged" || flow === "changed condition";
  const reason = damage ? "Broken" : "Unopened";
  const shop = {
    ...trainingShop,
    permissions: {
      ...trainingShop.permissions,
      inventoryWrite: flow !== "no stock rights",
    },
    id: "qa",
    mode: "live",
    capabilities: { ...trainingShop.capabilities, saleSync: true },
  };
  const journal = "a".repeat(64),
    returnId = "RFS" + "b".repeat(24),
    amount = weighed ? 131 : 1050;
  const proof = { returnId, amount };
  const prior = { returnId: "RFS" + "c".repeat(24), amount: 1050 };
  const receipt = {
    id: "qa-sale",
    receipt: "QA-052",
    createdAt: new Date().toISOString(),
    method: "cash",
    currency: "INR",
    total: weighed ? 315 : 2100,
    tax: weighed ? 15 : 100,
    customer: "",
    lines: [{ name: "Tea", quantity: 2, price: 1050 }],
    pendingRefund: { review: "private" },
    returnJournal: journal,
    returnIds: [returnId],
  };
  let release!: () => void;
  const delayed = new Promise<void>((resolve) => {
    release = resolve;
  });
  let previews = 0;
  let attempts = 0,
    confirmed = 0;
  await page.route(server + "/**", async (route) => {
    const url = route.request().url();
    const review = "d".repeat(24);
    if (url.endsWith("/returns/preview")) {
      const revised = ++previews === 2 && edited;
      const quantity = weighed
        ? 0.125
        : revised && flow === "edited quantity"
          ? 2
          : 1;
      const note = revised && flow === "edited reason" ? "Changed" : reason;
      if (edited) await delayed;
      expect(route.request().postDataJSON()).toEqual({
        journal,
        count: partial ? 1 : 0,
        selection: [{ key: "tea", quantity, damaged: damage }],
        reason: note,
      });
      return route.fulfill({
        json: {
          review,
          journal,
          receipt: "QA-FRESH",
          currency: "INR",
          amount: quantity === 2 ? 2100 : amount,
          reason: note,
          managerRequired: false,
          items: [
            {
              name: flow === "wrong item" ? "Coffee" : "Tea",
              quantity,
              damaged: damage && flow !== "changed condition",
              quickSale: custom || flow === "wrong type",
              returnKey:
                flow === "wrong line"
                  ? "second"
                  : flow === "quick sale" || flow === "keyed sibling"
                    ? "tea"
                    : undefined,
            },
          ],
        },
      });
    }
    if (url.endsWith("/returns/confirm")) {
      confirmed++;
      if (confirmed === 1) await delayed;
      expect(route.request().postDataJSON()).toEqual({ review });
      if (flow === "lost confirmation" && confirmed === 1)
        return route.fulfill({ json: {} });
      if (flow === "reused reference" && confirmed === 1)
        return route.fulfill({ json: { review, ...prior } });
      return route.fulfill({ json: { review, returnId, amount } });
    }
    if (url.endsWith("/returns/status")) {
      expect(route.request().postDataJSON()).toEqual({ journal, ...proof });
      attempts++;
      return route.fulfill({
        json: { journal, ...proof, amount: attempts === 1 ? 1049 : 1050 },
      });
    }
    if (url.includes("/receipts?"))
      return route.fulfill({
        json: {
          shopId: shop.id,
          branchId: shop.branchId,
          staffId: shop.staffId,
          next: null,
          receipts:
            flow !== "status"
              ? [
                  {
                    ...receipt,
                    receipt: "QA-FRESH",
                    total: sibling ? 3150 : custom ? 2445 : receipt.total,
                    pendingRefund: undefined,
                    returnIds: partial ? [prior.returnId] : [],
                    recordedCash: partial
                      ? [
                          {
                            ...prior,
                            amount: flow === "over balance" ? 1051 : 1050,
                          },
                        ]
                      : [],
                    canMarkDamaged:
                      flow === "invalid capability"
                        ? "true"
                        : flow === "first confirmation" ||
                            partial ||
                            edited ||
                            flow === "wrong item" ||
                            flow === "wrong type"
                          ? undefined
                          : true,
                    lines: [
                      {
                        ...receipt.lines[0],
                        quickSale: custom,
                        returnKey: "tea",
                        returnableQuantity: weighed ? 0.3 : 2,
                        ...(weighed
                          ? { quantityScale: 1000, unit: "kg", quantity: 0.3 }
                          : {}),
                      },
                      ...(sibling
                        ? [
                            {
                              name: "Tea",
                              quantity: 1,
                              price: 1050,
                              returnKey: "earlier",
                              returnableQuantity: 0,
                            },
                          ]
                        : []),
                      ...(custom
                        ? [
                            {
                              name: "Tea",
                              quantity: 1,
                              price: 345,
                              quickSale: true,
                              returnKey: "second",
                              returnableQuantity: 1,
                            },
                          ]
                        : []),
                    ],
                  },
                ]
              : [
                  { ...receipt, cashStatus: proof },
                  {
                    ...receipt,
                    id: "over",
                    receipt: "QA-OVER",
                    returnIds: [prior.returnId, returnId],
                    recordedCash: [{ ...prior, amount: 1051 }],
                    cashStatus: proof,
                  },
                  {
                    ...receipt,
                    id: "partial",
                    receipt: "QA-PARTIAL",
                    returnIds: [prior.returnId, returnId],
                    recordedCash: [prior],
                    cashStatus: proof,
                  },
                  {
                    ...receipt,
                    id: "settled",
                    receipt: "QA-SETTLED",
                    pendingRefund: undefined,
                    returnJournal: undefined,
                    returnIds: [prior.returnId, returnId],
                    recordedCash: [prior, proof],
                  },
                  {
                    ...receipt,
                    id: "incomplete",
                    receipt: "QA-INCOMPLETE",
                    returnIds: [prior.returnId, returnId],
                    cashStatus: proof,
                  },
                  { ...receipt, id: "old", receipt: "QA-OLD" },
                  {
                    ...receipt,
                    id: "missing",
                    receipt: "QA-MISSING",
                    pendingRefund: undefined,
                  },
                  {
                    ...receipt,
                    id: "duplicate",
                    receipt: "QA-DUPLICATE",
                    pendingRefund: undefined,
                    returnIds: [returnId, returnId],
                  },
                  {
                    ...receipt,
                    id: "invalid",
                    receipt: "QA-INVALID",
                    pendingRefund: undefined,
                    returnIds: ["broken"],
                  },
                  {
                    ...receipt,
                    id: "malformed",
                    receipt: "QA-MALFORMED",
                    pendingRefund: undefined,
                    returnIds: [],
                    cashStatus: { returnId, amount: "1050" },
                    lines: [
                      {
                        ...receipt.lines[0],
                        returnKey: "tea",
                        returnableQuantity: 2,
                      },
                    ],
                  },
                ],
        },
      });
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

  await page.getByRole("tab", { name: "Receipts", exact: true }).click();
  await page.getByText("Find an older receipt", { exact: true }).click();
  await page
    .getByRole("button", { name: "Find an older receipt", exact: true })
    .click();
  const reminder = page.getByText(
    "Check whether cash was already handed over before paying.",
    { exact: true },
  );
  if (flow !== "status") {
    await page.getByRole("button", { name: "QA-FRESH" }).click();
    await page.getByTestId("return-open").click();
    if (flow === "quick sale") {
      for (const width of [320, 390, 430]) {
        await page.setViewportSize({ width, height: 844 });
        await page.getByTestId("return-qty-1").scrollIntoViewIfNeeded();
        if (process.env.QS_EVIDENCE)
          await page.screenshot({
            path: process.env.QS_EVIDENCE + "/amounts-" + width + ".png",
          });
        await expect(page.getByTestId("return-qty-0")).toHaveAttribute(
          "aria-label",
          "Tea · ₹10.50 (0–2)",
        );
        await expect(page.getByTestId("return-qty-1")).toHaveAttribute(
          "aria-label",
          "Tea · ₹3.45 (0–1)",
        );
      }
    }
    if (weighed) {
      const field = page.getByTestId("return-qty-0");
      await expect(field).toHaveAttribute("aria-label", /0\.3 kg/);
      await page.getByTestId("return-reason").fill(reason);
      for (const invalid of ["0.1251", "0.301", "1e-2"]) {
        await field.fill(invalid);
        await expect(page.getByTestId("return-preview")).toBeDisabled();
      }
      await field.fill("٠٫١٢٥");
      if (process.env.QS_EVIDENCE)
        await page.screenshot({
          path: process.env.QS_EVIDENCE + "/weighed.png",
        });
    } else await page.getByTestId("return-qty-0").fill("1");
    const condition = page.getByTestId("return-condition-0");
    if (damage || weighed || flow === "lost confirmation") {
      await expect(condition).toContainText("Damaged");
      await condition.click();
      await expect(condition).toContainText("Return to stock");
      if (!damage) await condition.click();
    } else await expect(condition).toHaveCount(0);
    await page.getByTestId("return-reason").fill(reason);
    if (edited) {
      const sent = page.waitForRequest((r) =>
        r.url().endsWith("/returns/preview"),
      );
      const field = page.getByTestId(
        flow === "edited quantity" ? "return-qty-0" : "return-reason",
      );
      const newValue = flow === "edited quantity" ? "2" : "Changed";
      try {
        await page.getByTestId("return-preview").click();
        await sent;
        await field.fill(newValue);
      } finally {
        release();
      }
      await expect(page.getByTestId("return-preview")).toBeEnabled();
      await expect(field).toHaveValue(newValue);
      await expect(page.getByTestId("return-confirm")).toHaveCount(0);
      await page.getByTestId("return-preview").click();
      await expect(page.getByTestId("return-confirm")).toContainText(
        flow === "edited quantity" ? "₹21" : "₹10.50",
      );
      if (flow === "edited reason")
        await expect(page.getByText("QA-FRESH · Changed")).toBeVisible();
      expect(previews).toBe(2);
      expect(confirmed).toBe(0);
      return;
    }
    await page.getByTestId("return-preview").click();
    const confirm = page.getByTestId("return-confirm");
    if (
      flow === "changed condition" ||
      flow === "over balance" ||
      flow === "wrong line" ||
      flow === "missing line" ||
      flow === "returned sibling" ||
      flow === "wrong item" ||
      flow === "wrong type"
    ) {
      await expect(page.getByTestId("return-preview")).toBeEnabled();
      await expect(page.getByText(/No refund was submitted/)).toBeVisible();
      if (flow === "returned sibling" && process.env.QS_EVIDENCE)
        await page.screenshot({
          path: process.env.QS_EVIDENCE + "/ambiguous.png",
        });
      await expect(confirm).toHaveCount(0);
      expect(confirmed).toBe(0);
      return;
    }
    if (custom)
      await expect(
        page.getByText("Tea · ₹10.50 × 1", { exact: true }),
      ).toBeVisible();
    if (weighed) await expect(page.getByText(/Tea × 0\.125 kg/)).toBeVisible();
    if (damage) {
      await expect(page.getByText(/Tea.*Damaged/)).toBeVisible();
      await expect(page.getByText(/Return to stock/)).toHaveCount(0);
      if (process.env.QS_EVIDENCE)
        await page.screenshot({
          path: process.env.QS_EVIDENCE + "/damage.png",
        });
    }
    try {
      await confirm.click();
      await expect.poll(() => confirmed).toBe(1);
      await expect(confirm).toBeDisabled();
      expect(await confirm.textContent()).not.toContain("Retry");
      await expect(page.getByText(/Confirmation uncertain/)).toHaveCount(0);
    } finally {
      release();
    }
    if (flow === "lost confirmation" || flow === "reused reference") {
      await expect(confirm).toContainText("Retry this same refund");
      await expect(page.getByText(/Confirmation uncertain/)).toBeVisible();
      if (flow === "reused reference" && process.env.QS_EVIDENCE)
        await page.screenshot({
          path: process.env.QS_EVIDENCE + "/reused.png",
        });
      await confirm.click();
      await expect(reminder).toBeVisible();
    }
    // A previous return has the same label. Wait for this specific posting.
    await expect(
      page.getByText(
        "Cash refund recorded · " +
          (weighed ? "₹1.31" : "₹10.50") +
          " · " +
          returnId,
        {
          exact: true,
        },
      ),
    ).toBeVisible();
    if (partial)
      await expect(page.getByTestId("recorded-return-history")).toContainText(
        prior.returnId,
      );
    await expect(confirm).toHaveCount(0);
    await expect(reminder).toHaveCount(
      flow === "lost confirmation" || partial ? 1 : 0,
    );
    expect(confirmed).toBe(
      flow === "lost confirmation" || flow === "reused reference" ? 2 : 1,
    );
    expect(attempts).toBe(0);
    return;
  }
  for (const name of [
    "QA-DUPLICATE",
    "QA-INVALID",
    "QA-MISSING",
    "QA-MALFORMED",
  ]) {
    await page.getByRole("button", { name, exact: true }).click();
    if (process.env.QS_EVIDENCE)
      await page.screenshot({
        path: process.env.QS_EVIDENCE + "/" + name + ".png",
      });
    await expect(page.getByText(/Confirmation uncertain/)).toBeVisible();
    await expect(page.getByTestId("check-cash-refund")).toHaveCount(0);
    await expect(page.getByTestId("return-open")).toHaveCount(0);
    await expect(page.getByTestId("recorded-return-history")).toHaveCount(0);
    await page
      .getByRole("button", { name: "Find an older receipt", exact: true })
      .click();
  }
  await page.getByRole("button", { name: "QA-OLD" }).click();
  const check = page.getByTestId("check-cash-refund");
  await expect(page.getByText(/Confirmation uncertain/)).toBeVisible();
  await expect(check).toHaveCount(0);
  await page
    .getByRole("button", { name: "Find an older receipt", exact: true })
    .click();
  await page.getByRole("button", { name: "QA-OVER" }).click();
  await expect(page.getByText(/Confirmation uncertain/)).toBeVisible();
  await expect(check).toHaveCount(0);
  await page
    .getByRole("button", { name: "Find an older receipt", exact: true })
    .click();
  await page.getByRole("button", { name: "QA-052" }).click();
  await check.click();
  await expect(check).toBeEnabled();
  await expect(page.getByText(/Confirmation uncertain/)).toBeVisible();
  await expect(page.getByTestId("recorded-return-history")).toHaveCount(0);
  await check.click();
  const history = page.getByTestId("recorded-return-history");
  await expect(history).toContainText(returnId);
  await expect(history).toContainText("₹10.50");
  await expect(check).toHaveCount(0);
  expect(attempts).toBe(2);
  if (process.env.QS_EVIDENCE)
    await page.screenshot({
      path: process.env.QS_EVIDENCE + "/recovered.png",
    });
  await expect(reminder).toBeVisible();
  await page
    .getByRole("button", { name: "Find an older receipt", exact: true })
    .click();
  await page.getByRole("button", { name: "QA-PARTIAL" }).click();
  await expect(history).toContainText(prior.returnId);
  await expect(history).not.toContainText(returnId);
  await expect(reminder).toHaveCount(0);
  await expect(page.getByText(/Confirmation uncertain/)).toBeVisible();
  if (process.env.QS_EVIDENCE)
    await page.screenshot({ path: process.env.QS_EVIDENCE + "/pending.png" });
  await check.click();
  await expect(history).toContainText(returnId);
  await expect(history).toContainText(prior.returnId);
  await expect(
    history.getByText("Cash refund recorded", { exact: true }),
  ).toHaveCount(2);
  await expect(check).toHaveCount(0);
  await expect(reminder).toHaveCount(1);
  // Search again after recovery. A saved refund is not evidence of physical handover.
  await page
    .getByRole("button", { name: "Find an older receipt", exact: true })
    .click();
  await page.getByRole("button", { name: "QA-SETTLED" }).click();
  await expect(history).toContainText(prior.returnId);
  await expect(history).toContainText(returnId);
  await expect(reminder).toHaveCount(1);
  await expect(check).toHaveCount(0);
  await expect(page.getByTestId("return-open")).toHaveCount(0);
  expect(attempts).toBe(3);
  await page
    .getByRole("button", { name: "Find an older receipt", exact: true })
    .click();
  await page.getByRole("button", { name: "QA-INCOMPLETE" }).click();
  await check.click();
  await expect(history).toContainText(returnId);
  if (process.env.QS_EVIDENCE)
    await page.screenshot({
      path: process.env.QS_EVIDENCE + "/incomplete.png",
    });
  await expect(page.getByText(/Confirmation uncertain/)).toBeVisible();
  await expect(history).not.toContainText(prior.returnId);
  await expect(check).toHaveCount(0);
  await expect(page.getByTestId("return-open")).toHaveCount(0);
  expect(attempts).toBe(4);
  expect(confirmed).toBe(0);
}
