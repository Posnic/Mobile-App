import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyProduct } from "../src/domain/product";
import { Repository } from "../src/data/repository";
import type { Storage, Change } from "../src/data/storage";
import { trainingItems, trainingShop } from "../src/data/training";
import { SyncWorker } from "../src/services/sync";
import { credentials } from "../src/platform/credentials";
import { ApiError, PosnicApi } from "../src/services/api";
import { receiptHtml } from "../src/services/receipt";

class MemoryStore implements Storage {
  records = new Map<string, unknown>();
  fail = false;
  async get<T>(key: string) {
    return structuredClone(this.records.get(key) ?? null) as T | null;
  }
  async list<T>(prefix: string) {
    return [...this.records.entries()]
      .filter(([key]) => key.startsWith(prefix))
      .map(([, v]) => structuredClone(v) as T);
  }
  async batch(changes: Change[]) {
    const next = new Map(this.records);
    for (const change of changes) {
      if (change.value === null) next.delete(change.key);
      else next.set(change.key, structuredClone(change.value));
    }
    if (this.fail) throw new Error("disk full");
    this.records = next;
  }
}
function setup() {
  const storage = new MemoryStore();
  let sequence = 0;
  const repo = new Repository(
    storage,
    () => `id-${++sequence}`,
    () => 1000,
  );
  return { storage, repo };
}
test("checkout freezes device receipt wording before profile changes and reprints keep it", async () => {
  const { repo, storage } = setup();
  await repo.startTraining();
  await repo.addItem(trainingItems[0]!);
  const state = await repo.load();
  const sale = await repo.checkout(state.cart.id, {
    method: "cash",
    received: 5000,
    change: 0,
  });
  assert.ok(sale.receiptWording?.values.total);
  const html = receiptHtml(sale, "Shop", () => "Changed wording");
  assert.ok(html.includes(sale.receiptWording!.values.total!));
  assert.ok(!html.includes("Changed wording"));
  const restored = new Repository(
    storage,
    () => "unused",
    () => 1000,
  );
  assert.deepEqual(
    (await restored.load()).sales[0]!.receiptWording,
    sale.receiptWording,
  );
});

test("cloud confirmation is separate from local acceptance and cannot acknowledge an unuploaded or foreign receipt", async () => {
  const { repo } = setup();
  await repo.pair(
    {
      ...trainingShop,
      mode: "live",
      baseUrl: "https://shop.example/api",
      capabilities: { ...trainingShop.capabilities, saleSync: true },
    },
    trainingItems,
  );
  await repo.addItem(trainingItems[0]!);
  const sale = await repo.checkout((await repo.load()).cart.id, {
    method: "cash",
    received: 5000,
    change: 0,
  });
  const proof = {
    id: sale.id,
    serverId: "server-one",
    receivedAt: new Date().toISOString(),
  };
  await assert.rejects(repo.confirmCloud([proof]), /invalidServer/);
  assert.equal((await repo.load()).outbox.length, 1);
  await repo.acknowledge(sale.id, proof.serverId);
  assert.equal((await repo.load()).sales[0]!.cloudReceivedAt, undefined);
  await assert.rejects(
    repo.confirmCloud([{ ...proof, serverId: "other" }]),
    /invalidServer/,
  );
  await repo.confirmCloud([proof]);
  assert.equal((await repo.load()).sales[0]!.cloudReceivedAt, proof.receivedAt);
  assert.equal((await repo.load()).outbox.length, 0);
});
test("checkout survives repository recreation and repeated checkout returns same receipt", async () => {
  const { repo, storage } = setup();
  await repo.startTraining();
  await repo.addItem(trainingItems[0]!);
  const cart = (await repo.load()).cart;
  const [a, b] = await Promise.all([
    repo.checkout(cart.id, { method: "cash", received: 5000, change: 999 }),
    repo.checkout(cart.id, { method: "cash", received: 5000, change: 999 }),
  ]);
  assert.equal(a.id, b.id);
  assert.equal(a.payment.method, "cash");
  assert.equal(a.payment.method === "cash" && a.payment.change, 1500);
  const reboot = new Repository(storage, () => "restart");
  const data = await reboot.load();
  assert.equal(data.sales.length, 1);
  assert.equal(data.cart.lines.length, 0);
  assert.equal(data.outbox.length, 0);
});
test("failed commit retains cart and creates neither sale nor outbox", async () => {
  const { repo, storage } = setup();
  await repo.startTraining();
  await repo.addItem(trainingItems[0]!);
  const cart = (await repo.load()).cart;
  storage.fail = true;
  await assert.rejects(() =>
    repo.checkout(cart.id, { method: "cash", received: 5000, change: 0 }),
  );
  storage.fail = false;
  const data = await repo.load();
  assert.equal(data.cart.id, cart.id);
  assert.equal(data.cart.lines.length, 1);
  assert.equal(data.sales.length, 0);
});
test("underpayment, denied action, duplicate code and expired offline grant do not mutate sales", async () => {
  const { repo, storage } = setup();
  await repo.startTraining();
  await repo.addItem(trainingItems[0]!);
  const state = await repo.load();
  await assert.rejects(
    () =>
      repo.checkout(state.cart.id, { method: "cash", received: 1, change: 0 }),
    /insufficientCash/,
  );
  await assert.rejects(
    () => repo.createItem({ ...trainingItems[0]!, id: "other" }),
    /duplicateCode/,
  );
  await storage.batch([
    {
      key: "shop",
      value: { ...trainingShop, offlineUntil: "1970-01-01T00:00:00Z" },
    },
  ]);
  await assert.rejects(
    () =>
      repo.checkout(state.cart.id, {
        method: "cash",
        received: 5000,
        change: 0,
      }),
    /grantExpired/,
  );
  assert.equal((await repo.load()).sales.length, 0);
});
test("hold and resume preserve cart and refuse to overwrite another cart", async () => {
  const { repo } = setup();
  await repo.startTraining();
  await repo.addItem(trainingItems[0]!);
  const id = (await repo.load()).cart.id;
  await repo.hold();
  await repo.addItem(trainingItems[1]!);
  await assert.rejects(() => repo.resume(id), /cartNotEmpty/);
  await repo.hold();
  await repo.resume(id);
  assert.equal((await repo.load()).cart.lines[0]?.name, "Filter coffee");
});
test("live sale and outbox commit together; transient retry preserves authority and identifier", async () => {
  const { repo } = setup();
  await repo.pair(
    {
      ...trainingShop,
      mode: "live",
      baseUrl: "https://shop.example/api",
      capabilities: { ...trainingShop.capabilities, saleSync: true },
    },
    trainingItems,
  );
  await repo.addItem(trainingItems[0]!);
  const cart = (await repo.load()).cart;
  const sale = await repo.checkout(cart.id, {
    method: "cash",
    received: 5000,
    change: 0,
  });
  assert.equal((await repo.load()).outbox.length, 1);
  let calls = 0;
  const worker = new SyncWorker(repo, (url) => ({
    upload: async (sent) => {
      assert.equal(url, "https://shop.example/api");
      assert.equal(sent.id, sale.id);
      calls++;
      throw new ApiError("networkError");
    },
  }));
  await Promise.all([worker.run(), worker.run()]);
  assert.equal(calls, 1);
  const pending = (await repo.load()).outbox[0]!;
  assert.equal(pending.attempts, 1);
  assert.equal(pending.state, "pending");
});
test("successful sync acknowledges once; permanent rejection keeps paid receipt in review", async () => {
  const { repo } = setup();
  await repo.pair(
    {
      ...trainingShop,
      mode: "live",
      baseUrl: "https://shop.example/api",
      capabilities: { ...trainingShop.capabilities, saleSync: true },
    },
    trainingItems,
  );
  await repo.addItem(trainingItems[0]!);
  let cart = (await repo.load()).cart;
  await repo.checkout(cart.id, { method: "cash", received: 5000, change: 0 });
  await new SyncWorker(repo, () => ({
    upload: async (sale) => ({
      saleId: sale.id,
      serverId: "remote1",
      shopId: sale.shopId,
      branchId: sale.branchId,
    }),
  })).run();
  assert.equal((await repo.load()).outbox.length, 0);
  await repo.addItem(trainingItems[0]!);
  cart = (await repo.load()).cart;
  await repo.checkout(cart.id, { method: "cash", received: 5000, change: 0 });
  await new SyncWorker(repo, () => ({
    upload: async () => {
      throw new ApiError("permissionDenied", 403);
    },
  })).run();
  assert.equal((await repo.load()).outbox[0]?.state, "review");
  assert.ok((await repo.load()).sales.some((s) => s.sync === "review"));
});
test("receipt escapes merchant and item markup", async () => {
  const { repo } = setup();
  await repo.startTraining();
  await repo.addQuick(100, "<script>alert(1)</script>");
  const cart = (await repo.load()).cart;
  const sale = await repo.checkout(cart.id, {
    method: "cash",
    received: 100,
    change: 0,
  });
  const html = receiptHtml(sale, "<img onerror=x>", (x) => x);
  assert.ok(!html.includes("<script>"));
  assert.match(html, /&lt;img/);
  assert.ok(html.includes(sale.receiptWording!.values.trainingReceipt!));
});

