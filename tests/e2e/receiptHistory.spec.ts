import { test, expect } from "@playwright/test";

test("rapid additions survive reload and receipt search reaches the oldest page", async ({
  page,
}) => {
  await page.goto("/");
  const id = (name: string) => page.getByTestId(name);
  await id("start-training").click();
  await id("item-coffee").evaluate((el) => {
    for (let i = 0; i < 10; i++) (el as HTMLElement).click();
  });
  await expect(id("view-cart")).toContainText("350");
  await page.reload();
  await expect(id("view-cart")).toContainText("350");
  await id("view-cart").click();
  await id("take-payment").click();
  await page.getByRole("button", { name: /^Cash / }).click();
  await id("finish-cash").click();
  await expect(id("receipt-number")).toBeVisible();
  // Copy a real training receipt so that the history includes the same fields as a new sale.
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open("posnic-preview");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction("records", "readwrite");
          const store = tx.objectStore("records");
          const row = store.getAll(
            IDBKeyRange.bound("sale:", "sale:\uffff"),
            1,
          );
          row.onsuccess = () => {
            if (!row.result.length) {
              tx.abort();
              return;
            }
            for (let n = 0; n < 1000; n++) {
              const id = "history" + n;
              store.put(
                {
                  ...row.result[0],
                  id,
                  receipt: "LOAD-" + n,
                  createdAt: new Date(
                    Date.now() - 60000 - n * 1000,
                  ).toISOString(),
                },
                "sale:" + id,
              );
            }
          };
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onabort = () => {
            db.close();
            reject(tx.error);
          };
        };
      }),
  );
  await page.reload();
  await page.getByRole("tab", { name: "Receipts", exact: true }).click();
  const receipt = (n: number) => page.getByText("LOAD-" + n, { exact: true });
  await expect(receipt(0)).toBeVisible();
  await expect(receipt(999)).toHaveCount(0);
  await page.getByRole("button", { name: "Next", exact: true }).first().click();
  await expect(receipt(0)).toHaveCount(0);
  await page
    .getByRole("button", { name: "Previous", exact: true })
    .first()
    .click();
  await expect(receipt(0)).toBeVisible();
  await page.getByRole("button", { name: "Next", exact: true }).first().click();
  await id("receipt-search").fill("does-not-exist");
  await expect(page.getByText(/No matching receipt/)).toBeVisible();
  await id("receipt-search").fill("load-999");
  await receipt(999).click();
  await expect(id("receipt-number")).toHaveText("LOAD-999");
});
