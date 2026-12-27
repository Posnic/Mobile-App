import { reprice, type Details } from "../domain/saleActions";
import { queueCounter, counterScope } from "../domain/counters";
import {
  editTender,
  removeTender,
  confirmTender,
  settleTenders,
  tenderBalance,
  type TenderEdit,
  type TenderPlan,
} from "../domain/tenders";
import { mobileUpiAccounts, paymentReferenceLimit } from "../domain/payments";
import {
  catalogueCollector,
  type CatalogueQuery,
  type CatalogueResult,
} from "./catalogueQuery";
import type { Storage, Change, CatalogueInput } from "./storage";
import { InventoryStore } from "./inventory";
import type {
  Cart,
  Customer,
  Item,
  Line,
  Outbox,
  Payment,
  Sale,
  SessionData,
  Settings,
  Shop,
} from "../domain/types";
import { quickCode, totals } from "../domain/money";
import { receiptSources } from "../services/receiptWording";
import { trainingItems, trainingShop } from "./training";
import {
  resolveProductScan,
  cameraAlternate,
  combineScans,
} from "../domain/scanning";
import type { DirectPrintJob } from "../domain/types";
import { receiptsToPrune, printNeedsAttention } from "../domain/retention";
import { photoReady, photoScore, type PhotoDraft } from "../domain/photoOrders";
import { translator } from "../i18n";