test("catalogue refresh is atomic, tenant pinned, and preserves cart price snapshots", async () => {
  const { repo, storage } = setup();
  const shop = {
    ...trainingShop,
    mode: "live" as const,
    baseUrl: "https://shop.example/api",
  };
  await repo.pair(shop, trainingItems);
  await repo.addItem(trainingItems[0]!);
  const changed = { ...trainingItems[0]!, price: 9900 };
  await assert.rejects(
    () => repo.refreshCatalogue({ ...shop, branchId: "other" }, [changed]),
    /invalidServer/,
  );
  storage.fail = true;
  await assert.rejects(
    () => repo.refreshCatalogue(shop, [changed]),
    /disk full/,
  );
  storage.fail = false;
  assert.equal((await repo.load()).items.length, trainingItems.length);
  await repo.refreshCatalogue({ ...shop, snapshotVersion: "next" }, [changed]);
  const state = await repo.load();
  assert.equal(state.items.length, 1);
  assert.equal(state.items[0]?.price, 9900);
  assert.equal(state.cart.lines[0]?.price, 3500);
  assert.equal(state.shop?.snapshotVersion, "next");
  await assert.rejects(repo.addItem(trainingItems[0]!), /catalogueChanged/);
  await assert.rejects(repo.addItem(trainingItems[1]!), /catalogueChanged/);
  await repo.addItem(changed);
  const updated = await repo.load();
  assert.deepEqual(
    updated.cart.lines.map((line) => line.price),
    [3500, 9900],
  );
});

test("leaving training clears only practice data and refuses live shops", async () => {
  const { repo } = setup();
  await repo.startTraining();
  await repo.settings({ locale: "ta", printer: "system", autoPrint: false });
  await repo.addItem(trainingItems[0]!);
  const cart = (await repo.load()).cart;
  await repo.checkout(cart.id, { method: "cash", received: 3500, change: 0 });
  await repo.leaveTraining();
  let state = await repo.load();
  assert.equal(state.shop, null);
  assert.equal(state.sales.length, 0);
  assert.equal(state.items.length, 0);
  assert.equal(state.settings.locale, "ta");
  await repo.pair({ ...trainingShop, mode: "live" }, trainingItems);
  await assert.rejects(() => repo.leaveTraining(), /permissionDenied/);
  state = await repo.load();
  assert.equal(state.items.length, trainingItems.length);
});

test("manual recovery bypasses backoff and a restarted worker sends the durable sale", async () => {
  const { repo, storage } = setup();
  await repo.pair(
    {
      ...trainingShop,
      mode: "live",
      baseUrl: "https://shop.example/api",
      capabilities: { ...trainingShop.capabilities, saleSync: true },
    },
    trainingItems,
  );
  await repo.addItem(trainingItems[0]!);
  const sale = await repo.checkout((await repo.load()).cart.id, {
    method: "cash",
    received: 5000,
    change: 0,
  });
  const entry = (await repo.load()).outbox[0]!;
  await storage.batch([
    {
      key: "outbox:" + entry.id,
      value: { ...entry, nextAttemptAt: Date.now() + 300000 },
    },
  ]);
  const reopened = new Repository(
    storage,
    () => "next-cart",
    () => 1000,
  );
  const worker = new SyncWorker(reopened, () => ({
    upload: async (sent) => ({
      saleId: sent.id,
      shopId: sent.shopId,
      branchId: sent.branchId,
      serverId: "remote",
    }),
  }));
  await worker.run();
  assert.equal((await reopened.load()).outbox.length, 1);
  await worker.run(true);
  assert.equal((await reopened.load()).outbox.length, 0);
  assert.equal(
    (await reopened.load()).sales.find((s) => s.id === sale.id)?.sync,
    "synced",
  );
});

