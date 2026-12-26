import { test, expect } from "@playwright/test";
test("suspended order reading stays hidden even with a saved draft", async ({
  page,
}) => {
  const calls: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/photo-orders/")) calls.push(r.url());
  });
  await page.goto("/");
  await page.getByTestId("start-training").click();
  await expect(page.getByTestId("item-coffee")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Photo tools", exact: true }),
  ).toHaveCount(0);
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open("posnic-preview");
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("records", "readwrite"),
        store = tx.objectStore("records");
      const r = store.get("shop");
      r.onsuccess = () => {
        const shop = r.result,
          scope = JSON.stringify([
            shop.mode,
            shop.id,
            shop.branchId,
            shop.staffId,
          ]);
        store.put(
          {
            id: "photo-test",
            scope,
            revision: 0,
            mode: "order",
            image: "",
            createdAt: new Date().toISOString(),
            lines: [
              {
                id: "row",
                text: "2 Filter coffee",
                query: "Filter coffee",
                quantity: 2,
                reviewed: false,
                excluded: false,
              },
            ],
          },
          "photo:" + scope,
        );
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  });
  await page.reload();
  await expect(page.getByTestId("item-coffee")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Photo tools", exact: true }),
  ).toHaveCount(0);
  expect(calls).toEqual([]);
});

test("suspended order entry never asks for camera access", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: async () => {
          document.body.dataset.cameraRequested = "yes";
          throw new DOMException("Camera blocked", "NotAllowedError");
        },
      },
    });
  });
  await page.goto("/");
  await page.getByTestId("start-training").click();
  await expect(page.getByTestId("item-coffee")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Photo tools", exact: true }),
  ).toHaveCount(0);
  expect(
    await page.evaluate(() => document.body.dataset.cameraRequested),
  ).toBeUndefined();
});
