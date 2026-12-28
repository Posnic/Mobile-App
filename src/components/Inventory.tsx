import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Keyboard,
  Modal,
  Platform,
  ActivityIndicator,
  Image,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import {
  isItemScan,
  itemBarcodeTypes,
  cameraAlternate,
  combineScans,
} from "../domain/scanning";
import { CameraView } from "expo-camera";
import { useScanPermission } from "../platform/useScanPermission";
import TillIcon from "./TillIcon";
import * as Crypto from "expo-crypto";
import type { Repository } from "../data/repository";
import type { Shop } from "../domain/types";
import type {
  InventoryDraft,
  InventoryFilter,
  InventoryItem,
  InventoryMode,
  InventoryOperation,
  InventoryReference,
} from "../domain/inventory";
import {
  inventoryPayload,
  reviewRows,
  checkpointCount,
} from "../domain/inventory";
import { normalizeDigits } from "../domain/money";
import { InventoryApi } from "../services/inventory";
import { Choice, QuickStock } from "./QuickStock";
import { ProductAvailability } from "./ProductAvailability";
import { ApiError } from "../services/api";
import { isUnreachable } from "../services/connectionFailure";
import { isLocalServer } from "../services/serverAddress";
type Props = {
  connectionError: string;
  onOfflineChange: (offline: boolean) => void;
  onQuickStockChange: (active: boolean) => void;
  onChanged: () => void;
  reconnect: () => void;
  repo: Repository;
  shop: Shop;
  t: (key: string) => string;
  back: () => void;
  colors: {
    ink: string;
    muted: string;
    surface: string;
    line: string;
    accent: string;
    tint: string;
  };
};
export function Inventory({
  repo,
  shop,
  t,
  back,
  colors,
  connectionError,
  onChanged,
  onOfflineChange,
  onQuickStockChange,
  reconnect,
}: Props) {
  const store = useMemo(
    () => repo.inventory(shop),
    [repo, shop.id, shop.branchId, shop.staffId, shop.baseUrl],
  );
  const api = useMemo(
    () => new InventoryApi(shop),
    [shop.id, shop.branchId, shop.staffId, shop.baseUrl],
  );
  const [editing, setEditing] = useState(false);
  type DetailField =
    "name" | "sku" | "barcode" | "supplier" | "category" | "legacy";
  const [detail, setDetail] = useState<DetailField>("legacy");
  const [identifier, setIdentifier] = useState("");
  const [fieldError, setFieldError] = useState("");
  const searchInput = useRef<TextInput>(null);
  const [focusNext, setFocusNext] = useState(false);
  const quantityInput = useRef<TextInput>(null);
  const quantityCard = useRef<View>(null);
  const detailInput = useRef<TextInput>(null);
  const [restoreQuantity, setRestoreQuantity] = useState(false);
  function finishEdit() {
    setEditing(false);
    setFieldError("");
    setRestoreQuantity(!!draft);
  }
  function beginEdit(field: DetailField) {
    if (!selected) return;
    setDetail(field);
    setIdentifier(field === "sku" ? selected.sku : selected.barcode || "");
    setFieldError("");
    setEditName(selected.name);
    setCategoryId(selected.categoryId);
    setSupplier(null);
    setChoices(null);
    setEditing(true);
    if (field === "supplier") return loadReferences("suppliers");
    if (field === "category") return loadReferences("categories");
  }
  const [categoryId, setCategoryId] = useState("");
  async function loadReferences(kind: "categories" | "suppliers") {
    const request = ++sequence.current;
    const options: InventoryReference[] = [];
    let cursor = "";
    const seen = new Set<string>();
    do {
      if (seen.has(cursor)) throw Error("itemEditFailed");
      seen.add(cursor);
      const page = await api.catalogue(kind, "", cursor);
      if (!alive.current || request !== sequence.current) return;
      if (!page.permissions.write) {
        setCanWrite(false);
        setEditing(false);
        throw Error("permissionDenied");
      }
      options.push(...page.rows.filter((r) => r.active));
      cursor = page.next || "";
    } while (cursor);
    setChoices(options);
  }
  const [editName, setEditName] = useState("");
  const [supplier, setSupplier] = useState<InventoryReference | null>(null);
  const [choices, setChoices] = useState<InventoryReference[] | null>(null);
  const [adjusting, setAdjusting] = useState(false);
  const [quickActive, setQuickActive] = useState(false);
  useEffect(() => {
    if (!quickActive) return;
    onQuickStockChange(true);
    return () => onQuickStockChange(false);
  }, [quickActive, onQuickStockChange]);
  const [view, setView] = useState("home"),
    [kind, setKind] = useState("items"),
    [query, setQuery] = useState("");
  const [barcodeFilter, setBarcodeFilter] = useState("");
  const scannedFormat = useRef<string | undefined>(undefined);
  const [filter, setFilter] = useState<InventoryFilter | undefined>();
  const [rows, setRows] = useState<(InventoryItem | InventoryReference)[]>([]),
    [next, setNext] = useState<string | null>(null);
  const [discardId, setDiscardId] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<InventoryDraft[]>([]),
    [draft, setDraft] = useState<InventoryDraft | null>(null);
  const [operations, setOperations] = useState<InventoryOperation[]>([]),
    [selectedOperation, setSelectedOperation] =
      useState<InventoryOperation | null>(null);
  const [movements, setMovements] = useState<
    Awaited<ReturnType<InventoryApi["history"]>>["rows"]
  >([]);
  const [selected, setSelected] = useState<InventoryItem | null>(null),
    [quantity, setQuantity] = useState("");
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [offline, setOffline] = useState(false),
    [asOf, setAsOf] = useState("");
  // Cached stock is local to this view. It does not invalidate the till session.
  const showingCachedStock = offline && view !== "home";
  React.useLayoutEffect(() => {
    if (!showingCachedStock) return;
    onOfflineChange(true);
    return () => onOfflineChange(false);
  }, [showingCachedStock, onOfflineChange]);
  const [canWrite, setCanWrite] = useState(
      shop.permissions.inventoryWrite === true,
    ),
    [scanning, setScanning] = useState(false);
  // The original revision protects a draft from overwriting an intervening
  // sale. A read for the on-hand label must never rebase that revision.
  const [resumedCount, setResumedCount] = useState(false);
  const [currentStock, setCurrentStock] = useState<InventoryItem | null>(null);
  useEffect(() => {
    if (view !== "item" || !resumedCount || !selected || offline) return;
    let active = true;
    setCurrentStock(null);
    // A second till may have changed or reassigned the original barcode.
    // Search hints can change. Only the saved item ID identifies this line.
    const item = selected;
    async function refreshBalance() {
      const lookups: [string, string][] = [];
      if (item.barcode) lookups.push(["", item.barcode]);
      if (item.sku) lookups.push([item.sku, ""]);
      if (item.name && item.name !== item.sku) lookups.push([item.name, ""]);
      for (const [query, barcode] of lookups) {
        const page = await api.catalogue("items", query, "", barcode);
        if (!active || !page.permissions.read) return;
        const match = page.rows.find((row) => row.id === item.id);
        if (!match) continue;
        if ("tracked" in match && match.tracked && match.active)
          setCurrentStock(match);
        return;
      }
    }
    void refreshBalance().catch(() => {
      // Never present a cached balance as current.
      if (active) setCurrentStock(null);
    });
    return () => {
      active = false;
    };
  }, [api, view, resumedCount, selected, offline]);
  const [permission, requestPermission] = useScanPermission(t);
  useEffect(
    () => setCanWrite(shop.permissions.inventoryWrite === true),
    [shop.permissions.inventoryWrite],
  );
  useEffect(() => {
    // Keep the request in the same render as navigation. A delayed effect from
    // the quantity screen must not clear a newer request after saving a draft.
    if (!focusNext || busy) return;
    if (view !== "find" || !draft || kind !== "items") {
      setFocusNext(false);
      return;
    }
    const frame = requestAnimationFrame(() => {
      searchInput.current?.focus();
      setFocusNext(false);
    });
    return () => cancelAnimationFrame(frame);
  }, [view, busy, kind, draft, focusNext]);
  useEffect(() => {
    if (!restoreQuantity || busy || editing) return;
    if (!draft || view !== "item") {
      setRestoreQuantity(false);
      return;
    }
    const frame = requestAnimationFrame(() => {
      quantityInput.current?.focus();
      // On web the success notice can push Save below the scroll area.
      // Native keyboards are handled by GestureScroll.
      const card = quantityCard.current;
      if (
        Platform.OS === "web" &&
        card &&
        "scrollIntoView" in card &&
        typeof card.scrollIntoView === "function"
      )
        card.scrollIntoView({ block: "nearest" });
      setRestoreQuantity(false);
    });
    return () => cancelAnimationFrame(frame);
  }, [restoreQuantity, busy, editing, draft, view]);
  const alive = useRef(true);
  const lock = useRef(false),
    sequence = useRef(0);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      sequence.current++;
    };
  }, [store]);
  useEffect(() => {
    if (view !== "home") return;
    let active = true;
    void (async () => {
      const pending = await store.drafts();
      if (active) setDrafts(pending);
      // Status reads recover confirmation performed elsewhere or whose reply was lost.
      // Never prepare or confirm a stock change while refreshing the draft list.
      for (const entry of pending) {
        if (!active) break;
        if (entry.state === "draft") continue;
        try {
          const operation = entry.operation
            ? await api.status(entry.operation.operationId)
            : await api.findRequest(entry.id);
          if (active && operation)
            await store.save({ ...entry, state: "submitted", operation });
        } catch {
          // Offline/failed reads retain the unresolved draft for explicit recovery.
        }
      }
      if (active) setDrafts(await store.drafts());
    })().catch(() => {});
    return () => {
      active = false;
    };
  }, [view, store, api]);
  async function run(work: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setMessage("");
    try {
      await work();
    } catch (e) {
      setMessage(t(e instanceof Error ? e.message : "unknownError"));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function load(
    search = query,
    after = "",
    catalogue = kind,
    selectedFilter: InventoryFilter | null = filter || null,
    exactBarcode = barcodeFilter,
    forceOnline = false,
  ) {
    const request = ++sequence.current;
    if (catalogue === "items" && search && !isItemScan(search)) {
      setQuery("");
      setBarcodeFilter("");
      setMessage(t("invalidScan"));
      searchInput.current?.focus();
      return;
    }
    const alternate =
      catalogue === "items"
        ? cameraAlternate(exactBarcode, scannedFormat.current)
        : "";
    const cachedPage = async (offset: number) => {
      if (!(Date.parse(shop.offlineUntil) > Date.now()))
        throw Error("grantExpired");
      let found = await store.cached(
        catalogue,
        search,
        offset,
        201,
        catalogue === "items" ? selectedFilter || undefined : undefined,
        exactBarcode,
      );
      if (alternate && !offset && request === sequence.current) {
        found = combineScans(
          found,
          await store.cached(
            catalogue,
            alternate,
            0,
            201,
            selectedFilter || undefined,
            alternate,
          ),
        );
      }
      if (request !== sequence.current) return;
      setRows((old) =>
        offset ? [...old, ...found.slice(0, 200)] : found.slice(0, 200),
      );
      setNext(found.length > 200 ? "offline:" + (offset + 200) : null);
      setOffline(true);
      setAsOf("");
      setMessage("");
    };
    if (
      !forceOnline &&
      !after &&
      (isUnreachable(connectionError) || connectionError === "tillUnknown")
    )
      return cachedPage(0);
    if (after.startsWith("offline:")) return cachedPage(Number(after.slice(8)));
    try {
      let cursor = after;
      let page;
      do {
        page = await api.catalogue(
          catalogue,
          catalogue === "items" ? search : "",
          cursor,
          exactBarcode,
        );
        if (request !== sequence.current) return;
        if (alternate && !cursor) {
          const other = await api.catalogue(
            catalogue,
            alternate,
            "",
            alternate,
          );
          if (request !== sequence.current) return;
          page.rows = combineScans(page.rows, other.rows);
          page.permissions.write =
            page.permissions.write && other.permissions.write;
        }
        await store.cache(
          catalogue,
          search + ":" + cursor,
          page.rows,
          page.asOf,
        );
        if (catalogue === "items" && selectedFilter) {
          page.rows = page.rows.filter(
            (r) =>
              "tracked" in r &&
              (selectedFilter.kind === "suppliers"
                ? r.supplierId
                : r.categoryId) === selectedFilter.id,
          );
        }
        if (catalogue !== "items" && search.trim())
          page.rows = page.rows.filter((r) =>
            r.name
              .toLocaleLowerCase()
              .includes(search.trim().toLocaleLowerCase()),
          );
        cursor = page.next || "";
      } while (
        ((selectedFilter && catalogue === "items") ||
          (catalogue !== "items" && search.trim())) &&
        !page.rows.length &&
        cursor
      );
      if (request !== sequence.current) return;

      setRows((old) => (after ? [...old, ...page.rows] : page.rows));
      setNext(page.next);
      setCanWrite(page.permissions.write);
      setOffline(false);
      setAsOf(page.asOf);
    } catch (e) {
      if (request !== sequence.current) return;
      if (
        e instanceof Error &&
        (isUnreachable(e.message) || e.message === "tillUnknown")
      )
        return cachedPage(0);
      if (!(e instanceof ApiError) || (e.status !== 0 && e.status < 500)) {
        setOffline(false);
        setNext(null);
        setCanWrite(false);
        setRows([]);
        throw e;
      }
      await cachedPage(0);
    }
  }
  async function browse(
    catalogue = "items",
    selectedFilter: InventoryFilter | null = filter || null,
  ) {
    setBarcodeFilter("");
    setKind(catalogue);
    setQuery("");
    setRows([]);
    setNext(null);
    setOffline(false);
    setView("find");
    await load("", "", catalogue, selectedFilter, "");
  }
  async function download() {
    const generation = Crypto.randomUUID(),
      started = new Date().toISOString();
    for (const catalogue of [
      "items",
      "categories",
      ...(shop.permissions.supplierRead ? ["suppliers"] : []),
    ]) {
      let after = "",
        pageNumber = 0;
      do {
        if (!alive.current) return;
        const page = await api.catalogue(catalogue, "", after);
        if (!alive.current) return;
        await store.stage(catalogue, generation, pageNumber++, page.rows);
        after = page.next || "";
        setMessage(
          t("offlineData") + " · " + catalogue + " · " + pageNumber * 200,
        );
      } while (after);
      await store.activate(catalogue, generation, pageNumber, started);
    }
    setMessage(t("inventorycomplete"));
  }
  async function save(value: InventoryDraft) {
    await store.save(value);
    setDraft(value);
    setDrafts(await store.drafts());
  }
  async function start(
    mode: InventoryMode,
    selectedFilter: InventoryFilter | null = filter || null,
  ) {
    const value: InventoryDraft = {
      id: Crypto.randomUUID(),
      mode,
      reason: "",
      state: "draft",
      createdAt: new Date().toISOString(),
      lines: [],
      filter: selectedFilter || undefined,
    };
    await save(value);
    await browse("items", selectedFilter);
  }
  async function openItem(item: InventoryItem, fromReview = false) {
    setEditing(false);
    setAdjusting(false);
    const pending = draft?.unfinished?.find((l) => l.item.id === item.id);
    const saved = draft?.lines.find((line) => line.item.id === item.id);
    // Search and scanning may find newer stock than the saved count.
    // Only an explicit recount may replace the original stock revision.
    const baseline =
      pending?.item ?? (draft?.mode === "count" ? saved?.item : undefined);
    setResumedCount(draft?.mode === "count" && (fromReview || !!baseline));
    setCurrentStock(null);
    setSelected(
      baseline
        ? {
            ...item,
            revision: baseline.revision,
            quantity: baseline.quantity,
          }
        : item,
    );
    setQuantity(
      pending?.text ??
        (saved
          ? String(saved.quantity / 1000)
          : draft?.mode === "count"
            ? ""
            : "1"),
    );
    setView("item");
  }
  async function saveDetails() {
    if (
      !selected ||
      !canWrite ||
      offline ||
      !editing ||
      (draft && draft.state !== "draft")
    )
      return;
    try {
      const { fresh, previousRevision } = await api.editDetails(selected, {
        ...(detail === "sku"
          ? { sku: identifier.trim() }
          : detail === "barcode"
            ? { barcode: identifier.trim() }
            : {}),
        ...((detail === "name" || detail === "legacy") &&
        editName.trim() !== selected.name
          ? { name: editName.trim() }
          : {}),
        ...(detail === "category" &&
        categoryId &&
        categoryId !== selected.categoryId
          ? { categoryId }
          : {}),
        ...(supplier && supplier.id !== selected.supplierId
          ? { supplierId: supplier.id }
          : {}),
      });
      await store.cache(
        "items",
        "details-confirmed:" + fresh.id,
        [fresh],
        new Date().toISOString(),
      );
      setRows((old) => old.map((r) => (r.id === fresh.id ? fresh : r)));
      // A details save must never rebase a count over intervening sales.
      const refreshLine = (item: InventoryItem) =>
        item.revision === previousRevision
          ? fresh
          : { ...fresh, revision: item.revision, quantity: item.quantity };
      if (draft && reviewRows(draft).some((l) => l.item.id === fresh.id)) {
        await save({
          ...draft,
          unfinished: draft.unfinished?.map((l) =>
            l.item.id === fresh.id ? { ...l, item: refreshLine(l.item) } : l,
          ),
          lines: draft.lines.map((l) =>
            l.item.id === fresh.id ? { ...l, item: refreshLine(l.item) } : l,
          ),
        });
      }
      onChanged();
      setSelected(draft ? refreshLine(selected) : fresh);
      finishEdit();
      setMessage(t("itemEditSaved"));
    } catch (e) {
      const status = (e as { status?: number })?.status;
      if (status === 422 && (detail === "barcode" || detail === "sku")) {
        setFieldError(t("itemCodeTaken"));
        requestAnimationFrame(() => detailInput.current?.focus());
        return;
      }
      requestAnimationFrame(() => detailInput.current?.focus());
      setMessage(
        t(
          status === 409
            ? "itemEditConflict"
            : status === 404
              ? "itemEditUpgrade"
              : status === 403
                ? "permissionDenied"
                : "itemEditFailed",
        ),
      );
    }
  }
  function stepQuantity(delta: number) {
    const raw =
      normalizeDigits(quantity.trim()).replace(/[,\u066b]/g, ".") || "0";
    if (!/^\d+(\.\d{1,3})?$/.test(raw)) {
      setMessage(t("invalidQuantity"));
      return;
    }
    const next = Math.max(0, Math.round(Number(raw) * 1000) + delta * 1000);
    if (next <= 999999999) changeQuantity(String(next / 1000));
  }
  const checkpointVersion = useRef(0);
  const [savingQuantity, setSavingQuantity] = useState(false);
  function changeQuantity(text: string) {
    if (
      draft?.mode === "count" &&
      selected &&
      draft.state === "draft" &&
      !busy
    ) {
      try {
        const next = checkpointCount(draft, selected, text);
        setDraft(next);
        // A reload can interrupt the read that precedes the draft write. Install
        // the web guard immediately, keeping it until this queued save settles.
        const version = ++checkpointVersion.current;
        const warn = (event: BeforeUnloadEvent) => {
          event.preventDefault();
          event.returnValue = true;
        };
        if (Platform.OS === "web")
          window.addEventListener("beforeunload", warn);
        setSavingQuantity(true);
        void store
          .save(next)
          .catch(() => {
            if (alive.current) setMessage(t("inventoryUncertain"));
          })
          .finally(() => {
            if (Platform.OS === "web")
              window.removeEventListener("beforeunload", warn);
            if (alive.current && version === checkpointVersion.current)
              setSavingQuantity(false);
          });
      } catch {
        setMessage(t("inventoryLineLimit"));
        return;
      }
    }
    setQuantity(text);
  }
  async function add() {
    if (!selected || !canWrite || !selected.tracked || (!draft && !adjusting))
      return;
    const target: InventoryDraft = draft || {
      id: Crypto.randomUUID(),
      mode: "count",
      reason: "",
      state: "draft",
      createdAt: new Date().toISOString(),
      lines: [],
    };
    const text = normalizeDigits(quantity.trim()).replace(/[,\u066b]/g, ".");
    if (!/^\d+(\.\d{1,3})?$/.test(text)) throw Error("invalidQuantity");
    const value = Math.round(Number(text) * 1000);
    if (
      (!selected.quantityScale && value % 1000) ||
      !Number.isSafeInteger(value) ||
      value > 999999999 ||
      (target.mode !== "count" && value === 0)
    )
      throw Error("invalidQuantity");
    if (
      target.lines.length >= 200 &&
      !target.lines.some((l) => l.item.id === selected.id)
    )
      throw Error("inventoryLineLimit");
    await save({
      ...target,
      unfinished: target.unfinished?.filter((l) => l.item.id !== selected.id),
      lines: [
        ...target.lines.filter((l) => l.item.id !== selected.id),
        { item: selected, quantity: value },
      ],
    });
    if (!adjusting) {
      setScanning(false);
      setFocusNext(true);
      setView("find");
      if (query || barcodeFilter) await browse("items", target.filter || null);
    } else setView("review");
    setAdjusting(false);
  }
  async function submit() {
    if (!draft) return;
    if (draft.mode === "count" && (await repo.load()).outbox.length)
      throw Error("signOutPending");
    inventoryPayload(draft);
    let value = { ...draft, state: "sending" as const };
    // Freeze before networking. A timeout retries the same identity and contents.
    await save(value);
    const operation = draft.operation
      ? await api.status(draft.operation.operationId)
      : await api.prepare(draft);
    setOffline(false);
    const saved = { ...value, state: "submitted" as const, operation };
    await save(saved);
    setView("review");
  }
  async function confirm() {
    if (!draft?.operation) return;
    if (draft.mode === "count" && (await repo.load()).outbox.length)
      throw Error("signOutPending");
    let operation: InventoryOperation;
    try {
      operation = await api.confirm(draft.operation.operationId);
    } catch (error) {
      setMessage(
        t(error instanceof Error ? error.message : "unknownError") +
          " " +
          t("inventoryUncertain"),
      );
      return;
    }
    setOffline(false);
    await save({ ...draft, operation });
    // The review already shows the operation state and conflict guidance.
    setMessage("");
  }
  type Glyph = React.ComponentProps<typeof TillIcon>["name"];
  const modeIcon: Record<InventoryMode, Glyph> = {
    count: "clipboard",
    receive: "truck",
    damage: "alert-triangle",
    loss: "minus-circle",
  };
  const glyph = (name: Glyph, size = 20, color = colors.accent) => (
    <TillIcon name={name} size={size} color={color} />
  );
  const s = StyleSheet.create({
    root: { gap: view === "item" ? 10 : 16 },
    heading: { color: colors.ink, fontSize: 24, fontWeight: "700" },
    text: { color: colors.ink, fontSize: 16 },
    strong: { color: colors.ink, fontSize: 16, fontWeight: "600" },
    muted: { color: colors.muted, fontSize: 13, lineHeight: 19 },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      flexWrap: "wrap",
    },
    card: {
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.line,
      borderRadius: 16,
      padding: 16,
      gap: 8,
    },
    list: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.line,
      borderRadius: 16,
      padding: 14,
      minHeight: 70,
    },
    badge: {
      width: 42,
      height: 42,
      borderRadius: 13,
      backgroundColor: colors.tint,
      alignItems: "center",
      justifyContent: "center",
    },
    button: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 9,
      borderRadius: 13,
      padding: 13,
      minHeight: 48,
      backgroundColor: colors.surface,
      borderColor: colors.line,
      borderWidth: 1,
    },
    tile: {
      flex: 1,
      minWidth: "44%",
      borderWidth: 1,
      borderColor: colors.line,
      borderRadius: 18,
      padding: 16,
      gap: 14,
      backgroundColor: colors.surface,
    },
    input: {
      color: colors.ink,
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.line,
      borderRadius: 13,
      padding: 13,
      fontSize: 16,
      minHeight: 48,
    },
    notice: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      padding: 13,
      borderRadius: 13,
      backgroundColor: colors.tint,
    },
    image: { width: 48, height: 48, borderRadius: 10 },
  });
  const actionIcon = (label: string): Glyph => {
    if (label === t("inventoryDiscard") || label === t("inventoryRemoveLine"))
      return "trash-2";
    if (label === t("edit")) return "edit-2";
    if (label === t("refresh") || label === t("retry")) return "refresh-cw";
    if (label === t("inventoryHistory")) return "clock";
    if (label === t("inventoryAddItems")) return "plus";
    if (label === t("cancel")) return "x";
    if (
      [t("save"), t("inventoryConfirm"), t("inventoryApprove")].includes(label)
    )
      return "check";
    return "arrow-right";
  };
  const button = (
    label: string,
    action: () => Promise<void> | void,
    enabled = true,
    icon?: Glyph,
    primary = false,
  ) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={busy || !enabled}
      accessibilityState={{ disabled: busy || !enabled }}
      style={[
        s.button,
        primary && {
          backgroundColor: colors.accent,
          borderColor: colors.accent,
        },
        (!enabled || busy) && { opacity: 0.45 },
      ]}
      onPress={() =>
        void run(async () => {
          await action();
        })
      }
    >
      {glyph(icon || actionIcon(label), 19, primary ? "#fff" : colors.accent)}
      <Text
        style={[
          s.strong,
          { flexShrink: 1, textAlign: "center" },
          primary && { color: "#fff" },
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
  const iconButton = (
    label: string,
    icon: Glyph,
    action: () => Promise<void> | void,
  ) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={busy}
      style={[s.button, { width: 48, padding: 0 }, busy && { opacity: 0.45 }]}
      onPress={() =>
        void run(async () => {
          await action();
        })
      }
    >
      {glyph(icon)}
    </Pressable>
  );
  const openReferences = async (referenceKind: "suppliers" | "categories") => {
    await browse(referenceKind);
  };
  const chooseReference = async (r: InventoryReference) => {
    const value: InventoryFilter = {
      kind: kind as "suppliers" | "categories",
      id: r.id,
      name: r.name,
    };
    setFilter(value);
    if (draft?.state === "draft") await save({ ...draft, filter: value });
    await browse("items", value);
  };
  const goBack = () => {
    setScanning(false);
    if (view === "home") return back();
    if (view === "item") {
      if (editing || adjusting) {
        finishEdit();
        setAdjusting(false);
        setMessage("");
        return;
      }
      setView("find");
      return;
    }
    if (view === "review") {
      if (draft?.state === "draft") setView("find");
      else {
        setDraft(null);
        setView("home");
      }
      return;
    }
    if (view === "history" && selectedOperation) {
      setSelectedOperation(null);
      return;
    }
    if (view === "itemHistory") {
      setView("item");
      return;
    }
    setView("home");
  };
  const title = (key: string) => <Text style={s.heading}>{t(key)}</Text>;
  const lineText = (o: InventoryOperation) => (
    <View style={s.card}>
      <Text style={s.text}>{t("inventory" + o.state)}</Text>
      <Text style={s.muted}>{o.reason}</Text>
      {o.lines.map((l) =>
        o.conflicts.includes(l.itemId) ? (
          <Text key={l.itemId} style={s.text}>
            {l.name} · {t("inventoryconflict")} ·{" "}
            {t(o.mode === "count" ? "inventoryCounted" : "quantity")}:{" "}
            {l.quantity / 1000}
          </Text>
        ) : (
          <Text key={l.itemId} style={s.text}>
            {l.name} · {(l.actualOpening ?? l.expected) / 1000} →{" "}
            {l.actualClosing !== undefined
              ? l.actualClosing / 1000
              : o.mode === "count"
                ? l.quantity / 1000
                : (l.expected + (o.mode === "receive" ? 1 : -1) * l.quantity) /
                  1000}
            {o.applied.includes(l.itemId) ? " ✓" : ""}
          </Text>
        ),
      )}
    </View>
  );
  const recovery = (
    <>
      {!busy && !message && !rows.length && (
        <Text style={s.muted}>{t(offline ? "noOfflineStock" : "noItems")}</Text>
      )}
      {offline && !busy && (
        <>
          {button(
            t("retry"),
            () => load(query, "", kind, filter || null, barcodeFilter, true),
            true,
            "refresh-cw",
          )}
          {button(
            t(
              isLocalServer(shop.baseUrl!)
                ? "connectionInternet"
                : "connection",
            ),
            reconnect,
            true,
            "globe",
            true,
          )}
        </>
      )}
    </>
  );
  const quantityHint =
    view === "item" &&
    !editing &&
    selected?.tracked &&
    canWrite &&
    (adjusting || draft?.state === "draft")
      ? adjusting
        ? "itemAdjustHint"
        : draft?.mode === "count"
          ? "stockTotalHint"
          : draft?.mode === "receive"
            ? "stockDeliveryHint"
            : null
      : null;
  const inlineHistory =
    canWrite &&
    (!draft || draft.state === "draft") &&
    !offline &&
    selected?.detailsRevision &&
    selected.editIdentifiers;
  function reviewDraft(value: InventoryDraft) {
    setDraft(value);
    setFilter(value.filter);
    setKind("items");
    setView("review");
  }
  // Opening Count stock starts a new draft. Keep a previous count visible
  // even if a newer empty draft was created before leaving Inventory.
  const countToReview =
    view === "home" && canWrite
      ? drafts
          .filter(
            (d) =>
              d.mode === "count" &&
              d.state === "draft" &&
              (d.unfinished?.length || d.lines.length),
          )
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
      : undefined;
  const firstRow = countToReview && reviewRows(countToReview)[0];
  const reviewTitle = t("inventoryReview") + " · " + t("inventorycount");
  const reviewDetail = firstRow
    ? firstRow.item.name +
      " · " +
      (firstRow.text || "—") +
      " " +
      firstRow.item.unit
    : "";
  const historyAction =
    view === "item" &&
    selected &&
    !editing &&
    !adjusting &&
    button(t("inventoryHistory"), async () => {
      if (offline) {
        setMessage(t("inventoryOnlineConfirm"));
        return;
      }
      const page = await api.history(selected.id);
      setMovements(page.rows);
      setNext(page.next);
      setView("itemHistory");
    });
  return (
    <View style={s.root}>
      <View style={[s.row, { flexWrap: "nowrap" }]}>
        {iconButton(t("back"), "arrow-left", goBack)}
        <View style={{ flex: 1 }}>
          {title(
            view === "itemHistory"
              ? "inventoryHistory"
              : view === "home"
                ? "inventory"
                : kind !== "items" && view === "find"
                  ? kind === "suppliers"
                    ? "inventorySuppliers"
                    : "categories"
                  : view === "review"
                    ? "inventoryReview"
                    : draft
                      ? "inventory" + draft.mode
                      : "inventoryFind",
          )}
          {view !== "home" &&
            view !== "itemHistory" &&
            (view === "availability" || !!draft || !!quantityHint) &&
            !["complete", "cancelled"].includes(
              draft?.operation?.state || "",
            ) && (
              <Text style={s.muted}>
                {view === "availability"
                  ? "Review first. Changes apply only after server confirmation."
                  : t(quantityHint || "inventoryDraftHelp")}
              </Text>
            )}
        </View>
      </View>
      {busy && <ActivityIndicator color={colors.accent} />}
      {!!message && (
        <View accessibilityLiveRegion="polite" style={s.notice}>
          <Text style={s.text}>{message}</Text>
        </View>
      )}
      {view === "home" && (
        <>
          {shop.permissions.quickStock && canWrite && (
            <QuickStock
              onChanged={onChanged}
              onActive={setQuickActive}
              key={shop.branchId + ":" + shop.staffId}
              api={api}
              colors={colors}
              t={t}
            />
          )}
          {!quickActive && (
            <>
              {button(
                t("inventoryFind"),
                () => {
                  setDraft(null);
                  setFilter(undefined);
                  return browse("items", null);
                },
                true,
                "search",
              )}
              {countToReview && firstRow && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={reviewTitle + " · " + reviewDetail}
                  disabled={busy}
                  style={s.list}
                  onPress={() => reviewDraft(countToReview)}
                >
                  <View style={s.badge}>{glyph("file-text")}</View>
                  <View style={{ flex: 1, gap: 3 }}>
                    <Text style={s.strong}>{reviewTitle}</Text>
                    <Text style={s.muted} numberOfLines={2}>
                      {reviewDetail}
                    </Text>
                  </View>
                  {glyph("chevron-right", 18)}
                </Pressable>
              )}
              <View style={s.row}>
                {(
                  ["count", "receive", "damage", "loss"] as InventoryMode[]
                ).map((mode) => (
                  <Pressable
                    key={mode}
                    accessibilityRole="button"
                    accessibilityLabel={t("inventory" + mode)}
                    disabled={busy || !canWrite}
                    style={[s.tile, (!canWrite || busy) && { opacity: 0.45 }]}
                    onPress={() => {
                      setFilter(undefined);
                      void run(() => start(mode, null));
                    }}
                  >
                    <View style={s.row}>
                      <View style={s.badge}>{glyph(modeIcon[mode], 23)}</View>
                      <View style={{ flex: 1 }} />
                      {glyph("arrow-up-right", 17)}
                    </View>
                    <View style={{ gap: 4 }}>
                      <Text style={s.strong}>{t("inventory" + mode)}</Text>
                      {(mode === "count" || mode === "receive") && (
                        <Text style={s.muted}>
                          {t(
                            mode === "count"
                              ? "stockTotalHint"
                              : "stockDeliveryHint",
                          )}
                        </Text>
                      )}
                    </View>
                  </Pressable>
                ))}
              </View>
              <View style={s.row}>
                <View style={{ flex: 1 }}>
                  {button(
                    t("categories"),
                    () => {
                      setDraft(null);
                      return openReferences("categories");
                    },
                    true,
                    "grid",
                  )}
                </View>
                {shop.permissions.supplierRead && (
                  <View style={{ flex: 1 }}>
                    {button(
                      t("inventorySuppliers"),
                      () => {
                        setDraft(null);
                        return openReferences("suppliers");
                      },
                      true,
                      "users",
                    )}
                  </View>
                )}
              </View>
              <View style={[s.row, { justifyContent: "space-between" }]}>
                {title("inventoryDrafts")}
                <Text style={s.muted}>{drafts.length}</Text>
              </View>
              {!drafts.length && (
                <View style={s.notice}>
                  {glyph("file-text")}
                  <Text style={s.muted}>{t("inventoryNoDrafts")}</Text>
                </View>
              )}
              {drafts.map((d) => (
                <Pressable
                  key={d.id}
                  accessibilityRole="button"
                  accessibilityLabel={
                    t("inventory" + d.mode) +
                    " · " +
                    reviewRows(d).length +
                    " · " +
                    new Date(d.createdAt).toLocaleDateString()
                  }
                  style={s.list}
                  onPress={() => reviewDraft(d)}
                >
                  <View style={s.badge}>{glyph(modeIcon[d.mode])}</View>
                  <View style={{ flex: 1, gap: 3 }}>
                    <Text style={s.strong}>{t("inventory" + d.mode)}</Text>
                    <Text style={s.muted}>
                      {reviewRows(d).length} ·{" "}
                      {new Date(d.createdAt).toLocaleDateString()}
                      {d.filter ? " · " + d.filter.name : ""}
                    </Text>
                  </View>
                  {glyph("chevron-right", 18)}
                </Pressable>
              ))}
              <View style={s.row}>
                <View style={{ flex: 1 }}>
                  {button(
                    t("inventoryHistory"),
                    async () => {
                      const page = await api.operations();
                      setOperations(page.rows);
                      setNext(page.next);
                      setSelectedOperation(null);
                      setView("history");
                    },
                    true,
                    "clock",
                  )}
                </View>
                {iconButton(
                  t("offlineData") + " · " + t("refresh"),
                  "download-cloud",
                  download,
                )}
              </View>
              <Text style={s.muted}>{t("inventoryDraftHelp")}</Text>
            </>
          )}
        </>
      )}
      {view === "find" && (
        <>
          <View style={[s.row, { flexWrap: "nowrap" }]}>
            <View style={{ flex: 1 }}>
              <TextInput
                ref={searchInput}
                accessibilityLabel={t("search")}
                value={query}
                onChangeText={(value) => {
                  setScanning(false);
                  setBarcodeFilter("");
                  setQuery(value);
                }}
                onSubmitEditing={() => void run(() => load())}
                returnKeyType="search"
                placeholder={
                  kind === "items"
                    ? t("search")
                    : t(
                        kind === "suppliers"
                          ? "inventorySuppliers"
                          : "categories",
                      )
                }
                placeholderTextColor={colors.muted}
                style={s.input}
              />
            </View>
            {iconButton(t("search"), "search", () => load())}
            {kind === "items" &&
              iconButton(t("scan"), "maximize", async () => {
                if (scanning) {
                  setScanning(false);
                  return;
                }
                Keyboard.dismiss();
                const p = permission?.granted
                  ? { granted: true, blocked: false }
                  : await requestPermission();
                if (p.granted) {
                  setMessage("");
                  setScanning(true);
                } else
                  setMessage(
                    t(p.blocked ? "cameraSettings" : "cameraPermission"),
                  );
              })}
          </View>
          {kind === "items" && (
            <View style={s.row}>
              {button(
                t("categories"),
                () => openReferences("categories"),
                true,
                "grid",
              )}
              {shop.permissions.supplierRead &&
                button(
                  t("inventorySuppliers"),
                  () => openReferences("suppliers"),
                  true,
                  "users",
                )}
              {iconButton(t("refresh"), "refresh-cw", () => load())}
            </View>
          )}
          {filter && kind === "items" && (
            <View style={s.notice}>
              {glyph(filter.kind === "suppliers" ? "users" : "grid")}
              <Text style={[s.strong, { flex: 1 }]}>{filter.name}</Text>
              {iconButton(t("cancel"), "x", async () => {
                setFilter(undefined);
                if (draft?.state === "draft")
                  await save({ ...draft, filter: undefined });
                await load(query, "", "items", null);
              })}
            </View>
          )}
          {!draft &&
            filter &&
            kind === "items" &&
            canWrite &&
            button(
              t("inventoryreceive"),
              () => start("receive"),
              true,
              "truck",
              true,
            )}
          {scanning && (
            <CameraView
              style={{ minHeight: 240, maxHeight: 240 }}
              barcodeScannerSettings={{ barcodeTypes: itemBarcodeTypes }}
              onBarcodeScanned={({ data, type }) => {
                setScanning(false);
                if (!isItemScan(data)) {
                  setMessage(t("invalidScan"));
                  searchInput.current?.focus();
                  return;
                }
                setQuery(data);
                scannedFormat.current = type;
                setBarcodeFilter(data);
                void run(async () => {
                  await load(data, "", "items", filter || null, data);
                  if (!draft) setView("availability");
                });
              }}
            />
          )}
          {offline && (
            <View style={s.notice}>
              {glyph("wifi-off")}
              <Text style={[s.muted, { flex: 1 }]}>
                {t("inventoryOffline")}
              </Text>
            </View>
          )}
          {draft &&
            button(
              t("inventoryReview") + " · " + reviewRows(draft).length,
              () => setView("review"),
              true,
              "shopping-bag",
              true,
            )}
          {!draft &&
            kind === "items" &&
            rows.some((r) => "tracked" in r) &&
            button(
              t("availabilityOpen"),
              () => setView("availability"),
              true,
              "eye",
            )}
          {draft?.state === "draft" &&
            kind === "items" &&
            rows.some((r) => "tracked" in r && r.tracked) && (
              <Text style={s.text}>{t("stockTapHint")}</Text>
            )}
          {rows.map((r) => (
            <Pressable
              key={r.id}
              accessibilityRole="button"
              disabled={busy}
              style={s.list}
              onPress={() =>
                void run(() =>
                  "tracked" in r ? openItem(r) : chooseReference(r),
                )
              }
            >
              {"tracked" in r && r.image ? (
                <Image
                  source={{ uri: r.image }}
                  style={{ width: 44, height: 44, borderRadius: 12 }}
                />
              ) : (
                <View style={s.badge}>
                  {glyph(
                    "tracked" in r
                      ? "package"
                      : kind === "suppliers"
                        ? "users"
                        : "grid",
                  )}
                </View>
              )}
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={s.strong}>{r.name}</Text>
                {"tracked" in r && (
                  <Text style={s.muted}>
                    {r.tracked
                      ? [
                          r.quantity === null ? "—" : r.quantity / 1000,
                          r.unit,
                        ].join(" ")
                      : t("inventoryNotTracked")}
                    {r.supplierName ? " · " + r.supplierName : ""}
                    {!r.active ? " · " + t("inventoryInactive") : ""}
                  </Text>
                )}
              </View>
              {glyph("chevron-right", 18)}
            </Pressable>
          ))}
          {recovery}
          {next && button(t("loadMore"), () => load(query, next))}
        </>
      )}
      {view === "availability" && (
        <>
          <ProductAvailability
            t={t}
            items={rows.filter((r): r is InventoryItem => "tracked" in r)}
            shop={shop}
            api={api}
            repo={repo}
            canWrite={canWrite}
            offline={offline}
            colors={colors}
            done={() => load()}
          />
          {recovery}
          {next && button(t("loadMore"), () => load(query, next))}
        </>
      )}
      {view === "item" && selected && (
        <>
          <View style={[s.card, { padding: 12, gap: 4 }]}>
            <View style={[s.row, { flexWrap: "nowrap" }]}>
              {selected.image && (
                <Image source={{ uri: selected.image }} style={s.image} />
              )}
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={s.heading}>{selected.name}</Text>
                {selected.tracked && (
                  <Text style={s.text}>
                    {t(
                      resumedCount ? "inventoryCountStart" : "inventoryOnHand",
                    )}
                    :{" "}
                    {selected.quantity === null
                      ? "—"
                      : selected.quantity / 1000}{" "}
                    {selected.unit}
                  </Text>
                )}
                {selected.tracked && resumedCount && (
                  <Text style={s.strong} accessibilityLiveRegion="polite">
                    {t("inventoryOnHand")}:{" "}
                    {offline || currentStock?.quantity == null
                      ? "—"
                      : currentStock.quantity / 1000 + " " + currentStock.unit}
                  </Text>
                )}
              </View>
            </View>
            <Text style={s.muted}>
              {[
                selected.sku && "SKU: " + selected.sku,
                selected.barcode || selected.barcodes?.length
                  ? t("availabilityBarcode") +
                    ": " +
                    [
                      ...new Set([
                        selected.barcode,
                        ...(selected.barcodes || []),
                      ]),
                    ]
                      .filter(Boolean)
                      .join(" · ")
                  : "",
                selected.category,
                selected.supplierName,
              ]
                .filter(Boolean)
                .join(" · ")}
            </Text>
          </View>
          {!editing &&
            !offline &&
            canWrite &&
            draft?.mode === "count" &&
            draft.state === "draft" &&
            resumedCount &&
            selected.tracked &&
            currentStock?.id === selected.id &&
            currentStock.quantity !== null &&
            currentStock.revision !== selected.revision &&
            button(
              t("inventoryRecount"),
              () => {
                // Only an explicit recount can adopt the new stock revision.
                // Keep the prior draft intact until a fresh quantity is entered.
                setSelected(currentStock);
                setCurrentStock(null);
                setResumedCount(false);
                setQuantity("");
                requestAnimationFrame(() => quantityInput.current?.focus());
              },
              !savingQuantity,
              "refresh-cw",
            )}
          {!editing &&
            (adjusting || draft?.state === "draft") &&
            canWrite &&
            selected.tracked && (
              <>
                <Text style={s.text}>
                  {t(
                    adjusting || draft?.mode === "count"
                      ? "inventoryCounted"
                      : "quantity",
                  )}
                  {!!selected.unit.trim() && (
                    <Text style={s.muted}> ({selected.unit.trim()})</Text>
                  )}
                </Text>
                <View
                  ref={quantityCard}
                  testID="count-quantity-card"
                  aria-busy={savingQuantity}
                  style={[s.card, { gap: 10, padding: 12 }]}
                >
                  <View style={[s.row, { flexWrap: "nowrap" }]}>
                    {iconButton(t("inventoryDecrease"), "minus", () =>
                      stepQuantity(-1),
                    )}
                    <TextInput
                      ref={quantityInput}
                      accessibilityLabel={t("quantity")}
                      style={[
                        s.input,
                        {
                          flex: 1,
                          minWidth: 0,
                          width: 0,
                          fontSize: 30,
                          textAlign: "center",
                          fontWeight: "600",
                        },
                      ]}
                      keyboardType="decimal-pad"
                      value={quantity}
                      maxLength={32}
                      onChangeText={changeQuantity}
                    />
                    {iconButton(t("inventoryIncrease"), "plus", () =>
                      stepQuantity(1),
                    )}
                  </View>
                  {button(
                    t(adjusting ? "inventoryReview" : "save"),
                    add,
                    !!quantity.trim() &&
                      (!adjusting ||
                        Math.round(
                          Number(
                            normalizeDigits(quantity).replace(
                              /[,\u066b]/g,
                              ".",
                            ),
                          ) * 1000,
                        ) !== selected.quantity),
                    "check",
                    true,
                  )}
                </View>
              </>
            )}
          {!adjusting &&
            !editing &&
            canWrite &&
            (!draft || draft.state === "draft") && (
              <>
                {!draft && selected.tracked && selected.quantity !== null && (
                  <View style={[s.row, { flexWrap: "nowrap" }]}>
                    {iconButton(t("inventoryDecrease"), "minus", () => {
                      setAdjusting(true);
                      setQuantity(
                        String(Math.max(0, selected.quantity! / 1000 - 1)),
                      );
                    })}
                    <View style={{ flex: 1 }}>
                      {button(
                        t("itemAdjust"),
                        () => {
                          setAdjusting(true);
                          setQuantity(
                            String(Math.max(0, selected.quantity!) / 1000),
                          );
                        },
                        true,
                        "clipboard",
                        true,
                      )}
                    </View>
                    {iconButton(t("inventoryIncrease"), "plus", () => {
                      setAdjusting(true);
                      setQuantity(
                        String(Math.max(0, selected.quantity! / 1000) + 1),
                      );
                    })}
                  </View>
                )}
                {offline ? (
                  <Text style={s.muted}>{t("inventoryOnlineConfirm")}</Text>
                ) : !selected.detailsRevision ? (
                  <Text style={s.muted}>{t("itemEditUpgrade")}</Text>
                ) : selected.editIdentifiers ? (
                  <View style={[s.row, { flexWrap: "wrap" }]}>
                    {(
                      [
                        "name",
                        "sku",
                        "barcode",
                        "category",
                        "supplier",
                      ] as const
                    ).map((field) =>
                      (field === "category" && !selected.editCategory) ||
                      (field === "supplier" &&
                        !shop.permissions.supplierRead) ? null : (
                        <View
                          key={field}
                          style={{ flexGrow: 1, flexBasis: "46%" }}
                        >
                          {button(
                            t(
                              {
                                name: "itemRename",
                                sku: "itemEditCode",
                                barcode: "itemEditBarcode",
                                category: "category",
                                supplier: "itemEditSupplier",
                              }[field],
                            ),
                            () => beginEdit(field),
                            true,
                            field === "supplier" ? "users" : "edit-2",
                          )}
                        </View>
                      ),
                    )}
                    <View style={{ flexGrow: 1, flexBasis: "46%" }}>
                      {historyAction}
                    </View>
                  </View>
                ) : (
                  <>
                    {button(
                      t("itemEditDetails"),
                      () => beginEdit("legacy"),
                      true,
                      "edit-2",
                    )}
                    <Text style={s.muted}>{t("itemCodeUpgrade")}</Text>
                  </>
                )}
              </>
            )}
          {editing && canWrite && !offline && (
            <View style={s.card}>
              {(detail === "sku" || detail === "barcode") && (
                <>
                  <Text style={s.strong}>
                    {detail === "sku"
                      ? t("itemEditCode") + " (SKU)"
                      : t("itemEditBarcode")}
                  </Text>
                  <TextInput
                    ref={detailInput}
                    autoFocus
                    autoCapitalize="none"
                    autoCorrect={false}
                    accessibilityLabel={
                      detail === "sku" ? "SKU" : t("availabilityBarcode")
                    }
                    style={s.input}
                    value={identifier}
                    onChangeText={(v) => {
                      setIdentifier(v);
                      setFieldError("");
                    }}
                    editable={!busy}
                  />
                  {!!fieldError && (
                    <Text accessibilityRole="alert" style={s.strong}>
                      {fieldError}
                    </Text>
                  )}
                  {identifier.length > (detail === "sku" ? 80 : 128) && (
                    <Text style={s.muted}>
                      {identifier.length} / {detail === "sku" ? 80 : 128}
                    </Text>
                  )}
                </>
              )}
              {(detail === "legacy" || detail === "name") && (
                <>
                  <Text style={s.strong}>{t("itemEditName")}</Text>
                  <TextInput
                    ref={detailInput}
                    autoFocus
                    accessibilityLabel={t("itemEditName")}
                    style={s.input}
                    value={editName}
                    onChangeText={setEditName}
                    maxLength={160}
                    editable={!busy}
                  />
                </>
              )}
              {detail === "category" &&
                (!choices ? (
                  !busy &&
                  button(t("refresh"), () => loadReferences("categories"))
                ) : choices.length ? (
                  <Choice
                    required
                    label={t("category")}
                    empty={selected.category}
                    options={choices}
                    value={categoryId}
                    select={setCategoryId}
                    colors={colors}
                  />
                ) : (
                  <>
                    <Text style={s.muted}>{t("noActiveCategories")}</Text>
                    {!busy &&
                      button(t("refresh"), () => loadReferences("categories"))}
                  </>
                ))}
              {(detail === "supplier" || detail === "legacy") &&
                shop.permissions.supplierRead &&
                (choices?.length ? (
                  <Choice
                    required
                    label={t("suppliers")}
                    searchLabel={t("itemSupplierSearch")}
                    empty={selected.supplierName || t("availability11")}
                    options={choices}
                    value={supplier?.id ?? selected.supplierId}
                    select={(id) =>
                      setSupplier(choices.find((row) => row.id === id) ?? null)
                    }
                    colors={colors}
                  />
                ) : (
                  <>
                    <Text style={s.text}>
                      {selected.supplierName || t("availability11")}
                    </Text>

                    {!busy &&
                      button(
                        choices ? t("refresh") : t("itemEditSupplier"),
                        () => loadReferences("suppliers"),
                        true,
                        "users",
                      )}
                  </>
                ))}
              {button(
                t("save"),
                saveDetails,
                detail === "category"
                  ? !!categoryId && categoryId !== selected.categoryId
                  : detail === "sku" || detail === "barcode"
                    ? !!identifier.trim() &&
                      !fieldError &&
                      identifier.length <= (detail === "sku" ? 80 : 128) &&
                      identifier.trim() !== selected[detail]
                    : !!editName.trim() &&
                      (editName.trim() !== selected.name ||
                        (!!supplier && supplier.id !== selected.supplierId)),
                "check",
                true,
              )}
              {button(t("cancel"), finishEdit)}
            </View>
          )}
          {!inlineHistory && historyAction}
          {!draft && !adjusting && !editing && (
            <ProductAvailability
              identifiersShown
              t={t}
              key={selected.id}
              items={[selected]}
              shop={shop}
              api={api}
              repo={repo}
              canWrite={canWrite}
              offline={offline}
              colors={colors}
              done={async () => {
                const page = await api.catalogue(
                  "items",
                  selected.sku || selected.barcode || selected.name,
                );
                const fresh = page.rows.find((r) => r.id === selected.id);
                if (fresh && "tracked" in fresh) setSelected(fresh);
              }}
            />
          )}
          {!selected.tracked && (
            <View style={s.card}>
              <Text style={s.strong}>{t("inventoryNotTracked")}</Text>
              <Text style={s.text}>{t("stockEnableAtTill")}</Text>
            </View>
          )}
        </>
      )}
      {view === "review" && draft && (
        <>
          <View style={s.notice}>
            {glyph(modeIcon[draft.mode])}
            <Text style={s.strong}>{t("inventory" + draft.mode)}</Text>
            <View style={{ flex: 1 }} />
            <Text style={s.muted}>{reviewRows(draft).length}</Text>
          </View>
          {draft.operation
            ? lineText(draft.operation)
            : reviewRows(draft).map((l) => (
                <View key={l.item.id} style={s.card}>
                  <Text style={s.text}>
                    {l.item.name} · {l.text || "—"} {l.item.unit}
                  </Text>
                  {l.unfinished && (
                    <Text style={s.muted}>
                      {t("inventoryCounted")} · {t("edit")} → {t("save")}
                    </Text>
                  )}
                  {draft.state === "draft" && (
                    <View style={s.row}>
                      {iconButton(t("edit"), "edit-2", () =>
                        openItem(l.item, true),
                      )}
                      {iconButton(t("inventoryRemoveLine"), "trash-2", () =>
                        save({
                          ...draft,
                          unfinished: draft.unfinished?.filter(
                            (v) => v.item.id !== l.item.id,
                          ),
                          lines: draft.lines.filter(
                            (v) => v.item.id !== l.item.id,
                          ),
                        }),
                      )}
                    </View>
                  )}
                </View>
              ))}
          {draft.state === "draft" ? (
            <>
              {button(t("inventoryAddItems"), () => browse())}
              <Text style={s.strong}>{t("inventoryReason")}</Text>
              <TextInput
                accessibilityLabel={t("inventoryReason")}
                placeholder={t("inventoryReason")}
                placeholderTextColor={colors.muted}
                multiline
                maxLength={500}
                style={s.input}
                value={draft.reason}
                onChangeText={(reason) => {
                  const value = { ...draft, reason };
                  setDraft(value);
                  void store
                    .save(value)
                    .catch(() => setMessage(t("inventoryUncertain")));
                }}
              />
              {button(
                t("inventorySubmit"),
                submit,
                !!draft.lines.length &&
                  !draft.unfinished?.length &&
                  !!draft.reason.trim(),
                "arrow-right",
                true,
              )}
              {button(t("inventoryDiscard"), () => {
                Keyboard.dismiss();
                setDiscardId(draft.id);
              })}
              <Modal
                transparent
                visible={discardId === draft.id}
                onRequestClose={() => setDiscardId(null)}
              >
                <View
                  style={{
                    flex: 1,
                    justifyContent: "center",
                    padding: 24,
                    backgroundColor: "rgba(0,0,0,0.45)",
                  }}
                >
                  <View accessibilityViewIsModal style={s.card}>
                    <Text accessibilityRole="header" style={s.strong}>
                      {t("inventoryDiscard")}?
                    </Text>
                    <Text style={s.text}>
                      {t("inventory" + draft.mode)} · {reviewRows(draft).length}
                    </Text>
                    {button(
                      t("cancel"),
                      () => setDiscardId(null),
                      true,
                      "x",
                      true,
                    )}
                    {button(t("inventoryDiscard"), async () => {
                      setDiscardId(null);
                      await store.discard(draft);
                      setDraft(null);
                      setView("home");
                      setDrafts(await store.drafts());
                    })}
                  </View>
                </View>
              </Modal>
            </>
          ) : (
            <>
              {draft.state === "sending" && !busy && (
                <Text style={s.muted}>{t("inventoryUncertain")}</Text>
              )}
              {button(t("refresh"), submit)}
              {draft.state === "sending" &&
                !draft.operation &&
                button(t("edit"), async () => {
                  const operation = await api.abandonRequest(draft.id);
                  if (operation.state !== "cancelled")
                    await save({ ...draft, state: "submitted", operation });
                  else {
                    const reopened = await store.reopenUnsubmitted(
                      draft,
                      Crypto.randomUUID(),
                    );
                    setDraft(reopened);
                    setDrafts(await store.drafts());
                  }
                })}
              {draft.operation?.state === "prepared" &&
                button(
                  t(
                    draft.operation.approvalRequired
                      ? "inventoryApprove"
                      : "inventoryConfirm",
                  ),
                  confirm,
                  true,
                  "check-circle",
                  true,
                )}
              {draft.operation?.state === "applying" &&
                button(t("retry"), confirm)}
              {draft.operation?.state === "prepared" &&
                button(t("cancel"), async () => {
                  const operation = await api.cancel(
                    draft.operation!.operationId,
                  );
                  await save({ ...draft, operation });
                })}
              {draft.operation?.state === "conflict" && (
                <>
                  <Text style={s.muted}>{t("inventoryConflict")}</Text>
                  {button(t("inventorycount"), () => start("count"))}
                </>
              )}
            </>
          )}
          {offline && draft.state === "draft" && (
            <Text style={s.muted}>{t("inventoryOnlineConfirm")}</Text>
          )}
        </>
      )}
      {view === "history" && (
        <>
          {selectedOperation ? (
            <>
              {lineText(selectedOperation)}
              {selectedOperation.state === "prepared" &&
                button(t("inventoryApprove"), async () =>
                  setSelectedOperation(
                    await api.confirm(selectedOperation.operationId),
                  ),
                )}
              {button(t("refresh"), async () =>
                setSelectedOperation(
                  await api.status(selectedOperation.operationId),
                ),
              )}
            </>
          ) : (
            operations.map((o) => (
              <View key={o.operationId}>
                {button(
                  t("inventory" + o.mode) + " · " + t("inventory" + o.state),
                  () => setSelectedOperation(o),
                )}
              </View>
            ))
          )}
          {!selectedOperation &&
            next &&
            button(t("loadMore"), async () => {
              const page = await api.operations(next);
              setOperations([...operations, ...page.rows]);
              setNext(page.next);
            })}
        </>
      )}
      {view === "itemHistory" && selected && (
        <>
          <Text style={s.heading}>{selected.name}</Text>
          {!movements.length && !next && (
            <View style={s.card}>
              <Text style={s.text}>{t("stockNoMovements")}</Text>
            </View>
          )}
          {movements.map((m) => (
            <View key={m.id} style={s.card}>
              <Text style={s.text}>
                {m.reason} · {m.opening} → {m.closing}
              </Text>
              <Text style={s.muted}>
                {m.at ? new Date(m.at).toLocaleString() : ""} · {m.actor}
              </Text>
              <Text style={s.muted}>{m.note}</Text>
            </View>
          ))}
          {next &&
            button(t("loadMore"), async () => {
              const page = await api.history(selected.id, next);
              setMovements([...movements, ...page.rows]);
              setNext(page.next);
            })}
        </>
      )}
    </View>
  );
}