test("offline till print survives restart and sale acknowledgement", async () => {
  const { repo, storage } = setup();
  await repo.pair(
    {
      ...trainingShop,
      mode: "live",
      baseUrl: "https://shop.example/api",
      capabilities: {
        ...trainingShop.capabilities,
        saleSync: true,
        tillPrint: true,
      },
    },
    trainingItems,
  );
  await repo.settings({ locale: "en", printer: "till", autoPrint: true });
  await repo.addItem(trainingItems[0]!);
  const sale = await repo.checkout((await repo.load()).cart.id, {
    method: "cash",
    received: 5000,
    change: 0,
  });
  const reopened = new Repository(storage, () => "next-cart");
  assert.equal((await reopened.load()).sales[0]?.tillPrint, "pending");
  await reopened.acknowledge(sale.id, "server-sale");
  assert.equal((await reopened.load()).sales[0]?.tillPrint, "pending");
  await reopened.queueTillPrint(sale.id, true);
  await reopened.queueTillPrint(sale.id);
  assert.equal((await reopened.load()).sales[0]?.tillPrint, "queued");
});

test("cart lines retain the issuing catalogue when prices refresh", async () => {
  const { repo } = setup();
  const shop = {
    ...trainingShop,
    mode: "live" as const,
    baseUrl: "https://shop.example/api",
    capabilities: { ...trainingShop.capabilities, saleSync: true },
  };
  await repo.pair(shop, trainingItems);
  await repo.addItem(trainingItems[0]!);
  await repo.refreshCatalogue(
    { ...shop, snapshotVersion: "new-catalogue" },
    trainingItems.map((i) => ({ ...i, price: i.price + 100 })),
  );
  const sale = await repo.checkout((await repo.load()).cart.id, {
    method: "cash",
    received: 5000,
    change: 0,
  });
  assert.equal(sale.snapshotVersion, "new-catalogue");
  assert.equal(sale.cart.lines[0]?.snapshotVersion, shop.snapshotVersion);
  assert.equal(sale.cart.lines[0]?.price, trainingItems[0]!.price);
});

test("sign-out refuses unpaid work and archives acknowledged receipts without exposing them to the next user", async () => {
  const { repo, storage } = setup();
  await repo.pair(
    {
      ...trainingShop,
      mode: "live",
      baseUrl: "https://shop.example/api",
      capabilities: { ...trainingShop.capabilities, saleSync: true },
    },
    trainingItems,
  );
  await repo.addItem(trainingItems[0]!);
  await assert.rejects(() => repo.signOut(), /signOutCart/);
  const sale = await repo.checkout((await repo.load()).cart.id, {
    method: "cash",
    received: 5000,
    change: 0,
  });
  await assert.rejects(() => repo.signOut(), /signOutPending/);
  assert.equal((await repo.load()).outbox.length, 1);
  await repo.acknowledge(sale.id, "server-id");
  await repo.signOut();
  const state = await repo.load();
  assert.equal(state.shop, null);
  assert.equal(state.sales.length, 0);
  assert.equal((await storage.list("archive:")).length, 1);
});

test("revoked cart actions cannot be completed and denied mutations preserve the cart", async () => {
  const { repo, storage } = setup();
  await repo.startTraining();
  await repo.addQuick(100, "Extra");
  const before = await repo.load();
  await storage.batch([
    {
      key: "shop",
      value: {
        ...before.shop,
        permissions: {
          ...before.shop!.permissions,
          quickSale: false,
          voidLine: false,
        },
      },
    },
  ]);
  await assert.rejects(
    () => repo.quantity(before.cart.lines[0]!.id, -1),
    /permissionDenied/,
  );
  await assert.rejects(
    () =>
      repo.checkout(before.cart.id, {
        method: "cash",
        received: 100,
        change: 0,
      }),
    /permissionDenied/,
  );
  assert.deepEqual((await repo.load()).cart, before.cart);
  await storage.batch([
    {
      key: "shop",
      value: {
        ...before.shop,
        permissions: { ...before.shop!.permissions, sell: false },
      },
    },
  ]);
  await assert.rejects(() => repo.hold(), /permissionDenied/);
  await assert.rejects(() => repo.resume("anything"), /permissionDenied/);
});

test("customer permission is rechecked at checkout and printing defaults to denied", async () => {
  const { repo, storage } = setup();
  await repo.startTraining();
  await repo.addItem(trainingItems[0]!);
  await repo.customer("Customer", "123");
  const state = await repo.load();
  await storage.batch([
    {
      key: "shop",
      value: {
        ...state.shop,
        permissions: {
          ...state.shop!.permissions,
          customerWrite: false,
          receiptPrint: undefined,
        },
      },
    },
  ]);
  await assert.rejects(
    () =>
      repo.checkout(state.cart.id, {
        method: "cash",
        received: 5000,
        change: 0,
      }),
    /permissionDenied/,
  );
  await assert.rejects(
    () => repo.queueTillPrint("receipt"),
    /permissionDenied/,
  );
  assert.equal((await repo.load()).sales.length, 0);
});

test("online authorization refusal suspends new actions without discarding paid offline sales", async () => {
  const { repo } = setup();
  await repo.pair(
    {
      ...trainingShop,
      mode: "live",
      baseUrl: "https://shop.example/api",
      capabilities: {
        ...trainingShop.capabilities,
        saleSync: true,
        aiAssist: true,
      },
    },
    trainingItems,
  );
  await repo.addItem(trainingItems[0]!);
  const state = await repo.load();
  await repo.checkout(state.cart.id, {
    method: "cash",
    received: 5000,
    change: 0,
  });
  let uploads = 0;
  const worker = new SyncWorker(repo, () => ({
    catalogue: async () => {
      throw new ApiError("permissionDenied", 403);
    },
    upload: async () => {
      uploads++;
      throw new Error("must not upload");
    },
  }));
  await assert.rejects(() => worker.run(), /permissionDenied/);
  assert.equal((await repo.load()).shop?.capabilities.aiAssist, false);
  assert.equal(uploads, 0);
  assert.equal((await repo.load()).outbox.length, 1);
  assert.equal((await repo.load()).sales.length, 1);
  await assert.rejects(
    () => repo.addItem(trainingItems[0]!),
    /permissionDenied/,
  );
});

test("transport failures preserve an unexpired offline grant", async () => {
  const { repo } = setup();
  await repo.pair(
    {
      ...trainingShop,
      mode: "live",
      baseUrl: "https://shop.example/api",
      capabilities: { ...trainingShop.capabilities, saleSync: true },
    },
    trainingItems,
  );
  await new SyncWorker(repo, () => ({
    catalogue: async () => {
      throw new ApiError("networkError", 0);
    },
    upload: async () => {
      throw new Error("no pending sales");
    },
  })).run();
  await repo.addItem(trainingItems[0]!);
  assert.equal((await repo.load()).cart.lines.length, 1);
});

