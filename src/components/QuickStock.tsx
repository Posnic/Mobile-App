import React, { useRef, useState } from "react";
import {
  View,
  Text,
  TextInput,
  Pressable,
  Keyboard,
  Platform,
} from "react-native";
import Feather from "@expo/vector-icons/Feather";
import {
  isItemScan,
  itemBarcodeTypes,
  cameraAlternate,
  combineScans,
} from "../domain/scanning";
import { CameraView } from "expo-camera";
import * as Crypto from "expo-crypto";
import { useScanPermission } from "../platform/useScanPermission";
import { isUnreachable } from "../services/connectionFailure";
import type { InventoryStore, QuickSave } from "../data/inventory";
import type { InventoryApi } from "../services/inventory";

type Page = Awaited<ReturnType<InventoryApi["quickLookup"]>>;
type Row = NonNullable<Page["rows"]>[number];
export function QuickStock({
  store,
  api,
  onActive,
  onChanged,
  onOffline,
  colors,
  t,
}: {
  store: InventoryStore;
  api: InventoryApi;
  onOffline: (offline: boolean) => void;
  onActive: (active: boolean) => void;
  onChanged: () => void;
  colors: {
    ink: string;
    accent: string;
    line: string;
    surface: string;
    tint: string;
    muted: string;
  };
  t: (key: string) => string;
}) {
  const [page, setPage] = useState<Page>(),
    [choices, setChoices] = useState<Row[]>([]),
    [item, setItem] = useState<Row | null>(),
    [scan, setScan] = useState(""),
    [qty, setQty] = useState(""),
    [name, setName] = useState(""),
    [cost, setCost] = useState("0"),
    [price, setPrice] = useState(""),
    [reason, setReason] = useState(""),
    [supplier, setSupplier] = useState(""),
    [message, setMessage] = useState(""),
    [camera, setCamera] = useState(false);
  const [categoryId, setCategory] = useState(""),
    [unit, setUnit] = useState(""),
    [taxId, setTax] = useState<string>(),
    [inclusive, setInclusive] = useState(false),
    [weighed, setWeighed] = useState(false),
    [sku, setSku] = useState("");
  const [recovery, setRecovery] = useState<QuickSave | null>(null);
  const revision = useRef(0);
  const numberField = useRef<TextInput>(null);
  const scanner = useRef<TextInput>(null);
  React.useEffect(() => {
    if (recovery || !page || camera || item === null) return;
    const field = item ? numberField.current : scanner.current;
    if (!field) return;
    // Android can keep the submitted numeric editor as the IME target even
    // when the scanner already has a caret. Finish dismissal before refocus.
    let frame: number | undefined;
    const focus = () => {
      if (frame !== undefined) return;
      frame = requestAnimationFrame(() => {
        if (
          Platform.OS !== "android" ||
          !TextInput.State.currentlyFocusedInput()
        )
          field.focus();
      });
    };
    const wait = Platform.OS === "android" && !item && Keyboard.isVisible();
    const subscription = wait
      ? Keyboard.addListener("keyboardDidHide", focus)
      : undefined;
    const timer = wait ? setTimeout(focus, 350) : undefined;
    if (!wait) focus();
    return () => {
      subscription?.remove();
      if (timer !== undefined) clearTimeout(timer);
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, [item, page, camera, recovery]);
  const quantityBurst = useRef({ time: 0, count: 0 });
  const [permission, ask] = useScanPermission();
  const lock = useRef(false),
    pending = useRef<QuickSave | null>(null);
  const style = {
    color: colors.ink,
    borderColor: colors.line,
    borderWidth: 1,
    padding: 12,
    borderRadius: 10,
    minHeight: 48,
    minWidth: 44,
  };
  const button = (label: string, press: () => void) => (
    <Pressable accessibilityRole="button" style={style} onPress={press}>
      <Text style={{ color: colors.accent, fontWeight: "700" }}>{label}</Text>
    </Pressable>
  );
  const mounted = useRef(false);
  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      onOffline(false);
    };
  }, [onOffline]);
  async function stockRequest<T>(task: () => Promise<T>): Promise<T> {
    try {
      const result = await task();
      if (mounted.current) onOffline(false);
      return result;
    } catch (e) {
      const key = e instanceof Error ? e.message : "unknownError";
      const offline = isUnreachable(key);
      if (mounted.current) onOffline(offline);
      throw Error(t(offline && pending.current ? "stockSaveUnconfirmed" : key));
    }
  }
  async function run(fn: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setMessage("");
    try {
      await fn();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : t("inventoryUncertain"));
    } finally {
      lock.current = false;
    }
  }
  function reset() {
    if (Platform.OS === "android") Keyboard.dismiss();
    pending.current = null;
    setRecovery(null);
    revision.current++;
    setCategory("");
    setUnit("");
    setTax(undefined);
    setWeighed(false);
    setInclusive(false);
    setSku("");
    setItem(undefined);
    setQty("");
    setName("");
    setPrice("");
    setCost("0");
    setScan("");
    setReason("");
    setChoices([]);
    setSupplier("");
    setCamera(false);
  }
  function rejectScan() {
    revision.current++;
    setCamera(false);
    setScan("");
    setChoices([]);
    setMessage(t("invalidScan"));
    requestAnimationFrame(() => scanner.current?.focus());
  }
  function select(row: Row | null, code = scan) {
    if (!row && code && !isItemScan(code)) return rejectScan();
    if (
      row &&
      (!row.tracked || row.requiresConfiguration || row.quantity === null)
    ) {
      setMessage("Use full Inventory for this item.");
      return;
    }
    revision.current++;
    setChoices([]);
    if (Platform.OS === "android") scanner.current?.blur();
    setItem(row);
    setCost(String(row?.cost ?? 0));
    setPrice(row ? String(row.selling) : "");
    setSupplier(row?.supplierId || "");
  }
  function lookup(code: string, format?: string) {
    return run(async () => {
      setCamera(false);
      if (code && !isItemScan(code)) return rejectScan();
      setScan(code);
      setChoices([]);
      if (!code.trim()) return;
      const request = ++revision.current;
      let result = await stockRequest(() => api.quickLookup(code.trim()));
      const alternate = cameraAlternate(code, format);
      if (alternate && request === revision.current) {
        const other = await stockRequest(() => api.quickLookup(alternate));
        if (!result.rows || !other.rows) throw Error("Check the shop server.");
        if (other.exact) {
          result = result.exact
            ? { ...result, rows: combineScans(result.rows, other.rows) }
            : other;
        }
      }
      if (request !== revision.current) return;
      if (!result.rows) throw Error("Check the shop server.");
      if (!result.rows.length) {
        if (!result.prices) throw Error("Ask a manager to create the item.");
        select(null, code);
      } else if (result.rows.length === 1 && result.exact)
        select(result.rows[0]!);
      else setChoices(result.rows);
    });
  }
  async function submit(input: QuickSave, retry: boolean) {
    pending.current = input;
    const closing = await stockRequest(async () => {
      try {
        return await store.submitQuick(input, retry, (payload) =>
          api.quickSave(payload),
        );
      } catch (error) {
        pending.current = await store.pendingQuick();
        if (!pending.current) setRecovery(null);
        throw error;
      }
    });
    onChanged();
    setMessage(input.label + " → " + closing / 1000);
    reset();
  }
  function save() {
    return run(async () => {
      if (
        !/^\d+(\.\d{1,3})?$/.test(qty) ||
        Number(qty) > 999999.999 ||
        (item && Number(qty) === 0) ||
        (!(item ? item.quantityScale : weighed) &&
          !Number.isInteger(Number(qty)))
      )
        throw Error(t("invalidQuantity"));
      if (!page) return;
      if (reason && !reason.trim())
        throw Error("Enter a reason for reduction.");
      if (!item && page.options?.taxes.length && taxId === undefined)
        throw Error("Choose a tax or select No tax.");
      const validMoney = (v: string) =>
        /^\d+(\.\d+)?$/.test(v) &&
        (v.split(".")[1]?.length ?? 0) <= page.digits;
      if (!validMoney(price) || (!item && (!validMoney(cost) || !name.trim())))
        throw Error("Check name and selling price.");
      const quantity = Math.round(Number(qty) * 1000),
        selling = Math.round(Number(price) * 10 ** page.digits);
      const body = item
        ? {
            itemId: item.id,
            quantity,
            supplierId: supplier,
            mode: reason ? "loss" : "receive",
            reason: reason.trim() || "Quick Stock",
            ...(Number(price) !== item.selling
              ? { selling, previous: item.selling }
              : {}),
          }
        : {
            product: {
              name,
              barcode: scan.trim(),
              price: selling,
              cost: Math.round(Number(cost) * 10 ** page.digits),
              supplierId: supplier,
              opening: quantity,
              tracked: true,
              weighed,
              sku: sku.trim(),
              categoryId,
              unit:
                page.options?.units.find((u) => u.id === unit)?.name || "piece",
              taxId: taxId || "",
              taxInclusive: inclusive && !!taxId,
              available: true,
            },
          };
      if (pending.current && pending.current.body !== JSON.stringify(body))
        throw Error(t("inventoryUncertain"));
      const previous = pending.current;
      await submit(
        previous ?? {
          id: Crypto.randomUUID(),
          body: JSON.stringify(body),
          digits: page.digits,
          label: (item?.name || name) + " · " + (reason ? "−" : "+") + qty,
        },
        !!previous,
      );
    });
  }
  if (recovery)
    return (
      <View style={{ gap: 12 }}>
        <Text style={{ color: colors.ink }}>
          {page?.branch} · {recovery.label}
        </Text>
        <Text accessibilityLiveRegion="polite" style={{ color: colors.ink }}>
          {message || t("stockSaveUnconfirmed")}
        </Text>
        {button(t("retry"), () => run(() => submit(recovery, true)))}
      </View>
    );
  const action = reason ? "#b33c35" : colors.accent;
  const amount = (item?.quantity ?? 0) / 1000;
  const net =
    Number(price) /
    (item
      ? item.taxInclusive
        ? 1 + item.taxBps / 10000
        : 1
      : inclusive
        ? 1 +
          (page?.options?.taxes.find((t) => t.id === taxId)?.rate || 0) / 100
        : 1);
  const row = {
    flexDirection: "row" as const,
    alignItems: "center" as const,
    gap: 10,
  };
  const muted = { color: colors.muted, fontSize: 13 };
  const change = (delta: number) =>
    setQty(
      String(Math.max(0, Number(((Number(qty) || 0) + delta).toFixed(3)))),
    );
  return (
    <View style={{ gap: 12 }}>
      {button("Quick Stock" + (page ? " · " + page.branch : ""), () =>
        run(async () => {
          if (page) {
            if (item !== undefined) throw Error("Cancel the item first.");
            reset();
            setPage(undefined);
            onActive(false);
          } else {
            const open = await stockRequest(() => api.quickLookup(""));
            const saved = await store.pendingQuick();
            if (saved) {
              const payload = JSON.parse(saved.body);
              if (
                saved.digits !== open.digits ||
                (!open.prices &&
                  (payload.product || payload.selling !== undefined))
              )
                throw Error(t("inventoryUncertain"));
              pending.current = saved;
              setRecovery(saved);
            }
            setPage(open);
            onActive(true);
          }
        }),
      )}
      {!!message && (
        <Text accessibilityLiveRegion="polite" style={{ color: colors.ink }}>
          {message}
        </Text>
      )}
      {/* Keep the Android scanner mounted between items so the input
          connection belongs to the same native editor on every scan. */}
      {page && (Platform.OS === "android" || item === undefined) && (
        <TextInput
          autoFocus={Platform.OS !== "android"}
          style={[style, (camera || item !== undefined) && { display: "none" }]}
          ref={scanner}
          onFocus={() => setCamera(false)}
          accessibilityLabel="Barcode"
          autoCorrect={false}
          autoCapitalize="none"
          blurOnSubmit={false}
          submitBehavior="submit"
          placeholder="Scan barcode or search item"
          value={scan}
          onChangeText={(value) => {
            if (item !== undefined || camera) return;
            revision.current++;
            setScan(value);
            setChoices([]);
          }}
          onSubmitEditing={(e) => {
            if (item === undefined && !camera) lookup(e.nativeEvent.text);
          }}
        />
      )}
      {page &&
        (item === undefined ? (
          <>
            {button("Search", () => lookup(scan))}
            {button(t("scan"), () =>
              run(async () => {
                if (permission?.granted || (await ask()).granted)
                  setCamera(!camera);
                else setMessage(t("cameraPermission"));
              }),
            )}
            {camera && (
              <CameraView
                style={{ minHeight: 220, maxHeight: 220 }}
                barcodeScannerSettings={{ barcodeTypes: itemBarcodeTypes }}
                onMountError={() => {
                  setCamera(false);
                  setMessage(t("cameraPermission"));
                }}
                onBarcodeScanned={(e) => lookup(e.data, e.type)}
              />
            )}
            {choices.map((r) => (
              <View key={r.id}>
                {button(r.name + " · " + r.barcode, () => select(r))}
              </View>
            ))}
            {page.prices && button("+ Create Item", () => select(null))}
          </>
        ) : (
          <>
            <View style={row}>
              <View
                style={{
                  padding: 12,
                  backgroundColor: colors.tint,
                  borderRadius: 12,
                }}
              >
                <Feather name="package" color={colors.accent} size={26} />
              </View>
              <View style={{ flex: 1 }}>
                <Text
                  style={{ color: colors.ink, fontSize: 20, fontWeight: "700" }}
                >
                  {item?.name || "Create Item"}
                </Text>
                <Text style={muted}>
                  {[item ? item.barcode : scan, item?.category, item?.sku]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
              </View>
            </View>
            {!item && (
              <TextInput
                autoFocus
                style={style}
                value={name}
                placeholder="Item name"
                onChangeText={setName}
              />
            )}
            <View
              style={{
                backgroundColor: colors.tint,
                padding: 12,
                borderRadius: 14,
                gap: 10,
              }}
            >
              {item && (
                <View style={row}>
                  {[false, true].map((reduce) => (
                    <Pressable
                      key={String(reduce)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: reduce === !!reason }}
                      onPress={() => setReason(reduce ? " " : "")}
                      style={{
                        flex: 1,
                        alignItems: "center",
                        justifyContent: "center",
                        minHeight: 44,
                        borderRadius: 9,
                        backgroundColor:
                          reduce === !!reason ? colors.surface : "transparent",
                      }}
                    >
                      <Text
                        style={{
                          fontWeight: "700",
                          color: reduce === !!reason ? action : colors.muted,
                        }}
                      >
                        {reduce ? "− Reduce Stock" : "+ Add Stock"}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              )}
              {!!reason && (
                <TextInput
                  style={[style, { backgroundColor: colors.surface }]}
                  value={reason.trimStart()}
                  placeholder="Reason for reduction"
                  onChangeText={(v) => setReason(v || " ")}
                />
              )}
              <Text style={{ color: colors.ink, fontWeight: "600" }}>
                {item ? "Quantity" : "Opening stock"}
              </Text>
              <View
                style={[
                  row,
                  {
                    borderWidth: 1,
                    borderColor: colors.accent,
                    backgroundColor: colors.surface,
                    borderRadius: 12,
                    padding: 4,
                  },
                ]}
              >
                {button("−", () => change(-1))}
                <TextInput
                  style={{
                    flex: 1,
                    fontWeight: "700",
                    textAlign: "center",
                    fontSize: 26,
                    minWidth: 0,
                    width: 0,
                    minHeight: 48,
                    color: colors.ink,
                  }}
                  autoFocus={!!item}
                  value={qty}
                  keyboardType="decimal-pad"
                  submitBehavior="submit"
                  ref={numberField}
                  accessibilityLabel="Quantity"
                  placeholder="Quantity"
                  onChangeText={(value) => {
                    const now = Date.now();
                    const prev = quantityBurst.current;
                    quantityBurst.current = {
                      time: now,
                      count: now - prev.time < 45 ? prev.count + 1 : 1,
                    };
                    setQty(value);
                  }}
                  onSubmitEditing={() => {
                    const burst = quantityBurst.current;
                    if (burst.count >= 4 && Date.now() - burst.time < 150) {
                      setQty("");
                      setMessage(
                        "Check the quantity. Cancel to scan another item.",
                      );
                      return;
                    }
                    if (!reason || reason.trim()) save();
                  }}
                />
                {button("+", () => change(1))}
              </View>
              <View
                style={[
                  row,
                  { justifyContent: "space-between", flexWrap: "wrap" },
                ]}
              >
                <Text style={muted}>
                  Current stock{" "}
                  <Text
                    style={{
                      fontSize: 19,
                      fontWeight: "700",
                      color: colors.ink,
                    }}
                  >
                    {amount}
                  </Text>
                </Text>
                <Feather name="arrow-right" size={18} color={colors.muted} />
                <Text style={{ color: action }}>
                  New stock{" "}
                  <Text style={{ fontSize: 19, fontWeight: "700" }}>
                    {Number(
                      (amount + (reason ? -1 : 1) * (Number(qty) || 0)).toFixed(
                        3,
                      ),
                    )}
                  </Text>
                </Text>
              </View>
            </View>
            {!item && page.options && (
              <>
                <TextInput
                  style={style}
                  accessibilityLabel="Item code"
                  placeholder="Item code"
                  value={sku}
                  onChangeText={setSku}
                />
                <Choice
                  t={t}
                  label="Category"
                  empty="No category"
                  options={page.options.categories}
                  value={categoryId}
                  select={setCategory}
                  colors={colors}
                />
                <Choice
                  t={t}
                  label="Unit"
                  empty="piece"
                  options={page.options.units}
                  value={unit}
                  select={setUnit}
                  colors={colors}
                />
                {button((weighed ? "✓ " : "") + "Fractional quantities", () =>
                  setWeighed(!weighed),
                )}
                <Choice
                  t={t}
                  label="Tax"
                  empty="No tax"
                  options={page.options.taxes}
                  value={taxId}
                  select={setTax}
                  colors={colors}
                />
                {!!taxId &&
                  button(inclusive ? "Tax inclusive" : "Tax exclusive", () =>
                    setInclusive(!inclusive),
                  )}
              </>
            )}
            {page.options && (
              <Choice
                t={t}
                label={t("inventorySuppliers")}
                searchLabel={t("itemSupplierSearch")}
                empty={t("availability11")}
                options={page.options.suppliers}
                value={supplier}
                select={setSupplier}
                colors={colors}
              />
            )}
            <View style={row}>
              {page.prices && (
                <View style={{ flex: 1, gap: 6 }}>
                  <Text style={muted}>Cost price</Text>
                  <TextInput
                    style={style}
                    value={cost}
                    editable={!item}
                    keyboardType="decimal-pad"
                    onChangeText={setCost}
                  />
                </View>
              )}
              <View style={{ flex: 1, gap: 6 }}>
                <Text style={muted}>Selling price</Text>
                <TextInput
                  style={style}
                  value={price}
                  editable={page.prices}
                  accessibilityLabel="Selling price"
                  keyboardType="decimal-pad"
                  onChangeText={setPrice}
                />
              </View>
              {page.prices && (
                <View style={{ gap: 6 }}>
                  <Text style={muted}>Margin</Text>
                  <Text
                    style={{
                      fontWeight: "700",
                      lineHeight: 48,
                      color: net < Number(cost) ? "#b33c35" : colors.accent,
                    }}
                  >
                    {net < Number(cost)
                      ? "Below cost"
                      : net
                        ? Math.round(((net - Number(cost)) * 100) / net) + "%"
                        : "—"}
                  </Text>
                </View>
              )}
            </View>
            <View style={row}>
              {button(t("cancel"), () => {
                if (lock.current) return;
                if (pending.current) {
                  setRecovery(pending.current);
                  setMessage("");
                  return;
                }
                reset();
              })}
              <Pressable
                accessibilityRole="button"
                disabled={!!reason && !reason.trim()}
                style={{
                  flex: 1,
                  backgroundColor: action,
                  minHeight: 52,
                  borderRadius: 10,
                  alignItems: "center",
                  justifyContent: "center",
                }}
                onPress={save}
              >
                <Text
                  style={{ fontWeight: "700", fontSize: 16, color: "#fff" }}
                >
                  {!item
                    ? "Create Item"
                    : reason
                      ? "Reduce Stock"
                      : "Add Stock"}{" "}
                  &amp; Scan Next
                </Text>
              </Pressable>
            </View>
          </>
        ))}
    </View>
  );
}

function Choice({
  t,
  label,
  searchLabel = t("filterChoices"),
  empty,
  options,
  value,
  select,
  colors,
}: {
  label: string;
  t: (key: string) => string;
  searchLabel?: string;
  empty: string;
  options: { id: string; name: string }[];
  value: string | undefined;
  select: (id: string) => void;
  colors: { ink: string; line: string; accent: string };
}) {
  const [open, setOpen] = useState(false),
    [search, setSearch] = useState("");
  const [active, setActive] = useState(-1);
  const trigger = useRef<View>(null);
  if (!options.length) return null;
  const query = search.trim().toLowerCase();
  const matches = [{ id: "", name: empty }, ...options].filter((o) =>
    o.name.toLowerCase().includes(query),
  );
  const size = 6,
    start = Math.floor(Math.max(0, active) / size) * size;
  function close() {
    setOpen(false);
    setSearch("");
    setActive(-1);
    Keyboard.dismiss();
    trigger.current?.focus();
  }
  function pick(id: string) {
    select(id);
    close();
  }
  function navigate(e: {
    nativeEvent: { key: string };
    preventDefault: () => void;
  }) {
    const key = e.nativeEvent.key;
    if (key === "Escape") {
      e.preventDefault();
      close();
      return;
    }
    if (key !== "ArrowDown" && key !== "ArrowUp") return;
    e.preventDefault();
    if (!matches.length) return;
    setActive((i) =>
      i < 0
        ? key === "ArrowDown"
          ? 0
          : matches.length - 1
        : (i + (key === "ArrowDown" ? 1 : -1) + matches.length) %
          matches.length,
    );
  }
  const style = {
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    minHeight: 48,
    color: colors.ink,
  };
  return (
    <View style={{ gap: 6 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        style={style}
        ref={trigger}
        onPress={() => (open ? close() : setOpen(true))}
      >
        <Text style={{ color: colors.ink }}>
          {label} ·{" "}
          {options.find((o) => o.id === value)?.name ??
            (value === undefined ? "Select" : empty)}{" "}
          ▾
        </Text>
      </Pressable>
      {open && (
        <>
          <TextInput
            autoFocus
            style={style}
            autoCorrect={false}
            autoCapitalize="none"
            accessibilityLabel={searchLabel}
            placeholder={searchLabel}
            value={search}
            onChangeText={(text) => {
              setSearch(text);
              setActive(-1);
            }}
            onKeyPress={navigate}
            onSubmitEditing={() => {
              const choice = matches[Math.max(0, active)];
              if (choice) pick(choice.id);
            }}
          />
          {!matches.length && (
            <Text style={{ color: colors.ink }}>{t("emptyChoices")}</Text>
          )}
          {matches.slice(start, start + size).map((o, index) => (
            <Pressable
              key={o.id}
              style={[
                style,
                active === start + index && {
                  borderColor: colors.accent,
                  borderWidth: 2,
                },
              ]}
              accessibilityRole="button"
              accessibilityState={{ selected: value === o.id }}
              onPress={() => pick(o.id)}
            >
              <Text style={{ color: colors.accent }}>{o.name}</Text>
            </Pressable>
          ))}
          {start > 0 && (
            <Pressable
              accessibilityRole="button"
              style={style}
              onPress={() => setActive(start - size)}
            >
              <Text style={{ color: colors.accent }}>{t("previous")}</Text>
            </Pressable>
          )}
          {start + size < matches.length && (
            <Pressable
              accessibilityRole="button"
              style={style}
              onPress={() => setActive(start + size)}
            >
              <Text style={{ color: colors.accent }}>{t("next")}</Text>
            </Pressable>
          )}
        </>
      )}
    </View>
  );
}
