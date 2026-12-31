import { printPath } from "../domain/counters";
import { responseReason } from "./connectionFailure";
import type { CatalogueInput } from "../data/storage";
import { z } from "zod";
import type { Sale, Shop, Item } from "../domain/types";
import { downloadCatalogue } from "./catalogueDownload";
import { credentials } from "../platform/credentials";

export { serverAddress, parseShopQr } from "./serverAddress";
export class ApiError extends Error {
  constructor(
    message: string,
    public status = 0,
    public detail?: string,
    public code?: string,
  ) {
    super(message);
  }
}
export class PosnicApi {
  private csrfToken: string | null = null;
  constructor(
    readonly base: string,
    private fetcher: typeof fetch = fetch,
    private timeoutMs = 15000,
  ) {}
  async request(
    path: string,
    body?: unknown,
    token?: string | null,
    method?: "PUT" | "PATCH" | "DELETE",
  ): Promise<unknown> {
    // Public probes and sign-in omit this argument. A null credential means
    // the saved session is missing. Never send that request anonymously or
    // treat a local sign-in prompt as a server revocation of offline access.
    if (token === null || token === "") throw Error("serverSignIn");
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      // Browser fetch checks its receiver. Calling it as this.fetcher binds it
      // to PosnicApi and fails before a network request is sent.
      const fetchRequest = this.fetcher;
      const response = await fetchRequest(this.base + path, {
        method: method ?? (body === undefined ? "GET" : "POST"),
        headers: {
          Accept: "application/json",
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
          ...(token ? { Authorization: "Bearer " + token } : {}),
          ...(!token && body !== undefined && this.csrfToken
            ? { "X-XSRF-TOKEN": this.csrfToken }
            : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
        redirect: "error",
        // Mobile authenticates explicitly; a retained browser/session cookie
        // must not turn password sign-in into an ambient authenticated write.
        credentials: "omit",
      });
      // Some native cookie stores still retain server sessions. Reflect the
      // same server's token from the preceding probe without bypassing CSRF.
      this.csrfToken = response.headers?.get("X-CSRF-TOKEN") || this.csrfToken;
      if (!response.ok) {
        const details = await response.json().catch(() => null);
        const serverMessage = details?.error?.message ?? details?.message;
        throw new ApiError(
          responseReason(
            path,
            response.status,
            details?.error?.code ?? details?.code,
            serverMessage,
            !!token,
          ),
          response.status,
          path.startsWith("/ask-posnic/") &&
            response.status >= 400 &&
            response.status < 500 &&
            typeof serverMessage === "string"
            ? serverMessage.slice(
                0,
                path === "/ask-posnic/files/preview" ? 4096 : 400,
              )
            : undefined,
          details?.code === "stale_price_review" ? details.code : undefined,
        );
      }
      return await response.json().catch(() => {
        throw new ApiError(
          controller.signal.aborted ? "connectionTimeout" : "invalidServer",
          response.status,
        );
      });
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError(
        controller.signal.aborted ? "connectionTimeout" : "networkError",
      );
    } finally {
      clearTimeout(timeout);
    }
  }
  async probe() {
    const runtime = z
      .object({
        edition: z.enum(["community", "cloud"]),
        apiSchema: z.number(),
        features: z.record(z.string(), z.unknown()).optional(),
      })
      .safeParse(await this.request("/runtime-info"));
    if (!runtime.success) throw new ApiError("invalidServer", 200);
    return runtime.data;
  }
  async wording(shop: Shop, locale: string) {
    const token = await credentials.get(this.base);
    if (!token) throw new ApiError("signInFailed", 401);
    const words = z
      .record(z.string().max(4096), z.string().max(4096))
      .refine((values) => Object.keys(values).length <= 10000);
    const bundle = z
      .object({
        schemaVersion: z.literal(1),
        shopId: z.string(),
        branchId: z.string(),
        staffId: z.string(),
        locale: z.string(),
        sourceValues: words,
      })
      .parse(
        await this.request(
          "/mobile/v1/wording?locale=" + encodeURIComponent(locale),
          undefined,
          token,
        ),
      );
    if (
      bundle.shopId !== shop.id ||
      bundle.branchId !== shop.branchId ||
      bundle.staffId !== shop.staffId ||
      bundle.locale !== locale
    )
      throw new ApiError("invalidServer", 409);
    return bundle.sourceValues;
  }
  async connect(
    username: string,
    password: string,
    code?: string,
    persist = true,
    codeVerifier?: string,
  ): Promise<{ shop: Shop; items: CatalogueInput; token: string }> {
    const runtime = await this.probe();
    if (runtime.features?.mobilePosV1 !== true)
      throw new Error("serverUpgrade");
    const device = {
      device_id: await credentials.deviceId(),
      device_model: "Posnic Mobile POS",
      platform: "mobile-pos",
    };
    const result = z
      .object({ token: z.string().min(1) })
      .parse(
        await this.request(
          code ? "/mobile/v1/pair" : "/users/kioskMobileLogin",
          code
            ? { code, device, codeVerifier }
            : { username, password, device },
        ),
      );
    const data = await this.readCatalogue(result.token);
    const shop: Shop = { ...data.shop, mode: "live", baseUrl: this.base };
    if (!shop.capabilities.saleSync) throw new Error("serverUpgrade");
    if (persist) await credentials.set(result.token);
    return { shop, items: data.items, token: result.token };
  }
  async collectUpi(sale: Sale, cancel = false) {
    const {
      receiptWording: _words,
      timeZone: _zone,
      tillPrint: _print,
      receiptCounter: _counter,
      ...payload
    } = sale;
    payload.cart = {
      ...sale.cart,
      lines: sale.cart.lines.map(({ staffNote: _staffNote, ...line }) => line),
    };
    const result = z
      .union([
        z.object({ status: z.enum(["creating", "checking", "cancelled"]) }),
        z.object({
          status: z.literal("waiting"),
          image: z
            .string()
            .regex(/^https:\/\/(?:[a-z0-9-]+\.)*(?:razorpay\.com|rzp\.io)\//i),
          expires: z.number().int(),
        }),
        z.object({
          saleId: z.literal(sale.id),
          shopId: z.literal(sale.shopId),
          branchId: z.literal(sale.branchId),
          serverId: z.string().min(1),
          payment: z.object({
            status: z.literal("verified"),
            gatewayId: z.string(),
            reference: z.string().regex(/^pay_[a-zA-Z0-9]+$/),
          }),
        }),
      ])
      .parse(
        await this.request(
          "/mobile/v1/upi",
          { idempotencyKey: sale.id, sale: payload, cancel },
          await credentials.get(this.base),
        ),
      );
    return result;
  }
  async upload(sale: Sale) {
    const {
      tillPrint: _print,
      receiptCounter: _counter,
      cloudReceivedAt: _cloud,
      receiptWording: _wording,
      timeZone: _zone,
      ...payload
    } = sale;
    payload.cart = {
      ...sale.cart,
      lines: sale.cart.lines.map(({ staffNote: _staffNote, ...line }) => line),
    };
    const response = z
      .object({
        saleId: z.string(),
        serverId: z.string(),
        shopId: z.string(),
        branchId: z.string(),
      })
      .parse(
        await this.request(
          "/mobile/v1/sales",
          { idempotencyKey: sale.id, sale: payload },
          await credentials.get(this.base),
        ),
      );
    if (
      response.saleId !== sale.id ||
      response.shopId !== sale.shopId ||
      response.branchId !== sale.branchId
    )
      throw new ApiError("invalidServer", 409);
    return response;
  }
  async registerTill(shop: Shop, token: string) {
    if (
      !shop.capabilities.tillProof ||
      !(await import("./serverAddress")).isLocalServer(this.base)
    )
      return;
    const { validProof } = await import("./travel");
    const proof = validProof(
      await this.request("/mobile/v1/till-trust", {}, token),
      shop,
    );
    if (!proof) throw Error("tillUnknown");
    return proof;
  }
  async resume(v: import("./travel").Visit, signal: AbortSignal) {
    if (v.server !== this.base) throw Error("invalidServer");
    if (v.proof)
      await (await import("./travel")).freshProof(v, this.base, signal);
    else if (
      !v.cloud ||
      v.cloud.baseUrl !== this.base ||
      !this.base.startsWith("https://")
    )
      throw Error("invalidServer");
    if (signal.aborted) throw Error("authorizationCancelled");
    const data = await this.readCatalogue(v.token);
    if (
      data.shop.id !== v.shopId ||
      data.shop.staffId !== v.staffId ||
      data.shop.branchId !== v.branchId ||
      !data.shop.capabilities.saleSync ||
      !(Date.parse(data.shop.offlineUntil) > Date.now())
    )
      throw Error("connectionWrongShop");
    return {
      shop: { ...data.shop, mode: "live" as const, baseUrl: this.base },
      items: data.items,
      token: v.token,
    };
  }
  async catalogue(): Promise<{ shop: Shop; items: CatalogueInput }> {
    const data = await this.readCatalogue(await credentials.get(this.base));
    return {
      shop: { ...data.shop, mode: "live", baseUrl: this.base },
      items: data.items,
    };
  }
  async delivery(shop: Shop, sales: Sale[]) {
    const response = z
      .object({
        shopId: z.string(),
        branchId: z.string(),
        staffId: z.string(),
        available: z.boolean(),
        receipts: z
          .array(
            z.object({
              id: z.string(),
              serverId: z.string(),
              receivedAt: z.iso.datetime(),
            }),
          )
          .max(50),
      })
      .parse(
        await this.request(
          "/mobile/v1/delivery-status",
          { ids: sales.map((sale) => sale.id) },
          await credentials.get(this.base),
        ),
      );
    if (
      response.shopId !== shop.id ||
      response.branchId !== shop.branchId ||
      response.staffId !== shop.staffId ||
      (!response.available && response.receipts.length > 0) ||
      response.receipts.some(
        (proof) =>
          !sales.some(
            (sale) => sale.id === proof.id && sale.serverId === proof.serverId,
          ),
      )
    )
      throw new ApiError("invalidServer", 409);
    return response.receipts;
  }
  private async readCatalogue(token: string | null) {
    const raw = await this.request(
      "/mobile/v1/bootstrap?catalogue=paged&quantity=fixed3&options=1",
      undefined,
      token,
    );
    const manifest = pagedBootstrap.safeParse(raw);
    if (!manifest.success) {
      const parsed = bootstrap.safeParse(raw);
      if (!parsed.success) throw new ApiError("invalidServer", 200);
      return parsed.data;
    }
    const { shop, catalogue } = manifest.data;
    if (catalogue.version !== shop.snapshotVersion)
      throw new ApiError("invalidServer", 409);
    const store = await (await import("../data/openStorage")).openStorage();
    const items = await downloadCatalogue(
      catalogue,
      JSON.stringify([this.base, shop.id, shop.branchId, shop.staffId]),
      store,
      async (index, id) => {
        const page = cataloguePage.parse(
          await this.request(
            `/mobile/v1/catalogue/${encodeURIComponent(catalogue.version)}/${index}`,
            undefined,
            token,
          ),
        );
        if (
          page.id !== id ||
          page.index !== index ||
          page.version !== catalogue.version ||
          page.shopId !== shop.id ||
          page.branchId !== shop.branchId ||
          page.staffId !== shop.staffId
        )
          throw new ApiError("invalidServer", 409);
        return page.items;
      },
      true,
    );
    return { shop, items };
  }
  async returnPreview(
    receipt: ServerReceipt,
    selection: { key: string; quantity: number; damaged: boolean }[],
    reason: string,
    replacement?: Replacement,
  ) {
    if (
      (!isCashReceipt(receipt) && !["upi", "split"].includes(receipt.method)) ||
      !receipt.returnJournal ||
      !receipt.returnIds ||
      !selection.length
    )
      throw Error("permissionDenied");
    const quote = z
      .object({
        review: z.string().regex(/^[0-9a-f]{24}$/),
        journal: z.literal(receipt.returnJournal),
        managerRequired: z.boolean().optional(),
        replacement: exchangeDetails.optional(),
        digital: minor.optional(),
        cash: minor.optional(),
        receipt: z.literal(receipt.receipt),
        currency: z.literal(receipt.currency),
        amount: z.number().int().positive().max(receipt.total),
        reason: z.literal(reason.trim()),
        items: z
          .array(
            z.object({
              name: z.string(),
              quantity: z.number().int().positive(),
              damaged: z.boolean(),
              quickSale: z.boolean().optional(),
            }),
          )
          .length(selection.length),
      })
      .parse(
        await this.request(
          "/mobile/v1/returns/preview",
          {
            journal: receipt.returnJournal,
            ...(!isCashReceipt(receipt) ? { destination: "original" } : {}),
            count: receipt.returnIds.length,
            selection,
            reason,
            replacement,
          },
          await credentials.get(this.base),
        ),
      );
    if (
      quote.replacement?.total !== replacement?.total ||
      (replacement &&
        (quote.replacement?.items.length !== replacement.lines.length ||
          quote.replacement.items.some(
            (l, n) => l.quantity !== replacement.lines[n]?.quantity,
          ))) ||
      (!isCashReceipt(receipt) &&
        (quote.digital === undefined ||
          quote.cash === undefined ||
          quote.digital + quote.cash !== quote.amount)) ||
      quote.items.some(
        (i, n) =>
          i.quantity !== selection[n]?.quantity ||
          i.damaged !== selection[n]?.damaged,
      )
    )
      throw Error("invalidServer");
    return quote;
  }
  private requireManagerConnection() {
    const url = new URL(this.base);
    if (
      url.protocol !== "https:" &&
      !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
    )
      throw new ApiError(
        "Use a secure shop connection for manager approval.",
        403,
      );
  }
  async approvePrice(
    cartId: string,
    line: import("../domain/types").Line,
    managerPin: string,
  ) {
    this.requireManagerConnection();
    return z
      .object({
        approval: z.string().regex(/^[a-f0-9]{24}$/),
        expires: z.string().datetime(),
      })
      .parse(
        await this.request(
          "/mobile/v1/approvals/price",
          { cartId, line, managerPin },
          await credentials.get(this.base),
        ),
      );
  }
  async returnConfirm(
    review: string,
    amount: number,
    managerPin?: string,
    original = false,
    exchange?: string,
  ) {
    if (managerPin) this.requireManagerConnection();
    return z
      .object({
        returnId: z.string().min(1),
        replacement: exchangeDetails.optional(),
        digital: minor.optional(),
        cash: minor.optional(),
        status: z.enum(["pending", "processed", "review"]).optional(),
        reference: z.string().optional(),
        review: z.literal(review),
        amount: z.literal(amount),
      })
      .parse(
        await this.request(
          "/mobile/v1/returns/confirm",
          {
            review,
            managerPin,
            exchange,
            ...(original ? { destination: "original" } : {}),
          },
          await credentials.get(this.base),
        ),
      );
  }
  async customerSearch(shop: Shop, query: string) {
    if (
      !shop.permissions.customerLookup ||
      !shop.permissions.customerWrite ||
      !shop.permissions.sell
    )
      throw new ApiError("permissionDenied", 403);
    const answer = z
      .object({
        shopId: z.literal(shop.id),
        branchId: z.literal(shop.branchId),
        staffId: z.literal(shop.staffId),
        customers: z
          .array(
            z.object({
              id: z.string().regex(/^branch_[a-f0-9]{24}$/),
              name: z.string().max(200),
              phone: z.string().regex(/^[0-9]{0,4}$/),
            }),
          )
          .max(10),
      })
      .safeParse(
        await this.request(
          "/mobile/v1/customers/search",
          { query },
          await credentials.get(this.base),
        ),
      );
    if (!answer.success) throw new ApiError("invalidServer", 409);
    return answer.data.customers;
  }
  async receipts(shop: Shop, query: string, before?: string) {
    const result = receiptPage.parse(
      await this.request(
        "/mobile/v1/receipts?split=1&multiple=1&digital=1&cashRows=1&cashRecovery=1&q=" +
          encodeURIComponent(query) +
          (before ? "&before=" + encodeURIComponent(before) : ""),
        undefined,
        await credentials.get(this.base),
      ),
    );
    if (
      result.shopId !== shop.id ||
      result.branchId !== shop.branchId ||
      result.staffId !== shop.staffId
    )
      throw new ApiError("invalidServer", 409);
    return result;
  }
  async receiptCounters(branchId: string) {
    const result = z
      .object({
        branchId: z.literal(branchId),
        counters: z.array(
          z.object({
            id: z.string().regex(/^[0-9a-f]{64}$/),
            name: z.string().min(1).max(80),
          }),
        ),
      })
      .parse(
        await this.request(
          "/mobile/v1/receipt-counters",
          undefined,
          await credentials.get(this.base),
        ),
      );
    return [...new Map(result.counters.map((c) => [c.id, c])).values()];
  }
  async checkCounter(counter: string, active: () => boolean) {
    const token = await credentials.get(this.base);
    const { id } = z
      .object({ id: z.string().uuid() })
      .parse(
        await this.request(
          "/mobile/v1/receipt-counters/check",
          { counter },
          token,
        ),
      );
    for (let n = 0; n < 45 && active(); n++) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      if (!active()) return false;
      const { state } = z
        .object({ state: z.enum(["waiting", "ready", "failed", "expired"]) })
        .parse(
          await this.request(
            "/mobile/v1/receipt-counters/" +
              encodeURIComponent(counter) +
              "/" +
              id,
            undefined,
            token,
          ),
        );
      if (state === "ready") return active();
      if (state !== "waiting") break;
    }
    if (!active()) return false;
    throw Error("counterUnavailable");
  }
  async printReceipt(saleId: string, counter?: string) {
    return this.request(
      printPath(counter),
      { id: "receipt:" + saleId, saleId, document: "receipt" },
      await credentials.get(this.base),
    );
  }
  async reprintReceipt(saleId: string, counter: string, completedJob: string) {
    if (!/^[0-9a-f]{64}$/.test(counter) || !/^[0-9a-f]{24}$/.test(completedJob))
      throw Error("selectCounter");
    return z
      .object({ id: z.string().regex(/^[a-f0-9]{24}$/) })
      .parse(
        await this.request(
          "/mobile/v1/receipt-counters/" +
            counter +
            "/reprint/" +
            encodeURIComponent(saleId),
          { completedJob, confirm: true },
          await credentials.get(this.base),
        ),
      );
  }
  async printReceiptStatus(saleId: string) {
    const result = z
      .object({
        saleId: z.string(),
        completedJob: z
          .string()
          .regex(/^[a-f0-9]{24}$/)
          .optional(),
        counter: z
          .string()
          .regex(/^[a-f0-9]{64}$/)
          .optional(),
        state: z.enum([
          "queued",
          "printing",
          "needs_attention",
          "done",
          "failed",
          "not_found",
        ]),
      })
      .parse(
        await this.request(
          `/mobile/v1/print-jobs/${encodeURIComponent(saleId)}`,
          undefined,
          await credentials.get(this.base),
        ),
      );
    if (result.saleId !== saleId) throw new ApiError("invalidServer", 409);
    return result;
  }
}
const minor = z.number().int().min(0).max(99999999999);
const exchangeDetails = z.object({
  receipt: z.string().regex(/^EX-[a-f0-9]{24}$/),
  total: minor.positive(),
  items: z
    .array(z.object({ name: z.string(), quantity: z.number().positive() }))
    .min(1),
});
export type Replacement = {
  snapshotVersion: string;
  lines: import("../domain/types").Line[];
  total: number;
  tax: number;
};
const item = z.object({
  stockLocations: z.array(z.string().min(1).max(120)).max(12).optional(),
  id: z.string().min(1),
  name: z.string().min(1),
  price: minor,
  code: z.string().regex(/^\d{0,6}$/),
  barcode: z.string().optional(),
  barcodes: z.array(z.string()).optional(),
  category: z.string(),
  visual: z.string(),
  image: z.string().max(2048).optional(),
  imageRevision: z.string().max(100).optional(),
  shape: z.enum(["circle", "square", "diamond"]).optional(),
  taxBps: z.number().int().min(0).max(10000),
  taxInclusive: z.boolean(),
  active: z.boolean(),
  variant: z
    .object({
      group: z.string(),
      axis: z.string(),
      value: z.string(),
      parent: z.string(),
      ids: z.array(z.string()),
    })
    .optional(),
  groups: z
    .array(
      z.object({
        id: z.string(),
        name: z.string(),
        min: z.number().int().nonnegative(),
        max: z.number().int().positive(),
        choices: z.array(
          z.object({ name: z.string(), delta: z.number().int() }),
        ),
      }),
    )
    .optional(),
  requiresConfiguration: z.boolean().optional(),
  catalogueDiscount: z.object({}).optional(),
  quantityScale: z.literal(1000).optional(),
  unit: z.string().max(30).optional(),
});
export const bootstrap = z.object({
  shop: z.object({
    id: z.string().min(1),
    branchId: z.string().min(1),
    name: z.string(),
    branchName: z.string(),
    timeZone: z.string().optional(),
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .refine(
        (currency) =>
          new Intl.NumberFormat("en", {
            style: "currency",
            currency,
          }).resolvedOptions().maximumFractionDigits === 2,
        "Only two-decimal currencies are supported by this build",
      ),
    staffId: z.string().min(1),
    staffName: z.string(),
    snapshotVersion: z.string().min(1),
    receiptProfile: z
      .object({
        version: z.string(),
        data: z.record(z.string(), z.unknown()),
        assetsComplete: z.boolean(),
      })
      .nullable()
      .optional(),
    offlineUntil: z.string().datetime(),
    historyPolicy: z
      .object({
        days: z.number().int().min(1).max(365),
        maxReceipts: z.number().int().min(100).max(100000),
      })
      .optional(),
    connection: z
      .object({
        idempotencyScope: z.string().min(1),
        local: z.string().url().optional(),
        remote: z.string().url().optional(),
      })
      .optional(),
    quickDefaults: z
      .object({
        name: z.string().max(100),
        method: z.enum(["cash", "card", "upi", "review"]),
      })
      .optional(),
    quickTaxBps: z.number().int().min(0).max(10000),
    quickTaxInclusive: z.boolean(),
    permissions: z.object({
      quickStock: z.boolean().optional(),
      inventoryWrite: z.boolean().optional(),
      supplierRead: z.boolean().optional(),
      sell: z.boolean(),
      quickSale: z.boolean(),
      customerWrite: z.boolean(),
      customerLookup: z.boolean().optional(),
      itemWrite: z.boolean(),
      priceOverride: z.boolean(),
      managerPrice: z.boolean().optional(),
      manualUpi: z.boolean(),
      splitUpi: z.boolean().optional(),
      voidLine: z.boolean().default(false),
      receiptPrint: z.boolean().default(false),
    }),
    countryCode: z.string().optional(),
    discountLimit: z.number().optional(),
    saleActions: z
      .object({
        discount: z.boolean(),
        required: z.boolean().optional(),
        defaultId: z.string().optional(),
        people: z
          .array(z.object({ id: z.string(), name: z.string() }))
          .optional(),
      })
      .optional(),
    tenderMethods: z
      .array(
        z.object({
          id: z.string().min(1),
          kind: z.enum(["cash", "card", "transfer"]),
          label: z.string().min(1),
        }),
      )
      .optional(),
    paymentMethods: z.array(z.enum(["cash", "card", "upi"])).optional(),
    razorpay: z
      .object({ id: z.string().regex(/^[a-f0-9]{64}$/), test: z.boolean() })
      .optional(),
    upiAccounts: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        vpa: z.string(),
        active: z.boolean(),
        verification: z.enum(["manual", "provider"]),
      }),
    ),
    defaultUpiAccountId: z.string().optional(),
    capabilities: z.object({
      inventory: z.boolean().optional(),
      aiAssist: z.boolean().optional(),
      saleSync: z.boolean(),
      tillProof: z.boolean().optional(),
      devicePairing: z.boolean(),
      tillPrint: z.boolean(),
      receiptCounters: z.boolean().optional(),
      printStatus: z.boolean().default(false),
      cloudDelivery: z.boolean().default(false),
      terminal: z.boolean(),
    }),
  }),
  items: z.array(item),
});