test("UPC and EAN camera aliases are exact, checksum checked and collision safe", async () => {
  const { repo } = setup();
  const shop = {
    ...trainingShop,
    mode: "live" as const,
    baseUrl: "http://localhost:5555",
  };
  const upc = "012345678905",
    ean = "0" + upc;
  const item = { ...trainingItems[0]!, barcode: upc },
    other = { ...trainingItems[1]!, barcode: ean };
  await repo.pair(shop, [item]);
  assert.equal((await repo.scanItem(ean, "ean13")).id, item.id);
  await assert.rejects(repo.scanItem(ean), /noMatch/);
  await assert.rejects(repo.scanItem(ean, "code128"), /noMatch/);
  await repo.refreshCatalogue(shop, [other]);
  assert.equal((await repo.scanItem(upc, "upc_a")).id, other.id);
  await repo.refreshCatalogue(shop, [{ ...item, barcodes: [ean] }]);
  assert.equal((await repo.scanItem(ean, "ean13")).id, item.id);
  await repo.refreshCatalogue(shop, [item, other]);
  await assert.rejects(repo.scanItem(ean, "ean13"), /multipleMatches/);
  assert.equal((await repo.scanItem(ean)).id, other.id);
  await repo.refreshCatalogue(shop, [{ ...item, barcode: "012345678906" }]);
  await assert.rejects(repo.scanItem("0012345678906", "ean13"), /noMatch/);
  assert.equal((await repo.load()).cart.lines.length, 0);
});

test("scanner writes use the offline catalogue and the same current selling ACL", async () => {
  const { repo, storage } = setup();
  await repo.startTraining();
  await repo.scanProduct("POSNIC-DEMO-11");
  await repo.scanProduct("POSNIC-DEMO-11");
  const state = await repo.load();
  assert.equal(state.cart.lines[0]!.quantity, 2);
  await assert.rejects(() => repo.scanProduct("unknown-barcode"), /noMatch/);
  await storage.batch([
    {
      key: "shop",
      value: {
        ...state.shop,
        permissions: { ...state.shop!.permissions, sell: false },
      },
    },
  ]);
  await assert.rejects(
    () => repo.scanProduct("POSNIC-DEMO-11"),
    /permissionDenied/,
  );
  assert.deepEqual((await repo.load()).cart, state.cart);
});

test("catalogue freshness is durable and failed refresh cannot advance it", async () => {
  const { storage, repo } = setup();
  const shop = {
    ...trainingShop,
    mode: "live" as const,
    baseUrl: "http://localhost:5555",
  };
  await repo.pair(shop, trainingItems);
  assert.equal(
    (await repo.load()).catalogueUpdatedAt,
    new Date(1000).toISOString(),
  );
  const newer = new Repository(
    storage,
    () => "new-id",
    () => 2000,
  );
  storage.fail = true;
  await assert.rejects(
    newer.refreshCatalogue(shop, trainingItems),
    /disk full/,
  );
  assert.equal(
    (await newer.load()).catalogueUpdatedAt,
    new Date(1000).toISOString(),
  );
  storage.fail = false;
  await newer.refreshCatalogue(shop, trainingItems);
  assert.equal(
    (await newer.load()).catalogueUpdatedAt,
    new Date(2000).toISOString(),
  );
  await newer.signOut();
  assert.equal((await newer.load()).catalogueUpdatedAt, undefined);
});

test("weighed item requires an explicit quantity and reductions keep the void ACL", async () => {
  const { repo } = setup();
  const weighted = {
    ...trainingItems[0]!,
    quantityScale: 1000 as const,
    unit: "kg",
    price: 3500,
    taxBps: 0,
  };
  await repo.pair(
    {
      ...trainingShop,
      permissions: { ...trainingShop.permissions, voidLine: false },
    },
    [weighted],
  );
  await assert.rejects(repo.addItem(weighted), /invalidQuantity/);
  await assert.rejects(repo.addItem(weighted, -1), /invalidAmount/);
  await repo.addItem(weighted, 0.125);
  let state = await repo.load();
  assert.equal(state.cart.lines[0]?.quantity, 0.125);
  assert.equal(state.cart.lines[0]?.unit, "kg");
  await assert.rejects(
    repo.setQuantity(state.cart.lines[0]!.id, 0.1),
    /permissionDenied/,
  );
  await repo.addItem(weighted, 0.125);
  state = await repo.load();
  assert.equal(state.cart.lines[0]?.quantity, 0.25);
  const sale = await repo.checkout(state.cart.id, {
    method: "cash",
    received: 875,
    change: 0,
  });
  assert.equal(sale.total, 875);
  assert.match(
    receiptHtml(sale, "Shop", (s) => s),
    /0.25 kg/,
  );
});

test("favourites persist independently of the cart and stay scoped to cashier and branch", async () => {
  const { repo, storage } = setup();
  await repo.startTraining();
  await repo.toggleFavourite(trainingItems[0]!.id);
  const restarted = new Repository(
    storage,
    () => "restarted",
    () => 1000,
  );
  const saved = await restarted.load();
  assert.deepEqual(saved.favourites, [trainingItems[0]!.id]);
  assert.equal(saved.cart.lines.length, 0);
  assert.equal((await restarted.catalogue({ ids: saved.favourites })).total, 1);
  assert.equal((await restarted.catalogue({ ids: [] })).total, 0);
  await storage.batch([
    { key: "shop", value: { ...trainingShop, staffId: "other" } },
  ]);
  assert.deepEqual((await restarted.load()).favourites, []);
  await storage.batch([
    { key: "shop", value: { ...trainingShop, branchId: "other" } },
  ]);
  assert.deepEqual((await restarted.load()).favourites, []);
  await storage.batch([{ key: "shop", value: trainingShop }]);
  await restarted.toggleFavourite(trainingItems[0]!.id);
  assert.deepEqual((await restarted.load()).favourites, []);
  await assert.rejects(restarted.toggleFavourite("missing"), /notFound/);
});

test("synced disabled methods cannot check out, and confirmed card retains its tender", async () => {
  const { repo, storage } = setup();
  await repo.startTraining();
  const state = await repo.load();
  await storage.batch([
    { key: "shop", value: { ...state.shop, paymentMethods: ["card"] } },
  ]);
  await repo.addItem(trainingItems[0]!);
  const cart = (await repo.load()).cart;
  await assert.rejects(
    () => repo.checkout(cart.id, { method: "cash", received: 5000, change: 0 }),
    /unavailable/,
  );
  const sale = await repo.checkout(cart.id, {
    method: "card",
    status: "staff-confirmed",
    reference: "terminal-42",
  });
  assert.equal(sale.payment.method, "card");
  assert.equal((await repo.load()).cart.lines.length, 0);
});

