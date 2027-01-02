import type { Storage } from "./storage";
import type { Shop } from "../domain/types";
import type {
  InventoryDraft,
  InventoryFilter,
  InventoryItem,
  InventoryReference,
} from "../domain/inventory";
export type QuickSave = {
  id: string;
  body: string;
  digits: number;
  label: string;
};
// Remounts can overlap an earlier response. Serialize read/compare/write
// across store instances, without holding a storage lock during network I/O.
let quickTail: Promise<unknown> = Promise.resolve();
export class InventoryStore {
  private tail: Promise<unknown> = Promise.resolve();
  private prefix: string;
  constructor(
    private storage: Storage,
    shop: Shop,
  ) {
    this.prefix =
      "inventory:" +
      JSON.stringify([shop.baseUrl, shop.id, shop.branchId, shop.staffId]) +
      ":";
  }
  async drafts() {
    const rows = await this.storage.list<InventoryDraft>(
      this.prefix + "draft:",
    );
    return rows.filter(
      (row) => !["complete", "cancelled"].includes(row.operation?.state || ""),
    );
  }
  // Caller must first cancel the request identity on the original server.
  // A plain not-found read cannot exclude a late in-flight prepare.
  async reopenUnsubmitted(draft: InventoryDraft, newId: string) {
    await this.tail;
    if (draft.operation || draft.state !== "sending" || newId === draft.id)
      throw Error("inventoryUncertain");
    const next: InventoryDraft = { ...draft, id: newId, state: "draft" };
    await this.storage.batch([
      { key: this.prefix + "draft:" + draft.id, value: null },
      { key: this.prefix + "draft:" + newId, value: next },
    ]);
    return next;
  }
  async save(draft: InventoryDraft) {
    const copy: InventoryDraft = JSON.parse(JSON.stringify(draft));
    const work = this.tail.then(async () => {
      const key = this.prefix + "draft:" + copy.id;
      const previous = await this.storage.get<InventoryDraft>(key);
      // A delayed status read must not resurrect an already finished operation.
      if (
        previous &&
        ["complete", "cancelled"].includes(previous.operation?.state || "")
      )
        return;
      if (
        previous &&
        previous.state !== "draft" &&
        (copy.state === "draft" ||
          JSON.stringify([copy.mode, copy.reason, copy.lines]) !==
            JSON.stringify([previous.mode, previous.reason, previous.lines]))
      )
        throw Error("inventoryUncertain");
      await this.storage.batch([{ key, value: copy }]);
    });
    this.tail = work.catch(() => {});
    return work;
  }
  async pendingQuick() {
    await quickTail;
    return this.storage.get<QuickSave>(this.prefix + "quick");
  }
  private changeQuick(id: string, value: QuickSave | null) {
    const key = this.prefix + "quick";
    const work = quickTail.then(async () => {
      const previous = await this.storage.get<QuickSave>(key);
      if (value ? previous !== null : previous?.id !== id)
        throw Error("inventoryUncertain");
      await this.storage.batch([{ key, value }]);
    });
    quickTail = work.catch(() => {});
    return work;
  }
  async submitQuick(
    input: QuickSave,
    retry: boolean,
    send: (payload: object) => Promise<number | null | undefined>,
  ) {
    const original = await this.pendingQuick();
    if (retry) {
      if (
        !original ||
        original.id !== input.id ||
        original.body !== input.body ||
        original.digits !== input.digits
      )
        throw Error("inventoryUncertain");
    } else await this.changeQuick(input.id, input);
    let closing;
    try {
      closing = await send({
        ...JSON.parse(input.body),
        id: input.id,
        digits: input.digits,
      });
    } catch (error) {
      // A refusal on replay cannot settle a previous lost response.
      if (
        !retry &&
        error instanceof Error &&
        "status" in error &&
        [400, 401, 403, 404, 409, 422].includes(Number(error.status))
      )
        await this.changeQuick(input.id, null);
      throw error;
    }
    if (closing == null || !Number.isSafeInteger(closing))
      throw Error("inventoryUncertain");
    await this.changeQuick(input.id, null);
    return closing;
  }
  async stage(
    kind: string,
    generation: string,
    page: number,
    rows: (InventoryItem | InventoryReference)[],
  ) {
    await this.storage.batch([
      {
        key: this.prefix + "snapshot:" + kind + ":" + generation + ":" + page,
        value: rows,
      },
    ]);
  }
  async activate(
    kind: string,
    generation: string,
    count: number,
    asOf: string,
  ) {
    await this.storage.batch([
      {
        key: this.prefix + "active:" + kind,
        value: { generation, count, asOf },
      },
    ]);
    if (this.storage.keys) {
      const keys = await this.storage.keys(
        this.prefix + "snapshot:" + kind + ":",
      );
      await this.storage.batch(
        keys
          .filter(
            (k) =>
              !k.startsWith(
                this.prefix + "snapshot:" + kind + ":" + generation + ":",
              ),
          )
          .map((key) => ({ key, value: null })),
      );
    }
  }
  async discard(draft: InventoryDraft) {
    if (
      draft.state !== "draft" &&
      draft.operation?.state !== "cancelled" &&
      draft.operation?.state !== "complete"
    )
      throw Error("inventoryUncertain");
    await this.storage.batch([
      { key: this.prefix + "draft:" + draft.id, value: null },
    ]);
  }
  async cache(
    kind: string,
    page: string,
    rows: (InventoryItem | InventoryReference)[],
    asOf: string,
  ) {
    await this.storage.batch([
      { key: this.prefix + kind + ":" + page, value: { rows, asOf } },
    ]);
  }
  async cached(
    kind: string,
    query: string,
    offset = 0,
    limit = 200,
    filter?: InventoryFilter,
    exactBarcode = "",
  ) {
    const active = await this.storage.get<{
      generation: string;
      count: number;
      asOf: string;
    }>(this.prefix + "active:" + kind);
    const pages = await this.storage.list<{
      rows: (InventoryItem | InventoryReference)[];
      asOf: string;
    }>(this.prefix + kind + ":");
    const rows = new Map<string, InventoryItem | InventoryReference>();
    if (active)
      for (let i = 0; i < active.count; i++) {
        const page = await this.storage.get<
          (InventoryItem | InventoryReference)[]
        >(this.prefix + "snapshot:" + kind + ":" + active.generation + ":" + i);
        for (const row of page || []) rows.set(row.id, row);
      }
    for (const page of pages
      .filter((p) => !active || p.asOf > active.asOf)
      .sort((a, b) => a.asOf.localeCompare(b.asOf)))
      for (const row of page.rows) rows.set(row.id, row);
    const q = query.toLocaleLowerCase();
    return [...rows.values()]
      .filter(
        (r) =>
          !filter ||
          ("tracked" in r &&
            (filter.kind === "suppliers" ? r.supplierId : r.categoryId) ===
              filter.id),
      )
      .filter((r) => {
        // A later page can contain the only exact match among many similar codes.
        if (exactBarcode)
          return (
            "tracked" in r &&
            (r.barcode === exactBarcode || r.barcodes?.includes(exactBarcode))
          );
        return [
          r.name,
          ...("barcodes" in r && Array.isArray(r.barcodes) ? r.barcodes : []),
          "barcode" in r ? r.barcode : "",
          "sku" in r ? r.sku : "",
        ].some((v) => v?.toLocaleLowerCase().includes(q));
      })
      .slice(offset, offset + limit);
  }
}
