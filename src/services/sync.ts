import { counterScope } from "../domain/counters";
import type { Repository } from "../data/repository";
import { ApiError, PosnicApi } from "./api";
import { ShopConnection } from "./routes";
import type { Shop } from "../domain/types";
/** Single flight and durable retries, with verified routes for the paired shop. */
export class SyncWorker {
  lastError: string | null = null;
  private flight: Promise<void> | null = null;
  private deliveryOffset = 0;
  constructor(
    private repository: Repository,
    private api: (
      url: string,
      shop: Shop,
    ) => Pick<PosnicApi, "upload"> & Partial<Pick<PosnicApi, "catalogue">> = (
      url,
      shop,
    ) => new ShopConnection(shop),
  ) {}
  run(force = false): Promise<void> {
    if (this.flight) return this.flight;
    this.flight = this.drain(force).finally(() => {
      this.flight = null;
    });
    return this.flight;
  }
  private async drain(force: boolean) {
    this.lastError = null;
    const state = await this.repository.load();
    if (
      !state.shop ||
      state.shop.mode === "training" ||
      !state.shop.capabilities.saleSync
    )
      return;
    const client = this.api(state.shop.baseUrl!, state.shop);
    if (client.catalogue) {
      try {
        const generation = this.repository.catalogueGeneration();
        const snapshot = await client.catalogue();
        await this.repository.refreshCatalogue(
          snapshot.shop,
          snapshot.items,
          generation,
        );
      } catch (error) {
        if (
          (error instanceof ApiError && [401, 403].includes(error.status)) ||
          (error instanceof Error && error.message === "mobileAccessDenied")
        ) {
          await this.repository.suspendPermissions(state.shop);
          throw error;
        }
        if (
          !(error instanceof ApiError) ||
          (error.status !== 0 && error.status < 500)
        )
          throw error;
        // A transport failure must not revoke an unexpired offline grant.
        this.lastError =
          error instanceof Error ? error.message : "networkError";
      }
    }
    // Storage enumerates random sale IDs. Use the counter already persisted
    // on each receipt, including sales queued before this version. Phone
    // timestamps can tie or move backwards while the till is offline.
    const sales = new Map(
      state.outbox.length
        ? state.sales.map((sale) => [sale.id, sale] as const)
        : [],
    );
    const pending = state.outbox
      .filter((entry) => entry.state !== "review")
      .map((entry) => {
        const sale = sales.get(entry.saleId);
        const suffix = sale?.receipt.match(/-(\d+)$/)?.[1];
        return {
          entry,
          sale,
          sequence: suffix ? Number(suffix) : Number.MAX_SAFE_INTEGER,
        };
      })
      .sort((a, b) => a.sequence - b.sequence);
    for (const { entry, sale } of pending) {
      // A newer sale must not overtake an earlier one during retry backoff.
      if (!force && entry.nextAttemptAt > Date.now()) break;
      if (
        !sale ||
        entry.authority !== state.shop.baseUrl ||
        entry.shopId !== state.shop.id ||
        entry.branchId !== state.shop.branchId
      ) {
        await this.repository.retry(entry, "invalidServer", true);
        continue;
      }
      try {
        const response = await client.upload(sale);
        await this.repository.acknowledge(sale.id, response.serverId);
      } catch (error) {
        const review =
          error instanceof ApiError &&
          [400, 403, 409, 422].includes(error.status);
        const recorded = await this.repository.retry(
          entry,
          error instanceof Error ? error.message : "networkError",
          review,
        );
        if (!recorded) continue;
        this.lastError =
          error instanceof Error ? error.message : "networkError";
        if (!review) break;
      }
    }
    const updated = await this.repository.load();
    if (updated.shop?.capabilities.cloudDelivery) {
      const candidates = updated.sales.filter(
        (sale) =>
          !sale.training &&
          sale.sync === "synced" &&
          sale.serverId &&
          !sale.cloudReceivedAt,
      );
      const offset = this.deliveryOffset % Math.max(1, candidates.length);
      const waiting = [
        ...candidates.slice(offset),
        ...candidates.slice(0, offset),
      ].slice(0, 50);
      this.deliveryOffset =
        (offset + waiting.length) % Math.max(1, candidates.length);
      if (waiting.length)
        try {
          const proof = await new PosnicApi(updated.shop.baseUrl!).delivery(
            updated.shop,
            waiting,
          );
          await this.repository.confirmCloud(proof);
        } catch {
          // Delivery evidence is independent of sale acceptance. Never resubmit a
          // paid sale or erase an acknowledgment because this read is unavailable.
        }
    }
    for (const sale of updated.sales) {
      if (sale.tillPrint !== "pending" || sale.sync !== "synced") continue;
      try {
        if (
          sale.receiptCounter &&
          sale.receiptCounter.scope !== counterScope(state.shop)
        )
          throw Error("selectCounter");
        await new PosnicApi(state.shop.baseUrl!).printReceipt(
          sale.id,
          sale.receiptCounter?.id,
        );
        await this.repository.queueTillPrint(sale.id, true);
      } catch (error) {
        this.lastError =
          error instanceof Error ? error.message : "networkError";
        break;
      }
    }
    await this.repository.pruneReceipts();
  }
}