const localConnection = {
  ...trainingShop,
  mode: "live" as const,
  baseUrl: "http://192.168.1.200:5555/api",
  capabilities: { ...trainingShop.capabilities, saleSync: true },
};
const internetConnection = {
  ...localConnection,
  baseUrl: "https://same-shop.posnic.io/api",
};
test("switching from the till to the internet keeps saved item drafts on their original server", async () => {
  const { repo } = setup();
  await repo.pair(localConnection, trainingItems);
  const draft = {
    id: "draft-on-till",
    submitted: false,
    form: {
      ...emptyProduct(),
      name: "Milk",
      barcode: "0123456789012",
      tracked: true,
      opening: "12",
    },
  };
  await repo.saveProductDraft(draft);
  await repo.switchConnection(internetConnection, trainingItems);
  assert.equal(await repo.productDraft(), null);
  const other = { ...draft, id: "pending-on-cloud", submitted: true };
  await repo.saveProductDraft(other);
  await repo.switchConnection(localConnection, trainingItems);
  assert.deepEqual(await repo.productDraft(), draft);
  await repo.switchConnection(internetConnection, trainingItems);
  assert.deepEqual(await repo.productDraft(), other);
});
test("connection switching isolates receipt history and restores it when returning", async () => {
  const { repo } = setup();
  await repo.pair(localConnection, trainingItems);
  await repo.addItem(trainingItems[0]!);
  const sale = await repo.checkout((await repo.load()).cart.id, {
    method: "cash",
    received: 5000,
    change: 0,
  });
  await assert.rejects(
    repo.switchConnection(internetConnection, trainingItems),
    /connectionPending/,
  );
  assert.equal((await repo.load()).outbox.length, 1);
  await repo.acknowledge(sale.id, "local-sale");
  await repo.switchConnection(internetConnection, trainingItems);
  assert.equal((await repo.load()).sales.length, 0);
  assert.deepEqual(await repo.connections(internetConnection), [
    internetConnection.baseUrl,
    localConnection.baseUrl,
  ]);
  await repo.switchConnection(localConnection, trainingItems);
  assert.equal((await repo.load()).sales[0]!.serverId, "local-sale");
  assert.equal((await repo.load()).outbox.length, 0);
});
test("switching rejects another identity or an unfinished basket without changing the active shop", async () => {
  const { repo } = setup();
  await repo.pair(localConnection, trainingItems);
  for (const field of ["id", "branchId", "staffId"] as const)
    await assert.rejects(
      repo.switchConnection(
        { ...internetConnection, [field]: "other" },
        trainingItems,
      ),
      /connectionWrongShop/,
    );
  await repo.addItem(trainingItems[0]!);
  await assert.rejects(
    repo.switchConnection(internetConnection, trainingItems),
    /connectionCart/,
  );
  assert.equal((await repo.load()).shop!.baseUrl, localConnection.baseUrl);
  assert.equal((await repo.load()).cart.lines.length, 1);
  // Expired-login recovery to the original authority is always allowed.
  await repo.switchConnection(localConnection, trainingItems);
  assert.equal((await repo.load()).cart.lines.length, 1);
});
test("a failed connection transaction leaves the original catalogue and history active", async () => {
  const { repo, storage } = setup();
  await repo.pair(localConnection, trainingItems);
  storage.fail = true;
  await assert.rejects(
    repo.switchConnection(internetConnection, []),
    /disk full/,
  );
  storage.fail = false;
  assert.equal((await repo.load()).shop!.baseUrl, localConnection.baseUrl);
  assert.ok((await repo.load()).items.length);
});

test("a delayed catalogue cannot replace data after switching away and back", async () => {
  const { repo } = setup();
  await repo.pair(localConnection, trainingItems);
  const generation = repo.catalogueGeneration();
  await repo.switchConnection(internetConnection, []);
  const fresh = { ...trainingItems[0]!, name: "Fresh local product" };
  await repo.switchConnection(localConnection, [fresh]);
  await repo.refreshCatalogue(localConnection, trainingItems, generation);
  assert.equal((await repo.load()).items[0]!.name, fresh.name);
  assert.equal((await repo.load()).items.length, 1);
});

test("late catalogue from a previous route cannot replace the selected route", async () => {
  const { repo } = setup();
  await repo.pair(localConnection, trainingItems);
  await repo.switchConnection(internetConnection, []);
  await assert.rejects(
    repo.refreshCatalogue(localConnection, trainingItems),
    /invalidServer/,
  );
  assert.equal((await repo.load()).shop!.baseUrl, internetConnection.baseUrl);
  assert.equal((await repo.load()).items.length, 0);
});

test("newly hidden products invalidate sales lookup without mutating existing basket", async () => {
  const { repo, storage } = setup();
  const shop = {
    ...trainingShop,
    mode: "live" as const,
    baseUrl: "https://shop.test/api",
    offlineUntil: new Date(9999999999).toISOString(),
    capabilities: { ...trainingShop.capabilities, saleSync: true },
  };
  const item = { ...trainingItems[0]!, barcodes: ["alternate-test"] };
  await repo.pair(shop, [item]);
  await repo.addItem(item);
  const cart = await storage.get<any>("cart");
  await repo.applyAvailability(shop, [{ ...item, active: false }]);
  assert.deepEqual(await storage.get("cart"), cart);
  await assert.rejects(
    repo.checkout(cart.id, { method: "cash", received: 99999999, change: 0 }),
    /no longer available/,
  );
  assert.deepEqual(await storage.get("cart"), cart);
  await repo.refreshCatalogue(shop, [item]);
  assert.equal((await storage.get<any>("item:" + item.id)).active, true);
});

test("a slow catalogue cannot undo a hide confirmed while it was downloading", async () => {
  const { repo, storage } = setup();
  const shop = {
    ...trainingShop,
    mode: "live" as const,
    baseUrl: "https://shop.test/api",
    offlineUntil: new Date(9999999999).toISOString(),
    capabilities: { ...trainingShop.capabilities, saleSync: true },
  };
  const item = trainingItems[0]!;
  await repo.pair(shop, [item]);
  await repo.addItem(item);
  const basket = await storage.get("cart");
  const worker = new SyncWorker(repo, () => ({
    catalogue: async () => {
      await repo.applyAvailability(shop, [{ ...item, active: false }]);
      return { shop, items: [item] };
    },
    upload: async () => {
      throw Error("no sales expected");
    },
  }));
  await worker.run();
  assert.equal((await storage.get<any>("item:" + item.id)).active, false);
  assert.equal((await repo.catalogue()).items.length, 0);
  assert.deepEqual(await storage.get("cart"), basket);
  // A subsequent fresh signed catalogue can restore the product normally.
  await new SyncWorker(repo, () => ({
    catalogue: async () => ({ shop, items: [item] }),
    upload: async () => {
      throw Error("no sales expected");
    },
  })).run();
  assert.equal((await storage.get<any>("item:" + item.id)).active, true);
  assert.deepEqual(await storage.get("cart"), basket);
});

