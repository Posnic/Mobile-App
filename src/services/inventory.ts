import { z } from "zod";
import { credentials } from "../platform/credentials";
import { ApiError, PosnicApi } from "./api";
import type { Shop } from "../domain/types";
import type {
  InventoryDraft,
  InventoryItem,
  InventoryOperation,
  InventoryReference,
} from "../domain/inventory";
import { inventoryPayload } from "../domain/inventory";
const operation = z.object({
  id: z.string(),
  operationId: z.string().regex(/^[a-f0-9]{64}$/),
  mode: z.enum(["count", "receive", "damage", "loss"]),
  state: z.enum(["prepared", "applying", "conflict", "complete", "cancelled"]),
  reason: z.string(),
  approvalRequired: z.boolean(),
  applied: z.array(z.string()),
  conflicts: z.array(z.string()),
  lines: z.array(
    z.object({
      itemId: z.string(),
      name: z.string(),
      quantity: z.number().int(),
      expected: z.number().int(),
      actualOpening: z.number().int().optional(),
      actualClosing: z.number().int().optional(),
    }),
  ),
});
const row = z
  .object({ id: z.string(), name: z.string(), active: z.boolean() })
  .passthrough();
const inventoryItem = row.extend({
  editIdentifiers: z.boolean().optional(),
  editCategory: z.boolean().optional(),
  detailsRevision: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  tracked: z.boolean(),
  quantity: z.number().int().nullable(),
  revision: z.string().regex(/^[a-f0-9]{64}$/),
  price: z.number().int().nonnegative(),
  code: z.string(),
  category: z.string(),
  visual: z.string(),
  taxBps: z.number().int(),
  taxInclusive: z.boolean(),
  unit: z.string(),
  supplierId: z.string(),
  supplierName: z.string(),
  categoryId: z.string(),
  sku: z.string(),
  quantityScale: z.literal(1000).optional(),
  image: z.string().max(2048).optional(),
});
export class InventoryApi {
  private api: PosnicApi;
  private reader: PosnicApi;
  constructor(private shop: Shop) {
    if (!shop.baseUrl || shop.mode !== "live") throw Error("serverUpgrade");
    this.api = new PosnicApi(shop.baseUrl);
    this.reader = new PosnicApi(shop.baseUrl, fetch, 4500);
  }
  private async request(path: string, body?: unknown) {
    const token = await credentials.get(this.shop.baseUrl!);
    if (!token) throw Error("serverSignIn");
    return (path.startsWith("catalogue?") ? this.reader : this.api).request(
      "/mobile/v1/inventory/" + path,
      body === undefined
        ? undefined
        : {
            ...(body as Record<string, unknown>),
            scope: {
              shopId: this.shop.id,
              branchId: this.shop.branchId,
              staffId: this.shop.staffId,
            },
          },
      token,
    );
  }
  async quickLookup(q: string) {
    const page = z
      .object({
        branch: z.string(),
        prices: z.boolean(),
        digits: z.number().int().min(0).max(4),
        exact: z.boolean().optional(),
        scope: z.object({
          shopId: z.string(),
          branchId: z.string(),
          staffId: z.string(),
        }),
        options: z
          .object({
            suppliers: z.array(z.object({ id: z.string(), name: z.string() })),
            categories: z
              .array(z.object({ id: z.string(), name: z.string() }))
              .default([]),
            units: z
              .array(z.object({ id: z.string(), name: z.string() }))
              .default([]),
            taxes: z
              .array(
                z.object({
                  id: z.string(),
                  name: z.string(),
                  rate: z.number(),
                }),
              )
              .default([]),
          })
          .optional(),
        rows: z
          .array(
            inventoryItem.extend({
              selling: z.number(),
              cost: z.number().optional(),
              requiresConfiguration: z.boolean(),
            }),
          )
          .optional(),
      })
      .parse(await this.request("quick-stock?q=" + encodeURIComponent(q)));
    if (
      page.scope.branchId !== this.shop.branchId ||
      page.scope.shopId !== this.shop.id ||
      page.scope.staffId !== this.shop.staffId
    )
      throw Error("serverSignIn");
    return page;
  }
  async quickSave(body: object) {
    const result = await this.request("quick-stock", body);
    const created = z.object({ item: inventoryItem }).safeParse(result);
    if (created.success) return created.data.item.quantity;
    const saved = operation.parse(result);
    if (saved.state !== "complete") throw Error("inventoryConflict");
    return saved.lines[0]?.actualClosing;
  }
  async catalogue(kind = "items", q = "", after = "", barcode = "") {
    const page = z
      .object({
        shopId: z.string(),
        branchId: z.string(),
        staffId: z.string(),
        asOf: z.string(),
        permissions: z.object({
          read: z.boolean(),
          write: z.boolean(),
          approvalActions: z.array(z.string()),
        }),
        rows: z.array(row).max(200),
        next: z
          .string()
          .regex(/^[a-f0-9]{24}$/)
          .nullable(),
      })
      .parse(
        await this.request(
          "catalogue?kind=" +
            encodeURIComponent(kind) +
            "&q=" +
            encodeURIComponent(q) +
            (after ? "&after=" + encodeURIComponent(after) : "") +
            (barcode ? "&barcode=" + encodeURIComponent(barcode) : ""),
        ),
      );
    if (
      page.shopId !== this.shop.id ||
      page.branchId !== this.shop.branchId ||
      page.staffId !== this.shop.staffId
    )
      throw Error("invalidServer");
    if (page.next && after && page.next <= after) throw Error("invalidServer");
    const rows =
      kind === "items"
        ? page.rows.map((r) => {
            const parsed = inventoryItem.parse(r);
            if (parsed.image?.startsWith("/"))
              parsed.image = new URL(
                parsed.image,
                this.shop.baseUrl,
              ).toString();
            return parsed;
          })
        : page.rows;
    return {
      ...page,
      rows: rows as unknown as (InventoryItem | InventoryReference)[],
    };
  }
  async editDetails(
    item: InventoryItem,
    changes: {
      name?: string;
      supplierId?: string;
      categoryId?: string;
      sku?: string;
      barcode?: string;
    },
  ) {
    if (
      !item.detailsRevision ||
      (changes.categoryId !== undefined && !item.editCategory)
    )
      throw Error("serverUpgrade");
    if (
      (changes.sku !== undefined || changes.barcode !== undefined) &&
      !item.editIdentifiers
    )
      throw Error("serverUpgrade");
    const page = z
      .object({
        shopId: z.string(),
        branchId: z.string(),
        staffId: z.string(),
        previousRevision: z
          .string()
          .regex(/^[a-f0-9]{64}$/)
          .optional(),
        item: inventoryItem,
      })
      .parse(
        await this.request(
          "items/" + encodeURIComponent(item.id) + "/details",
          { ...changes, detailsRevision: item.detailsRevision },
        ),
      );
    if (
      page.shopId !== this.shop.id ||
      page.branchId !== this.shop.branchId ||
      page.staffId !== this.shop.staffId ||
      page.item.id !== item.id ||
      !page.item.detailsRevision
    )
      throw Error("invalidServer");
    if (page.item.image?.startsWith("/"))
      page.item.image = new URL(page.item.image, this.shop.baseUrl).toString();
    return {
      fresh: page.item as InventoryItem,
      previousRevision: page.previousRevision,
    };
  }
  async availability(
    id: string,
    changes: { itemId: string; available: boolean; revision: string }[],
  ) {
    return z
      .object({
        confirmedAt: z.string(),
        results: z.array(
          z.object({
            itemId: z.string(),
            state: z.enum(["confirmed", "conflict"]),
            item: inventoryItem.optional(),
          }),
        ),
      })
      .parse(await this.request("availability", { id, changes }));
  }
  async prepare(draft: InventoryDraft): Promise<InventoryOperation> {
    return operation.parse(
      await this.request("operations", inventoryPayload(draft)),
    );
  }
  async status(id: string) {
    return operation.parse(
      await this.request("operations/" + encodeURIComponent(id)),
    );
  }
  async findRequest(id: string) {
    return z
      .object({ operation: operation.nullable() })
      .parse(await this.request("requests/" + encodeURIComponent(id)))
      .operation;
  }
  async abandonRequest(id: string) {
    return operation.parse(
      await this.request("requests/" + encodeURIComponent(id) + "/cancel", {}),
    );
  }
  async confirm(id: string) {
    return operation.parse(
      await this.request(
        "operations/" + encodeURIComponent(id) + "/confirm",
        {},
      ),
    );
  }
  async cancel(id: string) {
    return operation.parse(
      await this.request(
        "operations/" + encodeURIComponent(id) + "/cancel",
        {},
      ),
    );
  }
  async operations(after = "") {
    return z
      .object({ rows: z.array(operation), next: z.string().nullable() })
      .parse(
        await this.request(
          "operations" + (after ? "?after=" + encodeURIComponent(after) : ""),
        ),
      );
  }
  async history(itemId: string, before = "") {
    const path =
      "/mobile/v1/inventory/items/" +
      encodeURIComponent(itemId) +
      "/history" +
      (before ? "?before=" + encodeURIComponent(before) : "");
    const token = await credentials.get(this.shop.baseUrl!);
    if (!token) throw Error("serverSignIn");
    // Retry this read once without replaying stock changes or switching sessions.
    const read = () => this.api.request(path, undefined, token);
    const response = await read().catch(async (error: unknown) => {
      if (!(error instanceof ApiError) || error.status !== 502) throw error;
      await new Promise((resolve) => setTimeout(resolve, 350));
      if ((await credentials.get(this.shop.baseUrl!)) !== token)
        throw Error("serverSignIn");
      return read();
    });
    return z
      .object({
        rows: z.array(
          z.object({
            id: z.string(),
            at: z.string().nullable(),
            reason: z.string(),
            note: z.string(),
            opening: z.string(),
            closing: z.string(),
            quantity: z.string(),
            actor: z.string(),
          }),
        ),
        next: z.string().nullable(),
      })
      .parse(response);
  }
}