export class Repository {
  private productKey(shop: Shop) {
    return (
      "product-draft:" +
      JSON.stringify([shop.baseUrl, shop.id, shop.branchId, shop.staffId])
    );
  }
  async productDraft() {
    const shop = await this.authorized("itemWrite");
    return this.store.get<import("../domain/product").ProductDraft>(
      this.productKey(shop),
    );
  }
  async saveProductDraft(
    draft: import("../domain/product").ProductDraft | null,
  ) {
    return this.serial(async () => {
      const shop = await this.authorized("itemWrite");
      await this.store.batch([{ key: this.productKey(shop), value: draft }]);
    });
  }
  async confirmProduct(shop: Shop, item: Item, id: string) {
    return this.serial(async () => {
      const current = await this.authorized("itemWrite");
      if (this.productKey(current) !== this.productKey(shop))
        throw Error("invalidServer");
      const draft = await this.store.get<
        import("../domain/product").ProductDraft
      >(this.productKey(shop));
      if (draft?.id !== id) throw Error("photoChanged");
      await this.store.batch([
        { key: "item:" + item.id, value: item },
        { key: this.productKey(shop), value: null },
      ]);
      this.catalogueCache = null;
      this.availabilityGeneration++;
    });
  }
  inventory(shop: Shop) {
    return new InventoryStore(this.store, shop);
  }
  private connectionKey(shop: Shop) {
    return `connections:${shop.id}:${shop.branchId}:${shop.staffId}`;
  }
  async connections(shop: Shop): Promise<string[]> {
    return [
      ...new Set([
        shop.baseUrl!,
        ...((await this.store.get<string[]>(this.connectionKey(shop))) ?? []),
      ]),
    ].filter(Boolean);
  }
  private basketKey(shop: Shop) {
    return (
      "route-baskets:" +
      JSON.stringify([shop.id, shop.branchId, shop.staffId, shop.baseUrl])
    );
  }
  async hasBaskets() {
    await this.tail;
    const cart = await this.store.get<Cart>("cart");
    return !!(
      cart?.lines.length ||
      cart?.customer ||
      (await this.store.list<Cart>("held:")).length
    );
  }
  private async checkTransition(park = false) {
    if ((await this.store.get<Cart>("cart"))?.tenderPlan)
      throw Error("connectionPending");
    if (await this.store.get("upi-draft")) throw Error("connectionPending");
    const sales = await this.store.list<Sale>("sale:");
    const prints = await this.store.list<DirectPrintJob>("print:");
    if (
      (await this.store.list<Outbox>("outbox:")).length ||
      sales.some((s) => s.sync !== "synced" || s.tillPrint === "pending") ||
      prints.some(printNeedsAttention)
    )
      throw Error("connectionPending");
    const cart = await this.store.get<Cart>("cart");
    const held = await this.store.list<Cart>("held:");
    const occupied = !!(cart?.lines.length || cart?.customer || held.length);
    if (occupied && !park) throw Error("connectionCart");
    return { sales, prints, cart, held, occupied };
  }
  async checkBranchSwitch(allowParking = false) {
    await this.serial(() => this.checkTransition(allowParking));
  }
  async switchConnection(
    shop: Shop,
    items: CatalogueInput,
    approvedBranch?: string,
    verifiedTill?: string,
    parkBaskets = false,
  ) {
    return this.serial(async () => {
      const current = await this.store.get<Shop>("shop");
      if (
        !current ||
        current.mode !== "live" ||
        shop.mode !== "live" ||
        current.id !== shop.id ||
        (approvedBranch === undefined
          ? current.branchId !== shop.branchId
          : !approvedBranch ||
            approvedBranch !== shop.branchId ||
            (!shop.baseUrl?.startsWith("https://") &&
              verifiedTill !== shop.baseUrl)) ||
        current.staffId !== shop.staffId ||
        !shop.baseUrl
      )
        throw Error("connectionWrongShop");
      // Reauthentication to the same endpoint must remain possible with an outbox.
      const branchChanged = current.branchId !== shop.branchId;
      if (!branchChanged && current.baseUrl === shop.baseUrl) {
        await this.replaceCatalogue(items, [
          { key: "shop", value: shop },
          {
            key: "catalogue-updated-at",
            value: new Date(this.now()).toISOString(),
          },
        ]);
        this.catalogueCache = null;
        this.availabilityGeneration++;
        return;
      }
      const { sales, prints, cart, held, occupied } =
        await this.checkTransition(
          parkBaskets &&
            (!branchChanged ||
              (current.baseUrl === shop.baseUrl &&
                shop.baseUrl.startsWith("https://"))),
        );
      const changes: Change[] = [];
      // Catalogue grants and customer references belong to the issuing server.
      // Keep them with the original route, even within one branch.
      const originalKey = this.basketKey(current);
      const targetKey = this.basketKey(shop);
      const restored = await this.store.get<{
        cart: Cart | null;
        held: Cart[];
      }>(targetKey);
      if (occupied) {
        if (await this.store.get(originalKey)) throw Error("connectionCart");
        changes.push({ key: originalKey, value: { cart, held } });
        for (const row of held)
          changes.push({ key: "held:" + row.id, value: null });
      }
      if (restored) {
        for (const row of restored.held)
          changes.push({ key: "held:" + row.id, value: row });
        changes.push({ key: targetKey, value: null });
      }
      changes.push(
        { key: "cart", value: restored?.cart ?? this.newCart() },
        { key: "wording-cache", value: null },
      );
      if (branchChanged || current.baseUrl !== shop.baseUrl) {
        const prefix = (s: Shop) =>
          `connection-history:${encodeURIComponent(s.baseUrl!)}:${s.id}:${s.branchId}:${s.staffId}:`;
        for (const sale of sales) {
          changes.push(
            { key: prefix(current) + sale.id, value: sale },
            { key: "sale:" + sale.id, value: null },
          );
        }
        for (const sale of await this.store.list<Sale>(prefix(shop)))
          changes.push({ key: "sale:" + sale.id, value: sale });
        for (const job of prints)
          changes.push(
            {
              key: `connection-print:${encodeURIComponent(current.baseUrl!)}:${current.id}:${current.branchId}:${current.staffId}:${job.id}`,
              value: job,
            },
            { key: "print:" + job.id, value: null },
          );
        for (const customer of await this.store.list<Customer>("customer:"))
          changes.push({ key: "customer:" + customer.id, value: null });
      }
      await this.replaceCatalogue(items, [
        ...changes,
        { key: "shop", value: shop },
        {
          key: this.connectionKey(shop),
          value: [
            ...new Set([
              ...(await this.connections(branchChanged ? shop : current)),
              shop.baseUrl,
            ]),
          ],
        },
        {
          key: "catalogue-updated-at",
          value: new Date(this.now()).toISOString(),
        },
      ]);
      this.catalogueCache = null;
      this.availabilityGeneration++;
    });
  }
  private tail: Promise<unknown> = Promise.resolve();
  private catalogueCache: CatalogueResult | null = null;
  constructor(
    private store: Storage,
    private uuid: () => string,
    private now: () => number = Date.now,
  ) {}
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const result = this.tail.then(fn);
    this.tail = result.catch(() => {});
    return result;
  }
  newCart(): Cart {
    return {
      id: this.uuid(),
      lines: [],
      createdAt: new Date(this.now()).toISOString(),
    };
  }
  async load(): Promise<SessionData> {
    await this.tail;
    const [
      shop,
      items,
      cart,
      held,
      sales,
      outbox,
      settings,
      customers,
      catalogueUpdatedAt,
    ] = await Promise.all([
      this.store.get<Shop>("shop"),
      this.catalogueCache ?? this.queryCatalogue({}),
      this.store.get<Cart>("cart"),
      this.store.list<Cart>("held:"),
      this.store.list<Sale>("sale:"),
      this.store.list<Outbox>("outbox:"),
      this.store.get<Settings>("settings"),
      this.store.list<Customer>("customer:"),
      this.store.get<string>("catalogue-updated-at"),
    ]);
    this.catalogueCache = items;
    return {
      shop,
      upiDraft: await this.store.get<Sale>("upi-draft"),
      favourites: shop
        ? ((await this.store.get<string[]>(this.favouritesKey(shop))) ?? [])
        : [],
      catalogueUpdatedAt: catalogueUpdatedAt ?? undefined,
      items: items.items,
      catalogue: items.summary,
      cart: cart ?? this.newCart(),
      held,
      sales: sales.sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      outbox,
      settings: settings ?? {
        locale: "en",
        printer: "system",
        autoPrint: false,
      },
      customers,
    };
  }
  private async queryCatalogue(
    query: CatalogueQuery,
  ): Promise<CatalogueResult> {
    if (this.store.catalogue) return this.store.catalogue(query);
    const result = catalogueCollector(query);
    for (const item of await this.store.list<Item>("item:")) result.add(item);
    return result.finish();
  }
  async catalogue(query: CatalogueQuery = {}) {
    await this.tail;
    return this.queryCatalogue(query);
  }
  private favouritesKey(shop: Shop) {
    return (
      "favourites:" +
      JSON.stringify([shop.mode, shop.id, shop.branchId, shop.staffId])
    );
  }
  async toggleFavourite(id: string) {
    return this.serial(async () => {
      const shop = await this.authorized("sell");
      const key = this.favouritesKey(shop);
      const current = (await this.store.get<string[]>(key)) ?? [];
      const item = await this.store.get<Item>("item:" + id);
      if (!current.includes(id) && (!item || !item.active))
        throw Error("notFound");
      await this.store.batch([
        {
          key,
          value: current.includes(id)
            ? current.filter((value) => value !== id)
            : [...current, id],
        },
      ]);
    });
  }
  async *imageItems(): AsyncGenerator<Item> {
    const version = (await this.store.get<Shop>("shop"))?.snapshotVersion;
    let offset = 0;
    for (;;) {
      const page = await this.catalogue({
        imagesOnly: true,
        offset,
        limit: 256,
      });
      if ((await this.store.get<Shop>("shop"))?.snapshotVersion !== version)
        throw Error("catalogueChanged");
      for (const item of page.items) yield item;
      offset += page.items.length;
      if (offset >= page.total || !page.items.length) return;
    }
  }
  private async itemKeys() {
    return this.store.keys
      ? this.store.keys("item:")
      : (await this.store.list<Item>("item:")).map((item) => "item:" + item.id);
  }
  async startTraining() {
    return this.serial(async () => {
      if (await this.store.get("shop")) throw new Error("shopAlreadyPaired");
      await this.store.batch([
        { key: "shop", value: trainingShop },
        { key: "cart", value: this.newCart() },
        ...trainingItems.map((item) => ({
          key: "item:" + item.id,
          value: item,
        })),
      ]);
      this.catalogueCache = null;
    });
  }
  private async replaceCatalogue(items: CatalogueInput, changes: Change[]) {
    if (!Array.isArray(items)) {
      if (!this.store.replaceCatalogue) throw Error("storageUnavailable");
      await this.store.replaceCatalogue(items, changes);
      return;
    }
    if (new Set(items.map((item) => item.id)).size !== items.length)
      throw Error("invalidServer");
    const old = await this.itemKeys();
    await this.store.batch([
      ...old.map((key) => ({ key, value: null })),
      ...items.map((item) => ({ key: "item:" + item.id, value: item })),
      ...changes,
    ]);
  }
  async pair(shop: Shop, items: CatalogueInput) {
    return this.serial(async () => {
      if (await this.store.get("shop")) throw new Error("shopAlreadyPaired");
      if (!shop.id || !shop.branchId || !shop.snapshotVersion)
        throw new Error("invalidServer");
      const key = this.basketKey(shop);
      const restored = await this.store.get<{
        cart: Cart | null;
        held: Cart[];
      }>(key);
      await this.replaceCatalogue(items, [
        { key: "shop", value: shop },
        {
          key: "catalogue-updated-at",
          value: new Date(this.now()).toISOString(),
        },
        { key: "cart", value: restored?.cart ?? this.newCart() },
        ...(restored?.held ?? []).map((row) => ({
          key: "held:" + row.id,
          value: row,
        })),
        { key, value: null },
      ]);
      this.catalogueCache = null;
    });
  }
  async leaveTraining() {
    return this.serial(async () => {
      if ((await this.store.get<Cart>("cart"))?.tenderPlan)
        throw Error("connectionPending");
      const shop = await this.store.get<Shop>("shop");
      const sales = await this.store.list<Sale>("sale:");
      if (
        shop?.mode !== "training" ||
        sales.some((s) => !s.training) ||
        (await this.store.list<Outbox>("outbox:")).length
      )
        throw new Error("permissionDenied");
      const changes: Change[] = [
        "shop",
        "cart",
        "receipt-sequence",
        "catalogue-updated-at",
        "wording-cache",
      ].map((key) => ({ key, value: null }));
      for (const key of await this.itemKeys())
        changes.push({ key, value: null });
      for (const prefix of ["sale:", "held:", "customer:", "print:"])
        for (const row of await this.store.list<{ id: string }>(prefix))
          changes.push({ key: prefix + row.id, value: null });
      await this.store.batch(changes);
      this.catalogueCache = null;
    });
  }
  async signOut() {
    if (await this.store.get("upi-draft")) throw Error("connectionPending");
    return this.serial(async () => {
      if (
        (await this.store.list<DirectPrintJob>("print:")).some(
          printNeedsAttention,
        )
      )
        throw new Error("printCheckPaper");
      const sales = await this.store.list<Sale>("sale:");
      const cart = await this.store.get<Cart>("cart");
      if (
        (await this.store.list<Outbox>("outbox:")).length ||
        sales.some(
          (s) =>
            !s.training && (s.sync !== "synced" || s.tillPrint === "pending"),
        )
      )
        throw new Error("signOutPending");
      if (cart?.lines.length || (await this.store.list<Cart>("held:")).length)
        throw new Error("signOutCart");
      const shop = await this.store.get<Shop>("shop");
      const changes: Change[] = [
        "shop",
        "cart",
        "receipt-sequence",
        "catalogue-updated-at",
      ].map((key) => ({ key, value: null }));
      changes.push({ key: "wording-cache", value: null });
      // Keep acknowledged receipts locally without exposing another cashier's history.
      for (const sale of sales)
        changes.push({
          key: `archive:${shop?.id}:${shop?.staffId}:${sale.id}`,
          value: sale,
        });
      for (const job of await this.store.list<DirectPrintJob>("print:")) {
        changes.push({
          key: `print-audit:${shop?.id}:${shop?.staffId}:${job.id}`,
          value: job,
        });
        changes.push({ key: "print:" + job.id, value: null });
      }
      for (const key of await this.itemKeys())
        changes.push({ key, value: null });
      for (const prefix of ["sale:", "held:", "customer:"])
        for (const row of await this.store.list<{ id: string }>(prefix))
          changes.push({ key: prefix + row.id, value: null });
      await this.store.batch(changes);
      this.catalogueCache = null;
    });
  }
  private async authorized(
    action: keyof Shop["permissions"],
    settling = false,
  ): Promise<Shop> {
    if (!settling && (await this.store.get<Cart>("cart"))?.tenderPlan)
      throw Error("connectionPending");
    if (await this.store.get("upi-draft")) throw Error("connectionPending");
    const shop = await this.store.get<Shop>("shop");
    if (!shop || shop.permissions[action] !== true)
      throw new Error("permissionDenied");
    if (
      Date.parse(shop.offlineUntil) <= this.now() ||
      !Number.isFinite(Date.parse(shop.offlineUntil))
    )
      throw new Error("grantExpired");
    return shop;
  }
  async suspendPermissions(expected: Shop) {
    return this.serial(async () => {
      const shop = await this.store.get<Shop>("shop");
      if (
        !shop ||
        shop.id !== expected.id ||
        shop.branchId !== expected.branchId ||
        shop.staffId !== expected.staffId ||
        shop.baseUrl !== expected.baseUrl
      )
        return;
      await this.store.batch([
        {
          key: "shop",
          value: {
            ...shop,
            capabilities: {
              ...shop.capabilities,
              aiAssist: false,
              inventory: false,
            },
            permissions: Object.fromEntries(
              Object.keys(shop.permissions).map((key) => [key, false]),
            ),
          },
        },
      ]);
    });
  }
  private availabilityGeneration = 0;
  catalogueGeneration() {
    return this.availabilityGeneration;
  }
  async refreshCatalogue(
    shop: Shop,
    items: CatalogueInput,
    expectedGeneration?: number,
  ) {
    return this.serial(async () => {
      const current = await this.store.get<Shop>("shop");
      if (
        !current ||
        current.mode !== "live" ||
        shop.mode !== "live" ||
        current.id !== shop.id ||
        current.branchId !== shop.branchId ||
        current.staffId !== shop.staffId ||
        current.baseUrl !== shop.baseUrl
      )
        throw new Error("invalidServer");
      // A download started before an acknowledged availability edit is stale,
      // even when it arrives after that edit. The next sync fetches fresh data.
      if (
        expectedGeneration !== undefined &&
        expectedGeneration !== this.availabilityGeneration
      )
        return;
      // Activate all pages and the grant together. Paid/held snapshots stay untouched.
      await this.replaceCatalogue(items, [
        { key: "shop", value: shop },
        {
          key: "catalogue-updated-at",
          value: new Date(this.now()).toISOString(),
        },
      ]);
      this.catalogueCache = null;
    });
  }
  async applyAvailability(shop: Shop, items: Item[]) {
    return this.serial(async () => {
      const current = await this.store.get<Shop>("shop");
      if (
        !current ||
        current.id !== shop.id ||
        current.branchId !== shop.branchId ||
        current.baseUrl !== shop.baseUrl
      )
        throw Error("invalidServer");
      const changes: Change[] = [];
      for (const item of items) {
        const old = await this.store.get<Item>("item:" + item.id);
        // A restore needs a fresh signed catalogue before it becomes sellable.
        if (old && !item.active)
          changes.push({
            key: "item:" + item.id,
            value: { ...old, active: false },
          });
      }
      await this.store.batch(changes);
      this.availabilityGeneration++;
      this.catalogueCache = null;
    });
  }
  async variants(item: Item) {
    await this.tail;
    const ids = item.variant?.ids ?? [item.id];
    const items = await Promise.all(
      ids.map((id) => this.store.get<Item>("item:" + id)),
    );
    return items.filter(
      (i): i is Item =>
        !!i?.active &&
        !i.requiresConfiguration &&
        i.variant?.group === item.variant?.group,
    );
  }
  async addItem(
    item: Item,
    requestedQuantity?: number,
    picks?: number[][],
    committed?: (cart: Cart, shop: Shop) => void,
  ) {
    return this.serial(async () => {
      const shop = await this.authorized("sell");
      const current = await this.store.get<Item>("item:" + item.id);
      if (
        !current ||
        !current.active ||
        [
          "name",
          "price",
          "taxBps",
          "taxInclusive",
          "barcode",
          "quantityScale",
          "unit",
        ].some((key) => current[key as keyof Item] !== item[key as keyof Item])
      )
        throw new Error("catalogueChanged");
      if (current.requiresConfiguration) throw new Error("itemUnavailable");
      if (current.quantityScale === 1000 && requestedQuantity === undefined)
        throw Error("invalidQuantity");
      const quantity = requestedQuantity ?? 1;
      if (JSON.stringify(current.groups) !== JSON.stringify(item.groups))
        throw Error("catalogueChanged");
      let price = current.price;
      const names: string[] = [];
      if (current.groups) {
        if (!picks || picks.length !== current.groups.length)
          throw Error("itemUnavailable");
        current.groups.forEach((g, n) => {
          const selected = picks[n]!;
          if (
            !Array.isArray(selected) ||
            selected.length < g.min ||
            selected.length > g.max ||
            new Set(selected).size !== selected.length
          )
            throw Error("itemUnavailable");
          for (const i of selected) {
            const option = g.choices[i];
            if (!Number.isInteger(i) || !option) throw Error("itemUnavailable");
            names.push(option.name);
            price += option.delta;
          }
        });
      } else if (picks) throw Error("itemUnavailable");
      if (price < 0 || !Number.isSafeInteger(price))
        throw Error("invalidAmount");
      totals([{ ...item, price, quantity }]);
      const cart = (await this.store.get<Cart>("cart")) ?? this.newCart();
      const existing = cart.lines.find(
        (line) =>
          line.itemId === item.id &&
          line.price === price &&
          !line.details &&
          !line.adjustment &&
          JSON.stringify(line.picks) === JSON.stringify(picks) &&
          line.snapshotVersion === shop.snapshotVersion,
      );
      if (existing) {
        existing.quantity =
          Math.round((existing.quantity + quantity) * 1000) / 1000;
      } else
        cart.lines.push({
          snapshotVersion: shop.snapshotVersion,
          offlineUntil: shop.offlineUntil,
          id: this.uuid(),
          itemId: item.id,
          name: item.name + (names.length ? " · " + names.join(", ") : ""),
          ...(picks ? { picks } : {}),
          quantity,
          ...(item.quantityScale
            ? { quantityScale: item.quantityScale, unit: item.unit }
            : {}),
          price,
          ...(current.catalogueDiscount ? { cataloguePriced: true } : {}),
          taxBps: item.taxBps,
          taxInclusive: item.taxInclusive,
        });
      reprice(cart, shop);
      totals(cart.lines);
      await this.store.batch([{ key: "cart", value: cart }]);
      committed?.(cart, shop);
    });
  }
  photoScope(shop: Shop) {
    return JSON.stringify([shop.mode, shop.id, shop.branchId, shop.staffId]);
  }
  async photoDraft(): Promise<PhotoDraft | null> {
    return this.serial(async () => {
      const shop = await this.authorized("sell");
      const changes: Change[] = [];
      for (const row of await this.store.list<PhotoDraft>("photo:"))
        if (!(Date.parse(row.createdAt) + 7 * 86400000 > this.now()))
          changes.push({ key: "photo:" + row.scope, value: null });
      if (changes.length) await this.store.batch(changes);
      return this.store.get<PhotoDraft>("photo:" + this.photoScope(shop));
    });
  }
  async savePhotoDraft(draft: PhotoDraft, expectedRevision: number | null) {
    return this.serial(async () => {
      const shop = await this.authorized("sell");
      if (draft.scope !== this.photoScope(shop))
        throw Error("permissionDenied");
      const key = "photo:" + draft.scope;
      const previous = await this.store.get<PhotoDraft>(key);
      if (
        previous &&
        Date.parse(previous.createdAt) + 7 * 86400000 > this.now() &&
        (previous.id !== draft.id ||
          previous.revision !== expectedRevision ||
          previous.imported)
      )
        throw Error("photoChanged");
      if (draft.image.length > 7000000 || draft.lines.length > 50)
        throw Error("photoInvalid");
      const next = { ...draft, revision: (expectedRevision ?? -1) + 1 };
      await this.store.batch([{ key, value: next }]);
      return next;
    });
  }
  async discardPhotoDraft(id: string) {
    return this.serial(async () => {
      const shop = await this.authorized("sell");
      const key = "photo:" + this.photoScope(shop);
      const draft = await this.store.get<PhotoDraft>(key);
      if (draft?.id !== id) throw Error("photoChanged");
      await this.store.batch([{ key, value: null }]);
    });
  }
  async matchPhotoProducts(text: string): Promise<Item[]> {
    await this.authorized("sell");
    const candidates: { item: Item; score: number }[] = [];
    // Search every local item in bounded pages, not only the visible catalogue page.
    let offset = 0;
    for (;;) {
      const page = await this.catalogue({ offset, limit: 256 });
      for (const item of page.items) {
        const score = photoScore(item, text);
        if (score > 0) candidates.push({ item, score });
      }
      candidates.sort(
        (a, b) => b.score - a.score || a.item.name.localeCompare(b.item.name),
      );
      candidates.length = Math.min(candidates.length, 8);
      offset += page.items.length;
      if (!page.items.length || offset >= page.total) break;
    }
    return candidates.map((c) => c.item);
  }
  async importPhotoDraft(id: string, revision: number) {
    return this.serial(async () => {
      const shop = await this.authorized("sell");
      const key = "photo:" + this.photoScope(shop);
      const draft = await this.store.get<PhotoDraft>(key);
      if (!draft || draft.id !== id) throw Error("photoChanged");
      if (draft.imported) return draft.imported;
      if (draft.revision !== revision || !photoReady(draft))
        throw Error("photoReviewRequired");
      if (Date.parse(draft.createdAt) + 7 * 86400000 <= this.now())
        throw Error("photoChanged");
      const cart = (await this.store.get<Cart>("cart")) ?? this.newCart();
      for (const row of draft.lines.filter((l) => !l.excluded)) {
        const item = await this.store.get<Item>("item:" + row.item!.id);
        if (
          !item ||
          !item.active ||
          item.requiresConfiguration ||
          item.groups ||
          [
            "name",
            "price",
            "taxBps",
            "taxInclusive",
            "quantityScale",
            "unit",
          ].some((k) => item[k as keyof Item] !== row.item![k as keyof Item])
        )
          throw Error("catalogueChanged");
        const line: Line = {
          id: this.uuid(),
          itemId: item.id,
          name: item.name,
          quantity: row.quantity!,
          quantityScale: item.quantityScale,
          unit: item.unit,
          price: item.price,
          taxBps: item.taxBps,
          taxInclusive: item.taxInclusive,
          snapshotVersion: shop.snapshotVersion,
          offlineUntil: shop.offlineUntil,
        };
        totals([line]);
        cart.lines.push(line);
      }
      reprice(cart, shop);
      totals(cart.lines);
      // One durable commit: crash/retry cannot import the same capture twice.
      await this.store.batch([
        { key: "cart", value: cart },
        {
          key,
          value: {
            ...draft,
            image: "",
            imported: cart.id,
            revision: draft.revision + 1,
          },
        },
      ]);
      return cart.id;
    });
  }
  async scanItem(input: string, format?: string): Promise<Item> {
    const barcode = input.replace(/[\r\n]+$/, "");
    // Keep both encodings on the same catalogue revision during a refresh.
    return this.serial(async () => {
      const { items } = await this.queryCatalogue({ barcode, limit: 2 });
      const alternate = cameraAlternate(barcode, format);
      const matches = alternate
        ? combineScans(
            items,
            (await this.queryCatalogue({ barcode: alternate, limit: 2 })).items,
          )
        : items;
      return resolveProductScan(matches, input, format);
    });
  }
  async scanProduct(input: string): Promise<string> {
    const item = await this.scanItem(input);
    await this.addItem(item);
    return item.name;
  }
  private quickLine(
    shop: Shop,
    price: number,
    name: string,
    staffNote?: string,
  ): Line {
    if (!shop.permissions.quickSale || !shop.permissions.sell)
      throw Error("permissionDenied");
    if (!Number.isSafeInteger(price) || price <= 0)
      throw Error("invalidAmount");
    return {
      snapshotVersion: shop.snapshotVersion,
      offlineUntil: shop.offlineUntil,
      id: this.uuid(),
      name: name.trim() || "Custom amount",
      ...(staffNote?.trim()
        ? { staffNote: staffNote.trim().slice(0, 240) }
        : {}),
      quantity: 1,
      price,
      taxBps: shop.quickTaxBps,
      taxInclusive: shop.quickTaxInclusive,
    };
  }
  async addQuick(
    price: number,
    name: string,
    cartId?: string,
    receiptOnly = false,
    staffNote?: string,
    details?: Details,
  ) {
    return this.serial(async () => {
      const shop = await this.authorized("quickSale");
      const cart = (await this.store.get<Cart>("cart")) ?? this.newCart();
      if (cartId && cart.id !== cartId) throw Error("emptyCart");
      if (details) {
        if (cart.lines.length) throw Error("connectionPending");
        cart.details = details;
      }
      cart.lines.push({
        ...this.quickLine(shop, price, name, staffNote),
        ...(receiptOnly ? { receiptOnly: true } : {}),
      });
      reprice(cart, shop);
      totals(cart.lines);
      await this.store.batch([{ key: "cart", value: cart }]);
    });
  }
  async editDetails(
    cartId: string,
    lineId: string | undefined,
    details: Details,
  ) {
    return this.serial(async () => {
      const shop = await this.authorized("sell");
      const cart = await this.store.get<Cart>("cart");
      if (!cart || cart.id !== cartId || !cart.lines.length)
        throw Error("emptyCart");
      const target = lineId ? cart.lines.find((l) => l.id === lineId) : cart;
      if (!target || (lineId && details.sellerId))
        throw Error("itemUnavailable");
      const clean = Object.fromEntries(
        Object.entries(details).filter(([, v]) => !!v),
      );
      if (Object.keys(clean).length) target.details = clean;
      else delete target.details;
      reprice(cart, shop);
      totals(cart.lines);
      await this.store.batch([{ key: "cart", value: cart }]);
    });
  }
  async quantity(lineId: string, delta: number) {
    return this.serial(async () => {
      const shop = await this.authorized("sell");

      if (delta < 0) await this.authorized("voidLine");
      const cart = await this.store.get<Cart>("cart");
      if (!cart) return;
      const line = cart.lines.find((i) => i.id === lineId);
      if (!line) return;
      if (!Number.isSafeInteger(delta) && delta !== -line.quantity)
        throw Error("invalidAmount");
      line.quantity = Math.round((line.quantity + delta) * 1000) / 1000;
      cart.lines = cart.lines.filter((i) => i.quantity > 0);
      reprice(cart, shop);
      totals(cart.lines);
      await this.store.batch([{ key: "cart", value: cart }]);
    });
  }
  private checkPrice(
    shop: Shop,
    original: number,
    price: number,
    reason: string,
    manager = false,
  ) {
    const cap = shop.discountLimit;
    if (
      !(manager
        ? shop.permissions.managerPrice
        : shop.permissions.priceOverride) ||
      cap === undefined ||
      !Number.isFinite(cap) ||
      cap < 0 ||
      !Number.isSafeInteger(price) ||
      price <= 0 ||
      !original ||
      (!reason.trim() && original !== price) ||
      reason.length > 120 ||
      (!manager && cap > 0 && (original - price) * 100 > original * cap)
    )
      throw Error("permissionDenied");
  }
  async changePrice(
    lineId: string,
    price: number,
    reason: string,
    ticket?: { approval: string; expires: string },
  ) {
    return this.serial(async () => {
      const shop = await this.authorized("sell");
      const cart = await this.store.get<Cart>("cart");
      const line = cart?.lines.find((l) => l.id === lineId);
      if (
        !cart ||
        !line?.itemId ||
        line.cataloguePriced ||
        line.quantityScale === 1000 ||
        line.snapshotVersion !== shop.snapshotVersion
      )
        throw Error("catalogueChanged");
      const source = await this.store.get<Item>("item:" + line.itemId);
      const original = line.adjustment?.original ?? line.price;
      if (
        !source?.active ||
        source.price !== original ||
        source.catalogueDiscount ||
        source.groups ||
        source.requiresConfiguration
      )
        throw Error("catalogueChanged");
      this.checkPrice(
        shop,
        original,
        price,
        reason,
        !!ticket || (original === price && !!shop.permissions.managerPrice),
      );
      if (original === price) delete line.adjustment;
      else
        line.adjustment = {
          original,
          reason: reason.trim(),
          ...(ticket
            ? {
                approval: ticket.approval,
                expires: ticket.expires,
                approvedQuantity: line.quantity,
              }
            : {}),
        };
      line.price = price;
      reprice(cart, shop);
      totals(cart.lines);
      await this.store.batch([{ key: "cart", value: cart }]);
    });
  }
  async setQuantity(lineId: string, quantity: number) {
    return this.serial(async () => {
      const shop = await this.authorized("sell");
      const cart = await this.store.get<Cart>("cart");
      const line = cart?.lines.find((row) => row.id === lineId);
      if (!line || !cart) throw Error("notFound");
      if (quantity < line.quantity) await this.authorized("voidLine");
      line.quantity = quantity;
      reprice(cart, shop);
      totals(cart.lines);
      await this.store.batch([{ key: "cart", value: cart }]);
    });
  }
  async hold(label?: string) {
    return this.serial(async () => {
      await this.authorized("sell");
      const cart = await this.store.get<Cart>("cart");
      if (!cart?.lines.length) throw new Error("emptyCart");
      await this.store.batch([
        {
          key: "held:" + cart.id,
          value: {
            ...cart,
            holdLabel: (label ?? cart.holdLabel ?? "").trim().slice(0, 40),
          },
        },
        { key: "cart", value: this.newCart() },
      ]);
    });
  }
  async resume(id: string) {
    return this.serial(async () => {
      await this.authorized("sell");
      const current = await this.store.get<Cart>("cart");
      if (current?.lines.length) throw new Error("cartNotEmpty");
      const held = await this.store.get<Cart>("held:" + id);
      if (!held) throw new Error("notFound");
      await this.store.batch([
        { key: "cart", value: held },
        { key: "held:" + id, value: null },
      ]);
    });
  }
  async attachBranchCustomer(
    expected: Shop,
    cartId: string,
    customer: Customer,
  ) {
    return this.serial(async () => {
      const shop = await this.authorized("customerLookup");
      await this.authorized("customerWrite");
      await this.authorized("sell");
      const cart = await this.store.get<Cart>("cart");
      if (
        shop.mode !== "live" ||
        shop.id !== expected.id ||
        shop.branchId !== expected.branchId ||
        shop.staffId !== expected.staffId ||
        shop.baseUrl !== expected.baseUrl ||
        !cart ||
        cart.id !== cartId ||
        !/^branch_[a-f0-9]{24}$/.test(customer.id) ||
        !/^[0-9]{0,4}$/.test(customer.phone)
      )
        throw Error("permissionDenied");
      await this.store.batch([{ key: "cart", value: { ...cart, customer } }]);
    });
  }
  async selectCustomer(id: string) {
    return this.serial(async () => {
      await this.authorized("customerWrite");
      const customer = await this.store.get<Customer>("customer:" + id);
      if (!customer || customer.id !== id) throw new Error("notFound");
      const cart = (await this.store.get<Cart>("cart")) ?? this.newCart();
      await this.store.batch([{ key: "cart", value: { ...cart, customer } }]);
    });
  }
  async customer(name: string, phone: string) {
    return this.serial(async () => {
      await this.authorized("customerWrite");
      if (!name.trim() && !phone.trim()) throw new Error("customerRequired");
      const customer: Customer = {
        id: this.uuid(),
        name: name.trim(),
        phone: phone.trim(),
      };
      const cart = (await this.store.get<Cart>("cart")) ?? this.newCart();
      cart.customer = customer;
      await this.store.batch([
        { key: "customer:" + customer.id, value: customer },
        { key: "cart", value: cart },
      ]);
    });
  }
  async createItem(item: Item) {
    return this.serial(async () => {
      const shop = await this.authorized("itemWrite");
      // Master writes require a server version-check contract. Training is isolated.
      if (shop.mode !== "training") throw new Error("serverRequired");
      const code = quickCode(item.code);
      if (code && (await this.queryCatalogue({ code, limit: 1 })).total)
        throw new Error("duplicateCode");
      if (
        !item.name.trim() ||
        !Number.isSafeInteger(item.price) ||
        item.price < 0
      )
        throw new Error("invalidAmount");
      await this.store.batch([
        {
          key: "item:" + item.id,
          value: { ...item, code, name: item.name.trim() },
        },
      ]);
      this.catalogueCache = null;
    });
  }
  private tenderMethods(shop: Shop) {
    if (!shop.tenderMethods?.length || !shop.capabilities.saleSync)
      throw Error("serverUpgrade");
    return shop.tenderMethods.filter((m) =>
      m.kind === "cash" || m.kind === "card"
        ? shop.paymentMethods?.includes(m.kind)
        : m.kind === "transfer",
    );
  }
  private planFor(cart: Cart, shop: Shop): TenderPlan {
    reprice(cart, shop, true);
    const total = totals(cart.lines).total;
    const plan = cart.tenderPlan ?? {
      cartId: cart.id,
      shopId: shop.id,
      branchId: shop.branchId,
      staffId: shop.staffId,
      currency: shop.currency,
      total,
      rows: [],
    };
    if (
      plan.total !== total ||
      plan.cartId !== cart.id ||
      plan.shopId !== shop.id ||
      plan.branchId !== shop.branchId ||
      plan.staffId !== shop.staffId ||
      plan.currency !== shop.currency
    )
      throw Error("connectionPending");
    tenderBalance(plan);
    return plan;
  }
  async updateTender(cartId: string, edit: TenderEdit) {
    return this.serial(async () => {
      const shop = await this.authorized("sell", true);
      const cart = await this.store.get<Cart>("cart");
      if (!cart || cart.id !== cartId || !cart.lines.length)
        throw Error("emptyCart");
      let plan = this.planFor(cart, shop);
      if (edit.type === "cancel") {
        if (plan.rows.some((r) => r.confirmation))
          throw Error("connectionPending");
        plan = { ...plan, rows: [] };
      } else if (edit.type === "remove") plan = removeTender(plan, edit.id);
      else {
        const methods = this.tenderMethods(shop);
        if (edit.type === "confirm") {
          if (
            !plan.rows.some((r) => r.confirmation) &&
            edit.expected.received >= plan.total
          )
            throw Error("invalidAmount");
          plan = confirmTender(plan, edit.expected, methods, edit.reference);
        } else {
          const method = methods.find((m) => m.id === edit.methodId);
          if (!method) throw Error("unavailable");
          plan = editTender(plan, edit.id, method, edit.received);
        }
      }
      const next = { ...cart };
      if (plan.rows.length) next.tenderPlan = plan;
      else delete next.tenderPlan;
      await this.store.batch([{ key: "cart", value: next }]);
      return plan;
    });
  }
  async checkout(
    cartId: string,
    payment: Payment,
    quick?: {
      price: number;
      name: string;
      staffNote?: string;
      details?: Details;
    },
  ): Promise<Sale> {
    return this.serial(async () => {
      // A double-tap or retry after an ambiguous local response returns the same sale.
      const saved = await this.store.get<Sale>("sale:" + cartId);
      if (saved) return saved;
      const shop = await this.authorized("sell", payment.method === "multiple");
      if (shop.mode === "live" && !shop.capabilities.saleSync)
        throw new Error("serverUpgrade");
      const cart = await this.store.get<Cart>("cart");
      if (payment.method === "multiple") {
        if (!cart?.tenderPlan || cart.id !== cartId || quick)
          throw Error("connectionPending");
        const rows = settleTenders(
          this.planFor(cart, shop),
          this.tenderMethods(shop),
        );
        payment = { method: "multiple", rows };
        delete cart.tenderPlan;
      }
      // Construct the line in the same commit as payment. A failed checkout
      // leaves no draft line that could be added again on retry.
      if (quick) {
        if (
          !cart ||
          cart.id !== cartId ||
          cart.lines.length ||
          payment.method !== "cash" ||
          (shop.quickDefaults && shop.quickDefaults.method !== "cash")
        )
          throw Error("unavailable");
        cart.lines.push(
          this.quickLine(shop, quick.price, quick.name, quick.staffNote),
        );
        if (quick.details) cart.details = quick.details;
        reprice(cart, shop, true);
        if (payment.received !== totals(cart.lines).total)
          throw Error("invalidAmount");
      }
      if (!cart?.lines.length || cart.id !== cartId)
        throw new Error("emptyCart");
      for (const line of cart.lines) {
        if (
          line.adjustment?.approval &&
          (line.adjustment.approvedQuantity !== line.quantity ||
            !(Date.parse(line.adjustment.expires || "") > this.now()))
        )
          throw Error(
            "Price approval expired or quantity changed. Ask the manager to review the price again.",
          );
        if (line.adjustment)
          this.checkPrice(
            shop,
            line.adjustment.original,
            line.price,
            line.adjustment.reason,
            !!line.adjustment.approval,
          );
        if (
          line.itemId &&
          (await this.store.get<Item>("item:" + line.itemId))?.active === false
        )
          throw Error(
            "A product in this basket is no longer available for sale. Remove it or ask an authorised user to restore it. Your basket has not been changed.",
          );
      }
      if (cart.lines.some((line) => !line.itemId))
        await this.authorized("quickSale", payment.method === "multiple");
      if (cart.customer)
        await this.authorized("customerWrite", payment.method === "multiple");
      if (cart.customer?.id.startsWith("branch_"))
        await this.authorized("customerLookup", payment.method === "multiple");
      if (
        cart.lines.some(
          (line) =>
            line.offlineUntil && Date.parse(line.offlineUntil) <= this.now(),
        )
      )
        throw new Error("grantExpired");
      reprice(cart, shop, true);
      const amount = totals(cart.lines);
      if (amount.total <= 0) throw new Error("invalidAmount");
      const automatic =
        (payment.method === "split" || payment.method === "upi") &&
        payment.status === "awaiting-provider";
      if (
        automatic &&
        (!shop.razorpay ||
          shop.mode !== "live" ||
          shop.countryCode !== "IN" ||
          shop.currency !== "INR" ||
          !shop.paymentMethods?.includes("upi") ||
          !("gatewayId" in payment) ||
          shop.razorpay.id !== payment.gatewayId)
      )
        throw Error("upiUnavailable");
      if (payment.method === "split") {
        if (
          !shop.permissions.splitUpi ||
          !shop.paymentMethods?.includes("cash") ||
          !shop.paymentMethods.includes("upi") ||
          (!automatic && payment.status !== "staff-confirmed")
        )
          throw Error("unavailable");
        if (
          !Number.isSafeInteger(payment.cashAmount) ||
          !Number.isSafeInteger(payment.upiAmount) ||
          payment.cashAmount <= 0 ||
          payment.upiAmount <= 0 ||
          payment.cashAmount + payment.upiAmount !== amount.total ||
          (payment.status === "staff-confirmed" &&
            (!payment.reference.trim() ||
              payment.reference.length > paymentReferenceLimit))
        )
          throw Error("invalidAmount");
      } else if (
        payment.method !== "multiple" &&
        shop.paymentMethods &&
        !shop.paymentMethods.includes(payment.method)
      )
        throw new Error("unavailable");
      if (payment.method === "cash") {
        if (
          !Number.isSafeInteger(payment.received) ||
          payment.received < amount.total
        )
          throw new Error("insufficientCash");
        payment = {
          method: "cash",
          received: payment.received,
          change: payment.received - amount.total,
        };
      } else if (payment.method === "card") {
        if (
          !shop.paymentMethods?.includes("card") ||
          payment.status !== "staff-confirmed" ||
          (payment.reference &&
            payment.reference.length > paymentReferenceLimit)
        )
          throw new Error("unavailable");
      } else if (
        payment.method !== "multiple" &&
        payment.status !== "awaiting-provider"
      ) {
        if (
          payment.status !== "staff-confirmed" ||
          payment.reference.length > paymentReferenceLimit
        )
          throw Error("upiUnavailable");
        const accountId = payment.account.id;
        const account = mobileUpiAccounts(shop).find(
          (a) => a.id === accountId && a.active,
        );
        if (
          !shop.permissions.manualUpi ||
          !account ||
          account.verification !== "manual" ||
          account.vpa !== payment.account.vpa
        )
          throw new Error("upiUnavailable");
        payment = {
          ...payment,
          account: { ...account },
          status: "staff-confirmed",
        };
      }
      const sequence =
        ((await this.store.get<number>("receipt-sequence")) ?? 0) + 1;
      const seller = shop.saleActions?.people?.find(
        (p) => p.id === (cart.details?.sellerId ?? shop.saleActions?.defaultId),
      );
      if (seller) cart.creditedName = seller.name;
      const sale: Sale = {
        snapshotVersion: shop.snapshotVersion,
        id: cart.id,
        shopId: shop.id,
        branchId: shop.branchId,
        staffId: shop.staffId,
        cart,
        ...amount,
        payment,
        createdAt: new Date(this.now()).toISOString(),
        currency: shop.currency,
        ...(shop.timeZone ? { timeZone: shop.timeZone } : {}),
        receipt: `${shop.mode === "training" ? "TRAIN" : "M"}-${cart.id.slice(0, 8)}-${sequence}`,
        training: shop.mode === "training",
        sync: shop.mode === "training" ? "synced" : "pending",
      };
      const printSettings = await this.store.get<Settings>("settings");
      const receiptLocale = printSettings?.locale ?? "en";
      const cached = await this.store.get<{
        scope: string;
        values: Record<string, string>;
      }>("wording-cache");
      const wordingScope = JSON.stringify([
        shop.baseUrl,
        shop.id,
        shop.branchId,
        shop.staffId,
        receiptLocale,
      ]);
      const words = translator(
        receiptLocale,
        cached?.scope === wordingScope ? cached.values : {},
      );
      sale.receiptWording = {
        locale: receiptLocale,
        values: Object.fromEntries(
          [
            "trainingReceipt",
            "receipt",
            "offlineReceipt",
            "review",
            "split",
            "multiple",
            "total",
            "tax",
            "cash",
            "cashReceived",
            "change",
            "upi",
            "card",
            "unverified",
            "quantity",
            "items",
            "name",
          ].map((key) => [key, words(key)]),
        ),
        sources: Object.fromEntries(
          [...receiptSources].map((source) => [
            source,
            cached?.scope === wordingScope
              ? (cached.values[source] ?? source)
              : source,
          ]),
        ),
      };
      if (automatic) {
        await this.store.batch([{ key: "upi-draft", value: sale }]);
        return sale;
      }
      if (
        !sale.training &&
        shop.permissions.receiptPrint === true &&
        printSettings?.autoPrint &&
        printSettings.printer === "till"
      )
        queueCounter(sale, shop, printSettings);
      const writes: Change[] = [
        { key: "sale:" + sale.id, value: sale },
        { key: "receipt-sequence", value: sequence },
        { key: "cart", value: this.newCart() },
      ];
      if (
        printSettings?.autoPrint &&
        printSettings.printer === "bluetooth" &&
        printSettings.directPrinter &&
        shop.permissions.receiptPrint
      ) {
        writes.push({
          key: "print:" + sale.id,
          value: {
            id: sale.id,
            saleId: sale.id,
            printer: printSettings.directPrinter,
            state: "queued",
            attempts: 0,
            updatedAt: sale.createdAt,
          } satisfies DirectPrintJob,
        });
      }
      if (!sale.training)
        writes.push({
          key: "outbox:" + sale.id,
          value: {
            id: sale.id,
            saleId: sale.id,
            authority: shop.baseUrl!,
            shopId: shop.id,
            branchId: shop.branchId,
            attempts: 0,
            nextAttemptAt: 0,
            state: "pending",
          } satisfies Outbox,
        });
      await this.store.batch(writes);
      return sale;
    });
  }
  // Cancellation belongs to this draft only. Keep it separate from the
  // immutable sale payload used by the server for idempotency.
  private cancellingUpi: string | null = null;
  async prepareUpiPoll(draftId: string, cancel = false): Promise<boolean> {
    return this.serial(async () => {
      if (cancel) this.cancellingUpi = draftId;
      const draft = await this.store.get<Sale>("upi-draft");
      if (!draft || draft.id !== draftId) throw Error("invalidServer");
      if ((await this.store.get<string>("upi-cancel")) === draftId) return true;
      if (this.cancellingUpi !== draftId) return false;
      // If storage fails, retry this write before making any network request.
      await this.store.batch([{ key: "upi-cancel", value: draftId }]);
      return true;
    });
  }
  async resolveUpi(
    draft: Sale,
    ack: null | {
      serverId: string;
      payment: { reference: string; gatewayId: string };
    },
  ) {
    return this.serial(async () => {
      const saved = await this.store.get<Sale>("upi-draft");
      const shop = await this.store.get<Shop>("shop");
      const cart = await this.store.get<Cart>("cart");
      if (
        !saved ||
        saved.id !== draft.id ||
        cart?.id !== saved.id ||
        shop?.id !== saved.shopId ||
        shop.staffId !== saved.staffId ||
        shop.branchId !== saved.branchId
      )
        throw Error("invalidServer");
      const p = saved.payment;
      if (
        (p.method !== "upi" && p.method !== "split") ||
        p.status !== "awaiting-provider"
      )
        throw Error("invalidServer");
      const changes: Change[] = [
        { key: "upi-draft", value: null },
        { key: "upi-cancel", value: null },
      ];
      if (!ack) {
        await this.store.batch([
          ...changes,
          { key: "cart", value: { ...cart, id: this.uuid() } },
        ]);
        this.cancellingUpi = null;
        return null;
      }
      if (!ack.serverId.trim() || ack.payment.gatewayId !== p.gatewayId)
        throw Error("invalidServer");
      const sale: Sale = {
        ...saved,
        payment: { ...p, status: "verified", reference: ack.payment.reference },
        serverId: ack.serverId,
        sync: "synced",
      };
      const sequence =
        ((await this.store.get<number>("receipt-sequence")) ?? 0) + 1;
      const settings = await this.store.get<Settings>("settings");
      if (settings?.autoPrint && shop.permissions.receiptPrint) {
        if (settings.printer === "till") queueCounter(sale, shop, settings);
        if (settings.printer === "bluetooth" && settings.directPrinter)
          changes.push({
            key: "print:" + sale.id,
            value: {
              id: sale.id,
              saleId: sale.id,
              printer: settings.directPrinter,
              state: "queued",
              attempts: 0,
              updatedAt: sale.createdAt,
            } satisfies DirectPrintJob,
          });
      }
      await this.store.batch([
        ...changes,
        { key: "sale:" + sale.id, value: sale },
        { key: "receipt-sequence", value: sequence },
        { key: "cart", value: this.newCart() },
      ]);
      this.cancellingUpi = null;
      return sale;
    });
  }
  async selectCounter(scope: string, counter: { id: string; name: string }) {
    await this.serial(async () => {
      const shop = await this.authorized("receiptPrint");
      if (
        scope !== counterScope(shop) ||
        !shop.capabilities.receiptCounters ||
        !shop.capabilities.tillPrint
      )
        throw Error("counterUnavailable");
      const settings = (await this.store.get<Settings>("settings")) ?? {
        locale: "en",
        autoPrint: false,
        counters: {},
      };
      await this.store.batch([
        {
          key: "settings",
          value: {
            ...settings,
            printer: "till",
            counters: { ...settings.counters, [scope]: counter },
          },
        },
      ]);
    });
  }
  async settings(settings: Settings) {
    return this.serial(() =>
      this.store.batch([{ key: "settings", value: settings }]),
    );
  }
  async directPrintJobs(): Promise<DirectPrintJob[]> {
    await this.tail;
    return this.store.list<DirectPrintJob>("print:");
  }
  async prepareDirectPrint(
    saleId: string,
    reprint = false,
    prepared?: Pick<DirectPrintJob, "printer" | "attempts">,
  ): Promise<DirectPrintJob> {
    return this.serial(async () => {
      const shop = await this.authorized("receiptPrint");
      const sale = await this.store.get<Sale>("sale:" + saleId);
      const settings = await this.store.get<Settings>("settings");
      if (
        !sale ||
        sale.shopId !== shop.id ||
        sale.branchId !== shop.branchId ||
        sale.staffId !== shop.staffId ||
        !settings?.directPrinter ||
        sale.tillPrint
      )
        throw new Error("deviceUnavailable");
      const prior = await this.store.get<DirectPrintJob>("print:" + saleId);
      if (prior && !reprint && !["queued", "failed"].includes(prior.state))
        throw new Error("printCheckPaper");
      if (prior?.state === "sending") throw new Error("printCheckPaper");
      // Permissions and PDF rendering happen before this serialized claim.
      // A later printer choice or an intervening copy needs a fresh request.
      const printer =
        prior && !reprint ? prior.printer : settings.directPrinter;
      if (prepared) {
        if (prepared.attempts !== (prior?.attempts ?? 0))
          throw new Error("printCheckPaper");
        if (
          settings.printer !== "bluetooth" ||
          printer.address !== prepared.printer.address ||
          printer.width !== prepared.printer.width ||
          printer.cashDrawer !== prepared.printer.cashDrawer
        )
          throw new Error("printUnknown");
      }
      const job: DirectPrintJob = {
        id: saleId,
        saleId,
        printer,
        state: "sending",
        attempts: (prior?.attempts ?? 0) + 1,
        ...(!reprint &&
        !prior?.attempts &&
        !sale.training &&
        sale.payment.method === "cash" &&
        (prior?.printer ?? settings.directPrinter).cashDrawer !== undefined
          ? {
              drawerPulse: (prior?.printer ?? settings.directPrinter)
                .cashDrawer,
            }
          : {}),
        updatedAt: new Date(this.now()).toISOString(),
      };
      await this.store.batch([
        ...(prior
          ? [
              {
                key: `print-audit:${saleId}:${prior.attempts}:${this.uuid()}`,
                value: prior,
              },
            ]
          : []),
        { key: "print:" + saleId, value: job },
      ]);
      return job;
    });
  }
  async completeDirectPrint(
    saleId: string,
    state: "submitted" | "unknown" | "failed" | "confirmed",
  ) {
    return this.serial(async () => {
      const shop = await this.authorized("receiptPrint");
      const sale = await this.store.get<Sale>("sale:" + saleId);
      if (
        !sale ||
        sale.shopId !== shop.id ||
        sale.branchId !== shop.branchId ||
        sale.staffId !== shop.staffId
      )
        throw new Error("permissionDenied");
      const job = await this.store.get<DirectPrintJob>("print:" + saleId);
      if (!job) throw new Error("deviceUnavailable");
      await this.store.batch([
        {
          key: "print:" + saleId,
          value: {
            ...job,
            state,
            updatedAt: new Date(this.now()).toISOString(),
          },
        },
      ]);
    });
  }
  async recoverDirectPrints() {
    return this.serial(async () => {
      const jobs = await this.store.list<DirectPrintJob>("print:");
      await this.store.batch(
        jobs
          .filter((j) => j.state === "sending")
          .map((j) => ({
            key: "print:" + j.id,
            value: { ...j, state: "unknown" },
          })),
      );
    });
  }
  async pruneReceipts() {
    return this.serial(async () => {
      const shop = await this.store.get<Shop>("shop");
      if (!shop) return;
      const archived = (await this.store.list<Sale>("archive:")).filter(
        (sale) => sale.shopId === shop.id && sale.branchId === shop.branchId,
      );
      const ids = receiptsToPrune(
        [...(await this.store.list<Sale>("sale:")), ...archived],
        await this.store.list<Outbox>("outbox:"),
        await this.store.list<DirectPrintJob>("print:"),
        shop.historyPolicy,
        this.now(),
      );
      const removed = new Set(ids);
      await this.store.batch([
        ...ids.flatMap((id) => [
          { key: "sale:" + id, value: null },
          { key: "print:" + id, value: null },
        ]),
        ...archived
          .filter((sale) => removed.has(sale.id))
          .map((sale) => ({
            key: `archive:${sale.shopId}:${sale.staffId}:${sale.id}`,
            value: null,
          })),
      ]);
    });
  }
  async acknowledge(id: string, serverId: string) {
    return this.serial(async () => {
      const sale = await this.store.get<Sale>("sale:" + id);
      if (!sale) return;
      if (!serverId.trim()) throw Error("savedLocally");
      await this.store.batch([
        { key: "sale:" + id, value: { ...sale, sync: "synced", serverId } },
        { key: "outbox:" + id, value: null },
      ]);
    });
  }
  async queueTillPrint(id: string, queued = false) {
    return this.serial(async () => {
      const shop = !queued ? await this.authorized("receiptPrint") : null;
      const sale = await this.store.get<Sale>("sale:" + id);
      if (!sale || sale.training) throw new Error("deviceUnavailable");
      if (sale.sync === "review") throw new Error("review");
      if (await this.store.get("print:" + id))
        throw new Error("printCheckPaper");
      if (sale.tillPrint === "queued" && !queued) return;
      if (shop && !sale.tillPrint) {
        if (shop.id !== sale.shopId || shop.branchId !== sale.branchId)
          throw Error("permissionDenied");
        queueCounter(
          sale,
          shop,
          (await this.store.get<Settings>("settings")) ?? undefined,
        );
        if (!sale.tillPrint) throw Error("selectCounter");
      }
      await this.store.batch([
        {
          key: "sale:" + id,
          value: { ...sale, tillPrint: queued ? "queued" : "pending" },
        },
      ]);
    });
  }
  async confirmCloud(
    proofs: { id: string; serverId: string; receivedAt: string }[],
  ) {
    return this.serial(async () => {
      const shop = await this.store.get<Shop>("shop");
      const writes: Change[] = [];
      for (const proof of proofs) {
        const sale = await this.store.get<Sale>("sale:" + proof.id);
        if (
          !shop ||
          !sale ||
          sale.training ||
          sale.sync !== "synced" ||
          sale.shopId !== shop.id ||
          sale.branchId !== shop.branchId ||
          sale.staffId !== shop.staffId ||
          sale.serverId !== proof.serverId ||
          !Number.isFinite(Date.parse(proof.receivedAt))
        )
          throw Error("invalidServer");
        writes.push({
          key: "sale:" + sale.id,
          value: { ...sale, cloudReceivedAt: proof.receivedAt },
        });
      }
      await this.store.batch(writes);
    });
  }
  async retry(entry: Outbox, message: string, review = false) {
    return this.serial(async () => {
      // A late failure must never recreate an acknowledged sale or undo a
      // newer retry decision. Check inside the same queue as acknowledge().
      const current = await this.store.get<Outbox>("outbox:" + entry.id);
      if (
        !current ||
        current.state !== "pending" ||
        current.saleId !== entry.saleId ||
        current.attempts !== entry.attempts
      )
        return false;
      const attempts = current.attempts + 1;
      const changes: Change[] = [
        {
          key: "outbox:" + entry.id,
          value: {
            ...current,
            attempts,
            error: message,
            state: review ? "review" : "pending",
            nextAttemptAt:
              this.now() + Math.min(300000, 1000 * 2 ** Math.min(attempts, 8)),
          },
        },
      ];
      if (review) {
        const sale = await this.store.get<Sale>("sale:" + entry.saleId);
        if (sale)
          changes.push({
            key: "sale:" + sale.id,
            value: {
              ...sale,
              sync: "review",
              ...(sale.tillPrint === "pending" ? { tillPrint: undefined } : {}),
            },
          });
      }
      await this.store.batch(changes);
      return true;
    });
  }
}
