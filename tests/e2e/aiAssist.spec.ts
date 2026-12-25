import { test, expect, chromium } from "@playwright/test";
import { trainingShop } from "../../src/data/training";

// Only fixture generation needs Chromium. The selected browser reads the PDF.
async function samplePdf(html: string) {
  const browser = await chromium.launch();
  try {
    const source = await browser.newPage();
    await source.setContent(html);
    return await source.pdf();
  } finally {
    await browser.close();
  }
}

for (const edition of [
  "Community",
  "Expired",
  "Cloud",
  "Restaurant",
  "Restaurant write",
]) {
  const expired = edition === "Expired";
  const cloud = edition !== "Community" && !expired,
    restaurant = edition.startsWith("Restaurant");
  const kitchenWrite = edition === "Restaurant write";
  test(
    "signed-in handset AI Assist · " +
      (restaurant
        ? kitchenWrite
          ? "Restaurant ticket submission"
          : "Restaurant document review"
        : cloud
          ? "Cloud review and confirmation"
          : expired
            ? "Expired subscription renewal"
            : "Community upgrade"),
    async ({ page }) => {
      const sale = "1234567890abcdef12345678";
      const template =
        "name,itemid,barcode_id,category_name,supplier_name,discount_amount,discount_percentage,hsncode,hsndescription,tax_name,tax,tax_type,mrp_price,company_price,selling_price,available_quantity,unit,sort_order";
      const itemCells = template.split(",").map(
        (k) =>
          ({
            name: "Cola",
            itemid: "0007",
            selling_price: "70",
            available_quantity: "3",
          })[k] ?? "",
      );
      let imported = 0,
        photoReviews = 0,
        photoWrites = 0;
      const photoReview = "34567890abcdef1234567890";
      const orderReview = "44567890abcdef1234567890";
      const savedDrafts: string[] = [];
      let orderPreviews = 0,
        orderWrites = 0;
      const tax = "fedcba012345678901234567";
      const item = "234567890abcdef123456789";
      let removed = 0,
        tickets = 0;
      let settingWrites = 0,
        previews = 0,
        priceWrites = 0;
      let itemViews = 0;
      let confirms = 0,
        votes = 0;
      const questionsSent: string[] = [];
      let dictations = 0;
      let assistEnabled = true;
      await page.route("https://assist.example/api/**", async (route) => {
        const req = route.request(),
          path = new URL(req.url()).pathname;
        let data: unknown;
        if (path.endsWith("/ask")) {
          questionsSent.push(req.postDataJSON().question);
          expect(req.postDataJSON().client).toMatchObject({
            surface: "mobile",
            platform: "web",
          });
          expect(req.postDataJSON().client.platformVersion).toBeUndefined();
        }
        if (path.endsWith("/runtime-info"))
          data = {
            edition: cloud ? "cloud" : "community",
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
                aiAssist: assistEnabled,
              },
            },
            items: [],
          };
        else if (path.includes("/ask-posnic/")) {
          expect(req.headers().authorization).toBe("Bearer handset-test");
          if (path.endsWith("/access"))
            data = {
              data: {
                cloud,
                state: cloud ? "active" : expired ? "expired" : "community",
                voice: edition === "Cloud",
                restaurant,
                mode: cloud && (!restaurant || kitchenWrite) ? "ask" : "read",
              },
            };
          else if (path.endsWith("/dictate")) {
            expect(edition).toBe("Cloud");
            const bytes = Buffer.from(req.postDataJSON().pcm, "base64");
            expect(bytes.length).toBeGreaterThan(1000);
            expect(bytes.length).toBeLessThanOrEqual(640000);
            data = {
              data: { text: dictations++ === 0 ? "ஒரு Diet Coke" : "" },
            };
          } else if (path.endsWith("/restaurant/review-lines")) {
            expect(restaurant).toBe(true);
            expect(req.postDataJSON()).toEqual({ lines_text: "2 x 0007" });
            data = { data: { lines: [{ item_name: "Cola", qty: 2 }] } };
          } else if (path.endsWith("/restaurant/tables")) {
            expect(kitchenWrite).toBe(true);
            data = { data: { tables: [{ id: item, name: "B3" }] } };
          } else if (path.endsWith("/restaurant/tickets/preview")) {
            expect(req.postDataJSON()).toEqual({
              destination: item,
              lines_text: "2 x 0007",
            });
            data = {
              data: {
                review: orderReview,
                destination: item,
                table: "B3",
                lines: [{ item_name: "Cola", qty: 2 }],
              },
            };
          } else if (
            path.endsWith("/restaurant/tickets/" + orderReview + "/confirm")
          ) {
            expect(req.postDataJSON()).toEqual({});
            data = { data: { sale_id: sale, sales_id: "K-19" } };
          } else if (
            path.endsWith("/ask") &&
            req.postDataJSON().question === "Send 2 Cola to table B3"
          ) {
            data = {
              data: {
                answer: "Send 2 × Cola to B3?",
                kitchen_review: orderReview,
                conversation_id: sale,
              },
            };
          } else if (path.endsWith("/history/manage")) {
            const params = new URL(req.url()).searchParams;
            const cursor = params.get("before");
            if (params.has("q")) expect(params.get("q")).toBe("Coke + tax");
            data = {
              data: cursor
                ? {
                    chats: [{ id: sale, title: "Earlier conversation" }],
                    next: null,
                  }
                : {
                    chats: [
                      {
                        id: "abcdef123456789012345678",
                        title: params.has("q")
                          ? "Matched conversation"
                          : "Today's conversation",
                      },
                    ],
                    next: "abcdef123456789012345678",
                  },
            };
          } else if (
            req.method() === "DELETE" &&
            path.endsWith("/history/abcdef123456789012345678")
          ) {
            removed++;
            data = { type: "success", data: null };
          } else if (path.endsWith("/history/" + sale)) {
            data = {
              data: {
                _id: sale,
                messages: [
                  { role: "user", payload: { question: "What did I ask?" } },
                  {
                    role: "assistant",
                    payload: {
                      answer: "Open Sales History.",
                      ...(cloud
                        ? {
                            kot_lookup: { kind: "table", table: "5" },
                            itemId: item,
                          }
                        : { cloud_offer: expired ? "renew" : "signup" }),
                      exchange_id: "12345678-1234-4234-9234-123456789abd",
                      feedback_state: cloud ? "helpful" : "unrated",
                      cash_review: sale,
                    },
                  },
                  ...(cloud
                    ? [
                        {
                          role: "assistant",
                          payload: { answer: "Pilot tax saved.", taxId: tax },
                        },
                      ]
                    : []),
                  ...(cloud
                    ? [
                        {
                          role: "user",
                          payload: { question: "Sell one Tea for cash" },
                        },
                        {
                          role: "assistant",
                          payload: {
                            answer:
                              "Record cash from Walk-in?\nSale recorded · S-102",
                          },
                        },
                      ]
                    : []),
                ],
              },
            };
          } else if (
            path.endsWith("/ask") &&
            req.postDataJSON().question === "Show table 5"
          ) {
            expect(req.postDataJSON().conversation_id).toBe(sale);
            data = {
              data: {
                answer: "There are no open KOTs for table 5.",
                conversation_id: sale,
                kot_lookup: { kind: "table", table: "5" },
              },
            };
          } else if (
            path.endsWith("/ask") &&
            req.postDataJSON().question === "Continue please"
          ) {
            expect(req.postDataJSON().conversation_id).toBe(sale);
            data = {
              data: { answer: "Here is the next step.", conversation_id: sale },
            };
          } else if (
            path.endsWith("/ask") &&
            req.postDataJSON().question === "Add Diet Coke Rs70"
          ) {
            data = {
              data: {
                answer: "Create Diet Coke for ₹70?",
                proposal: item,
                conversation_id: sale,
              },
            };
          } else if (
            path.endsWith("/ask") &&
            req.postDataJSON().question === "Add tax Pilot at 7.5%"
          ) {
            data = {
              data: {
                answer: "Save Pilot tax at 7.5%?",
                proposal: tax,
                conversation_id: sale,
              },
            };
          } else if (path.endsWith("/reviews/" + tax + "/confirm")) {
            data = { data: { answer: "Pilot tax saved.", taxId: tax } };
          } else if (path.endsWith("/tax-rates/" + tax)) {
            expect(req.method()).toBe("GET");
            data = {
              data: {
                _id: tax,
                name: "Pilot",
                rate: 7.5,
                branch_name: "Test outlet",
              },
            };
          } else if (path.endsWith("/reviews/" + item + "/confirm")) {
            data = { data: { answer: "Diet Coke created.", itemId: item } };
          } else if (path.endsWith("/catalog/" + item)) {
            expect(req.method()).toBe("GET");
            itemViews++;
            data = {
              data: {
                _id: item,
                name: "Diet Coke",
                itemid: "COKE-300",
                selling_price: itemViews === 1 ? null : "70.00",
                available_quantity: itemViews === 1 ? "" : 0,
                tax: itemViews === 1 ? "" : 0,
              },
            };
          } else if (
            path.endsWith("/ask") &&
            req.postDataJSON().question === "Change response language to Tamil"
          ) {
            data = {
              data: {
                answer:
                  "Change the AI Assist response language for this account to Tamil?",
                setting_review: {
                  route: "response-language",
                  payload: { language: "ta" },
                },
              },
            };
          } else if (path.endsWith("/response-language")) {
            expect(req.method()).toBe("PATCH");
            expect(req.postDataJSON()).toEqual({ language: "ta" });
            settingWrites++;
            data = { data: { language: "ta" } };
          } else if (
            path.endsWith("/ask") &&
            req.postDataJSON().question === "print"
          ) {
            expect(req.postDataJSON().receipt_context).toBe(sale);
            data = {
              data: {
                answer: "Receipt S-101 is ready to print.",
                receipt_print: {
                  id: sale,
                  requestId: item,
                  number: "S-101",
                  auto: false,
                },
              },
            };
          } else if (path.endsWith("/receipts/" + sale + "/print/" + item)) {
            expect(req.method()).toBe("GET");
            data = { data: { id: sale, status: "done" } };
          } else if (path.endsWith("/receipts/" + sale + "/print")) {
            expect(req.postDataJSON()).toEqual({
              destination: "till",
              requestId: item,
              confirmed: true,
            });
            data = {
              data: { id: sale, confirmationRequired: false, status: "queued" },
            };
          } else if (path.endsWith("/ask")) {
            expect(req.postDataJSON().question).toBe(
              "Sell one Coke 300 ml for cash",
            );
            data = {
              data: {
                answer: cloud
                  ? "Record cash payment of ₹70?"
                  : "Recording sales requires Cloud.",
                exchange_id: "12345678-1234-4234-9234-123456789abc",
                conversation_id: sale,
                ...(cloud
                  ? { cash_review: sale }
                  : { cloud_offer: expired ? "renew" : "signup" }),
              },
            };
          } else if (path.endsWith("/actions/draft")) {
            const { type, payload } = req.postDataJSON();
            expect(["sale_draft", "purchase_order"]).toContain(type);
            expect(payload).toEqual({
              source: "document",
              lines_text:
                type === "purchase_order" ? "2 x 0007 @ 45" : "2 x 0007",
            });
            const expires = Date.now() + 600000;
            const payloadBody =
              type === "sale_draft"
                ? {
                    customer_name: "Walk-in",
                    lines: [
                      {
                        item_id: sale,
                        qty: 2,
                        item_name: "Cola",
                        unit_price: 70,
                        tax_type: "inclusive",
                        tax_value: 0,
                      },
                    ],
                    total: 140,
                    tax_total: 0,
                  }
                : {
                    orders: [
                      {
                        supplier_name: "City Drinks",
                        items: [
                          { item_name: "Cola", qty_ordered: 2, unit_cost: 45 },
                        ],
                        order_total_cents: 9000,
                        line_totals_cents: [9000],
                      },
                    ],
                  };
            const body = {
              type,
              draft_id: sale,
              payload: payloadBody,
              expires,
              branch_id: trainingShop.branchId,
              user_id: trainingShop.staffId,
            };
            data = {
              data: {
                id: sale,
                type,
                payload: payloadBody,
                expires_at: new Date(expires).toISOString(),
                token:
                  Buffer.from(JSON.stringify(body)).toString("base64url") +
                  "." +
                  "a".repeat(43),
              },
            };
          } else if (path.endsWith("/actions/confirm")) {
            const quote =
              JSON.parse(
                Buffer.from(
                  req.postDataJSON().token.split(".")[0],
                  "base64url",
                ).toString(),
              ).type === "sale_draft";
            savedDrafts.push(quote ? "sale_draft" : "purchase_order");
            data = {
              data: {
                id: sale,
                type: quote ? "sale_draft" : "purchase_order",
                status: "completed",
                output: quote
                  ? { quotation: { id: sale, quote_id: "Q-104" } }
                  : { purchase_orders: [{ id: sale, po_id: "PO-115" }] },
              },
            };
          } else if (path.endsWith("/cash-sales/preview")) {
            expect(req.postDataJSON()).toEqual({
              lines_text: (orderPreviews === 0 ? "2" : "3") + " x 0007",
            });
            orderPreviews++;
            data = {
              data: {
                answer: "Check the retail cash total " + orderPreviews,
                cash_review: orderReview,
              },
            };
          } else if (path.endsWith("/cash-sales/" + orderReview + "/confirm")) {
            orderWrites++;
            expect(req.postDataJSON()).toEqual({ revision: 0 });
            data = { data: { sale_number: "TEXT-101", sales_id: sale } };
          } else if (path.endsWith("/cash-sales/" + sale + "/confirm")) {
            confirms++;
            data = { data: { sale_number: "S-101", sales_id: sale } };
          } else if (
            path.endsWith("/files/preview") &&
            req.postDataJSON().extension === "png"
          ) {
            const body = req.postDataJSON();
            expect(body.target).toBe("0007");
            expect(Object.keys(body).sort()).toEqual([
              "data",
              "extension",
              "target",
            ]);
            expect(
              Buffer.from(body.data, "base64").subarray(0, 8).toString("hex"),
            ).toBe("89504e470d0a1a0a");
            photoReviews++;
            data = {
              data: {
                kind: "photo",
                review: photoReview,
                answer: "Add a gallery photo to Cola (SKU 0007)?",
              },
            };
          } else if (path.endsWith("/files/" + photoReview + "/confirm")) {
            photoWrites++;
            data = { data: { answer: "Photo added to Cola." } };
          } else if (path.endsWith("/files/preview")) {
            previews++;
            expect(cloud).toBe(true);
            const body = req.postDataJSON();
            expect(Object.keys(body).sort()).toEqual(["data", "extension"]);
            const csv = Buffer.from(body.data, "base64").toString();
            if (csv.startsWith("name,")) {
              expect(csv).toBe(
                template +
                  "\r\n" +
                  itemCells.map((cell) => '"' + cell + '"').join(","),
              );
              data = {
                data: {
                  kind: "import",
                  review: sale,
                  answer: "Validated 1 row. Create 1 item.",
                  changes: [
                    {
                      row: 2,
                      sku: "0007",
                      name: "Cola",
                      action: "create",
                      priceBefore: null,
                      priceAfter: 70,
                      stockBefore: null,
                      stockAfter: 3,
                    },
                  ],
                },
              };
            } else {
              expect(Buffer.from(body.data, "base64").toString()).toBe(
                previews === 1
                  ? 'itemid,selling_price\r\n"0007","70.50"'
                  : 'itemid,selling_price\r\n"0007","70"',
              );
              data = {
                data: {
                  kind: "prices",
                  review: item,
                  answer: "Review 1 selling price at this outlet.",
                  priceRows: [
                    {
                      row: 2,
                      name: "Cola",
                      sku: previews === 2 ? "7" : "0007",
                      before: 65,
                      after: previews === 1 ? 70.5 : 70,
                    },
                  ],
                },
              };
            }
          } else if (path.endsWith("/files/" + sale + "/confirm")) {
            imported++;
            data = { data: { answer: "Imported 1 item." } };
          } else if (path.endsWith("/files/" + item + "/confirm")) {
            priceWrites++;
            data = { data: { answer: "Selling prices updated: 1." } };
          } else if (path.endsWith("/support")) {
            const body = req.postDataJSON();
            expect(body.conversation_id).toBe(sale);
            expect(body.exchange_id).toBe(
              tickets === 0
                ? "12345678-1234-4234-9234-123456789abc"
                : "12345678-1234-4234-9234-123456789abd",
            );
            expect(body.transcript).toContain(
              tickets === 0
                ? "Operator: Sell one Coke 300 ml for cash"
                : "AI Assist: Open Sales History.",
            );
            expect(body.transcript).not.toContain("WEST-15");
            if (cloud && tickets === 1)
              expect(body.transcript).toBe(
                [
                  "Operator: What did I ask?",
                  "AI Assist: Open Sales History.",
                  "AI Assist: Pilot tax saved.",
                  "Operator: Sell one Tea for cash",
                  "AI Assist: Record cash from Walk-in?",
                  "Sale recorded · S-102",
                ].join("\n"),
              );
            expect(body.transcript).not.toContain(
              "What is the reference in the file?",
            );
            expect(body.email).toBe("cashier@example.invalid");
            expect(body.detail).toBe("Please check this answer.");
            tickets++;
            data = { data: { reference: "AB1234" } };
          } else if (path.endsWith("/rating")) {
            votes++;
            const saved = path.includes("123456789abd/");
            expect(req.postDataJSON().note).toBe(
              cloud || saved ? "" : "Missing payment steps.",
            );
            data = {
              data: { rating: cloud || saved ? "helpful" : "not_helpful" },
            };
          } else throw Error(path);
        } else return route.fulfill({ status: 404, json: {} });
        await route.fulfill({ json: data });
      });
      if (edition === "Community") await page.clock.install();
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
      const starter = page.getByRole("button", {
        name: "Getting started",
        exact: true,
      });
      await starter.click();
      await expect(
        page.getByText(/Ask how to record a sale or import items/),
      ).toBeVisible();
      await starter.click();
      await expect(
        page.getByText(/Ask how to record a sale or import items/),
      ).toHaveCount(0);
      const attach = page.getByRole("button", { name: /Attach file/ });
      const microphone = page.getByRole("button", { name: /Dictate message/ });
      const hasAudio = await page.evaluate(
        () =>
          typeof AudioContext !== "undefined" &&
          !!navigator.mediaDevices?.getUserMedia,
      );
      if (edition === "Cloud" && hasAudio) {
        await page.evaluate(() => {
          navigator.mediaDevices.getUserMedia = async () => {
            const context = new AudioContext();
            const output = context.createMediaStreamDestination();
            const tone = context.createOscillator();
            tone.connect(output);
            await context.resume();
            tone.start();
            tone.stop(context.currentTime + 0.7);
            return output.stream;
          };
        });
        const prefix = "x".repeat(997);
        await page.getByTestId("assist-question").fill(prefix);
        await microphone.click();
        await expect(page.getByTestId("assist-question")).toHaveValue(
          prefix + " ஒரு Diet Coke",
        );
        await expect(
          page.getByRole("button", { name: "Send", exact: true }),
        ).toBeDisabled();
        await page.getByTestId("assist-question").fill("Review only");
        await microphone.click();
        await expect(
          page.getByText(
            "No speech recognized. Try again or type your message.",
          ),
        ).toBeVisible();
        await expect(page.getByTestId("assist-question")).toHaveValue(
          "Review only",
        );
        await expect(
          page.getByRole("button", { name: "Send", exact: true }),
        ).toBeEnabled();
        await page.getByTestId("assist-question").fill("");
      } else {
        await expect(microphone).toBeDisabled();
      }
      if (cloud) {
        let pdf: Buffer | undefined;
        if (restaurant) {
          pdf = await samplePdf(
            "<p style='break-after:page'>Kitchen order WEST-15</p><p>2 x 0007</p>",
          );
          await page.route("**/*", (route) => {
            const request = route.request();
            const url = new URL(request.url());
            expect(request.method()).toBe("GET");
            expect(url.origin).toBe(new URL(page.url()).origin);
            expect(url.pathname).toMatch(/^\/assist-pdf\/(reader|worker)\.js$/);
            return route.continue();
          });
        }
        const order = page.waitForEvent("filechooser");
        await attach.click();
        await page
          .getByRole("button", { name: "Attach file", exact: true })
          .click();
        await (
          await order
        ).setFiles({
          name: pdf ? "kitchen-order.pdf" : "order-note.txt",
          mimeType: pdf ? "application/pdf" : "text/plain",
          buffer:
            pdf ??
            Buffer.from("Reference: WEST-15\nPrivate delivery note\n2 x 0007"),
        });
        await expect(page.getByLabel("Items", { exact: true })).toHaveValue(
          "2 x 0007",
        );
        if (restaurant) {
          await page.getByTestId("assist-question").fill("Read supplier.pdf");
          await page.getByRole("button", { name: "Send", exact: true }).click();
          await expect(
            page.getByText(
              "Attach the named document to read it on this device.",
              { exact: true },
            ),
          ).toBeVisible();
          await page
            .getByTestId("assist-question")
            .fill("Read page 2 of kitchen-order.pdf");
          await page.getByRole("button", { name: "Send", exact: true }).click();
          await expect(
            page.getByText("Page 2 2 x 0007", { exact: true }),
          ).toBeVisible();
          await page
            .getByRole("button", { name: "Read this file", exact: true })
            .click();
          await expect(
            page.getByText("Page 1 Kitchen order WEST-15 Page 2 2 x 0007", {
              exact: true,
            }),
          ).toBeVisible();
          await page.getByTestId("assist-question").fill("பக்கம் ௨ படி");
          await page.getByRole("button", { name: "Send", exact: true }).click();
          await expect(
            page.getByText("பக்கம் 2 2 x 0007", { exact: true }),
          ).toBeVisible();
          await page.unroute("**/*");
          await expect(
            page.getByRole("button", { name: "Review cash sale" }),
          ).toHaveCount(0);
          await page
            .getByRole("button", { name: "KOT · Items", exact: true })
            .click();
          await expect(page.getByText(/2 × Cola/)).toBeVisible();
          if (kitchenWrite) {
            await page.getByRole("button", { name: "B3", exact: true }).click();
            await page
              .getByRole("button", { name: "Send KOT", exact: true })
              .click();
            await expect(
              page.getByText("KOT · K-19", { exact: true }),
            ).toBeVisible();
            await page
              .getByTestId("assist-question")
              .fill("Send 2 Cola to table B3");
            await page
              .getByRole("button", { name: "Send", exact: true })
              .click();
            await page
              .getByRole("button", { name: "Send KOT", exact: true })
              .click();
            await expect(
              page.getByText("KOT · K-19", { exact: true }),
            ).toHaveCount(2);
            return;
          }
          await expect(
            page.getByRole("button", { name: "Send KOT" }),
          ).toHaveCount(0);
          await page.getByLabel("Items", { exact: true }).fill("1 x 0007");
          await expect(page.getByText(/2 × Cola/)).toHaveCount(0);
          return;
        }
        await page
          .getByTestId("assist-question")
          .fill("What is the reference in the file?");
        await page.getByRole("button", { name: "Send", exact: true }).click();
        await expect(
          page.getByText("Reference: WEST-15", { exact: true }),
        ).toBeVisible();
        await page.getByTestId("assist-question").fill("Please summarize it.");
        await page.getByRole("button", { name: "Send", exact: true }).click();
        await expect(
          page
            .getByText("Reference: WEST-15 Private delivery note 2 x 0007", {
              exact: true,
            })
            .and(page.locator("div")),
        ).toBeVisible();
        expect(orderPreviews).toBe(0);
        await page
          .getByRole("button", { name: "Review cash sale", exact: true })
          .click();
        await expect(
          page.getByText("Check the retail cash total 1"),
        ).toBeVisible();
        await page.getByLabel("Items", { exact: true }).fill("3 x 0007");
        await expect(
          page.getByRole("button", { name: "Cash received", exact: true }),
        ).toHaveCount(0);
        await page
          .getByRole("button", { name: "Review cash sale", exact: true })
          .click();
        await expect(
          page.getByText("Check the retail cash total 2"),
        ).toBeVisible();
        expect(orderWrites).toBe(0);
        await page
          .getByRole("button", { name: "Cash received", exact: true })
          .click();
        await expect(page.getByText(/Sale saved.*TEXT-101/)).toBeVisible();
        expect(orderWrites).toBe(1);
        const privateNote = page.waitForEvent("filechooser");
        await attach.click();
        await page
          .getByRole("button", { name: "Attach file", exact: true })
          .click();
        await (
          await privateNote
        ).setFiles({
          name: "private.txt",
          mimeType: "text/plain",
          buffer: Buffer.from("Unsent supplier note"),
        });
        await expect(
          page.getByRole("textbox", { name: "private.txt" }),
        ).toHaveValue("Unsent supplier note");
        // Hold a normal API reply while the cashier queues a local read, then
        // removes its document. The queue must not retain or transmit the text.
        let release!: () => void;
        const hold = new Promise<void>((resolve) => {
          release = resolve;
        });
        const asks: string[] = [];
        const endpoint = "**/ask-posnic/ask";
        await page.route(endpoint, async (route) => {
          asks.push(route.request().postDataJSON().question);
          await hold;
          await route.fulfill({
            json: {
              data: { answer: "Orders checked.", conversation_id: sale },
            },
          });
        });
        const composer = page.getByTestId("assist-question");
        await composer.fill("Check open orders");
        await page.getByRole("button", { name: "Send", exact: true }).click();
        await expect.poll(() => asks.length).toBe(1);
        await composer.fill("Please summarize it.");
        await page.getByRole("button", { name: "Send", exact: true }).click();
        await page.getByRole("button", { name: "Cancel", exact: true }).click();
        for (const question of [
          "Check stock",
          "Review prices",
          "Create another sale",
        ]) {
          await composer.fill(question);
          await page.getByRole("button", { name: "Send", exact: true }).click();
        }
        await composer.fill("Keep this draft");
        await page
          .getByRole("button", { name: "Clear · Create another sale" })
          .click();
        await page
          .getByRole("button", { name: "Change · Review prices" })
          .click();
        await page
          .getByRole("textbox", { name: "Change", exact: true })
          .fill("Review current prices");
        await page.getByRole("button", { name: "Save", exact: true }).click();
        await page
          .getByRole("button", { name: "Next · Review current prices" })
          .click();
        release();
        await expect(
          page.getByText(
            "Attach the named document to read it on this device.",
            { exact: true },
          ),
        ).toBeVisible();
        const expectedAsks = [
          "Check open orders",
          "Review current prices",
          "Check stock",
        ];
        await expect.poll(() => asks).toEqual(expectedAsks);
        await expect(composer).toHaveValue("Keep this draft");
        await composer.fill("How much tax is on the uploaded invoice?");
        await page.getByRole("button", { name: "Send", exact: true }).click();
        await expect(
          page.getByText(
            "Attach the named document to read it on this device.",
            { exact: true },
          ),
        ).toHaveCount(2);
        expect(asks).toEqual(expectedAsks);
        await page.unroute(endpoint);
        for (const [type, label, total] of [
          ["sale_draft", "Review quotation", "140.00"],
          ["purchase_order", "Review purchase order", "90.00"],
        ] as const) {
          let invoice: Buffer | undefined;
          if (type === "purchase_order") {
            invoice = await samplePdf(
              "<p>Private delivery instructions</p><table style='width:100%;text-align:left'><tr><th>SKU</th><th>Quantity</th><th>Unit cost</th><th>Total</th></tr><tr><td>0007</td><td>2</td><td>45</td><td>90</td></tr></table>",
            );
          }
          const chooser = page.waitForEvent("filechooser");
          await attach.click();
          await page
            .getByRole("button", { name: "Attach file", exact: true })
            .click();
          await (
            await chooser
          ).setFiles({
            name: invoice ? "invoice.pdf" : "order.txt",
            mimeType: invoice ? "application/pdf" : "text/plain",
            buffer:
              invoice ?? Buffer.from("Private delivery instructions\n2 x 0007"),
          });
          if (invoice)
            await expect(page.getByLabel("Items", { exact: true })).toHaveValue(
              "2 x 0007 @ 45",
            );
          await page.getByRole("button", { name: label, exact: true }).click();
          await expect(
            page.getByText(new RegExp("Total.*" + total)),
          ).toBeVisible();
          expect(savedDrafts).not.toContain(type);
          await page
            .getByRole("button", {
              name: type === "purchase_order" ? "Save purchase drafts" : "Save",
              exact: true,
            })
            .click();
          await expect.poll(() => savedDrafts.includes(type)).toBe(true);
          await expect(
            page.getByText(
              type === "sale_draft"
                ? "Done · Q-104"
                : "Purchase drafts saved · PO-115",
              { exact: true },
            ),
          ).toBeVisible();
          await page
            .getByRole("button", { name: "Cancel", exact: true })
            .click();
        }
        const chooser = page.waitForEvent("filechooser");
        await attach.click();
        await page
          .getByRole("button", { name: "Attach file", exact: true })
          .click();
        await (
          await chooser
        ).setFiles({
          name: "prices.csv",
          mimeType: "text/csv",
          buffer: Buffer.from(
            "sep=;\r\nprivate;selling_price;itemid\r\ncustomer-note;70,50;0007",
          ),
        });
        await page
          .getByRole("button", { name: /Review SKU and selling price/ })
          .click();
        await expect(page.getByText("#2 · 0007")).toBeVisible();
        await expect(
          page.getByText("65 → 70.5", { exact: true }),
        ).toBeVisible();
        expect(priceWrites).toBe(0);
        await page.getByRole("button", { name: "Cancel", exact: true }).click();
        const workbook = page.waitForEvent("filechooser");
        await attach.click();
        await page
          .getByRole("button", { name: "Attach file", exact: true })
          .click();
        await (await workbook).setFiles("tests/fixtures/assist-prices.xlsx");
        expect(previews).toBe(1);
        await page
          .getByRole("button", { name: /Review SKU and selling price/ })
          .click();
        await expect(
          page.getByText(
            "The item list is incomplete. Cancel and request a new review.",
          ),
        ).toBeVisible();
        await expect(
          page.getByRole("button", { name: "Save", exact: true }),
        ).toHaveCount(0);
        expect(priceWrites).toBe(0);
        await page
          .getByRole("button", { name: /Review SKU and selling price/ })
          .click();
        await expect(page.getByText("#2 · 0007")).toBeVisible();
        await expect(page.getByText("65 → 70", { exact: true })).toBeVisible();
        if (process.env.BOOK_CAPTURE) {
          await page
            .getByRole("button", { name: "Save", exact: true })
            .scrollIntoViewIfNeeded();
          await page.screenshot({
            path: process.env.BOOK_CAPTURE + "/MobileExcel-review.png",
          });
        }
        expect(priceWrites).toBe(0);
        await page.getByRole("button", { name: "Save", exact: true }).click();
        await expect(
          page.getByText("Selling prices updated: 1."),
        ).toBeVisible();
        expect(priceWrites).toBe(1);
        if (process.env.BOOK_CAPTURE)
          await page.screenshot({
            path: process.env.BOOK_CAPTURE + "/MobileExcel-saved.png",
          });
        await page.getByRole("button", { name: "Cancel", exact: true }).click();
        const catalogue = page.waitForEvent("filechooser");
        await attach.click();
        await page
          .getByRole("button", { name: "Attach file", exact: true })
          .click();
        await (
          await catalogue
        ).setFiles({
          name: "catalogue.csv",
          mimeType: "text/csv",
          buffer: Buffer.from(
            "customer_email," +
              template +
              "\r\nprivate@example.invalid," +
              itemCells.join(","),
          ),
        });
        await expect(
          page.getByRole("button", { name: /Review SKU and selling price/ }),
        ).toBeVisible();
        await page.getByRole("button", { name: /Review item import/ }).click();
        await expect(
          page.getByText("Validated 1 row. Create 1 item."),
        ).toBeVisible();
        expect(imported).toBe(0);
        await expect(page.getByText("#2 · 0007")).toBeVisible();
        if (process.env.BOOK_CAPTURE) {
          await page
            .getByRole("button", { name: "Save", exact: true })
            .scrollIntoViewIfNeeded();
          await page.screenshot({
            path: process.env.BOOK_CAPTURE + "/MobileExcel-catalog.png",
          });
        }
        await page.getByRole("button", { name: "Save", exact: true }).click();
        await expect(page.getByText("Imported 1 item.")).toBeVisible();
        expect(imported).toBe(1);
        await page.getByRole("button", { name: "Cancel", exact: true }).click();
        await attach.click();
        const photoChooser = page.waitForEvent("filechooser");
        await page
          .getByRole("button", { name: "Choose a photo", exact: true })
          .click();
        const png = await page.evaluate(
          () =>
            document
              .createElement("canvas")
              .toDataURL("image/png")
              .split(",")[1]!,
        );
        await (
          await photoChooser
        ).setFiles({
          name: "private-filename.png",
          mimeType: "image/png",
          buffer: Buffer.from(png, "base64"),
        });
        await page.getByLabel("Exact item name or SKU").fill("0007");
        expect(photoReviews).toBe(0);
        await page.getByRole("button", { name: "Review item photo" }).click();
        await expect(
          page.getByText("Add a gallery photo to Cola (SKU 0007)?"),
        ).toBeVisible();
        expect(photoWrites).toBe(0);
        await page.getByRole("button", { name: "Save", exact: true }).click();
        await expect(page.getByText("Photo added to Cola.")).toBeVisible();
        expect(photoWrites).toBe(1);
        await page.getByRole("button", { name: "Cancel", exact: true }).click();
      } else {
        await expect(attach).toBeDisabled();
        const privateQuestion = "Read confidential-customer-note.pdf";
        await page.getByTestId("assist-question").fill(privateQuestion);
        await page.getByRole("button", { name: "Send", exact: true }).click();
        await expect(
          page.getByText(
            "Reading files on this device requires active Cloud access.",
          ),
        ).toBeVisible();
        await expect(
          page.getByRole("link", {
            name: expired ? "Renew Cloud" : "Try Cloud",
          }),
        ).toBeVisible();
        expect(questionsSent).not.toContain(privateQuestion);
        await page
          .getByRole("button", { name: "New chat", exact: true })
          .click();
      }

      if (edition === "Cloud") {
        const endpoint = "**/ask-posnic/ask";
        const prompt = "Apply 10% off the current bill";
        const setup: string[] = [];
        await page.route(endpoint, async (route) => {
          const { question, conversation_id } = route.request().postDataJSON();
          setup.push(question);
          if (question === prompt || question === "equally") {
            await route.fulfill({
              json: {
                data: {
                  answer:
                    question === prompt
                      ? "Choose an item for 10% off."
                      : "Choose a product for the equal split.",
                  intent: "receipt_help",
                  conversation_id: sale,
                  item_picker: {
                    newDraft: true,
                    quantity: 1,
                    line: 0,
                    lines: [""],
                    choices: [],
                    query: "",
                    discountPercent: question === prompt ? 10 : 0,
                    ...(question === "equally"
                      ? {
                          tender: {
                            even: true,
                            split: [{ method: "Cash" }, { method: "Card" }],
                          },
                        }
                      : {}),
                  },
                },
              },
            });
          } else {
            expect(conversation_id).toBe(sale);
            await route.fulfill({
              json: {
                data: {
                  answer:
                    question === "Cancel bill setup"
                      ? "Bill setup cancelled."
                      : "Split preview ready.",
                  intent: "receipt_help",
                  conversation_id: sale,
                },
              },
            });
          }
        });
        await page.getByTestId("assist-question").fill(prompt);
        await page.getByRole("button", { name: "Send", exact: true }).click();
        await expect(page.getByTestId("assist-item-search")).toBeVisible();
        await page
          .getByRole("button", { name: "Cancel", exact: true })
          .last()
          .click();
        await expect(
          page.getByText("Bill setup cancelled.", { exact: true }),
        ).toBeVisible();
        await expect(page.getByTestId("assist-item-search")).toHaveCount(0);
        expect(setup).toEqual([prompt, "Cancel bill setup"]);

        const search = "**/ask-posnic/cash-sales/search";
        await page.route(search, (route) =>
          route.fulfill({
            json: { data: { choices: [{ id: item, name: "Oats" }] } },
          }),
        );
        await page.getByTestId("assist-question").fill("equally");
        await page.getByRole("button", { name: "Send", exact: true }).click();
        await page.getByTestId("assist-item-search").fill("Oat");
        await page.getByRole("button", { name: "Oats", exact: true }).click();
        await expect(
          page.getByText("Split preview ready.", { exact: true }),
        ).toBeVisible();
        expect(setup.at(-1)).toBe(
          "Sell 1 x " + item + " split evenly between Cash and Card",
        );
        await page.unroute(search);
        await page.unroute(endpoint);
        await page
          .getByRole("button", { name: "New chat", exact: true })
          .click();
      }

      await page
        .getByTestId("assist-question")
        .fill("Sell one Coke 300 ml for cash");
      await page.getByRole("button", { name: "Send", exact: true }).click();
      await expect(
        page.getByText(
          cloud
            ? "Record cash payment of ₹70?"
            : "Recording sales requires Cloud.",
          { exact: true },
        ),
      ).toBeVisible();
      expect(confirms).toBe(0);
      if (cloud) {
        await page.getByTestId("assist-question").fill("no");
        await page.getByRole("button", { name: "Send", exact: true }).click();
        await expect(
          page.getByText(
            "Waiting for payment. Confirm when you receive the cash.",
          ),
        ).toBeVisible();
        expect(confirms).toBe(0);
        await page.getByTestId("assist-question").fill("Cash received!");
        await page.getByRole("button", { name: "Send", exact: true }).click();
        await expect(page.getByText(/Sale saved · S-101/)).toBeVisible();
        expect(confirms).toBe(1);
      } else {
        const offer = page.getByRole("link", {
          name: expired ? "Renew Cloud" : "Try Cloud",
        });
        await expect(offer).toBeVisible();
        await page
          .context()
          .route("https://www.posnic.com/**", (route) =>
            route.fulfill({ body: "Test destination" }),
          );
        const opened = page.context().waitForEvent("page");
        await offer.click();
        const destination = await opened;
        await expect(destination).toHaveURL(
          expired
            ? "https://www.posnic.com/account.html?utm_medium=ai_assist_mobile#subscription"
            : "https://www.posnic.com/signup.html?utm_medium=ai_assist_mobile",
        );
        await destination.close();
        await expect(
          page.getByRole("button", { name: "Save", exact: true }),
        ).toHaveCount(0);
      }
      await page
        .getByRole("button", {
          name: cloud ? "Helpful" : "Unhelpful",
          exact: true,
        })
        .click();
      if (!cloud) {
        await page
          .getByLabel("Optional feedback")
          .fill("Missing payment steps.");
        await page
          .getByLabel("Optional feedback")
          .locator("..")
          .getByRole("button", { name: "Send", exact: true })
          .click();
      }
      await expect.poll(() => votes).toBe(1);
      if (cloud) {
        await page.getByTestId("assist-question").fill("print");
        await page.getByRole("button", { name: "Send", exact: true }).click();
        await page
          .getByRole("button", { name: "Print receipt S-101", exact: true })
          .click();
        await expect(
          page.getByText("Waiting for the Till", { exact: true }),
        ).toBeVisible();
        await page
          .getByRole("button", { name: "Refresh · S-101", exact: true })
          .click();
        await expect(
          page.getByText("Till reported completion. Check the paper output.", {
            exact: true,
          }),
        ).toBeVisible();
        await expect(
          page.getByRole("button", { name: "Refresh · S-101", exact: true }),
        ).toHaveCount(0);
      }
      await page
        .getByRole("button", { name: "Chat history", exact: true })
        .click();
      await expect(
        page.getByRole("button", { name: "Contact support", exact: true }),
      ).toHaveCount(0);
      await page.getByRole("button", { name: "Settings", exact: true }).click();
      await page
        .getByRole("button", { name: "Contact support", exact: true })
        .click();
      await page
        .getByLabel("Reply email", { exact: true })
        .fill("cashier@example.invalid");
      await page
        .getByLabel("Description", { exact: true })
        .fill("Please check this answer.");
      await expect(page.getByTestId("support-include-chat")).not.toBeChecked();
      await page.getByTestId("support-include-chat").click();
      await expect(page.getByTestId("support-transcript")).toBeVisible();
      await page.getByRole("button", { name: "Send", exact: true }).click();
      await expect(page.getByText("Support reference · AB1234")).toBeVisible();
      await page.getByRole("button", { name: "Back", exact: true }).click();

      await page
        .getByRole("button", { name: "Chat history", exact: true })
        .click();
      const remove = page.getByRole("button", {
        name: "Clear · Today's conversation",
        exact: true,
      });
      await remove.click();
      await page.getByRole("button", { name: "Cancel", exact: true }).click();
      expect(removed).toBe(0);
      await remove.click();
      await page.getByRole("button", { name: "Clear", exact: true }).click();
      await expect(remove).toHaveCount(0);
      // The row can disappear before the browser dispatches the DELETE.
      await expect.poll(() => removed).toBe(1);
      await page.getByRole("button", { name: "Back", exact: true }).click();
      await page.getByRole("button", { name: "Back", exact: true }).click();
      await page.getByLabel("Close", { exact: true }).click();
      await page.getByTestId("open-ai-assist").click();
      await page
        .getByRole("button", { name: "Chat history", exact: true })
        .click();
      const search = page.getByRole("textbox", {
        name: "Search past questions",
      });
      await search.fill("Coke + tax");
      await search.press("Enter");
      await expect(
        page.getByRole("button", { name: "Matched conversation" }),
      ).toBeVisible();
      await page.getByRole("button", { name: "More", exact: true }).click();
      await page
        .getByRole("button", { name: "Earlier conversation", exact: true })
        .click();
      await expect(
        page.getByText("Open Sales History.", { exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole("link", { name: expired ? "Renew Cloud" : "Try Cloud" }),
      ).toHaveCount(cloud ? 0 : 1);
      const savedItem = page.getByRole("button", {
        name: "View item",
        exact: true,
      });
      if (cloud) {
        await page.getByRole("button", { name: "View tax rate" }).click();
        await expect(
          page.getByText("Pilot · 7.5% · Test outlet", { exact: true }),
        ).toBeVisible();
        await savedItem.click();
        await expect(
          page.getByText("SKU · COKE-300", { exact: true }),
        ).toBeVisible();
        await expect(page.getByText(/^Selling price ·/)).toHaveCount(0);
        await page
          .getByRole("button", { name: "Close · Diet Coke", exact: true })
          .click();
        await expect(savedItem).toBeVisible();
      } else await expect(savedItem).toHaveCount(0);
      await expect(
        page.getByRole("button", { name: "Cash received", exact: true }),
      ).toHaveCount(0);
      if (!cloud) {
        await page
          .getByRole("button", { name: "Helpful", exact: true })
          .click();
        await expect.poll(() => votes).toBe(2);
      }
      await expect(page.getByText("Helpful", { exact: true })).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Helpful", exact: true }),
      ).toHaveCount(0);
      if (cloud) {
        await page.getByTestId("assist-question").fill("Draft follow-up");
        await page
          .getByRole("button", { name: "Refresh", exact: true })
          .click();
        await expect(
          page.getByText("There are no open KOTs for table 5."),
        ).toBeVisible();
        await expect(page.getByTestId("assist-question")).toHaveValue(
          "Draft follow-up",
        );
        expect(confirms).toBe(1);
      } else {
        await expect(
          page.getByRole("button", { name: "Refresh", exact: true }),
        ).toHaveCount(0);
      }
      await page.getByTestId("assist-question").fill("Continue please");
      await page.getByRole("button", { name: "Send", exact: true }).click();
      await expect(
        page.getByText("Here is the next step.", { exact: true }),
      ).toBeVisible();
      await page.getByRole("button", { name: "New chat", exact: true }).click();
      await expect(
        page.getByText("Open Sales History.", { exact: true }),
      ).toHaveCount(0);
      if (cloud) {
        await page.getByTestId("assist-question").fill("Add tax Pilot at 7.5%");
        await page.getByRole("button", { name: "Send", exact: true }).click();
        await page.getByRole("button", { name: "Save", exact: true }).click();
        await page.getByRole("button", { name: "View tax rate" }).click();
        await expect(
          page.getByText("Pilot · 7.5% · Test outlet", { exact: true }),
        ).toBeVisible();
        await page.getByTestId("assist-question").fill("Add Diet Coke Rs70");
        await page.getByRole("button", { name: "Send", exact: true }).click();
        await expect(
          page.getByRole("button", { name: "View item" }),
        ).toHaveCount(0);
        await page.getByRole("button", { name: "Save", exact: true }).click();
        await page.getByRole("button", { name: "View item" }).click();
        await expect(
          page.getByText("SKU · COKE-300", { exact: true }),
        ).toBeVisible();
        await expect(
          page.getByText("Selling price · ₹70.00", { exact: true }),
        ).toBeVisible();
        await expect(
          page.getByText("Quantity · 0", { exact: true }),
        ).toBeVisible();
        await page
          .getByTestId("assist-question")
          .fill("Change response language to Tamil");
        await page.getByRole("button", { name: "Send", exact: true }).click();
        await expect(
          page.getByText(
            "Change the AI Assist response language for this account to Tamil?",
            { exact: true },
          ),
        ).toBeVisible();
        expect(settingWrites).toBe(0);
        await page.getByRole("button", { name: "Save", exact: true }).click();
        await expect(page.getByText("Done", { exact: true })).toBeVisible();
        expect(settingWrites).toBe(1);
        await page
          .getByRole("button", { name: "New chat", exact: true })
          .click();
        const sent: string[] = [];
        let release!: () => void;
        const pending = new Promise<void>((resolve) => {
          release = resolve;
        });
        await page.route("**/api/ask-posnic/ask", async (route) => {
          const body = route.request().postDataJSON();
          sent.push(body.question);
          if (sent.length === 1) await pending;
          else expect(body.conversation_id).toBe(sale);
          if (body.question === "Interrupted" && sent.length === 4) {
            expect(body.receipt_context).toBe(sale);
            return route.fulfill({
              status: 503,
              json: { message: "Temporarily unavailable" },
            });
          }
          if (body.question === "Interrupted" && sent.length === 5)
            expect(body.receipt_context).toBeUndefined();
          if (body.question === "Look up latest receipt")
            return route.abort("connectionreset");
          if (body.question === "Send twelve missalid doses to table 21")
            return route.fulfill({
              status: 400,
              json: { message: "Choose an exact menu item." },
            });
          if (body.question === "Print that receipt")
            expect(body.receipt_context).toBeUndefined();
          await route.fulfill({
            json: {
              data: {
                conversation_id: sale,
                answer: "Received " + body.question,
                receipt_context: ["Second", "After retry"].includes(
                  body.question,
                )
                  ? sale
                  : undefined,
              },
            },
          });
        });
        const submit = async (text: string) => {
          await page.getByTestId("assist-question").fill(text);
          await page.getByRole("button", { name: "Send", exact: true }).click();
        };
        try {
          await submit("First");
          await expect.poll(() => sent.length).toBe(1);
          await submit("Second");
          await submit("Third");
          await submit("Discard me");
          await page
            .getByRole("button", { name: "Clear · Discard me", exact: true })
            .click();
          await page
            .getByRole("button", { name: "Change · Third", exact: true })
            .click();
          await page
            .getByRole("textbox", { name: "Change", exact: true })
            .fill("Edited");
          await page.getByRole("button", { name: "Save", exact: true }).click();
          await page
            .getByRole("button", { name: "Next · Edited", exact: true })
            .click();
          expect(sent).toEqual(["First"]);
        } finally {
          release();
        }
        await expect(
          page.getByText("Received Second", { exact: true }),
        ).toBeVisible();
        expect(sent).toEqual(["First", "Edited", "Second"]);
        await submit("Interrupted");
        const retry = page.getByRole("button", { name: "Retry", exact: true });
        await expect(retry).toBeVisible();
        await submit("After retry");
        expect(sent).toEqual(["First", "Edited", "Second", "Interrupted"]);
        await retry.click();
        await expect(
          page.getByText("Received After retry", { exact: true }),
        ).toBeVisible();
        expect(sent.slice(3)).toEqual([
          "Interrupted",
          "Interrupted",
          "After retry",
        ]);
        await submit("Look up latest receipt");
        await expect(retry).toBeVisible();
        await submit("Print that receipt");
        await page
          .getByRole("button", { name: "Clear · Look up latest receipt" })
          .click();
        await retry.click();
        await expect(
          page.getByText("Received Print that receipt", { exact: true }),
        ).toBeVisible();
        expect(sent.slice(6)).toEqual([
          "Look up latest receipt",
          "Print that receipt",
        ]);
        const misheard = "Send twelve missalid doses to table 21";
        const corrected = "Send twelve masala dosas to table 21";
        await submit(misheard);
        const correction = page.getByRole("textbox", {
          name: "Change",
          exact: true,
        });
        await expect(correction).toHaveValue(misheard);
        await page.getByTestId("assist-question").fill("Separate draft");
        await correction.fill(corrected);
        await page.getByRole("button", { name: "Save", exact: true }).click();
        expect(sent.at(-1)).toBe(misheard);
        await retry.click();
        await expect(
          page.getByText("Received " + corrected, { exact: true }),
        ).toBeVisible();
        await expect(page.getByTestId("assist-question")).toHaveValue(
          "Separate draft",
        );
        expect(sent.slice(-2)).toEqual([misheard, corrected]);
      }
      await page.getByLabel("Close", { exact: true }).click();
      await page.getByRole("tab", { name: "More", exact: true }).click();
      await page
        .getByRole("button", { name: "AI Assist", exact: true })
        .click();
      await page
        .getByRole("button", { name: "Chat history", exact: true })
        .click();
      await page.getByRole("button", { name: "More", exact: true }).click();
      await page
        .getByRole("button", {
          name: "Contact support · Earlier conversation",
          exact: true,
        })
        .click();
      await page
        .getByLabel("Reply email", { exact: true })
        .fill("cashier@example.invalid");
      await page
        .getByLabel("Description", { exact: true })
        .fill("Please check this answer.");
      await expect(page.getByTestId("support-include-chat")).not.toBeChecked();
      await page.getByTestId("support-include-chat").click();
      await expect(page.getByTestId("support-transcript")).toBeVisible();
      await page.getByRole("button", { name: "Send", exact: true }).click();
      await expect.poll(() => tickets).toBe(2);
      if (edition === "Community") {
        const assistMenu = page.getByRole("button", {
          name: "AI Assist",
          exact: true,
        });
        assistEnabled = false;
        await page.clock.fastForward(31000);
        await expect(
          page.getByRole("tab", { name: "More", exact: true }),
        ).toHaveAttribute("aria-selected", "true");
        await expect(assistMenu).toHaveCount(0);
        await expect(page.getByTestId("open-ai-assist")).toHaveCount(0);
        assistEnabled = true;
        await page.clock.fastForward(31000);
        await expect(assistMenu).toBeVisible();
        await expect(page.getByTestId("assist-question")).toHaveCount(0);
      }
    },
  );
}
