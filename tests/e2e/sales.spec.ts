import { test, expect } from "@playwright/test";
test("local setup chooses a verified server before showing its credentials", async ({
  page,
}) => {
  await page.route("http://192.168.50.4:5555/api/runtime-info", (route) =>
    route.fulfill({
      json: {
        edition: "community",
        apiSchema: 1,
        features: { mobilePosV1: true },
      },
    }),
  );
  await page.goto("/");
  await expect(
    page.getByRole("button", { name: "Sign in", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", {
      name: "Create account · Free trial",
      exact: true,
    }),
  ).toBeVisible();
  await page
    .getByRole("button", {
      name: "Connect a local or Community shop",
      exact: true,
    })
    .click();
  await expect(page.getByTestId("server-input")).toHaveCount(0);
  await page.getByTestId("manual-server").click();
  await expect(
    page.getByRole("textbox", { name: "Username", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("textbox", { name: "Password", exact: true }),
  ).toHaveCount(0);
  await page.getByTestId("server-input").fill("192.168.50.4:5555");
  await page.getByTestId("choose-server-next").click();
  await expect(page.getByTestId("selected-server")).toContainText(
    "http://192.168.50.4:5555/api",
  );
  await expect(page.getByTestId("server-input")).toHaveCount(0);
  await expect(
    page.getByRole("textbox", { name: "Username", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("textbox", { name: "Password", exact: true })
    .fill("not-submitted");
  await page.getByRole("button", { name: "Pairing code", exact: true }).click();
  await expect(
    page.getByRole("textbox", { name: "Pairing code", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("textbox", { name: "Username", exact: true }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(
    page.getByRole("textbox", { name: "Password", exact: true }),
  ).toHaveValue("");
  await page.setViewportSize({ width: 320, height: 740 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBeTruthy();
  await page
    .getByRole("button", { name: "Change server", exact: true })
    .click();
  await expect(
    page.getByRole("textbox", { name: "Username", exact: true }),
  ).toHaveCount(0);
  await expect(page.getByTestId("manual-server")).toBeVisible();
});
test("unreachable or incompatible servers never reveal sign-in fields", async ({
  page,
}) => {
  await page.route("http://192.168.50.4:5555/api/runtime-info", (route) =>
    route.fulfill({
      json: {
        edition: "community",
        apiSchema: 1,
        features: { mobilePosV1: false },
      },
    }),
  );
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
  await expect(
    page.getByRole("textbox", { name: "Username", exact: true }),
  ).toHaveCount(0);
  await expect(page.getByTestId("server-input")).toBeVisible();
});
test("PIN locks the till without losing its cart and rejects a wrong PIN", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByTestId("start-training").click();
  await page.getByTestId("item-coffee").click();
  await page.getByRole("tab", { name: "Menu", exact: true }).click();
  await page.getByText("Set unlock PIN", { exact: true }).click();
  await page.getByRole("textbox", { name: "PIN", exact: true }).fill("4829");
  await page
    .getByRole("textbox", { name: "Confirm PIN", exact: true })
    .fill("4829");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByTestId("view-cart")).toContainText("35");
  await page.getByRole("tab", { name: "Menu", exact: true }).click();
  await page.getByRole("button", { name: "Lock now", exact: true }).click();
  await expect(
    page.getByRole("tab", { name: "Sell", exact: true }),
  ).toHaveCount(0);
  await page.getByRole("textbox", { name: "PIN", exact: true }).fill("9871");
  await page.getByRole("button", { name: "Unlock", exact: true }).click();
  await expect(
    page.getByText("Incorrect PIN. Try again.", { exact: true }),
  ).toBeVisible();
  await page.getByRole("textbox", { name: "PIN", exact: true }).fill("4829");
  await page.getByRole("button", { name: "Unlock", exact: true }).click();
  await expect(
    page.getByRole("tab", { name: "Sell", exact: true }),
  ).toBeVisible();
  await page.getByRole("tab", { name: "Sell", exact: true }).click();
  await expect(page.getByTestId("view-cart")).toContainText("35");
});
test("startup failure shows a diagnostic and can retry without clearing data", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const open = IDBFactory.prototype.open;
    let first = true;
    IDBFactory.prototype.open = function (
      this: IDBFactory,
      ...args: Parameters<IDBFactory["open"]>
    ) {
      if (first) {
        first = false;
        throw new Error("simulated storage failure");
      }
      return open.apply(this, args);
    };
  });
  await page.goto("/");
  await expect(page.getByText("STARTUP-DB", { exact: true })).toBeVisible();
  await expect(page.getByRole("progressbar")).toHaveCount(0);
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(page.getByTestId("start-training")).toBeVisible();
});
test("offline cash sale survives reload, quick codes remain internal, and languages preserve cart", async ({
  page,
  context,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await page.getByTestId("start-training").click();
  await page.getByTestId("item-coffee").click();
  await page.getByTestId("all-items").click();
  await page.getByTestId("item-sandwich").click();
  await expect(page.getByTestId("view-cart")).toContainText("115");
  await page.reload();
  await expect(page.getByTestId("view-cart")).toContainText("115");
  await expect(page.getByTestId("item-coffee")).not.toContainText("11");
  await context.setOffline(true);
  await page.getByTestId("view-cart").click();
  await page.getByTestId("take-payment").click();
  await page.getByRole("button", { name: "Cash · ₹115", exact: true }).click();
  await page.getByTestId("cash-received").fill("200");
  await expect(page.getByText("₹85", { exact: true })).toBeVisible();
  await page.getByTestId("finish-cash").click();
  await expect(page.getByRole("heading", { name: "Sale saved" })).toBeVisible();
  await context.setOffline(false);
  await page.reload();
  await page.getByRole("tab", { name: "Receipts", exact: true }).click();
  await expect(page.getByText("₹115", { exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "Sell", exact: true }).click();
  await page.getByRole("tab", { name: "Menu", exact: true }).click();
  await page.getByRole("button", { name: "Enter item quick code" }).click();
  await page
    .getByRole("textbox", { name: "Quick code", exact: true })
    .fill("12");
  await page.getByRole("button", { name: "Add item", exact: true }).click();
  await expect(page.getByTestId("view-cart")).toContainText("25");
  await page.getByRole("tab", { name: "Menu", exact: true }).click();
  await page.getByText("Language", { exact: true }).click();
  await expect(page.getByRole("radio")).toHaveCount(18);
  await page.getByRole("radio").filter({ hasText: "தமிழ்" }).click();
  await expect(
    page.getByRole("radio").filter({ hasText: "தமிழ்" }),
  ).toBeChecked();
  await page.reload();
  await expect(
    page.getByRole("tab", { name: "விற்பனை", exact: true }),
  ).toBeVisible();
  await expect(page.getByTestId("view-cart")).toContainText("25");
  expect(errors).toEqual([]);
});

test("Arabic direction and labels persist on a narrow phone", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByTestId("start-training").click();
  await page.getByRole("tab", { name: "Menu", exact: true }).click();
  await page.getByText("Language", { exact: true }).click();
  const arabic = page.getByRole("radio").filter({ hasText: "العربية" });
  await arabic.click();
  await expect(arabic).toBeChecked();
  await page.reload();
  await expect(
    page.getByRole("tab", { name: "البيع", exact: true }),
  ).toBeVisible();
  await page.setViewportSize({ width: 320, height: 740 });
  expect(
    await page
      .getByTestId("view-cart")
      .evaluate((el) => getComputedStyle(el).direction),
  ).toBe("rtl");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBeTruthy();
  await page.screenshot({ path: "test-results/sell-arabic.png" });
});
test("quick amount keeps digits, edits and cents entered before the next render", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByTestId("start-training").click();
  await page
    .getByRole("button", { name: "Custom amount", exact: true })
    .click();
  const one = page.getByRole("button", { name: "1", exact: true });
  // Dispatch all presses in one task to exercise batched state updates.
  await one.evaluate(() => {
    const keys = [...document.querySelectorAll<HTMLElement>('[role="button"]')];
    for (const label of [
      "1",
      "2",
      "3",
      ".",
      ".",
      "4",
      "9",
      "Remove one",
      "5",
      "6",
    ]) {
      const button = keys.find((k) => k.getAttribute("aria-label") === label);
      if (!button) throw Error("Missing key " + label);
      button.click();
    }
  });
  await expect(page.getByTestId("quick-amount")).toHaveValue("123.45");
  const total = page.getByText("Total", { exact: true }).locator("..");
  await expect(total.getByText("₹123.45", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Add item", exact: true }).click();
  await expect(page.getByTestId("take-payment")).toContainText("₹123.45");
  await page.getByTestId("take-payment").click();
  await page
    .getByRole("button", { name: "Cash · ₹123.45", exact: true })
    .click();
  await page.getByTestId("cash-received").fill("200");
  await expect(page.getByText("₹76.55", { exact: true })).toBeVisible();
  await page.getByTestId("finish-cash").click();
  await expect(page.getByRole("heading", { name: "Sale saved" })).toBeVisible();
  await expect(page.getByText("₹123.45", { exact: true })).toBeVisible();
});

test("quick amount, hold and resume keep correct amount", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("start-training").click();
  await page
    .getByRole("button", { name: "Custom amount", exact: true })
    .click();
  await page.getByRole("button", { name: "1", exact: true }).click();
  await page.getByRole("button", { name: "5", exact: true }).click();
  await page.getByRole("button", { name: "0", exact: true }).click();
  await page.getByRole("button", { name: "Add item", exact: true }).click();
  await page.getByTestId("hold-label").fill(" Table 7 ");
  // Check every rendered total, including the first frame before storage settles.
  const watch = await page.evaluateHandle(() => {
    const totals = new Set<string>();
    const observer = new MutationObserver(() => {
      const charge = document.querySelector('[data-testid="take-payment"]');
      if (charge) totals.add(charge.textContent ?? "");
    });
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
    });
    return { observer, totals };
  });
  await page.getByRole("button", { name: "Hold sale", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Held sales", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Table 7", { exact: true })).toBeVisible();
  await page.getByText("₹150", { exact: true }).click();
  await expect(page.getByTestId("hold-label")).toHaveValue("Table 7");
  expect(
    await watch.evaluate(({ observer, totals }) => {
      observer.disconnect();
      return [...totals];
    }),
  ).toEqual(["Charge · ₹150"]);
  await watch.dispose();
  await expect(
    page.getByRole("button", { name: "Charge · ₹150", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: /Add customer/ }).click();
  await page
    .getByRole("textbox", { name: "Name", exact: true })
    .fill("Test buyer");
  await page.getByRole("textbox", { name: /Phone/ }).fill("00001234");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Test buyer", exact: true }),
  ).toBeVisible();
  await expect(page.getByTestId("hold-label")).not.toBeFocused();
  await expect(page.getByTestId("hold-label")).toHaveValue("Table 7");
  await page.getByRole("button", { name: "Test buyer", exact: true }).click();
  await page.getByRole("textbox", { name: "Name", exact: true }).fill("Test");
  await page.getByText("Test buyer", { exact: true }).click();
  await expect(page.getByTestId("take-payment")).toBeVisible();
  await expect(page.getByTestId("hold-label")).not.toBeFocused();
  await page.setViewportSize({ width: 320, height: 740 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBeTruthy();
});

test("locked till can sign out without a PIN when no sales or carts are pending", async ({
  page,
}) => {
  await page.goto("/");
  await expect(
    page.getByText("Posnic Cloud account", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Your own server", { exact: true }),
  ).toBeVisible();
  await page.getByTestId("start-training").click();
  await page.getByRole("tab", { name: "Menu", exact: true }).click();
  await page.getByText("Set unlock PIN", { exact: true }).click();
  await page.getByRole("textbox", { name: "PIN", exact: true }).fill("4829");
  await page
    .getByRole("textbox", { name: "Confirm PIN", exact: true })
    .fill("4829");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByTestId("item-coffee")).toBeVisible({ timeout: 15000 });
  await page.getByRole("tab", { name: "Menu", exact: true }).click();
  await page.getByRole("button", { name: "Lock now", exact: true }).click();
  await page
    .getByRole("button", { name: "Sign out / switch user", exact: true })
    .click();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Sign in", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Unlock", exact: true }),
  ).toHaveCount(0);
});
test("unsupported camera permissions do not interrupt checkout or prompt on startup", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "permissions", {
      configurable: true,
      value: {
        query: async () => {
          throw new DOMException(
            "Camera query unavailable",
            "NotSupportedError",
          );
        },
      },
    });
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: async () => {
          document.documentElement.dataset.prompted = "yes";
          throw new DOMException("Camera unavailable", "NotAllowedError");
        },
      },
    });
  });
  await page.goto("/");
  await page.getByTestId("start-training").click();
  await page.getByTestId("item-coffee").click();
  await expect(page.getByTestId("view-cart")).toContainText("35");
  expect(
    await page.evaluate(() => document.documentElement.dataset.prompted),
  ).toBeUndefined();
  expect(errors).toEqual([]);
});