test("same cloud branch switch keeps drafts and receipts scoped and rejects unsafe transitions", async () => {
  const { repo } = setup();
  const a = internetConnection,
    b = { ...a, branchId: "other", branchName: "Other" };
  await repo.pair(a, trainingItems);
  const draft = {
    id: "saved",
    submitted: false,
    form: { ...emptyProduct(), name: "Milk" },
  };
  await repo.saveProductDraft(draft);
  for (const wrong of [
    { ...b, staffId: "other" },
    { ...b, id: "foreign" },
    { ...b, baseUrl: localConnection.baseUrl },
  ]) {
    await assert.rejects(
      repo.switchConnection(wrong, [], b.branchId),
      /connectionWrongShop/,
    );
  }
  await assert.rejects(repo.switchConnection(b, []), /connectionWrongShop/);
  await assert.rejects(
    repo.switchConnection(b, [], "unexpected"),
    /connectionWrongShop/,
  );
  await repo.addItem(trainingItems[0]!);
  await assert.rejects(repo.checkBranchSwitch(), /connectionCart/);
  const sale = await repo.checkout((await repo.load()).cart.id, {
    method: "cash",
    received: 5000,
    change: 0,
  });
  await assert.rejects(repo.checkBranchSwitch(), /connectionPending/);
  await assert.rejects(
    repo.switchConnection(b, [], b.branchId),
    /connectionPending/,
  );
  await repo.acknowledge(sale.id, "receipt-a");
  await repo.checkBranchSwitch();
  await repo.switchConnection(b, [], b.branchId);
  assert.equal((await repo.load()).sales.length, 0);
  assert.equal(await repo.productDraft(), null);
  assert.deepEqual(await repo.connections(b), [b.baseUrl]);
  await repo.switchConnection(a, trainingItems, a.branchId);
  assert.equal((await repo.load()).sales[0]!.serverId, "receipt-a");
  assert.deepEqual(await repo.productDraft(), draft);
});

test("route baskets restore exactly once, separately by server, even after a failed switch", async () => {
  const { repo, storage } = setup();
  await repo.pair(localConnection, trainingItems);
  await repo.addItem(trainingItems[0]!);
  await repo.hold();
  await repo.addItem(trainingItems[1]!);
  const original = await repo.load();
  const change = (shop: typeof localConnection) =>
    repo.switchConnection(shop, trainingItems, undefined, undefined, true);
  await assert.rejects(
    repo.switchConnection(
      { ...internetConnection, branchId: "other" },
      trainingItems,
      "other",
      undefined,
      true,
    ),
    /connectionCart/,
  );
  storage.fail = true;
  await assert.rejects(change(internetConnection), /disk full/);
  storage.fail = false;
  assert.deepEqual((await repo.load()).cart, original.cart);
  await change(internetConnection);
  assert.equal(await repo.hasBaskets(), false);
  await repo.addItem(trainingItems[2]!);
  const remote = await repo.load();
  await change(localConnection);
  const round = await repo.load();
  assert.deepEqual(round.held, original.held);
  assert.deepEqual(round.cart, original.cart);
  await change(internetConnection);
  assert.deepEqual((await repo.load()).cart, remote.cart);
  await change(localConnection);
  assert.deepEqual((await repo.load()).held, original.held);
});
test("approved cloud branches save and restore current and held baskets separately", async () => {
  const { repo } = setup();
  const a = internetConnection,
    b = { ...a, branchId: "other" };
  await repo.pair(a, trainingItems);
  await repo.addItem(trainingItems[0]!);
  await repo.hold();
  await repo.addItem(trainingItems[1]!);
  const original = await repo.load();
  await assert.rejects(
    repo.switchConnection(b, trainingItems, b.branchId),
    /connectionCart/,
  );
  await repo.checkBranchSwitch(true);
  await repo.switchConnection(b, trainingItems, b.branchId, undefined, true);
  assert.equal(await repo.hasBaskets(), false);
  await repo.addItem(trainingItems[2]!);
  const other = await repo.load();
  await repo.switchConnection(a, trainingItems, a.branchId, undefined, true);
  assert.deepEqual((await repo.load()).cart, original.cart);
  assert.deepEqual((await repo.load()).held, original.held);
  await repo.switchConnection(b, trainingItems, b.branchId, undefined, true);
  assert.deepEqual((await repo.load()).cart, other.cart);
  assert.equal((await repo.load()).held.length, 0);
});
test("parking never bypasses pending sales", async () => {
  const { repo } = setup();
  await repo.pair(localConnection, trainingItems);
  await repo.addItem(trainingItems[0]!);
  await repo.checkout((await repo.load()).cart.id, {
    method: "cash",
    change: 0,
    received: 100000,
  });
  await assert.rejects(
    repo.switchConnection(
      internetConnection,
      trainingItems,
      undefined,
      undefined,
      true,
    ),
    /connectionPending/,
  );
  assert.equal((await repo.load()).outbox.length, 1);
});

test("reuse an existing customer without duplicating local records or losing cart lines", async () => {
  const { repo } = setup();
  await repo.startTraining();
  await repo.addItem(trainingItems[0]!);
  await repo.customer("Demo Alpha", "1234");
  const id = (await repo.load()).cart.customer!.id;
  await repo.customer("Demo Beta", "5678");
  await repo.selectCustomer(id);
  const state = await repo.load();
  assert.equal(state.cart.customer?.id, id);
  assert.equal(state.customers.length, 2);
  assert.equal(state.cart.lines.length, 1);
  await assert.rejects(repo.selectCustomer("missing"), /notFound/);
  assert.equal((await repo.load()).cart.customer?.id, id);
});

