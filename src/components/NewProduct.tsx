import { itemLabel } from "../platform/itemLabel";
import {
  describeConnection,
  isUnreachable,
} from "../services/connectionFailure";
import React, { useEffect, useRef, useState } from "react";
import {
  View,
  Text,
  TextInput,
  Pressable,
  Image,
  Switch,
  ActivityIndicator,
  StyleSheet,
} from "react-native";
import TillIcon from "./TillIcon";
import {
  isItemScan,
  itemBarcodeTypes,
  cameraAlternate,
  combineScans,
} from "../domain/scanning";
import { CameraView } from "expo-camera";
import { useScanPermission } from "../platform/useScanPermission";
import * as Crypto from "expo-crypto";
import type { Repository } from "../data/repository";
import type { Item, Shop } from "../domain/types";
import {
  emptyProduct,
  productPayload,
  type ProductDraft,
  type ProductForm,
} from "../domain/product";
import { ProductApi, type ProductOptions } from "../services/products";
import { ShopConnection } from "../services/routes";
import { ApiError } from "../services/api";
import {
  localPhotoReading,
  readLocalPhoto,
} from "../platform/photoRecognition";
type Props = {
  repo: Repository;
  shop: Shop;
  t: (k: string) => string;
  reconnect: () => Promise<void>;
  back: () => void;
  saved: (item: Item, add: boolean) => Promise<void>;
  openInventory: () => void;
  colors: {
    ink: string;
    muted: string;
    surface: string;
    line: string;
    accent: string;
    tint: string;
  };
};
export function NewProduct({
  repo,
  shop,
  t,
  reconnect,
  back,
  saved,
  openInventory,
  colors: c,
}: Props) {
  const fresh = (): ProductDraft => ({
    id: Crypto.randomUUID(),
    form: emptyProduct(),
    submitted: false,
  });
  const [draft, setDraft] = useState<ProductDraft>(fresh),
    [options, setOptions] = useState<ProductOptions | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [recover, setRecover] = useState(false);
  const [draftError, setDraftError] = useState("");
  const retryBarcode = useRef("");
  function failure(e: unknown, fallback = "unknownError") {
    const reason = e instanceof Error ? e.message : "";
    if (
      reason.startsWith("httpError:") ||
      reason === "mobileDisabled" ||
      reason === "serverSignIn" ||
      reason === "mobileAccessDenied" ||
      reason === "itemAccessDenied" ||
      reason === "phoneDisabled"
    ) {
      setRecover(true);
      setNotice("");
      return t(reason);
    }
    if (
      reason === "grantExpired" ||
      isUnreachable(reason) ||
      reason === "reconnecting"
    ) {
      setRecover(true);
      setNotice("");
      return describeConnection(
        t,
        reason === "grantExpired"
          ? "itemAccessExpired"
          : reason === "reconnecting"
            ? "reconnecting"
            : retryBarcode.current
              ? "itemBarcodeOffline"
              : reason,
        shop.baseUrl,
      );
    }
    return t(
      e instanceof ApiError || fallback === "unknownError"
        ? reason || fallback
        : fallback,
    );
  }
  const [textTarget, setTextTarget] = useState<"name" | "brand" | "sku">(
    "name",
  );
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [review, setReview] = useState(false);
  const [scanner, setScanner] = useState(false),
    [matches, setMatches] = useState<Item[]>([]),
    [texts, setTexts] = useState<string[]>([]);
  const [cursor, setCursor] = useState(-1);
  const [picker, setPicker] = useState<
      "categories" | "suppliers" | "taxes" | "units" | null
    >(null),
    [query, setQuery] = useState("");
  const [permission, requestPermission, cameraRecovery] = useScanPermission(t);
  const lock = useRef(false),
    alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    void repo
      .productDraft()
      .then((value) => {
        if (!alive.current) return;
        if (value) {
          setDraft(value);
          setReview(value.submitted);
        }
        setLoaded(true);
      })
      .catch((e) => {
        if (alive.current) {
          setError(failure(e));
          setLoadFailed(true);
        }
      });
    void new ProductApi(shop)
      .options()
      .then((value) => {
        if (alive.current) setOptions(value);
      })
      .catch((e) => {
        if (alive.current) {
          setRecover(true);
          if (e instanceof ApiError && e.status > 0) setError(t(e.message));
        }
      });
    return () => {
      alive.current = false;
    };
  }, [repo, shop.baseUrl, shop.id, shop.branchId, shop.staffId]);
  useEffect(() => {
    if (!loaded || draft.submitted) return;
    let active = true;
    void repo
      .saveProductDraft(draft)
      .then(() => {
        if (active) setDraftError("");
      })
      .catch((e) => {
        if (active) setDraftError(failure(e, "storageUnavailable"));
      });
    return () => {
      active = false;
    };
  }, [draft, loaded, repo]);
  useEffect(() => {
    if (!picker) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      void new ProductApi(shop)
        .options(query)
        .then((value) => {
          if (!cancelled) setOptions(value);
        })
        .catch(() => {
          if (!cancelled) setRecover(true);
        });
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [picker, query, shop]);
  const update = (
    key: keyof ProductForm,
    value: string | boolean,
    cameraFormat?: string,
  ) => {
    setNotice((previous) =>
      previous === t("productOfflineDraft") ? "" : previous,
    );
    if (key === "barcode") {
      setMatches([]);
      retryBarcode.current = "";
      setError("");
      setNotice("");
    }
    setDraft((d) => ({
      ...d,
      ...(key === "barcode" ? { cameraFormat } : {}),
      form: { ...d.form, [key]: value },
    }));
  };
  const run = async (fn: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(failure(e));
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  };
  const button = (
    label: string,
    icon: React.ComponentProps<typeof TillIcon>["name"],
    fn: () => void,
    primary = false,
    disabled = false,
  ) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={busy || disabled}
      onPress={fn}
      style={[
        s.button,
        {
          borderColor: c.line,
          backgroundColor: primary ? c.accent : c.surface,
          opacity: busy || disabled ? 0.5 : 1,
        },
      ]}
    >
      <TillIcon name={icon} size={21} color={primary ? "white" : c.accent} />
      <Text
        style={{
          color: primary ? "white" : c.ink,
          fontWeight: "600",
          flexShrink: 1,
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
  const field = (key: keyof ProductForm, label: string, numeric = false) => (
    <View style={s.field}>
      <Text style={{ color: c.muted }}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        value={String(draft.form[key])}
        editable={!busy && !draft.submitted}
        onChangeText={(v) => update(key, v)}
        keyboardType={numeric ? "decimal-pad" : "default"}
        style={[
          s.input,
          { color: c.ink, borderColor: c.line, backgroundColor: c.surface },
        ]}
      />
    </View>
  );
  const toggle = (
    key: "tracked" | "weighed" | "available" | "taxInclusive",
    label: string,
  ) => (
    <View style={s.row}>
      <Text style={{ color: c.ink, flex: 1 }}>{label}</Text>
      <Switch
        accessibilityLabel={label}
        value={draft.form[key]}
        disabled={busy || draft.submitted}
        onValueChange={(v) => update(key, v)}
        trackColor={{ true: c.accent }}
      />
    </View>
  );
  async function lookupBarcode(code: string, format?: string) {
    const api = new ProductApi(shop);
    const result = await api.lookup(code);
    const alternate = cameraAlternate(code, format);
    if (!alternate) return result.rows;
    const other = await api.lookup(alternate);
    return combineScans(result.rows, other.rows);
  }
  async function scan(code: string, format = draft.cameraFormat) {
    setScanner(false);
    if (!isItemScan(code, 128)) throw Error("invalidScan");
    update("barcode", code, format);
    setMatches([]);
    try {
      const rows = await lookupBarcode(code, format);
      retryBarcode.current = "";
      setMatches(rows as Item[]);
      setNotice(
        rows.length ? t("productAlreadyExists") : t("productNewBarcode"),
      );
    } catch (e) {
      if (e instanceof ApiError && e.message === "networkError") {
        retryBarcode.current = code;
      }
      setNotice("");
      throw e;
    }
  }
  async function photo(source: "camera" | "gallery") {
    const image = await itemLabel(source, t);
    if (!image) return;
    update("image", image);
    setTexts([]);
    if (localPhotoReading) {
      setTexts((await readLocalPhoto(image)).filter(Boolean).slice(0, 40));
      setNotice(t("productPhotoReview"));
    }
  }
  async function submit(next: boolean, add = false) {
    productPayload(draft.form);
    retryBarcode.current = "";
    // A reopened draft has no in-memory matches. Check both encodings
    // before the first save, but never interrupt an idempotent replay.
    if (
      !draft.submitted &&
      cameraAlternate(draft.form.barcode, draft.cameraFormat)
    ) {
      const rows = await lookupBarcode(draft.form.barcode, draft.cameraFormat);
      if (rows.length) {
        setMatches(rows as Item[]);
        setReview(false);
        setNotice(t("productAlreadyExists"));
        return;
      }
    }
    const pending = { ...draft, submitted: true };
    await repo.saveProductDraft(pending);
    setDraft(pending);
    let item: Item;
    try {
      item = await new ProductApi(shop).create(pending);
    } catch (e) {
      // A definite validation refusal can be corrected. Lost responses stay frozen
      // and retry the exact same request; never allocate a second item identity.
      if (e instanceof ApiError && [400, 403, 409, 422].includes(e.status)) {
        const editable = { ...pending, submitted: false };
        await repo.saveProductDraft(editable);
        setDraft(editable);
      }
      throw e;
    }
    // Creation must obtain a new signed catalogue before this item can be sold.
    // If download fails, retain the frozen request so retry checks the same save.
    const snapshot = await new ShopConnection(shop).catalogue();
    await repo.refreshCatalogue(snapshot.shop, snapshot.items);
    await repo.confirmProduct(shop, item, pending.id);
    setNotice(t("productConfirmed"));
    if (next) {
      setDraft(fresh());
      setReview(false);
      setMatches([]);
      setTexts([]);
      setScanner(true);
    } else await saved(item, add);
  }
  const reconnectButton = button(
    t("itemReconnect"),
    "refresh-cw",
    () =>
      void run(async () => {
        await reconnect();
        if (!alive.current) return;
        if (!loaded) {
          const restored = await repo.productDraft();
          if (restored) {
            setDraft(restored);
            setReview(restored.submitted);
          }
          setLoaded(true);
          setLoadFailed(false);
        } else if (!draft.submitted) {
          await repo.saveProductDraft(draft);
          setDraftError("");
        }
        setOptions(await new ProductApi(shop).options());
        setNotice("");
        if (
          loaded &&
          !draft.submitted &&
          retryBarcode.current &&
          retryBarcode.current === draft.form.barcode
        )
          await scan(retryBarcode.current);
        setRecover(false);
      }),
  );
  if (!loaded && loadFailed)
    return (
      <View style={s.root}>
        <Text accessibilityRole="alert" style={{ color: c.ink }}>
          {error}
        </Text>
        {reconnectButton}
        {button(t("back"), "arrow-left", back)}
      </View>
    );
  if (!loaded) return <ActivityIndicator color={c.accent} />;
  if (picker) {
    const key = {
      categories: "categoryId",
      suppliers: "supplierId",
      taxes: "taxId",
      units: "unit",
    }[picker] as keyof ProductForm;
    const rows = (options?.[picker] ?? []).filter((r) =>
      r.name.toLowerCase().includes(query.trim().toLowerCase()),
    );
    const searchLabel = t(
      picker === "suppliers"
        ? "itemSupplierSearch"
        : picker === "categories"
          ? "categories"
          : picker === "taxes"
            ? "tax"
            : "productUnit",
    );
    const select = (index: number) => {
      const entry = rows[index];
      if (!entry) return;
      update(key, picker === "units" ? entry.name : entry.id);
      setPicker(null);
      setCursor(-1);
    };
    return (
      <View style={s.root}>
        {button(t("back"), "arrow-left", () => setPicker(null))}
        <Text accessibilityRole="header" style={[s.title, { color: c.ink }]}>
          {t(
            picker === "taxes"
              ? "tax"
              : picker === "units"
                ? "productUnit"
                : picker,
          )}
        </Text>
        <TextInput
          accessibilityLabel={searchLabel}
          placeholder={searchLabel}
          value={query}
          onChangeText={(value) => {
            setQuery(value);
            setCursor(-1);
          }}
          onKeyPress={(e) => {
            const k = e.nativeEvent.key;
            if (k === "Escape") {
              e.preventDefault();
              setCursor(-1);
              setPicker(null);
              return;
            }
            if (!rows.length || (k !== "ArrowDown" && k !== "ArrowUp")) return;
            e.preventDefault();
            setCursor((index) =>
              index < 0
                ? k === "ArrowDown"
                  ? 0
                  : rows.length - 1
                : (index + (k === "ArrowDown" ? 1 : -1) + rows.length) %
                  rows.length,
            );
          }}
          onSubmitEditing={() => select(Math.max(cursor, 0))}
          style={[s.input, { borderColor: c.line, color: c.ink }]}
        />
        {button(t("none"), "minus", () => {
          update(key, "");
          setPicker(null);
        })}
        {rows.map((r, i) => (
          <View
            key={r.id}
            style={
              cursor === i
                ? { borderColor: c.accent, borderWidth: 2 }
                : undefined
            }
          >
            {button(r.name, "chevron-right", () => select(i))}
          </View>
        ))}
      </View>
    );
  }
  if (scanner)
    return (
      <View style={s.root}>
        {button(t("back"), "arrow-left", () => setScanner(false))}
        {permission?.granted ? (
          <CameraView
            style={{ minHeight: 360, maxHeight: 360 }}
            barcodeScannerSettings={{ barcodeTypes: itemBarcodeTypes }}
            onBarcodeScanned={({ data, type }) => {
              if (!lock.current) void run(() => scan(data, type));
            }}
          />
        ) : (
          <>
            {cameraRecovery && (
              <Text accessibilityRole="alert" style={{ color: c.ink }}>
                {t("cameraSettings")}
              </Text>
            )}
            {button(
              t(cameraRecovery ?? "scan"),
              "maximize",
              () => void requestPermission(cameraRecovery === "settings"),
            )}
          </>
        )}
      </View>
    );
  return (
    <View style={s.root}>
      <View style={s.row}>
        {button(
          t("back"),
          "arrow-left",
          () =>
            void run(async () => {
              if (review && !draft.submitted) {
                setReview(false);
                return;
              }
              await repo.saveProductDraft(draft);
              back();
            }),
        )}
        <Text accessibilityRole="header" style={[s.title, { color: c.ink }]}>
          {t(review ? "productReview" : "newItem")}
        </Text>
      </View>
      {!!(error || draftError) && (
        <Text accessibilityRole="alert" style={{ color: "#a32a24" }}>
          {error || draftError}
        </Text>
      )}
      {recover && reconnectButton}
      {!!notice && !error && !draftError && (
        <Text style={{ color: c.muted }}>{notice}</Text>
      )}
      {busy && <ActivityIndicator color={c.accent} />}
      {review ? (
        <>
          <View
            style={[
              s.card,
              { borderColor: c.line, backgroundColor: c.surface },
            ]}
          >
            <Text
              accessibilityRole="header"
              style={[s.title, { color: c.ink }]}
            >
              {draft.form.name}
            </Text>
            <Text style={{ color: c.muted }}>
              {draft.form.barcode} · {draft.form.unit}
            </Text>
            <Text style={{ color: c.ink }}>
              {t("price")}: {draft.form.price} {shop.currency}
            </Text>
            <Text style={{ color: c.ink }}>
              {t("productOpening")}:{" "}
              {draft.form.tracked ? draft.form.opening || "0" : t("none")}
            </Text>
            <Text style={{ color: c.muted }}>
              {t(
                draft.submitted
                  ? "productSavePending"
                  : draft.form.tracked
                    ? "productOpeningHelp"
                    : "inventoryNotTracked",
              )}
            </Text>
          </View>
          {!draft.submitted &&
            button(t("edit"), "edit-2", () => setReview(false))}
          {button(
            t(draft.submitted ? "retry" : "save"),
            "check",
            () => void run(() => submit(false)),
            true,
          )}
          {button(
            t("productSaveNext"),
            "maximize",
            () => void run(() => submit(true)),
          )}
          {shop.permissions.sell &&
            draft.form.available &&
            button(
              t("productSaveSale"),
              "shopping-bag",
              () => void run(() => submit(false, true)),
            )}
        </>
      ) : (
        <>
          {field("name", t("name"))}
          {field("price", t("price"), true)}
          {button(
            t("productReview"),
            "check",
            () =>
              void run(async () => {
                productPayload(draft.form);
                await repo.saveProductDraft(draft);
                setReview(true);
              }),
            true,
            !!matches.length ||
              !draft.form.name.trim() ||
              !draft.form.price.trim(),
          )}
          <Text accessibilityRole="header" style={[s.title, { color: c.ink }]}>
            {t("optional")}
          </Text>
          <View style={s.row}>
            {button(
              t("scan"),
              "maximize",
              () => setScanner(true),
              false,
              draft.submitted,
            )}
            {button(
              t("productPhoto"),
              "camera",
              () => void run(() => photo("camera")),
              false,
              draft.submitted,
            )}
          </View>
          {button(
            t("photoGallery"),
            "image",
            () => void run(() => photo("gallery")),
            false,
            draft.submitted,
          )}
          {field("barcode", t("productBarcode"))}
          {button(
            t("productCheckBarcode"),
            "search",
            () => void run(() => scan(draft.form.barcode)),
            false,
            !draft.form.barcode || draft.submitted,
          )}
          {matches.map((item) => (
            <View key={item.id} style={[s.card, { borderColor: c.line }]}>
              <Text style={{ color: c.ink }}>
                {item.name} · {item.price / 100} {shop.currency}
              </Text>
              <Text style={{ color: c.muted }}>
                {t(item.active ? "availableForSale" : "productHidden")}
              </Text>
              {button(
                t("inventory"),
                "package",
                () =>
                  void run(async () => {
                    await repo.saveProductDraft(draft);
                    openInventory();
                  }),
              )}
            </View>
          ))}
          {!!draft.form.image && (
            <Image
              source={{ uri: draft.form.image }}
              style={{ height: 120, width: 120, borderRadius: 12 }}
            />
          )}
          {!!texts.length && (
            <View style={[s.card, { borderColor: c.line }]}>
              <Text style={{ color: c.muted }}>{t("productPhotoReview")}</Text>
              <View style={s.row}>
                {(["name", "brand", "sku"] as const).map((target) => (
                  <View key={target}>
                    {button(
                      t(
                        target === "name"
                          ? "name"
                          : target === "brand"
                            ? "productBrand"
                            : "productSku",
                      ),
                      "type",
                      () => setTextTarget(target),
                      textTarget === target,
                    )}
                  </View>
                ))}
              </View>
              {texts.map((text, i) => (
                <View key={i}>
                  {button(text, "type", () =>
                    update(
                      textTarget,
                      text.slice(
                        0,
                        textTarget === "name"
                          ? 160
                          : textTarget === "brand"
                            ? 100
                            : 80,
                      ),
                    ),
                  )}
                </View>
              ))}
            </View>
          )}
          {toggle("taxInclusive", t("productTaxIncluded"))}
          {(["categories", "suppliers", "taxes"] as const).map((kind) => {
            const key = {
              categories: "categoryId",
              suppliers: "supplierId",
              taxes: "taxId",
            }[kind] as keyof ProductForm;
            return (
              <View key={kind}>
                {button(
                  options?.[kind].find((r) => r.id === draft.form[key])?.name ||
                    t(kind === "taxes" ? "tax" : kind),
                  "chevron-down",
                  () => {
                    setQuery("");
                    setCursor(-1);
                    setPicker(kind);
                  },
                  false,
                  !options || draft.submitted,
                )}
              </View>
            );
          })}
          {field("unit", t("productUnit"))}
          {!!options?.units.length &&
            button(t("productChooseUnit"), "list", () => {
              setQuery("");
              setCursor(-1);
              setPicker("units");
            })}
          {toggle("weighed", t("productFractional"))}
          {toggle("tracked", t("productTrackStock"))}
          {!draft.form.tracked && (
            <Text style={{ color: c.muted }}>{t("stockEnableOpening")}</Text>
          )}
          {draft.form.tracked && (
            <>
              {field("opening", t("productOpening"), true)}
              <Text style={{ color: c.muted }}>{t("productOpeningHelp")}</Text>
            </>
          )}
          {field("cost", t("productCost"), true)}
          {field("mrp", t("productMrp"), true)}
          {field("brand", t("productBrand"))}
          {field("sku", t("productSku"))}
          {toggle("available", t("availableForSale"))}
          {button(
            t("productKeepDraft"),
            "save",
            () =>
              void run(async () => {
                await repo.saveProductDraft(draft);
                setDraftError("");
                setNotice(t("productOfflineDraft"));
              }),
          )}
        </>
      )}
    </View>
  );
}
const s = StyleSheet.create({
  root: { gap: 14 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    flexWrap: "wrap",
  },
  title: { fontSize: 25, fontWeight: "700", flexShrink: 1 },
  field: { gap: 7 },
  input: { borderWidth: 1, borderRadius: 16, padding: 15, fontSize: 17 },
  button: {
    minHeight: 48,
    padding: 14,
    borderWidth: 1,
    borderRadius: 14,
    flexDirection: "row",
    gap: 10,
    alignItems: "center",
  },
  card: { padding: 18, borderWidth: 1, borderRadius: 18, gap: 9 },
});