test("blocked camera access explains recovery and keeps the basket", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await page.getByTestId("start-training").click();
  await page.getByTestId("item-coffee").click();
  const scan = page.getByRole("button", {
    name: "Scan item barcode",
    exact: true,
  });
  await scan.click();
  const warning = page.getByText(/Allow camera access in settings/);
  if (!(await warning.isVisible())) {
    await page
      .getByRole("button", { name: "Allow camera", exact: true })
      .click();
  }
  try {
    await expect(warning).toBeVisible();
  } finally {
    await page.screenshot({ path: "test-results/blocked-camera.png" });
  }
  await expect(page.locator("video")).toHaveCount(0);
  await context.grantPermissions(["camera"]);
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const video = document.createElement("canvas");
      video.width = 320;
      video.height = 240;
      const stream = video.captureStream(15);
      video.getContext("2d")!.fillRect(0, 0, 320, 240);
      return stream;
    };
  });
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(page.locator("video")).toBeVisible();
  await expect(warning).toHaveCount(0);
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(page.locator("video")).toHaveCount(0);
  await expect(page.getByTestId("view-cart")).toContainText("35");
  await page.reload();
  await expect(page.getByTestId("view-cart")).toContainText("35");
});
for (const width of [320, 390]) {
  test(
    "quick code keys stay in place while entering, matching and clearing at " +
      width,
    async ({ page }) => {
      await page.setViewportSize({ width, height: width === 320 ? 640 : 844 });
      await page.goto("/");
      await page.getByTestId("start-training").click();
      await page.getByRole("tab", { name: "Menu", exact: true }).click();
      await page.getByRole("button", { name: "Enter item quick code" }).click();
      const key = (name: string) =>
        page.getByRole("button", { name, exact: true });
      const field = page.getByRole("textbox", {
        name: "Quick code",
        exact: true,
      });
      const add = key("Add item");
      const position = () => key("2").boundingBox();
      await expect(key("2")).toBeVisible();
      const before = await position();
      const actionPosition = await add.boundingBox();
      await page.screenshot({
        path: "test-results/code-" + width + "-empty.png",
      });
      await key("0").click();
      await expect(
        page.getByText("No matching item", { exact: true }),
      ).toBeVisible();
      await page.screenshot({
        path: "test-results/code-" + width + "-typing.png",
      });
      expect(await position()).toEqual(before);
      await key("0").click();
      await key("1").click();
      await key("2").click();
      await expect(field).toHaveValue("0012");
      await expect(add).toBeDisabled();
      await key("Clear").click();
      await expect(field).toHaveValue("");
      expect(await position()).toEqual(before);
      await key("1").click();
      await expect(
        page.getByText("No matching item", { exact: true }),
      ).toBeVisible();
      await key("2").click();
      await expect(add).toBeEnabled();
      expect(await position()).toEqual(before);
      await page.screenshot({
        path: "test-results/code-" + width + "-match.png",
      });
      expect(await add.boundingBox()).toEqual(actionPosition);
      await expect(add).toBeInViewport({ ratio: 1 });
      await field.fill("12abc");
      await expect(
        page.getByText("Use up to six digits for the quick code."),
      ).toBeVisible();
      await expect(add).toBeDisabled();
      await field.fill("1234567");
      await expect(add).toBeDisabled();
      await field.fill("12");
      await expect(add).toBeEnabled();
      await key("Remove one").click();
      await expect(add).toBeDisabled();
      await key("2").click();
      await add.click();
      await expect(page.getByTestId("view-cart")).toContainText("25");
    },
  );
}