test("branch customer selection is scoped and keeps only the masked phone suffix", async () => {
  const { repo } = setup();
  const shop = {
    ...trainingShop,
    mode: "live" as const,
    baseUrl: "https://shop.example/api",
    permissions: {
      ...trainingShop.permissions,
      customerLookup: true,
      customerWrite: true,
    },
    capabilities: { ...trainingShop.capabilities, saleSync: true },
  };
  await repo.pair(shop, trainingItems);
  await repo.addItem(trainingItems[0]!);
  const { cart } = await repo.load();
  const customer = {
    id: "branch_" + "f".repeat(24),
    name: "Shopper",
    phone: "2345",
  };
  await assert.rejects(
    repo.attachBranchCustomer(
      { ...shop, branchId: "elsewhere" },
      cart.id,
      customer,
    ),
    /permissionDenied/,
  );
  await assert.rejects(
    repo.attachBranchCustomer(shop, cart.id, {
      ...customer,
      phone: "9000012345",
    }),
    /permissionDenied/,
  );
  await repo.attachBranchCustomer(shop, cart.id, customer);
  const stored = await repo.load();
  assert.deepEqual(stored.cart.customer, customer);
  assert.equal(stored.customers.length, 0);
});

test("checkout rejects stale UPI permissions before writing a receipt or an outbox entry", async () => {
  const account = {
    id: "qa",
    name: "QA",
    vpa: "store@qa",
    active: true,
    verification: "manual" as const,
  };
  for (const countryCode of ["SG", undefined, "IN"]) {
    const { repo } = setup();
    await repo.pair(
      {
        ...trainingShop,
        countryCode,
        mode: "live",
        baseUrl: "https://shop.example/api",
        paymentMethods: ["cash", "upi"],
        upiAccounts: [account],
        capabilities: { ...trainingShop.capabilities, saleSync: true },
      },
      trainingItems,
    );
    await repo.addItem(trainingItems[0]!);
    const cart = (await repo.load()).cart;
    const payment = {
      method: "upi" as const,
      account,
      reference: "QA-000123",
      status: "staff-confirmed" as const,
    };
    if (countryCode === "IN") {
      await repo.checkout(cart.id, payment);
      assert.equal((await repo.load()).outbox.length, 1);
    } else {
      await assert.rejects(repo.checkout(cart.id, payment), /upiUnavailable/);
      const state = await repo.load();
      assert.deepEqual(state.cart, cart);
      assert.equal(state.sales.length, 0);
      assert.equal(state.outbox.length, 0);
    }
  }
});

test("cash authorisation precedes the receipt and cannot be reissued by a retry", async (t) => {
  const { repo, storage } = setup();
  const shop = {
    ...trainingShop,
    mode: "live" as const,
    baseUrl: "https://shop.example/api",
    capabilities: {
      ...trainingShop.capabilities,
      saleSync: true,
      cashAuthorization: "online" as const,
    },
  };
  await repo.pair(shop, trainingItems);
  await repo.addItem(trainingItems[0]!);
  const cart = (await repo.load()).cart;
  const take = () =>
    repo.checkout(cart.id, { method: "cash", received: 5000, change: 0 });
  const decision = "5d489b1a-a509-4d3d-9355-a703b5408e4f";
  let calls = 0;
  t.mock.method(credentials, "get", async () => null);
  const requests: any[] = [];
  t.mock.method(
    PosnicApi.prototype,
    "request",
    async (path: string, body: any) => {
      requests.push({ path, body });
      const result = {
        saleId: body.sale.id,
        shopId: shop.id,
        branchId: shop.branchId,
        staffId: shop.staffId,
      };
      if (path === "/mobile/v1/sales") return { ...result, serverId: "stored" };
      assert.equal(path, "/mobile/v1/sales/authorize-cash");
      assert.equal((await storage.list("sale:")).length, 0);
      if (++calls === 1) throw Error("offline");
      if (calls === 2) return { ...result, decision, branchId: "foreign" };
      return { ...result, decision, validForMs: 30000 };
    },
  );
  await assert.rejects(take(), /offline/);
  await assert.rejects(take());
  assert.equal((await repo.load()).cart.id, cart.id);
  assert.equal((await repo.load()).outbox.length, 0);
  const [paid, again] = await Promise.all([take(), take()]);
  assert.deepEqual(paid, again);
  assert.equal(paid.cashDecision, decision);
  const saved = (await new Repository(storage, () => "restart").load())
    .sales[0]!;
  const api = new PosnicApi(shop.baseUrl);
  await api.upload(saved);
  await api.upload(saved);
  assert.equal(calls, 3);
  assert.equal(requests.length, 5);
  for (const request of requests.slice(3)) {
    assert.equal(request.body.cashDecision, decision);
    assert.deepEqual(request.body.sale, requests[2].body.sale);
    assert.equal(request.body.sale.cashDecision, undefined);
  }
});

test("cash approval cannot outlive its server window while the catalogue is still valid", async (t) => {
  let now = 1000;
  const storage = new MemoryStore();
  let id = 0;
  const repo = new Repository(
    storage,
    () => String(++id),
    () => now,
  );
  const shop = {
    ...trainingShop,
    mode: "live" as const,
    baseUrl: "https://shop.example/api",
    offlineUntil: new Date(100000).toISOString(),
    capabilities: {
      ...trainingShop.capabilities,
      saleSync: true,
      cashAuthorization: "online" as const,
    },
  };
  await repo.pair(shop, trainingItems);
  await repo.addItem(trainingItems[0]!);
  const { cart } = await repo.load();
  const initial = structuredClone(storage.records);
  t.mock.method(credentials, "get", async () => null);
  let delay = 0;
  let validForMs: unknown;
  t.mock.method(PosnicApi.prototype, "request", async () => {
    now += delay;
    return {
      saleId: cart.id,
      shopId: shop.id,
      branchId: shop.branchId,
      staffId: shop.staffId,
      decision: "5d489b1a-a509-4d3d-9355-a703b5408e4f",
      validForMs,
    };
  });
  for (const [elapsed, window] of [
    [5000, 5000],
    [6000, 5000],
    [-1, 5000],
    [1, undefined],
    [1, 0],
    [1, 60001],
    [1, 9.5],
    [1, "3000"],
  ] as const) {
    delay = elapsed;
    validForMs = window;
    await assert.rejects(
      repo.checkout(cart.id, { method: "cash", received: 5000, change: 0 }),
      /paymentReview/,
    );
    assert.deepEqual(storage.records, initial);
  }
});

