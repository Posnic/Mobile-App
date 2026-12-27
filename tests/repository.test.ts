import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyProduct } from "../src/domain/product";
import { Repository } from "../src/data/repository";
import type { Storage, Change } from "../src/data/storage";
import { trainingItems, trainingShop } from "../src/data/training";
import { SyncWorker } from "../src/services/sync";
import { ApiError } from "../src/services/api";
import { receiptHtml } from "../src/services/receipt";
import { receiptText } from "../src/services/receiptText";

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
  const paid = await repo.checkout(cart.id, {
    method: "cash",
    received: 5000,
    change: 0,
  });
  await repo.queueTillPrint(paid.id);
  await new SyncWorker(repo, () => ({
    upload: async () => {
      throw new ApiError("permissionDenied", 403);
    },
  })).run();
  assert.equal((await repo.load()).outbox[0]?.state, "review");
  const rejected = (await repo.load()).sales.find((s) => s.sync === "review");
  assert.ok(rejected);
  await assert.rejects(repo.queueTillPrint(rejected.id), /review/);
  assert.equal(
    (await repo.load()).sales.find((s) => s.id === rejected.id)?.tillPrint,
    undefined,
  );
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

test("lost sale reply survives restart and concurrent retries reuse the held sale", async () => {
  const { repo, storage } = setup();
  const shop = {
    ...trainingShop,
    mode: "live" as const,
    baseUrl: "https://shop.example/api",
    capabilities: { ...trainingShop.capabilities, saleSync: true },
  };
  await repo.pair(shop, trainingItems);
  await repo.addItem(trainingItems[0]!);
  const { cart } = await repo.load();
  await repo.hold("Counter");
  await repo.refreshCatalogue(
    { ...shop, snapshotVersion: "updated" },
    trainingItems.map((item) => ({ ...item, price: item.price + 100 })),
  );
  await repo.resume(cart.id);
  const sale = await repo.checkout(cart.id, {
    method: "cash",
    received: 5000,
    change: 0,
  });
  assert.equal(sale.cart.lines[0]?.price, trainingItems[0]!.price);
  const uploads: (typeof sale)[] = [];
  const connect = () => ({
    upload: async (sent: typeof sale) => {
      uploads.push(structuredClone(sent));
      if (uploads.length === 1) throw new Error("connection reset");
      return {
        saleId: sent.id,
        shopId: sent.shopId,
        branchId: sent.branchId,
        serverId: "original-sale",
      };
    },
  });
  await new SyncWorker(repo, connect).run();
  const reopened = new Repository(
    storage,
    () => "next-cart",
    () => 1000,
  );
  const pending = await reopened.load();
  assert.equal(pending.outbox.length, 1);
  assert.equal(pending.outbox[0]?.saleId, sale.id);
  assert.equal(pending.outbox[0]?.attempts, 1);
  assert.equal(pending.held.length, 0);
  assert.equal(pending.cart.lines.length, 0);
  const worker = new SyncWorker(reopened, connect);
  await Promise.all([worker.run(true), worker.run(true)]);
  await worker.run(true);
  assert.deepEqual(uploads, [sale, sale]);
  const saved = await reopened.load();
  assert.equal(saved.outbox.length, 0);
  assert.equal(saved.sales.length, 1);
  assert.equal(saved.sales[0]?.serverId, "original-sale");
  assert.equal(saved.sales[0]?.sync, "synced");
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
  assert.match(
    receiptText(sale, "Shop", "en", (s) => s),
    /× 0\.25 kg\n/,
  );
  sale.cart.lines[0]!.unit = "k\u001bg\nQA";
  assert.match(
    receiptText(sale, "Shop", "en", (s) => s),
    /× 0\.25 k g QA\n/,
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

for (const method of ["card", "upi", "split"] as const) {
  test(
    method +
      " preserves the complete reference and rejects overflow before checkout",
    async () => {
      const { repo } = setup();
      const account = {
        id: "qa",
        name: "QA",
        vpa: "synthetic@example",
        active: true,
        verification: "manual" as const,
      };
      const shop = {
        ...trainingShop,
        mode: "live" as const,
        baseUrl: "https://shop.example/api",
        permissions: {
          ...trainingShop.permissions,
          manualUpi: true,
          splitUpi: true,
        },
        countryCode: "IN",
        paymentMethods: ["cash" as const, "upi" as const, "card" as const],
        upiAccounts: [account],
        capabilities: { ...trainingShop.capabilities, saleSync: true },
      };
      await repo.pair(shop, trainingItems);
      await repo.addItem(trainingItems[0]!);
      const cart = (await repo.load()).cart;

      const base = {
        status: "staff-confirmed" as const,
        reference: "0".repeat(100),
      };
      const payment =
        method === "card"
          ? { ...base, method }
          : method === "upi"
            ? { ...base, method, account }
            : { ...base, method, account, cashAmount: 1000, upiAmount: 2500 };
      await assert.rejects(
        repo.checkout(cart.id, { ...payment, reference: base.reference + "1" }),
      );
      const current = await repo.load();
      assert.equal(current.sales.length, 0);
      assert.deepEqual(current.cart, cart);
      const paid = await repo.checkout(cart.id, payment);
      assert.equal(paid.payment.method, method);
      assert.equal(
        "reference" in paid.payment && paid.payment.reference,
        base.reference,
      );
    },
  );
}

test("staff-confirmed split requires an exact balance and prints both tenders", async () => {
  const { repo } = setup();
  const account = {
    id: "qa",
    name: "QA",
    vpa: "synthetic@example",
    active: true,
    verification: "manual" as const,
  };
  const shop = {
    ...trainingShop,
    mode: "live" as const,
    baseUrl: "https://shop.example/api",
    permissions: {
      ...trainingShop.permissions,
      manualUpi: true,
      splitUpi: true,
    },
    countryCode: "IN",
    paymentMethods: ["cash" as const, "upi" as const],
    upiAccounts: [account],
    capabilities: { ...trainingShop.capabilities, saleSync: true },
  };
  await repo.pair(shop, trainingItems);
  await repo.addItem(trainingItems[0]!);
  const cart = (await repo.load()).cart;
  const payment = {
    method: "split" as const,
    cashAmount: 1000,
    upiAmount: 2500,
    account,
    status: "staff-confirmed" as const,
    reference: "training-reference",
  };
  await assert.rejects(
    repo.checkout(cart.id, { ...payment, upiAmount: 2501 }),
    /invalidAmount/,
  );
  await assert.rejects(
    repo.checkout(cart.id, { ...payment, reference: "" }),
    /invalidAmount/,
  );
  assert.equal((await repo.load()).sales.length, 0);
  const paid = await repo.checkout(cart.id, payment);
  assert.equal(paid.total, 3500);
  assert.equal(paid.payment.method, "split");
  const html = receiptHtml(paid, "QA", (k) => k);
  assert.match(html, /Cash: ₹10/);
  assert.match(html, /UPI: ₹25/);
  assert.match(html, /not verified by the bank/);
});

test("price review keeps a reason, enforces the granted cap and survives recall", async () => {
  const { repo } = setup();
  const shop = {
    ...trainingShop,
    mode: "live" as const,
    baseUrl: "https://shop.example/api",
    permissions: { ...trainingShop.permissions, priceOverride: true },
    discountLimit: 10,
    capabilities: { ...trainingShop.capabilities, saleSync: true },
  };
  await repo.pair(shop, trainingItems);
  await repo.addItem(trainingItems[0]!);
  const { cart } = await repo.load();
  const id = cart.lines[0]!.id;
  await assert.rejects(
    repo.changePrice(id, 3100, "Below limit"),
    /permissionDenied/,
  );
  await assert.rejects(repo.changePrice(id, 3150, ""), /permissionDenied/);
  await repo.changePrice(id, 3150, "Shelf label");
  await repo.hold("Window");
  await repo.resume(cart.id);
  const sale = await repo.checkout(cart.id, {
    method: "cash",
    received: 4000,
    change: 0,
  });
  assert.equal(sale.total, 3150);
  assert.equal(sale.cart.lines[0]?.adjustment?.original, 3500);
  assert.equal(sale.cart.lines[0]?.adjustment?.reason, "Shelf label");
  assert.match(
    receiptHtml(sale, "QA", (k) => k),
    /₹35 → ₹31.50/,
  );
});

for (const outcome of ["paid", "cancelled"] as const) {
  test(
    "UPI cancellation survives failed writes and restart before " + outcome,
    async () => {
      const { repo, storage } = setup();
      const gatewayId = "a".repeat(64);
      await repo.pair(
        {
          ...trainingShop,
          mode: "live",
          baseUrl: "https://shop.example/api",
          countryCode: "IN",
          currency: "INR",
          paymentMethods: ["cash", "upi"],
          razorpay: { id: gatewayId, test: true },
          capabilities: { ...trainingShop.capabilities, saleSync: true },
        },
        trainingItems,
      );
      await repo.addItem(trainingItems[0]!);
      const cart = (await repo.load()).cart;
      const payment = {
        method: "upi",
        status: "awaiting-provider",
        gatewayId,
      } as const;
      const draft = await repo.checkout(cart.id, payment);
      assert.equal(await repo.prepareUpiPoll(cart.id), false);
      storage.fail = true;
      await assert.rejects(repo.prepareUpiPoll(cart.id, true), /disk full/);
      await assert.rejects(repo.prepareUpiPoll(cart.id), /disk full/);
      storage.fail = false;
      assert.equal(await repo.prepareUpiPoll(cart.id), true);
      const restarted = new Repository(
        storage,
        () => "fresh-cart",
        () => 1001,
      );
      assert.equal(await restarted.prepareUpiPoll(cart.id), true);
      assert.deepEqual((await restarted.load()).upiDraft, draft);
      await assert.rejects(
        restarted.checkBranchSwitch(true),
        /connectionPending/,
      );
      await assert.rejects(
        restarted.checkout(cart.id, {
          method: "cash",
          received: 5000,
          change: 0,
        }),
        /connectionPending/,
      );
      const ack =
        outcome === "paid"
          ? {
              serverId: "server",
              payment: { gatewayId, reference: "pay_Sandbox1" },
            }
          : null;
      if (ack) {
        await assert.rejects(
          restarted.resolveUpi(draft, { ...ack, serverId: "   " }),
          /invalidServer/,
        );
        assert.equal((await restarted.load()).upiDraft?.id, draft.id);
      }
      storage.fail = true;
      await assert.rejects(restarted.resolveUpi(draft, ack), /disk full/);
      storage.fail = false;
      assert.equal(await restarted.prepareUpiPoll(cart.id), true);
      const result = await restarted.resolveUpi(draft, ack);
      await assert.rejects(restarted.resolveUpi(draft, ack), /invalidServer/);
      await assert.rejects(restarted.prepareUpiPoll(cart.id), /invalidServer/);
      const state = await restarted.load();
      assert.equal(state.upiDraft, null);
      assert.equal(await storage.get("upi-cancel"), null);
      assert.equal(state.outbox.length, 0);
      assert.notEqual(state.cart.id, cart.id);
      if (outcome === "paid") {
        assert.equal(result?.sync, "synced");
        assert.equal(state.sales.length, 1);
        assert.equal(state.cart.lines.length, 0);
      } else {
        assert.equal(result, null);
        assert.equal(state.sales.length, 0);
        assert.deepEqual(state.cart.lines, cart.lines);
        const next = await restarted.checkout(state.cart.id, payment);
        assert.equal(await restarted.prepareUpiPoll(next.id), false);
      }
    },
  );
}

test("UPC camera lookup preserves exact codes and refuses two different items", async () => {
  const upc = "012345678905";
  const ean = "0" + upc;
  const product = { ...trainingItems[0]!, barcode: upc };
  const other = { ...trainingItems[1]!, barcode: ean };
  let { repo } = setup();
  const shop = {
    ...trainingShop,
    mode: "live" as const,
    baseUrl: "https://shop.example/api",
  };
  await repo.pair(shop, [product]);
  assert.equal((await repo.scanItem(ean, "ean13")).id, product.id);
  for (const format of [undefined, "code128", "qr", "datamatrix"])
    await assert.rejects(repo.scanItem(ean, format), /noMatch/);
  repo = setup().repo;
  await repo.pair(shop, [other]);
  assert.equal((await repo.scanItem(upc, "upc_a")).id, other.id);
  repo = setup().repo;
  await repo.pair(shop, [{ ...product, barcodes: [ean] }]);
  assert.equal((await repo.scanItem(ean, "ean13")).id, product.id);
  repo = setup().repo;
  await repo.pair(shop, [product, other]);
  await assert.rejects(repo.scanItem(ean, "ean13"), /multipleMatches/);
  await assert.rejects(repo.scanItem(upc, "upc_a"), /multipleMatches/);
  assert.equal((await repo.scanItem(ean)).id, other.id);
  assert.equal((await repo.scanItem(upc)).id, product.id);
  assert.equal((await repo.load()).cart.lines.length, 0);
});
async function paidOfflineSale() {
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
  return { repo, storage, sale };
}

test("empty acknowledgements keep the paid sale queued across restart", async () => {
  const { repo, storage, sale } = await paidOfflineSale();
  const sent: string[] = [];
  const connect = (serverId: string) => () => ({
    upload: async (s: typeof sale) => {
      sent.push(s.id);
      return { saleId: s.id, shopId: s.shopId, branchId: s.branchId, serverId };
    },
  });
  await new SyncWorker(repo, connect("")).run();
  const reopened = new Repository(
    storage,
    () => "next-cart",
    () => 1000,
  );
  assert.equal((await reopened.load()).outbox.length, 1);
  await new SyncWorker(reopened, connect("   ")).run(true);
  const pending = await reopened.load();
  assert.equal(pending.outbox[0]?.attempts, 2);
  assert.equal(pending.outbox[0]?.error, "savedLocally");
  assert.equal(pending.sales[0]?.sync, "pending");
  await new SyncWorker(reopened, connect("saved")).run(true);
  const saved = await reopened.load();
  assert.equal(saved.outbox.length, 0);
  assert.equal(saved.sales[0]?.serverId, "saved");
  assert.deepEqual(sent, [sale.id, sale.id, sale.id]);
});

test("a late upload error cannot reopen an acknowledged receipt", async () => {
  for (const status of [0, 409]) {
    const { repo, sale } = await paidOfflineSale();
    const stale = new SyncWorker(repo, () => ({
      upload: async () => {
        await repo.acknowledge(sale.id, "accepted");
        throw new ApiError("networkError", status);
      },
    }));
    await stale.run();
    const state = await repo.load();
    assert.equal(state.outbox.length, 0);
    assert.equal(state.sales[0]?.sync, "synced");
    assert.equal(state.sales[0]?.serverId, "accepted");
    assert.equal(stale.lastError, null);
  }
});

test("offline receipts sync in checkout order after a restart even with reversed storage and a lost reply", async () => {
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
  storage.records.set("receipt-sequence", 8);
  const sell = async () => {
    await repo.addItem(trainingItems[0]!);
    return repo.checkout((await repo.load()).cart.id, {
      method: "cash",
      received: 5000,
      change: 0,
    });
  };
  const first = await sell();
  const second = await sell();
  // Both checkouts share a timestamp. Key order must not give 10 priority over 9.
  assert.equal(first.createdAt, second.createdAt);
  assert.match(first.receipt, /-9$/);
  assert.match(second.receipt, /-10$/);
  storage.records = new Map([...storage.records].reverse());
  const uploads: string[] = [];
  const worker = () =>
    new SyncWorker(
      new Repository(
        storage,
        () => "unused",
        () => Date.now() + 60000,
      ),
      () => ({
        upload: async (sale) => {
          uploads.push(sale.receipt);
          if (uploads.length === 1) throw new Error("reply lost");
          return {
            saleId: sale.id,
            shopId: sale.shopId,
            branchId: sale.branchId,
            serverId: "saved-" + sale.id,
          };
        },
      }),
    );
  await worker().run();
  assert.deepEqual(uploads, [first.receipt]);
  // The first sale is backing off. A normal timer tick must not send the second.
  await worker().run();
  assert.deepEqual(uploads, [first.receipt]);
  await worker().run(true);
  assert.deepEqual(uploads, [first.receipt, first.receipt, second.receipt]);
  assert.equal((await repo.load()).outbox.length, 0);
});

test("direct quick checkout is atomic, protects a mixed basket and retries once", async () => {
  const { repo, storage } = setup();
  await repo.startTraining();
  const id = (await repo.load()).cart.id;
  const quick = { name: "", price: 345 };
  const cash = { method: "cash" as const, received: 345, change: 0 };
  await assert.rejects(repo.checkout(id, { ...cash, received: 344 }, quick));
  storage.fail = true;
  await assert.rejects(repo.checkout(id, cash, quick));
  storage.fail = false;
  assert.equal((await repo.load()).cart.lines.length, 0);
  const [a, b] = await Promise.all([
    repo.checkout(id, cash, quick),
    repo.checkout(id, cash, quick),
  ]);
  assert.equal(a.id, b.id);
  assert.equal(a.total, 345);
  assert.equal(a.cart.lines[0]?.name, "Custom amount");
  assert.equal(a.cart.lines[0]?.itemId, undefined);
  const next = (await repo.load()).cart.id;
  await repo.addItem(trainingItems[0]!);
  await repo.addQuick(10, "Fee", next);
  await repo.addQuick(25, "Fee", next);
  await assert.rejects(repo.checkout(next, cash, quick));
  await assert.rejects(repo.addQuick(10, "Late", id));
  const state = await repo.load();
  assert.equal(state.sales.length, 1);
  assert.deepEqual(
    state.cart.lines.slice(1).map((l) => l.price),
    [10, 25],
  );
});

test("split survives a restart, failed storage, stale confirmations and repeated final checkout", async () => {
  const { storage, repo } = setup();
  const shop = {
    ...trainingShop,
    mode: "live" as const,
    baseUrl: "https://shop.example/api",
    paymentMethods: ["cash", "card"] as ("cash" | "card")[],
    capabilities: { ...trainingShop.capabilities, saleSync: true },
    tenderMethods: [
      { id: "cash", kind: "cash" as const, label: "Cash" },
      { id: "card", kind: "card" as const, label: "Card" },
      { id: "bank", kind: "transfer" as const, label: "Bank transfer" },
    ],
  };
  await repo.pair(shop, trainingItems);
  await repo.addQuick(10000, "Consultation");
  const id = (await repo.load()).cart.id;
  await repo.updateTender(id, {
    type: "edit",
    id: "first",
    methodId: "cash",
    received: 500,
  });
  await repo.updateTender(id, { type: "cancel" });
  assert.ok(!(await repo.load()).cart.tenderPlan);
  for (const [n, methodId, received] of [
    ["1", "cash", 3000],
    ["2", "card", 4000],
    ["3", "bank", 2000],
    ["4", "card", 1000],
  ] as const) {
    const plan = await repo.updateTender(id, {
      type: "edit",
      id: n,
      methodId,
      received,
    });
    const confirm = {
      type: "confirm" as const,
      expected: plan.rows.at(-1)!,
      reference: "test-" + n,
    };
    if (n === "2") {
      storage.fail = true;
      await assert.rejects(repo.updateTender(id, confirm));
      storage.fail = false;
      assert.equal(
        (await repo.load()).cart.tenderPlan?.rows.filter(
          (row) => row.confirmation,
        ).length,
        1,
      );
      await assert.rejects(repo.updateTender(id, { type: "cancel" }));
      await assert.rejects(repo.checkBranchSwitch(true));
      await assert.rejects(repo.hold("unsafe"));
      await assert.rejects(repo.addItem(trainingItems[0]!));
      await assert.rejects(repo.checkout(id, { method: "multiple", rows: [] }));
      await assert.rejects(
        repo.checkout(id, { method: "cash", received: 10000, change: 0 }),
      );
    }
    await repo.updateTender(id, confirm);
    await repo.updateTender(id, confirm);
  }
  const restored = new Repository(
    storage,
    () => "new-id",
    () => 1000,
  );
  const finish = () => restored.checkout(id, { method: "multiple", rows: [] });
  const [a, b] = await Promise.all([finish(), finish()]);
  assert.equal(a.id, b.id);
  assert.equal(a.payment.method, "multiple");
  if (a.payment.method === "multiple")
    assert.deepEqual(
      a.payment.rows.map((r) => r.applied),
      [3000, 4000, 2000, 1000],
    );
  const state = await restored.load();
  assert.equal(state.sales.length, 1);
  assert.equal(state.outbox.length, 1);
  assert.ok(!state.cart.tenderPlan);
  assert.ok(!a.cart.tenderPlan);
});

test("selected counter remains bound to the sale across settings changes and restarts", async () => {
  const { repo, storage } = setup();
  const shop = {
    ...trainingShop,
    mode: "live" as const,
    baseUrl: "https://shop.example/api",
    capabilities: {
      ...trainingShop.capabilities,
      saleSync: true,
      tillPrint: true,
      receiptCounters: true,
    },
  };
  await repo.pair(shop, trainingItems);
  await repo.settings({ locale: "en", printer: "till", autoPrint: true });
  const { counterScope } = await import("../src/domain/counters");
  const scope = counterScope(shop);
  const choice = { id: "a".repeat(64), name: "Front" };
  await repo.selectCounter(scope, choice);
  await repo.addItem(trainingItems[0]!);
  const sale = await repo.checkout((await repo.load()).cart.id, {
    method: "cash",
    received: 5000,
    change: 0,
  });
  await repo.selectCounter(scope, { id: "b".repeat(64), name: "Rear" });
  await assert.rejects(repo.selectCounter("another-branch", choice));
  const reopened = new Repository(storage, () => "next-cart");
  assert.equal((await reopened.load()).sales[0]?.tillPrint, "pending");
  assert.equal((await reopened.load()).sales[0]?.receiptCounter?.id, choice.id);
  await reopened.acknowledge(sale.id, "server-sale");
  assert.equal((await reopened.load()).sales[0]?.tillPrint, "pending");
  await reopened.queueTillPrint(sale.id, true);
  await reopened.queueTillPrint(sale.id);
  assert.equal((await reopened.load()).sales[0]?.tillPrint, "queued");
});
