import { test } from "node:test";
import assert from "node:assert/strict";
import { InventoryStore } from "../src/data/inventory";
import {
  inventoryPayload,
  type InventoryDraft,
  type InventoryItem,
} from "../src/domain/inventory";
import type { Storage, Change } from "../src/data/storage";
import { trainingShop, trainingItems } from "../src/data/training";
class Memory implements Storage {
  records = new Map<string, unknown>();
  async get<T>(key: string) {
    return structuredClone(this.records.get(key) ?? null) as T | null;
  }
  async keys(prefix: string) {
    return [...this.records.keys()].filter((k) => k.startsWith(prefix));
  }
  async list<T>(prefix: string) {
    return [...this.records]
      .filter(([k]) => k.startsWith(prefix))
      .map(([, v]) => structuredClone(v) as T);
  }
  async batch(changes: Change[]) {
    for (const c of changes)
      c.value === null
        ? this.records.delete(c.key)
        : this.records.set(c.key, structuredClone(c.value));
  }
}
const item: InventoryItem = {
  ...trainingItems[0]!,
  id: "abc",
  quantity: 10000,
  tracked: true,
  revision: "a".repeat(64),
  supplierId: "s",
  supplierName: "Supplier",
  categoryId: "c",
  sku: "sku",
  unit: "piece",
};
const draft: InventoryDraft = {
  id: "inventory-test-one",
  createdAt: new Date().toISOString(),
  mode: "count",
  state: "draft",
  reason: "Count",
  lines: [{ item, quantity: 0 }],
};

test("completed and cancelled operations leave drafts durably without deleting their records", async () => {
  const memory = new Memory();
  const store = new InventoryStore(memory, trainingShop);
  for (const state of ["complete", "cancelled"] as const) {
    const saved: InventoryDraft = {
      ...draft,
      id: state,
      state: "submitted",
      operation: {
        id: state,
        operationId: state,
        mode: "count",
        state,
        reason: "Count",
        approvalRequired: false,
        lines: [],
        applied: [],
        conflicts: [],
      },
    };
    await store.save(saved);
    await store.save({
      ...saved,
      operation: { ...saved.operation!, state: "prepared" },
    });
  }
  await store.save(draft);
  assert.deepEqual(
    (await new InventoryStore(memory, trainingShop).drafts()).map(
      (row) => row.id,
    ),
    [draft.id],
  );
  assert.equal(memory.records.size, 3);
});
test("zero is a valid explicit count; fractional unit and repeated identity are rejected", () => {
  assert.equal(inventoryPayload(draft).lines[0]!.quantity, 0);
  assert.throws(() => inventoryPayload({ ...draft, mode: "receive" }));
  assert.throws(() =>
    inventoryPayload({ ...draft, lines: [{ item, quantity: 1500 }] }),
  );
  assert.throws(() =>
    inventoryPayload({ ...draft, lines: [...draft.lines, ...draft.lines] }),
  );
  assert.throws(() =>
    inventoryPayload({ ...draft, lines: Array(201).fill(draft.lines[0]) }),
  );
});
test("drafts survive reopening and are isolated by server, branch and staff", async () => {
  const memory = new Memory(),
    first = new InventoryStore(memory, trainingShop);
  await first.save(draft);
  assert.equal(
    (await new InventoryStore(memory, trainingShop).drafts()).length,
    1,
  );
  for (const shop of [
    { ...trainingShop, staffId: "other" },
    { ...trainingShop, branchId: "other" },
    { ...trainingShop, baseUrl: "https://other.example/api" },
  ])
    assert.equal((await new InventoryStore(memory, shop).drafts()).length, 0);
});
test("sent contents freeze durably before a network request and cannot be discarded ambiguously", async () => {
  const store = new InventoryStore(new Memory(), trainingShop);
  await store.save(draft);
  await store.save({ ...draft, state: "sending" });
  await assert.rejects(store.save({ ...draft, reason: "changed" }));
  await assert.rejects(store.discard({ ...draft, state: "sending" }));
  assert.equal((await store.drafts())[0]!.state, "sending");
});
test("interrupted inventory refresh keeps the previous snapshot; activation removes deleted items", async () => {
  const memory = new Memory(),
    store = new InventoryStore(memory, trainingShop);
  await store.stage("items", "old", 0, [item]);
  await store.activate("items", "old", 1, "2026-01-01");
  await store.stage("items", "new", 0, [
    { ...item, id: "second", name: "New item" },
  ]);
  assert.equal((await store.cached("items", ""))[0]!.id, item.id);
  await store.activate("items", "new", 1, "2026-02-01");
  assert.deepEqual(
    (await store.cached("items", "")).map((r) => r.id),
    ["second"],
  );
});
test("an unsubmitted request reopens under a new identity without moving authority", async () => {
  const store = new InventoryStore(new Memory(), trainingShop);
  const sending = { ...draft, state: "sending" as const };
  await store.save(sending);
  const reopened = await store.reopenUnsubmitted(
    sending,
    "replacement-request",
  );
  assert.equal(reopened.state, "draft");
  assert.equal((await store.drafts()).length, 1);
  assert.equal((await store.drafts())[0]!.id, "replacement-request");
  assert.deepEqual(reopened.lines, draft.lines);
});