const receiptPage = z.object({
  shopId: z.string(),
  branchId: z.string(),
  staffId: z.string(),
  next: z.string().nullable(),
  receipts: z
    .array(
      z.object({
        id: z.string(),
        receipt: z.string(),
        billNumber: z.string().optional(),
        verifiedUpi: z
          .string()
          .regex(/^pay_[a-zA-Z0-9]+$/)
          .optional(),
        returnJournal: z
          .string()
          .regex(/^[a-f0-9]{64}$/)
          .optional(),
        returnIds: z.array(z.string()).optional(),
        canExchange: z.boolean().optional(),
        exchangeFor: z.string().optional(),
        exchangeReturn: z.string().optional(),
        pendingRefund: z
          .object({
            review: z.string().regex(/^[a-f0-9]{24}$/),
            amount: minor,
            replacement: exchangeDetails.optional(),
            cash: minor,
            digital: minor,
          })
          .optional(),
        received: minor.optional(),
        change: minor.optional(),
        createdAt: z.string(),
        timeZone: z.string().optional(),
        total: minor,
        tax: minor,
        currency: z.string(),
        customer: z.string(),
        receiptNote: z.string().optional(),
        salesperson: z.object({ id: z.string(), name: z.string() }).optional(),
        method: z.enum(["cash", "card", "upi", "split", "multiple"]),
        cashRows: z.literal(true).optional(),
        tenders: z
          .array(z.object({ label: z.string(), applied: minor, change: minor }))
          .optional(),
        cashAmount: minor.optional(),
        upiAmount: minor.optional(),
        lines: z
          .array(
            z.object({
              name: z.string(),
              quantity: z.number().positive(),
              unit: z.string().max(30).optional(),
              price: minor,
              amount: minor.optional(),
              originalPrice: minor.optional(),
              receiptNote: z.string().optional(),
              itemSavings: minor.optional(),
              saleSavings: minor.optional(),
              returnKey: z.string().optional(),
              quickSale: z.boolean().optional(),
              returnableQuantity: z.number().int().nonnegative().optional(),
            }),
          )
          .max(500),
      }),
    )
    .max(50),
});
export type ServerReceipt = z.infer<typeof receiptPage>["receipts"][number];

const pagedBootstrap = z.object({
  shop: bootstrap.shape.shop,
  catalogue: z.object({
    protocol: z.literal(1),
    version: z.string().regex(/^[a-f0-9]{64}$/),
    count: z.number().int().nonnegative(),
    pages: z.array(
      z.object({
        id: z.string().regex(/^[a-f0-9]{64}$/),
        count: z.number().int().min(1).max(256),
      }),
    ),
  }),
});
const cataloguePage = z.object({
  version: z.string(),
  index: z.number().int().nonnegative(),
  id: z.string(),
  shopId: z.string(),
  branchId: z.string(),
  staffId: z.string(),
  items: z.array(item).max(256),
});

export function isCashReceipt(receipt: ServerReceipt) {
  return (
    receipt.method === "cash" ||
    (receipt.method === "multiple" &&
      receipt.cashRows === true &&
      (receipt.tenders?.length ?? 0) >= 2 &&
      receipt.tenders!.every((r) => r.label === "Cash" && r.applied > 0) &&
      receipt.tenders!.reduce((n, r) => n + r.applied, 0) === receipt.total)
  );
}
