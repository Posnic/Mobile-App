import { createHash, createHmac } from "node:crypto";
import { test, expect, type Page } from "@playwright/test";
const shop = {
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
};
const local = "http://192.168.50.4:5555/api";
const cloud = "https://same-shop.posnic.io/api";
async function mock(page: Page, itemWrite = false, trust = false) {
  const logins: string[] = [];
  for (const base of [local, cloud])
    await page.route(base + "/**", async (route) => {
      const path = route.request().url().slice(base.length);
      if (trust && path.endsWith("/till-trust"))
        return route.fulfill({ json: trustRecord("main") });
      if (trust && path.includes("/till-proof?"))
        return signProof(route, "main");
      const token = base === local ? "local-token" : "cloud-token";
      if (path.includes("bootstrap"))
        expect(route.request().headers().authorization).toBe("Bearer " + token);
      if (path.includes("Login") || path.includes("/pair")) logins.push(base);
      await route.fulfill({
        json: path.includes("runtime-info")
          ? {
              edition: "community",
              apiSchema: 1,
              features: { mobilePosV1: true },
            }
          : path.includes("bootstrap")
            ? {
                shop: {
                  ...shop,
                  capabilities: { ...shop.capabilities, tillProof: trust },
                  permissions: { ...shop.permissions, itemWrite },
                },
                items: [],
              }
            : { token },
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
  await page.getByTestId("server-input").fill(local);
  await page.getByTestId("choose-server-next").click();
  await page
    .getByRole("textbox", { name: "Username", exact: true })
    .fill("cashier");
  await page
    .getByRole("textbox", { name: "Password", exact: true })
    .fill("password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(
    page.getByRole("textbox", { name: "Search items", exact: true }),
  ).toBeVisible();
  return logins;
}
async function openConnections(page: Page) {
  await page
    .getByRole("button", { name: "Connection & sync", exact: true })
    .first()
    .click();
  if (!(await page.getByTestId("connection-panel").count()))
    await page
      .getByRole("button", { name: "Server settings", exact: true })
      .click();
  await expect(page.getByTestId("connection-panel")).toBeVisible();
}
test("connect once to each endpoint and switch using remembered endpoint-specific tokens", async ({
  page,
}, info) => {
  const logins = await mock(page);
  await openConnections(page);
  await expect(
    page.getByRole("textbox", { name: "Password", exact: true }),
  ).toHaveCount(0);
  await expect(
    page
      .getByTestId("connection-panel")
      .getByRole("button", { name: "Internet", exact: true }),
  ).toBeEnabled();
  await page.screenshot({ path: info.outputPath("connections.png") });
  await page
    .getByRole("button", { name: "Other ways to connect", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Server address", exact: true })
    .click();
  await page
    .getByRole("textbox", { name: "Server address", exact: true })
    .fill(cloud);
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await page
    .getByRole("textbox", { name: "Username", exact: true })
    .fill("cashier");
  await page
    .getByRole("textbox", { name: "Password", exact: true })
    .fill("password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(
    page.getByRole("textbox", { name: "Search items", exact: true }),
  ).toBeVisible();
  await page.getByTestId("route-wifi").click();
  await expect(
    page.getByRole("textbox", { name: "Search items", exact: true }),
  ).toBeVisible();
  await page.getByTestId("route-internet").click();
  await expect(
    page.getByRole("textbox", { name: "Search items", exact: true }),
  ).toBeVisible();
  expect(logins).toEqual([local, cloud]);
});
test("cloud approval returns directly to selling and stays on the internet endpoint", async ({
  page,
}) => {
  await page.route("https://www.posnic.com/api/mobile/**", async (route) => {
    const path = route.request().url();
    await route.fulfill({
      json: path.endsWith("/requests")
        ? {
            request: "a".repeat(43),
            expiresIn: 120,
            authorizationUrl: "https://www.posnic.com/api/mobile/authorize",
          }
        : { baseUrl: cloud, code: "ABCDEF123456" },
    });
  });
  await mock(page);
  await openConnections(page);
  await page.getByRole("button", { name: "Internet", exact: true }).click();
  await expect(
    page.getByRole("textbox", { name: "Search items", exact: true }),
  ).toBeVisible();
  await openConnections(page);
  await expect(page.getByTestId("route-internet")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

test("cancelling an unreachable endpoint releases the screen and ignores late replies", async ({
  page,
}) => {
  await mock(page);
  await openConnections(page);
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("http://192.168.50.99:5555/api/**", async (route) => {
    await pending;
    await route.fulfill({
      json: {
        edition: "community",
        apiSchema: 1,
        features: { mobilePosV1: true },
      },
    });
  });
  await page
    .getByRole("button", { name: "Other ways to connect", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Server address", exact: true })
    .click();
  await page
    .getByRole("textbox", { name: "Server address", exact: true })
    .fill("192.168.50.99");
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(
    page.getByRole("textbox", { name: "Server address", exact: true }),
  ).toBeEditable();
  release();
  await expect(
    page.getByRole("textbox", { name: "Password", exact: true }),
  ).toHaveCount(0);
});

test("switch waits for the current sync and resumes without another tap", async ({
  page,
}) => {
  await mock(page);
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  let started = false;
  await page.route(local + "/mobile/v1/bootstrap**", async (route) => {
    started = true;
    await pending;
    await route.abort();
  });
  await page
    .getByRole("button", { name: "Connection & sync", exact: true })
    .last()
    .click();
  await page.getByRole("button", { name: "Sync now", exact: true }).click();
  await expect.poll(() => started).toBe(true);
  await openConnections(page);
  await page
    .getByRole("button", { name: "Other ways to connect", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Server address", exact: true })
    .click();
  await page
    .getByRole("textbox", { name: "Server address", exact: true })
    .fill(cloud);
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await page
    .getByRole("textbox", { name: "Username", exact: true })
    .fill("cashier");
  await page
    .getByRole("textbox", { name: "Password", exact: true })
    .fill("password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Cancel", exact: true }),
  ).toBeVisible();
  release();
  await expect(
    page.getByRole("textbox", { name: "Search items", exact: true }),
  ).toBeVisible();
});

test("cloud approval links its advertised till without local login, then offers internet after Wi-Fi failure", async ({
  page,
}) => {
  const code = "123456ABCDEF",
    enrolmentId = "12345678-1234-1234-1234-123456789012";
  let verifier = "",
    challenge = "",
    localPairs = 0,
    passwordLogins = 0,
    outage = false;
  await page.route("https://www.posnic.com/api/mobile/**", async (route) => {
    if (route.request().url().endsWith("/requests")) {
      challenge = route.request().postDataJSON().codeChallenge;
      return route.fulfill({
        json: {
          request: "a".repeat(43),
          expiresIn: 120,
          authorizationUrl: "https://www.posnic.com/api/mobile/authorize",
        },
      });
    }
    verifier = route.request().postDataJSON().codeVerifier;
    expect(createHash("sha256").update(verifier).digest("base64url")).toBe(
      challenge,
    );
    await route.fulfill({
      json: {
        baseUrl: cloud,
        code: "ABCDEF123456",
        connectionToken: "c".repeat(43),
        localServers: [
          {
            deviceId: "till-one",
            name: "Main till",
            addresses: [local],
            code,
            enrolmentId,
          },
        ],
      },
    });
  });
  for (const base of [cloud, local])
    await page.route(base + "/**", async (route) => {
      const path = route.request().url().slice(base.length);
      if (base === local && outage) return route.abort();
      if (path.includes("Login")) passwordLogins++;
      if (path.includes("enrolment-proof")) {
        expect(route.request().headers().authorization).toBeUndefined();
        const body = route.request().postDataJSON();
        expect(body.enrolmentId).toBe(enrolmentId);
        expect(body.codeVerifier).toBeUndefined();
        return route.fulfill({
          json: {
            proof: createHmac(
              "sha256",
              createHash("sha256").update(code).digest("hex"),
            )
              .update(body.nonce)
              .digest("hex"),
          },
        });
      }
      if (base === local && path.includes("/pair")) {
        localPairs++;
        expect(route.request().postDataJSON().code).toBe(code);
        expect(route.request().postDataJSON().codeVerifier).toBe(verifier);
      }
      await route.fulfill({
        json: path.includes("runtime-info")
          ? {
              edition: "community",
              apiSchema: 1,
              features: { mobilePosV1: true },
            }
          : path.includes("bootstrap")
            ? { shop, items: [] }
            : { token: base === local ? "local-token" : "cloud-token" },
      });
    });
  await page.goto("/");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(
    page.getByRole("textbox", { name: "Search items", exact: true }),
  ).toBeVisible();
  await openConnections(page);
  await page
    .getByTestId("connection-panel")
    .getByRole("button", { name: "Shop Wi-Fi", exact: true })
    .click();
  await page
    .getByRole("button", { name: /PIN test shop.*Use this server/ })
    .click();
  await expect(
    page.getByRole("textbox", { name: "Search items", exact: true }),
  ).toBeVisible();
  expect(localPairs).toBe(1);
  expect(passwordLogins).toBe(0);
  outage = true;
  await page
    .getByRole("button", { name: "Connection & sync", exact: true })
    .last()
    .click();
  await page.getByRole("button", { name: "Sync now", exact: true }).click();
  await expect(
    page.getByText(/Cannot reach the shop server/).first(),
  ).toBeVisible();
  await page.getByRole("tab", { name: "Sell", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Switch to internet?", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Internet", exact: true }).click();
  await expect(
    page.getByRole("textbox", { name: "Search items", exact: true }),
  ).toBeVisible();
  await openConnections(page);
  await expect(page.getByTestId("route-internet")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect(localPairs).toBe(1);
  expect(passwordLogins).toBe(0);
});

test("empty catalogue offers useful actions and both route icons remain visible", async ({
  page,
}) => {
  await mock(page);
  await expect(page.getByTestId("route-wifi")).toBeVisible();
  await expect(page.getByTestId("route-internet")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Your catalogue is empty" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Create item", exact: true }),
  ).toHaveCount(0);
  await expect(page.getByText(/Add your first item/)).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Quick sale", exact: true }),
  ).toBeVisible();
  await openConnections(page);
  const panel = page.getByTestId("connection-panel");
  await expect(
    panel.getByRole("button", { name: "Server address", exact: true }),
  ).toHaveCount(0);
  await expect(
    panel.getByRole("button", { name: "Sign in again to this server" }),
  ).toHaveCount(0);
  await expect(
    panel.getByRole("button", { name: "Shop Wi-Fi", exact: true }),
  ).toBeVisible();
  await expect(
    panel.getByRole("button", { name: "Internet", exact: true }),
  ).toBeVisible();
});

test("owner can create an item directly from the empty catalogue", async ({
  page,
}, info) => {
  await mock(page, true);
  await expect(
    page.getByRole("button", { name: "Create item", exact: true }),
  ).toBeVisible();
  await page.screenshot({ path: info.outputPath("empty-catalogue.png") });
  await page.getByRole("button", { name: "Create item", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Create item", exact: true }),
  ).toBeVisible();
});

test("header route switch interrupts a pending manual connection without leaving the screen", async ({
  page,
}) => {
  await mock(page);
  await openConnections(page);
  await page
    .getByRole("button", { name: "Other ways to connect", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Server address", exact: true })
    .click();
  await page
    .getByRole("textbox", { name: "Server address", exact: true })
    .fill(cloud);
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await page
    .getByRole("textbox", { name: "Username", exact: true })
    .fill("cashier");
  await page
    .getByRole("textbox", { name: "Password", exact: true })
    .fill("password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(
    page.getByRole("textbox", { name: "Search items", exact: true }),
  ).toBeVisible();
  await openConnections(page);
  await page
    .getByRole("button", { name: "Other ways to connect", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Server address", exact: true })
    .click();
  await page
    .getByRole("textbox", { name: "Server address", exact: true })
    .fill("192.168.50.99");
  await page.route("http://192.168.50.99:5555/api/**", async (route) => {
    await new Promise((r) => setTimeout(r, 2000));
    await route.abort();
  });
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await page.getByTestId("route-wifi").click();
  await expect(
    page.getByRole("textbox", { name: "Search items", exact: true }),
  ).toBeVisible();
});

test("Wi-Fi recovery exposes the till address and QR without a false empty result", async ({
  page,
}) => {
  await mock(page);
  await openConnections(page);
  const panel = page.getByTestId("connection-panel");
  await panel.getByRole("button", { name: "Shop Wi-Fi", exact: true }).click();
  await expect(
    panel.getByRole("button", { name: "Scan shop QR" }),
  ).toBeVisible();
  await expect(panel.getByText(/No till found/)).toHaveCount(0);
  await panel
    .getByRole("button", { name: "Server address", exact: true })
    .click();
  await expect(
    panel.getByRole("textbox", { name: "Server address" }),
  ).toBeVisible();
});

test("switch branches on one cloud server with fresh approval and the same staff", async ({
  page,
}, info) => {
  const branches = [
    {
      id: "a".repeat(24),
      name: "Market Hardware",
      location: "Central",
    },
    {
      id: "b".repeat(24),
      name: "Market Hardware East",
      location: "East",
    },
    {
      id: "c".repeat(24),
      name: "Market Hardware West",
      location: "West",
    },
  ];
  let approvals = 0;
  let current = branches[0]!,
    requested = "",
    wrong = false;
  await mock(page);
  await page.route("https://www.posnic.com/api/mobile/**", async (route) => {
    const path = route.request().url();
    const body = route.request().postDataJSON();
    if (path.endsWith("/requests")) {
      approvals++;
      requested = body.requestedBranch;
      return route.fulfill({
        json: {
          request: "a".repeat(43),
          expiresIn: 120,
          authorizationUrl: "https://www.posnic.com/api/mobile/authorize",
        },
      });
    }
    if (path.endsWith("/connections"))
      return route.fulfill({
        json: {
          branches,
          branchId: current.id,
          staffId: shop.staffId,
          baseUrl: cloud,
        },
      });
    if (requested && !wrong)
      current = branches.find((b) => b.id === requested)!;
    return route.fulfill({
      json: {
        branchId: current.id,
        staffId: shop.staffId,
        code: "ABCDEF123456",
        baseUrl: cloud,
        connectionToken: "v".repeat(43),
      },
    });
  });
  await page.route(cloud + "/**", async (route) => {
    const path = route.request().url();
    const bearer = route.request().headers().authorization;
    const active =
      branches.find((b) => bearer === "Bearer token-" + b.id) ?? current;
    await route.fulfill({
      json: path.includes("bootstrap")
        ? {
            shop: {
              ...shop,
              branchName: active.name,
              name: active.name,
              staffName: "Shop manager",
              branchId: active.id,
            },
            items: [],
          }
        : path.includes("runtime-info")
          ? { edition: "cloud", apiSchema: 1, features: { mobilePosV1: true } }
          : { token: "token-" + current.id },
    });
  });
  const picker = page.getByTestId("branch-picker");
  await picker.click();
  await page
    .getByRole("button", { name: "Choose a branch", exact: true })
    .click();
  await expect(picker).toContainText(current.name);
  await page
    .getByRole("button", { name: "Custom amount", exact: true })
    .click();
  for (const name of ["1", "5", "0", "Add item"])
    await page.getByRole("button", { name, exact: true }).click();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await picker.click();
  await page
    .getByRole("radio", { name: "Market Hardware East, East", exact: true })
    .click();
  await page.screenshot({ path: info.outputPath("branch-picker.png") });
  const confirm = page.getByRole("button", {
    name: "Switch branch",
    exact: true,
  });
  wrong = true;
  await confirm.click();
  await expect(page.getByText(/This connection belongs/)).toBeVisible();
  wrong = false;
  await confirm.click();
  await page
    .getByRole("button", { name: /Save baskets and switch.*Internet/ })
    .click();
  await expect(page.getByText(/150/)).toHaveCount(0);
  await expect(picker).toContainText(branches[1]!.name);
  expect(requested).toBe(branches[1]!.id);
  await picker.click();
  await expect(
    page.getByRole("radio", { name: "Market Hardware, Central", exact: true }),
  ).toBeVisible();
  const before = approvals;
  await page
    .getByRole("radio", { name: "Market Hardware, Central", exact: true })
    .click();
  await confirm.click();
  await expect(picker).toContainText(/^.*Market Hardware(?! East)/);
  expect(approvals).toBe(before);
  await expect(page.getByText(/150/).first()).toBeVisible();
});

function trustRecord(branchId: string) {
  return {
    shopId: shop.id,
    branchId,
    staffId: shop.staffId,
    handle: (branchId === "main" ? "a" : "b").repeat(32),
    secret: "e".repeat(64),
    expires: new Date(Date.now() + 86400000).toISOString(),
  };
}
function signProof(route: import("@playwright/test").Route, branch: string) {
  const params = new URL(route.request().url()).searchParams;
  const record = trustRecord(branch);
  expect(route.request().headers().authorization).toBeUndefined();
  if (record.handle !== params.get("handle"))
    return route.fulfill({ status: 404, json: {} });
  return route.fulfill({
    json: {
      status: "active",
      proof: createHmac("sha256", Buffer.from(record.secret, "hex"))
        .update(
          [
            "posnic-till-v1",
            record.handle,
            params.get("nonce"),
            shop.id,
            branch,
            shop.staffId,
            "active",
          ].join(":"),
        )
        .digest("hex"),
    },
  });
}
for (const travel of [false, true])
  test(
    travel
      ? "a verified arrival asks first and auto-switches only after opting in"
      : "same address at two tills requires proof before returning to the first branch",
    async ({ page }, info) => {
      if (travel) {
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
      }
      const logins = await mock(page, false, true);
      let branch = "second";
      let pairs = 0;
      const picker = page.getByTestId("branch-picker");
      const click = (name: string) =>
        page.getByRole("button", { name, exact: true }).click();
      await picker.click();
      await click("Pair another till");
      await click("Server address");
      await page.route(local + "/**", async (route) => {
        const path = route.request().url();
        if (path.includes("/till-proof?")) return signProof(route, branch);
        if (path.endsWith("/till-trust"))
          return route.fulfill({ json: trustRecord(branch) });
        if (path.endsWith("/pair")) {
          pairs++;
          return route.fulfill({ json: { token: "second-token" } });
        }
        if (path.includes("bootstrap")) {
          expect(route.request().headers().authorization).toBe(
            branch === "main" ? "Bearer local-token" : "Bearer second-token",
          );
          return route.fulfill({
            json: {
              shop: {
                ...shop,
                branchId: branch,
                branchName: branch === "main" ? "Main" : "South",
                capabilities: { ...shop.capabilities, tillProof: true },
              },
              items: [],
            },
          });
        }
        return route.fallback();
      });
      await page.getByRole("textbox", { name: "Server address" }).fill(local);
      await click("Next");
      await page
        .getByRole("textbox", { name: "Pairing code" })
        .fill("ABCDEF123456");
      await click("Pair device");
      const waitForSync = () =>
        page.waitForResponse(
          (r) => r.url().startsWith(local + "/mobile/v1/bootstrap") && r.ok(),
          { timeout: 5000 },
        );
      await expect(
        page.getByRole("button", { name: "Switch branch", exact: true }),
      ).toBeVisible();
      const firstSync = waitForSync();
      await click("Switch branch");
      await expect(picker).toContainText("South");
      await firstSync;
      if (travel) {
        async function foreground() {
          await page.evaluate(() =>
            document.dispatchEvent(new Event("visibilitychange")),
          );
        }
        // Simulate travel after sync has settled. The mock replaces the server
        // behind the same URL, including for requests already in flight.
        branch = "main";
        await foreground();
        await expect(page.getByText("Verified till nearby")).toBeVisible();
        await expect(page.getByText(/Till not recognised/)).toHaveCount(0);
        await page.screenshot({ path: info.outputPath("arrival.png") });
        await page.getByRole("button", { name: /Switch branch.*Main/ }).click();
        await expect(picker).toContainText("Main");
        await picker.click();
        await click("Branch switching");
        await click("Automatic when idle");
        await page.screenshot({ path: info.outputPath("preferences.png") });
        const nextSync = waitForSync();
        await click("Back");
        await expect(picker).toContainText("Main");
        await nextSync;
        branch = "second";
        await foreground();
        await expect(picker).toContainText("South");
      } else {
        await picker.click();
        const restore = page.getByRole("button", { name: /Main.*192.168/ });
        await restore.click();
        await expect(page.getByText(/Till not recognised/)).toBeVisible();
        branch = "main";
        await restore.click();
        await expect(picker).toContainText("Main");
      }
      expect(pairs).toBe(1);
      expect(logins).toHaveLength(1);
    },
  );

for (const reload of [false, true])
  test(`switch to Internet without deleting a basket and return to the original till${reload ? " after relaunch" : ""}`, async ({
    page,
  }, info) => {
    await page.route("https://www.posnic.com/api/mobile/**", async (route) => {
      const path = route.request().url();
      await route.fulfill({
        json: path.endsWith("/requests")
          ? {
              request: "a".repeat(43),
              expiresIn: 120,
              authorizationUrl: "https://www.posnic.com/api/mobile/authorize",
            }
          : { baseUrl: cloud, code: "ABCDEF123456" },
      });
    });
    await mock(page);

    const click = async (name: string) =>
      page.getByRole("button", { name, exact: true }).click();
    await page
      .getByRole("button", { name: "Custom amount", exact: true })
      .click();
    await click("1");
    await click("5");
    await click("0");
    await click("Add item");
    await page.getByTestId("route-internet").click();
    const save = page.getByRole("button", {
      name: /Save baskets and switch.*Internet/,
    });
    await expect(save).toBeVisible();
    await page.screenshot({ path: info.outputPath("baskets.png") });
    await click("Cancel");
    await expect(page.getByText(/150/).first()).toBeVisible();
    await page.getByTestId("route-internet").click();
    await save.click();
    await expect(page.getByTestId("route-internet")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(page.getByText(/150/)).toHaveCount(0);
    if (reload) {
      // Web deliberately forgets bearer tokens when the page closes.
      await page.reload();
      await expect(
        page.getByText(/Sign in again to this server/).first(),
      ).toBeVisible();
      await openConnections(page);
      await page
        .getByRole("button", { name: "Other ways to connect", exact: true })
        .click();
      await page
        .getByRole("button", { name: "Server address", exact: true })
        .click();
      await page
        .getByRole("textbox", { name: "Server address", exact: true })
        .fill(local);
      await page.getByRole("button", { name: "Next", exact: true }).click();
      await page
        .getByRole("textbox", { name: "Username", exact: true })
        .fill("cashier");
      await page
        .getByRole("textbox", { name: "Password", exact: true })
        .fill("password");
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      await expect(
        page.getByRole("textbox", { name: "Search items", exact: true }),
      ).toBeVisible();
    } else {
      await page.getByTestId("route-wifi").click();
    }
    await expect(page.getByTestId("route-wifi")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(page.getByText(/150/).first()).toBeVisible();
  });