for (const code of ["kn", "ar"] as const) {
  test(
    "Clear fits and keypad digits keep their order in " + code,
    async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 640 });
      const { languages } = await import("../../src/i18n/registry");
      const { translator } = await import("../../src/i18n");
      const t = translator(code);
      await page.goto("/");
      await page.getByRole("button", { name: "Language", exact: true }).click();
      const choice = page
        .getByRole("radio")
        .filter({ hasText: languages.find((l) => l.code === code)!.name });
      await choice.click();
      // The radio is checked after the saved language is committed.
      await expect(choice).toBeChecked();
      await page.reload();
      await page.getByTestId("start-training").click();
      const key = (name: string) =>
        page.getByRole("button", { name, exact: true });
      await page.getByRole("tab", { name: t("tillMenu"), exact: true }).click();
      await key(t("code")).click();
      await expect(key("1")).toBeVisible();
      expect((await key("1").boundingBox())!.x).toBeLessThan(
        (await key("2").boundingBox())!.x,
      );
      expect(
        await key(t("clear")).evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBe(0);
      await key(t("clear")).click();
    },
  );
}
for (const code of ["ar", "en"] as const) {
  test(
    "directional checkout icons follow the selected language in " + code,
    async ({ page }) => {
      const { translator } = await import("../../src/i18n");
      const t = translator(code);
      const glyphs = require("@expo/vector-icons/build/vendor/react-native-vector-icons/glyphmaps/Feather.json");
      const backIcon = String.fromCodePoint(
        glyphs[code === "ar" ? "arrow-right" : "arrow-left"],
      );
      const nextIcon = String.fromCodePoint(
        glyphs[code === "ar" ? "arrow-left" : "arrow-right"],
      );
      const back = page.getByRole("button", { name: t("back"), exact: true });
      await page.setViewportSize({ width: 320, height: 740 });
      await page.goto("/");
      await page.getByTestId("start-training").click();
      await page.getByTestId("item-coffee").click();
      if (code === "ar") {
        await page.getByRole("tab", { name: "Menu", exact: true }).click();
        await page.getByText("Language", { exact: true }).click();
        const option = page.getByRole("radio").filter({ hasText: "العربية" });
        await option.click();
        await expect(option).toBeChecked();
        await page.getByRole("tab", { name: t("sell"), exact: true }).click();
      }
      const basket = page.getByTestId("view-cart");
      await expect(basket).toBeEnabled();
      await page.screenshot({
        path: test.info().outputPath(code + "-sell.png"),
      });
      await expect.soft(basket).toContainText(nextIcon, { timeout: 1000 });
      await basket.click();
      await expect(page.getByTestId("take-payment")).toBeVisible();
      await page.screenshot({
        path: test.info().outputPath(code + "-basket.png"),
      });
      await expect.soft(back).toContainText(backIcon, { timeout: 1000 });
      await page.getByTestId("take-payment").click();
      const cash = page.getByRole("button", {
        name: new RegExp("^" + t("cash") + " ·"),
      });
      await expect(cash).toBeVisible();
      await page.screenshot({
        path: test.info().outputPath(code + "-payment.png"),
      });
      await expect.soft(back).toContainText(backIcon, { timeout: 1000 });
      await expect
        .soft(cash)
        .toContainText(
          String.fromCodePoint(
            glyphs[code === "ar" ? "chevron-left" : "chevron-right"],
          ),
          { timeout: 1000 },
        );
      await cash.click();
      await expect(page.getByTestId("finish-cash")).toBeEnabled();
      await expect.soft(back).toContainText(backIcon, { timeout: 1000 });
      await page.getByTestId("finish-cash").click();
      const receipt = await page.getByTestId("receipt-number").innerText();
      await page.getByRole("tab", { name: t("receipts"), exact: true }).click();
      await page.getByText(receipt, { exact: true }).click();
      await expect(page.getByTestId("receipt-number")).toHaveText(receipt);
      await page.screenshot({
        path: test.info().outputPath(code + "-receipt.png"),
      });
      await expect.soft(back).toContainText(backIcon, { timeout: 1000 });
      await back.click();
      await expect(
        page.getByRole("heading", { name: t("receipts"), exact: true }),
      ).toBeVisible();
    },
  );
}