test("offline supplier and category filters run before pagination and remain draft-local", async () => {
  const store = new InventoryStore(new Memory(), trainingShop);
  await store.cache(
    "items",
    "all",
    [
      { ...item, id: "other", supplierId: "other", categoryId: "other" },
      { ...item, id: "match", supplierId: "supplier-a", categoryId: "food" },
    ],
    new Date().toISOString(),
  );
  assert.deepEqual(
    (
      await store.cached("items", "", 0, 1, {
        kind: "suppliers",
        id: "supplier-a",
        name: "Market",
      })
    ).map((r) => r.id),
    ["match"],
  );
  assert.deepEqual(
    (
      await store.cached("items", "", 0, 1, {
        kind: "categories",
        id: "food",
        name: "Food",
      })
    ).map((r) => r.id),
    ["match"],
  );
});

test("Quick Stock survives restart and retries only the same scoped request", async () => {
  const memory = new Memory(),
    original = new InventoryStore(memory, trainingShop);
  const save = {
    id: "attempt",
    body: JSON.stringify({ itemId: "rice", quantity: 2000 }),
    digits: 2,
    label: "Rice +2",
  };
  let calls = 0;
  const lost = async (payload: object) => {
    calls++;
    assert.deepEqual(await original.pendingQuick(), save);
    assert.deepEqual(payload, {
      id: save.id,
      itemId: "rice",
      quantity: 2000,
      digits: 2,
    });
    throw Error("network");
  };
  await assert.rejects(original.submitQuick(save, false, lost), /network/);
  for (const other of [
    { id: "elsewhere" },
    { baseUrl: "https://other.invalid" },
    { branchId: "other" },
    { staffId: "other" },
  ]) {
    const store = new InventoryStore(memory, { ...trainingShop, ...other });
    assert.equal(await store.pendingQuick(), null);
    await assert.rejects(
      store.submitQuick(save, true, lost),
      /inventoryUncertain/,
    );
  }
  const reopened = new InventoryStore(memory, trainingShop);
  for (const change of [{ body: "{}" }, { digits: 3 }, { id: "new" }]) {
    await assert.rejects(
      reopened.submitQuick({ ...save, ...change }, true, lost),
      /inventoryUncertain/,
    );
  }
  await assert.rejects(
    reopened.submitQuick({ ...save, id: "new" }, false, lost),
    /inventoryUncertain/,
  );
  assert.equal(calls, 1);
  const refused = async () => {
    throw Object.assign(Error("denied"), { status: 403 });
  };
  await assert.rejects(reopened.submitQuick(save, true, refused), /denied/);
  assert.deepEqual(await reopened.pendingQuick(), save);
  assert.equal(
    await reopened.submitQuick(save, true, async () => 12000),
    12000,
  );
  assert.equal(await reopened.pendingQuick(), null);
  await assert.rejects(
    reopened.submitQuick(save, true, lost),
    /inventoryUncertain/,
  );
  await assert.rejects(
    reopened.submitQuick({ ...save, id: "next" }, false, refused),
    /denied/,
  );
  assert.equal(await reopened.pendingQuick(), null);
});
test("Quick Stock never sends when saving the request fails", async () => {
  const memory = new Memory();
  memory.batch = async () => {
    throw Error("storage");
  };
  let sent = false;
  await assert.rejects(
    new InventoryStore(memory, trainingShop).submitQuick(
      { id: "new", body: "{}", digits: 2, label: "Test" },
      false,
      async () => {
        sent = true;
        return 0;
      },
    ),
    /storage/,
  );
  assert.equal(sent, false);
});

test("offline exact scans retain alternate codes and respect filters before paging", async () => {
  const store = new InventoryStore(new Memory(), trainingShop);
  const code = "00123";
  const rows = [
    { ...item, id: "other", supplierId: "other", barcode: code },
    { ...item, id: "similar", barcode: "001234", sku: code, barcodes: [] },
    {
      ...item,
      id: "alternate",
      barcode: "987",
      barcodes: [code],
      active: false,
    },
    { ...item, id: "primary", barcode: code },
  ];
  await store.cache("items", "all", rows, new Date().toISOString());
  const supplier = { kind: "suppliers" as const, id: "s", name: "Supplier" };
  const page = async (offset: number) =>
    (await store.cached("items", code, offset, 1, supplier, code)).map(
      (r) => r.id,
    );
  assert.deepEqual(await page(0), ["alternate"]);
  assert.deepEqual(await page(1), ["primary"]);
  assert.deepEqual(await page(2), []);
  assert.deepEqual(
    (await store.cached("items", code, 0, 5, supplier)).map((r) => r.id),
    ["similar", "alternate", "primary"],
  );
});
