import { test, expect } from "@playwright/test";

test("Wi-Fi results require an explicit server choice before sign-in", async ({
  page,
}, testInfo) => {
  // Replace only the browser's unavailable Wi-Fi adapter with a fixed device IP.
  // The production discovery scanner and setup UI run unchanged; no test hook ships.
  await page.route("**/_expo/static/js/web/*.js", async (route) => {
    const response = await route.fetch();
    const source = await response.text();
    const adapter = 'throw new Error("wifiNativeOnly")';
    expect(source.split(adapter)).toHaveLength(2);
    await route.fulfill({
      response,
      body: source.replace(adapter, 'return "192.168.50.9"'),
    });
  });
  let credentialRequests = 0;
  await page.route(/^http:\/\/192\.168\.50\./, async (route) => {
    const req = route.request();
    if (req.method() !== "GET") credentialRequests++;
    expect(req.headers().authorization, req.url()).toBeUndefined();
    const host = new URL(req.url()).host;
    const found = [
      "192.168.50.4:5555",
      "192.168.50.5:5555",
      "192.168.50.6:5555",
    ].includes(host);
    await route.fulfill({
      status: found ? 200 : 404,
      json: found
        ? {
            shopName:
              host === "192.168.50.5:5555"
                ? "South Avenue"
                : host === "192.168.50.6:5555"
                  ? "Older shop"
                  : "Main shop",
            edition: "community",
            apiSchema: 1,
            syncProtocol: 1,
            version: "1.9.0",
            features: { mobilePosV1: host !== "192.168.50.6:5555" },
          }
        : {},
    });
  });
  await page.goto("/");
  await page
    .getByRole("button", {
      name: "Connect a local or Community shop",
      exact: true,
    })
    .click();
  await page
    .getByRole("button", { name: "Find server on Wi-Fi", exact: true })
    .click();
  await expect(page.getByTestId("found-server")).toHaveCount(3);
  await expect(
    page.getByRole("textbox", { name: "Username", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("textbox", { name: "Password", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", {
      name: "Older shop",
      exact: true,
    }),
  ).toBeDisabled();
  await page.screenshot({ path: testInfo.outputPath("choose-server.png") });
  await page
    .getByRole("button", {
      name: "South Avenue",
      exact: true,
    })
    .click();
  await expect(page.getByTestId("selected-server")).toContainText(
    "192.168.50.5:5555",
  );
  await expect(
    page.getByRole("textbox", { name: "Username", exact: true }),
  ).toBeVisible();
  expect(credentialRequests).toBe(0);
  await page.screenshot({ path: testInfo.outputPath("server-sign-in.png") });
  await page
    .getByRole("textbox", { name: "Password", exact: true })
    .fill("not-submitted");
  await page
    .getByRole("button", { name: "Change server", exact: true })
    .click();
  await expect(
    page.getByRole("textbox", { name: "Password", exact: true }),
  ).toHaveCount(0);
  await page
    .getByRole("button", {
      name: "Main shop",
      exact: true,
    })
    .click();
  await expect(page.getByTestId("selected-server")).toContainText(
    "192.168.50.4:5555",
  );
  await expect(
    page.getByRole("textbox", { name: "Password", exact: true }),
  ).toHaveValue("");

  // The same discovered till may still refuse a branch after login.
  const base = "http://192.168.50.4:5555/api";
  await page.route(base + "/users/kioskMobileLogin", (r) =>
    r.fulfill({ json: { token: "fixture-session" } }),
  );
  let status = 403,
    message = "Enable Mobile POS in Settings → Features on the desktop.",
    code = "";
  await page.route(base + "/mobile/v1/bootstrap**", (r) => {
    expect(r.request().headers().authorization).toBe("Bearer fixture-session");
    if (status === 0) return r.abort();
    return r.fulfill({
      status,
      json:
        status === 200
          ? {
              shop: {
                id: "optional-pin-shop",
                branchId: "main",
                name: "PIN test shop",
                branchName: "Main",
                currency: "INR",
                staffId: "cashier",
                staffName: "Cashier",
                snapshotVersion: "1",
                offlineUntil: new Date(Date.now() + 86400000).toISOString(),
                quickTaxBps: 0,
                quickTaxInclusive: true,
                permissions: {
                  sell: true,
                  quickSale: true,
                  customerWrite: false,
                  itemWrite: false,
                  priceOverride: false,
                  manualUpi: false,
                },
                upiAccounts: [],
                capabilities: {
                  saleSync: true,
                  devicePairing: true,
                  tillPrint: false,
                  terminal: false,
                },
              },
              items: [],
            }
          : { error: { message, code } },
    });
  });
  await page
    .getByRole("textbox", { name: "Username", exact: true })
    .fill("cashier");
  const submit = async () => {
    await page
      .getByRole("textbox", { name: "Password", exact: true })
      .fill("fixture");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
  };
  for (const [http, reason, kind, expected] of [
    [403, message, "", /Mobile POS is off for this branch/],
    [
      403,
      "This account cannot use Mobile POS.",
      "",
      /account does not have Mobile POS access/,
    ],
    [403, "", "DEVICE_REVOKED", /shop has disabled this phone/],
    [503, "private internal log", "", /HTTP 503/],
    [0, "", "", /Cannot reach the shop server/],
  ] as const) {
    status = http;
    message = reason;
    code = kind;
    await submit();
    await expect
      .soft(page.getByText(expected).first())
      .toBeVisible({ timeout: 1800 });
    await expect(page.getByText("private internal log")).toHaveCount(0);
  }
  // The selected till can serve authenticated shop wording after login.
  // Keep the no-credentials assertion on discovery and every other host.
  await page.route(base + "/mobile/v1/wording?**", (r) => {
    expect(r.request().headers().authorization).toBe("Bearer fixture-session");
    return r.fulfill({ status: 404, json: {} });
  });
  status = 200;
  await submit();
  await expect(
    page.getByRole("textbox", { name: "Search items", exact: true }),
  ).toBeVisible();
});