test("cash approval arriving after the offline grant expires cannot save a sale", async (t) => {
  let now = 1000;
  const storage = new MemoryStore();
  let id = 0;
  const repo = new Repository(
    storage,
    () => String(++id),
    () => now,
  );
  await repo.pair(
    {
      ...trainingShop,
      mode: "live",
      baseUrl: "https://shop.example/api",
      offlineUntil: new Date(2000).toISOString(),
      capabilities: {
        ...trainingShop.capabilities,
        saleSync: true,
        cashAuthorization: "online",
      },
    },
    trainingItems,
  );
  await repo.addItem(trainingItems[0]!);
  const { cart } = await repo.load();
  t.mock.method(PosnicApi.prototype, "authorizeCash", async () => {
    now = 2001;
    return "5d489b1a-a509-4d3d-9355-a703b5408e4f";
  });
  await assert.rejects(
    repo.checkout(cart.id, { method: "cash", received: 5000, change: 0 }),
    /grantExpired/,
  );
  const after = await repo.load();
  assert.deepEqual(after.cart, cart);
  assert.equal(after.sales.length, 0);
  assert.equal(after.outbox.length, 0);
});

test("cash collection at the till leaves the handset cart and outbox intact", async () => {
  const { repo } = setup();
  await repo.pair(
    {
      ...trainingShop,
      mode: "live",
      baseUrl: "https://shop.example/api",
      capabilities: {
        ...trainingShop.capabilities,
        saleSync: true,
        cashAuthorization: "till",
      },
    },
    trainingItems,
  );
  await repo.addItem(trainingItems[0]!);
  const { cart } = await repo.load();
  await assert.rejects(
    repo.checkout(cart.id, { method: "cash", received: 5000, change: 0 }),
    /cashAtTill/,
  );
  const after = await repo.load();
  assert.deepEqual(after.cart, cart);
  assert.equal(after.outbox.length, 0);
  assert.equal(after.sales.length, 0);
});

test("held payment survives restart and forced sync only uploads the next sale", async () => {
  const { repo, storage } = setup();
  await repo.pair(
    {
      ...trainingShop,
      mode: "live",
      baseUrl: "https://shop.example/api",
      capabilities: { ...trainingShop.capabilities, saleSync: true },
    },
    trainingItems,
  );
  const pay = async () => {
    await repo.addItem(trainingItems[0]!);
    return repo.checkout((await repo.load()).cart.id, {
      method: "cash",
      received: 5000,
      change: 0,
    });
  };
  const held = await pay();
  const calls: string[] = [];
  const worker = (r: Repository) =>
    new SyncWorker(r, () => ({
      upload: async (sale) => {
        calls.push(sale.id);
        if (sale.id === held.id) throw new ApiError("paymentReview", 409);
        return {
          saleId: sale.id,
          serverId: "stored",
          shopId: sale.shopId,
          branchId: sale.branchId,
        };
      },
    }));
  await worker(repo).run();
  const next = await pay();
  const restarted = new Repository(
    storage,
    () => "unused",
    () => 2000,
  );
  const restored = worker(restarted);
  await restored.run(true);
  await restored.run(true);
  assert.deepEqual(calls, [held.id, next.id]);
  const state = await restarted.load();
  assert.equal(state.outbox.length, 1);
  assert.equal(state.outbox[0]?.saleId, held.id);
  assert.equal(state.outbox[0]?.error, "paymentReview");
  assert.equal(state.outbox[0]?.state, "review");
  assert.equal(
    state.sales.find((s) => s.id === held.id)?.receipt,
    held.receipt,
  );
  assert.equal(state.sales.find((s) => s.id === next.id)?.sync, "synced");
});
for (const first of [
  "accepted",
  "review",
  "retry",
  "empty",
  "conflicting",
] as const) {
  test(`late sync replies preserve the original receipt after ${first}`, async () => {
    const { repo, storage } = setup();
    await repo.pair(
      {
        ...trainingShop,
        mode: "live",
        baseUrl: "https://shop.example/api",
        capabilities: { ...trainingShop.capabilities, saleSync: true },
      },
      trainingItems,
    );
    await repo.addItem(trainingItems[0]!);
    const paid = await repo.checkout((await repo.load()).cart.id, {
      method: "cash",
      received: 5000,
      change: 0,
    });
    let resume!: () => void, signal!: () => void;
    const started = new Promise<void>((resolve) => {
      signal = resolve;
    });
    const blocked = new Promise<void>((resolve) => {
      resume = resolve;
    });
    const worker = (delay: boolean) =>
      new SyncWorker(repo, () => ({
        upload: async (sale) => {
          if (delay) {
            signal();
            await blocked;
          }
          if ((!delay && first === "review") || (delay && first === "accepted"))
            throw new ApiError("paymentReview", 409);
          if (!delay && first === "retry")
            throw new ApiError("networkError", 0);
          return {
            saleId: sale.id,
            shopId: sale.shopId,
            branchId: sale.branchId,
            serverId: first === "empty" ? "  " : delay ? "late" : "original",
          };
        },
      }));
    const delayed = worker(true);
    const late = delayed.run();
    await started;
    await worker(false).run();
    const before = await repo.load();
    resume();
    await late;
    const reopened = new Repository(
      storage,
      () => "unused",
      () => 2000,
    );
    const after = await reopened.load();
    assert.equal(after.sales[0]?.receipt, paid.receipt);
    assert.equal(after.sales.length, 1);
    assert.equal(
      after.sales[0]?.sync,
      first === "review"
        ? "review"
        : first === "retry" || first === "empty"
          ? "pending"
          : "synced",
    );
    assert.deepEqual(after.sales, before.sales);
    assert.deepEqual(after.outbox, before.outbox);
    assert.equal(delayed.lastError, null);
    if (first === "retry" || first === "empty") {
      await new SyncWorker(reopened, () => ({
        upload: async (sale) => ({
          saleId: sale.id,
          shopId: sale.shopId,
          branchId: sale.branchId,
          serverId: "recovered",
        }),
      })).run(true);
      const final = await reopened.load();
      assert.equal(final.outbox.length, 0);
      assert.equal(final.sales[0]?.serverId, "recovered");
    }
  });
}

test("refresh finishing after a receipt is held cannot upload the stale snapshot", async () => {
  const { repo } = setup();
  const shop = {
    ...trainingShop,
    mode: "live" as const,
    baseUrl: "https://shop.example/api",
    capabilities: { ...trainingShop.capabilities, saleSync: true },
  };
  await repo.pair(shop, trainingItems);
  await repo.addItem(trainingItems[0]!);
  await repo.checkout((await repo.load()).cart.id, {
    method: "cash",
    received: 5000,
    change: 0,
  });
  const [attempt] = (await repo.load()).outbox;
  let uploads = 0;
  await new SyncWorker(repo, () => ({
    catalogue: async () => {
      await repo.retry(attempt!, "paymentReview", true);
      return { shop, items: trainingItems };
    },
    upload: async () => {
      uploads++;
      throw new Error("unexpected upload");
    },
  })).run(true);
  assert.equal(uploads, 0);
  assert.equal((await repo.load()).sales[0]?.sync, "review");
});
