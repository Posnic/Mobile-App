import { SaleSheet, type Panel } from "./components/SaleSheet";
import { reprice, type Details } from "./domain/saleActions";
import type { Cart } from "./domain/types";
import { localPhotoReading, readLocalPhoto } from "./platform/photoRecognition";
import { itemLabel } from "./platform/itemLabel";
import { Choice as CounterChoice } from "./components/QuickStock";
import { counterScope, selectedCounter } from "./domain/counters";
import { tenderBalance } from "./domain/tenders";
import { receiptTime } from "./domain/receiptTime";
import { itemBarcodeTypes } from "./domain/scanning";
import {
  verifiedToken,
  decision,
  nearby,
  rememberVisit,
  visitFor,
  type Visit,
} from "./services/travel";
import {
  describeConnection,
  isUnreachable,
} from "./services/connectionFailure";
import { cloudAuthorization } from "./services/cloudGrant";
import type { CatalogueResult } from "./data/catalogueQuery";
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ActivityIndicator,
  AppState,
  BackHandler,
  RefreshControl,
  FlatList,
  Image,
  Linking,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  useColorScheme,
  useWindowDimensions,
} from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import { detailLabel, itemGlyph } from "./domain/display";
import TillIcon, { NavigationRTL } from "./components/TillIcon";
import { CameraView } from "expo-camera";
import { useScanPermission } from "./platform/useScanPermission";
import * as Crypto from "expo-crypto";
import * as Localization from "expo-localization";
import QRCode from "react-native-qrcode-svg";
import { openStorage } from "./data/openStorage";
import { Repository } from "./data/repository";
import { useShopWording } from "./i18n/useShopWording";
import {
  cashShortcuts,
  lineAmounts,
  saleBreakdown,
  formatMoney,
  currencyPlacement,
  normalizeDigits,
  parseMoney,
  parseQuantity,
  quickCode,
  totals,
} from "./domain/money";
import {
  mobileUpiAccounts,
  paymentReferenceLimit,
  selectedAccount,
  upiUri,
} from "./domain/payments";
import type { Customer, Item, Locale, Sale, SessionData } from "./domain/types";
import { detectLocale, translator, translationCoverage } from "./i18n";
import { languages } from "./i18n/registry";

import { CashReturnPanel } from "./components/CashReturnPanel";
import { ApiError, PosnicApi, type ServerReceipt } from "./services/api";

import { SyncWorker } from "./services/sync";
import { isLocalServer, parseServerInput } from "./services/serverAddress";
import { discoverServers, type DiscoveredServer } from "./services/discovery";
import { wifiAddress } from "./platform/wifi";
import * as Network from "expo-network";
import { printSale, printTest } from "./platform/printing";
import {
  directPrinterAvailable,
  pairedPrinters,
  usbPrinters,
  authorizeDirectPrinter,
  printDirect,
  testDirect,
} from "./platform/directPrinter";
import type { DirectPrintJob } from "./domain/types";
import { vault } from "./platform/vault";
import { GestureScroll } from "./components/GestureScroll";
import { Connections } from "./components/Connections";
import { emptyProduct } from "./domain/product";
import { NewProduct } from "./components/NewProduct";
import { Inventory } from "./components/Inventory";
import { adjacentRecord, stockKeyboard } from "./domain/gestures";
import { deviceOptions, receiptJobMessage } from "./domain/devices";
import { ScanQueue } from "./domain/scanQueue";
import { printNeedsAttention } from "./domain/retention";
import {
  cacheProductImages,
  imageKey,
  productImageUrl,
} from "./services/imageCache";
import { storageUsage } from "./platform/storageUsage";
import { imageFiles, imageFetch } from "./platform/imageFiles";
import { AssistChat } from "./components/AssistChat";
import { Brand } from "./components/Brand";
import { authorizeAccount } from "./services/accountAuthorization";
import { openAccountBrowser } from "./platform/authBrowser";
import { foreground } from "./platform/foreground";

type Screen =
  | "aiAssistSettings"
  | "aiAssist"
  | "inventory"
  | "sell"
  | "quick"
  | "cart"
  | "options"
  | "quantity"
  | "multiple"
  | "payment"
  | "card"
  | "cash"
  | "upi"
  | "done"
  | "held"
  | "receipts"
  | "more"
  | "language"
  | "printer"
  | "devices"
  | "serverReceipts"
  | "offlineData"
  | "printAttention"
  | "serverSettings"
  | "connection"
  | "customer"
  | "item"
  | "code"
  | "scanner"
  | "externalScanner"
  | "leaveTraining"
  | "pin";
type IconName = React.ComponentProps<typeof TillIcon>["name"];
const uuid = () => Crypto.randomUUID();

export default function App() {
  return (
    <SafeAreaProvider>
      <Till />
    </SafeAreaProvider>
  );
}

function Till() {
  const [imageReadyCount, setImageReadyCount] = useState(0);
  const visibleImageKeys = useRef(new Set<string>());
  const [cachedImages, setCachedImages] = useState<Record<string, string>>({});
  const [diskUsage, setDiskUsage] = useState<{
    used: number;
    available: number;
  } | null>(null);
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});
  const [directJobs, setDirectJobs] = useState<DirectPrintJob[]>([]);
  const [printers, setPrinters] = useState<{ address: string; name: string }[]>(
    [],
  );
  const [confirmReprint, setConfirmReprint] = useState(false);
  const scannerInput = useRef<TextInput>(null);
  const scannerValue = useRef("");
  const scanWriting = useRef(0);
  const [scanResult, setScanResult] = useState("");
  const [scannerFocused, setScannerFocused] = useState(false);
  const [receiptJob, setReceiptJob] = useState<{
    saleId: string;
    state: keyof typeof receiptJobMessage;
    completedJob?: string;
    counter?: string;
  } | null>(null);
  const scrollRef = useRef<ScrollView>(null);
  const [receiptDetails, setReceiptDetails] = useState(false);
  const receiptOrder = useRef<string[]>([]);
  const [localSetup, setLocalSetup] = useState(false);
  const [localMethod, setLocalMethod] = useState<
    "menu" | "address" | "wifi" | "pair" | "signin"
  >("menu");

  const [customerResults, setCustomerResults] = useState<{
    key: string;
    rows: Customer[];
  } | null>(null);
  const [serverReceipts, setServerReceipts] = useState<ServerReceipt[]>([]);
  const [serverCursor, setServerCursor] = useState<string | null>(null);
  const [serverQuery, setServerQuery] = useState("");
  const [searchedQuery, setSearchedQuery] = useState("");
  const [serverSearched, setServerSearched] = useState(false);
  const [serverReceipt, setServerReceipt] = useState<
    (ServerReceipt & { availabilityStale?: boolean }) | null
  >(null);
  const [browseAll, setBrowseAll] = useState(false);
  const [favouritesOnly, setFavouritesOnly] = useState(false);
  const [managerPin, setManagerPin] = useState("");
  const [priceEdit, setPriceEdit] = useState<{
    lineId: string;
    value: string;
    reason: string;
  } | null>(null);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  useEffect(() => {
    // Keep the product grid stable between pointer down and blur on desktop.
    const show = Keyboard.addListener("keyboardDidShow", () =>
      setKeyboardOpen(true),
    );
    const hide = Keyboard.addListener("keyboardDidHide", () =>
      setKeyboardOpen(false),
    );
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  const [receiptQuery, setReceiptQuery] = useState("");
  const [receiptPage, setReceiptPage] = useState(0);
  const [authorizationCode, setAuthorizationCode] = useState("");
  const accountRequest = useRef<AbortController | null>(null);
  const itemQueue = useRef<Item[]>([]);
  const addingItems = useRef(false);
  useEffect(() => () => accountRequest.current?.abort(), []);
  const dark = useColorScheme() === "dark",
    dimensions = useWindowDimensions();
  const palette = useMemo(
    () => ({
      paper: dark ? "#182D28" : "#ffffff",
      ink: dark ? "#EDF5EF" : "#102642",
      muted: dark ? "#A7BEB2" : "#526780",
      line: dark ? "#344C41" : "#DBE5F2",
      wash: dark ? "#10231D" : "#FFFFFF",
      accent: dark ? "#9CD8BC" : "#1255DF",
      onAccent: dark ? "#102D23" : "#ffffff",
      soft: dark ? "#29483B" : "#EDF3FF",
      danger: dark ? "#FFB5B5" : "#B32F3D",
    }),
    [dark],
  );
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const [state, setState] = useState<SessionData | null>(null),
    [repo, setRepo] = useState<Repository | null>(null),
    [worker, setWorker] = useState<SyncWorker | null>(null);
  const scans = useMemo(
    () =>
      repo
        ? new ScanQueue(async (value) => (await acceptProductScan(value)).name)
        : null,
    [repo],
  );
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (value) => {
      if (value !== "active") {
        scans?.cancel();
        scannerInput.current?.blur();
        scannerValue.current = "";
        scannerInput.current?.clear();
      }
    });
    return () => {
      subscription.remove();
      scans?.cancel();
    };
  }, [scans]);
  const [wifiRequested, setWifiRequested] = useState(false);
  const [arrival, setArrival] = useState<Visit[]>([]);
  const [travelIntent, setTravelIntent] = useState<Visit>();
  const [branchRequested, setBranchRequested] = useState(false);
  const [internetRequested, setInternetRequested] = useState(false);
  const [internetOfferDismissed, setInternetOfferDismissed] = useState(false);
  const [hasCloudConnection, setHasCloudConnection] = useState(false);
  const [screen, setScreen] = useState<Screen>("sell"),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [quantityItem, setQuantityItem] = useState<Item | null>(null);
  const [quantityLine, setQuantityLine] = useState<string | null>(null);
  const [quantityValue, setQuantityValue] = useState("");
  const [itemPage, setItemPage] = useState(0);
  const [catalogueView, setCatalogueView] = useState<CatalogueResult | null>(
    null,
  );
  const [codeMatches, setCodeMatches] = useState<{
    code: string;
    items: Item[];
  } | null>(null);

  const [locked, setLocked] = useState(false),
    [pinEnabled, setPinEnabled] = useState(false),
    [pin, setPin] = useState(""),
    [pinConfirm, setPinConfirm] = useState(""),
    [recovering, setRecovering] = useState(false);
  const [bootAttempt, setBootAttempt] = useState(0);
  const [bootFailure, setBootFailure] = useState("");
  const [customOnly, setCustomOnly] = useState(false);
  const [staffNote, setStaffNote] = useState("");
  const [editingStaffNote, setEditingStaffNote] = useState(false);

  const [query, setQuery] = useState(""),
    [category, setCategory] = useState(""),
    [amount, setAmount] = useState(""),
    [note, setNote] = useState(""),
    [splitCash, setSplitCash] = useState(""),
    [cash, setCash] = useState(""),
    [code, setCode] = useState("");
  const [holdDraft, setHoldDraft] = useState<{
    id: string;
    label: string;
  } | null>(null);
  const [name, setName] = useState(""),
    [phone, setPhone] = useState(""),
    [itemPrice, setItemPrice] = useState(""),
    [itemCode, setItemCode] = useState(""),
    [itemVisual, setItemVisual] = useState("📦");
  const [server, setServer] = useState(""),
    [username, setUsername] = useState(""),
    [password, setPassword] = useState(""),
    [pairCode, setPairCode] = useState("");
  const [pairing, setPairing] = useState(false);
  const [focusedField, setFocusedField] = useState("");
  const [searching, setSearching] = useState(false);
  const [foundServers, setFoundServers] = useState<DiscoveredServer[]>([]);
  const [searchProgress, setSearchProgress] = useState(0);
  const discovery = useRef<AbortController | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [refreshingList, setRefreshingList] = useState(false);
  const syncLock = useRef(false);
  const [connectionError, setConnectionError] = useState("");
  const [changingServer, setChangingServer] = useState(false);
  const [cloudReconnect, setCloudReconnect] = useState(false);
  const [showServerLogin, setShowServerLogin] = useState(false);
  const [unlocking, setUnlocking] = useState(false);
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const unlockAttempt = useRef(0);
  const [accountId, setAccountId] = useState<string | undefined>(),
    [checked, setChecked] = useState(false),
    [reference, setReference] = useState(""),
    [selectedSale, setLastSale] = useState<Sale | null>(null);
  // On compact phones Done can sit directly over New sale or Print.
  // Ignore a second payment tap only on the newly saved receipt.
  const [settlingReceipt, setSettlingReceipt] = useState<string | null>(null);
  useEffect(() => {
    if (!settlingReceipt) return;
    const timer = setTimeout(() => setSettlingReceipt(null), 700);
    return () => clearTimeout(timer);
  }, [settlingReceipt]);
  const guardReceiptActions =
    !receiptDetails &&
    settlingReceipt !== null &&
    settlingReceipt === selectedSale?.id;
  const lastSale =
    state?.sales.find((sale) => sale.id === selectedSale?.id) ?? selectedSale;
  const copyJob =
    state?.shop &&
    lastSale?.receiptCounter &&
    lastSale.tillPrint === "queued" &&
    state?.settings.printer === "till" &&
    lastSale.receiptCounter.scope === counterScope(state.shop) &&
    selectedCounter(state.shop, state.settings)?.id ===
      lastSale.receiptCounter.id &&
    receiptJob?.saleId === lastSale.id &&
    receiptJob.state === "done" &&
    receiptJob.counter === lastSale.receiptCounter.id
      ? receiptJob.completedJob
      : undefined;
  const reviewSale = lastSale?.sync === "review" && !lastSale.training;
  const reviewReason = reviewSale
    ? state?.outbox.find((entry) => entry.saleId === lastSale.id)?.error
    : undefined;
  useEffect(() => setConfirmReprint(false), [selectedSale?.id]);
  const scannerHandled = useRef(false),
    actionLock = useRef(false);
  const locale = state?.settings.locale ?? "en";
  const shopWords = useShopWording(state?.shop, locale, locked);
  const t = useMemo(() => translator(locale, shopWords), [locale, shopWords]);
  const [cameraPermission, requestCameraPermission, cameraRecovery] =
    useScanPermission(t);
  const rtl = languages.find((l) => l.code === locale)?.rtl ?? false;
  const [editingTender, setEditingTender] = useState<{
    id: string;
    methodId: string;
    amount: string;
  } | null>(null);
  const shop = state?.shop;
  useEffect(
    () => setReceiptPage(0),
    [shop?.baseUrl, shop?.id, shop?.branchId, shop?.staffId],
  );
  const [labelMenu, setLabelMenu] = useState(false);
  const [labelText, setLabelText] = useState<string[] | null>(null);
  const labelTicket = useRef(0);
  useEffect(() => {
    setLabelMenu(false);
    setLabelText(null);
    return () => {
      labelTicket.current++;
    };
  }, [screen, shop?.baseUrl, shop?.id, shop?.staffId, shop?.branchId, locked]);
  function dismissLabelMenu() {
    labelTicket.current++;
    setLabelMenu(false);
    setLabelText(null);
  }
  const showLabelMenu = !!(
    shop?.permissions.sell &&
    screen === "sell" &&
    localPhotoReading &&
    labelMenu &&
    !locked
  );
  function chooseLabel(source: "camera" | "gallery") {
    if (!shop?.permissions.sell || !localPhotoReading) return;
    const id = ++labelTicket.current;
    void run(async () => {
      const image = await itemLabel(source, t);
      if (!image || id !== labelTicket.current) return;
      const results = await readLocalPhoto(image).catch(() => {
        throw Error("photoInvalid");
      });
      if (id !== labelTicket.current) return;
      setLabelText(
        [
          ...new Set(
            results
              .flatMap((s) => s.split(/\r?\n/))
              .map((s) => s.trim())
              .filter((s) => s.length > 0 && s.length <= 128),
          ),
        ].slice(0, 30),
      );
    });
  }
  const [counterOptions, setCounterOptions] = useState<
    { id: string; name: string }[] | null
  >(null);
  const [counterId, setCounterId] = useState("");
  const [checkingCounter, setCheckingCounter] = useState(false);
  const counterRun = useRef(0);
  useEffect(() => {
    counterRun.current++;
    setCounterOptions(null);
    setCounterId("");
    setCheckingCounter(false);
    return () => {
      counterRun.current++;
    };
  }, [screen, shop?.baseUrl, shop?.id, shop?.staffId, shop?.branchId, locked]);

  // Only pending entries are retried. A rejected receipt stays on this device
  // for review even after a later sync successfully reconnects.
  const reviewCount =
    state?.outbox.filter((entry) => entry.state === "review").length ?? 0;
  const pendingCount = (state?.outbox.length ?? 0) - reviewCount;
  const showRetryHelp = pendingCount > 0 && isUnreachable(connectionError);
  useEffect(() => setManagerPin(""), [screen, locked]);
  useEffect(() => {
    if (shop?.capabilities.aiAssist) return;
    if (screen === "aiAssist") setScreen("sell");
    else if (screen === "aiAssistSettings") setScreen("more");
  }, [shop?.capabilities.aiAssist, screen]);
  const currency = shop?.currency ?? "INR";
  useEffect(() => {
    if (screen !== "offlineData" || locked) return;
    let active = true;
    const measure = () =>
      void storageUsage()
        .then((usage) => {
          if (active) setDiskUsage(usage);
        })
        .catch(() => {
          if (active) setDiskUsage(null);
        });
    measure();
    const timer = setInterval(measure, 10000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [screen, locked, state?.catalogueUpdatedAt]);
  const money = (value: number) => formatMoney(value, currency, locale);
  const { currencyMark, prefixCurrency } = currencyPlacement(currency, locale);

  const catalogueSearchActive = screen === "sell" && keyboardOpen;
  const itemSummary = (lines: Sale["cart"]["lines"]) => {
    const weighed = lines.some(
      (line) => line.quantityScale === 1000 || line.unit,
    );
    const count = weighed
      ? lines.length
      : lines.reduce((n, line) => n + line.quantity, 0);
    return weighed
      ? t("items") +
          " · " +
          lines
            .map((line) => line.quantity + (line.unit ? " " + line.unit : ""))
            .join(" + ")
      : count + " " + t(count === 1 ? "item" : "items");
  };
  const sum = totals(state?.cart.lines ?? []);
  const splitEnabled = !!(
    shop?.permissions.splitUpi &&
    shop.paymentMethods?.includes("cash") &&
    shop.paymentMethods.includes("upi")
  );
  // A permissions refresh must never convert a part-paid sale to full UPI.
  const splitActive = !!splitCash.trim();
  let part = 0;
  if (splitActive) {
    try {
      part = parseMoney(splitCash);
    } catch {
      part = -1;
    }
  }
  const upiDue =
    splitActive && (!splitEnabled || part <= 0 || part >= sum.total)
      ? 0
      : sum.total - part;
  const account = shop ? selectedAccount(shop, accountId) : null;
  const gateway =
    shop?.mode === "live" &&
    shop.countryCode === "IN" &&
    shop.currency === "INR" &&
    shop.permissions.sell &&
    shop.paymentMethods?.includes("upi")
      ? shop.razorpay
      : undefined;
  // Refresh can replace a recipient without changing the account ID. Invalidate
  // the old reference and approval before rendering the replacement QR.
  const confirmationScope =
    screen === "upi" || screen === "card"
      ? JSON.stringify([
          screen,
          shop?.id,
          shop?.branchId,
          shop?.staffId,
          state?.cart.id,
          currency,
          sum.total,
          ...(screen === "upi"
            ? [account?.id, account?.vpa, account?.name, gateway?.id, upiDue]
            : []),
        ])
      : null;
  const [previousScope, setPreviousScope] = useState(confirmationScope);
  if (previousScope !== confirmationScope) {
    setPreviousScope(confirmationScope);
    setChecked(false);
    setReference("");
  }
  const [qr, setQr] = useState<{ image: string; expires: number } | null>(null);
  const [qrImageFailed, setQrImageFailed] = useState(false);
  const [qrLogin, setQrLogin] = useState(false);
  const [qrError, setQrError] = useState(false);
  const [checkingQr, setCheckingQr] = useState(false);
  const draft = state?.upiDraft;
  const checkingRef = useRef(false);
  const retryQr = useRef({ failures: 0, after: 0 });
  useEffect(() => {
    if (!qr) return;
    const timer = setTimeout(
      () => setQr((current) => (current === qr ? null : current)),
      Math.max(0, qr.expires * 1000 - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [qr]);
  async function pollUpi(cancel = false) {
    if (
      !draft ||
      !shop?.baseUrl ||
      !repo ||
      locked ||
      checkingRef.current ||
      !state
    )
      return;
    checkingRef.current = true;
    setCheckingQr(true);
    if (cancel) {
      setQr(null);
      setQrImageFailed(false);
    }
    try {
      const cancelling = await repo.prepareUpiPoll(draft.id, cancel);
      const response = await new PosnicApi(shop.baseUrl).collectUpi(
        draft,
        cancelling,
      );
      retryQr.current = { failures: 0, after: 0 };
      setQrError(false);
      if ("status" in response) {
        const nextQr =
          !cancelling && response.status === "waiting" ? response : null;
        if (!nextQr) setQrImageFailed(false);
        setQr(nextQr);
        if (response.status === "cancelled") {
          await repo.resolveUpi(draft, null);
          setScreen("payment");
          await refresh();
        }
      } else {
        const sale = await repo.resolveUpi(draft, response);
        setQr(null);
        await refresh();
        if (sale) await showReceipt(sale);
      }
    } catch (e) {
      if (
        e instanceof Error &&
        (e.message === "serverSignIn" ||
          (e instanceof ApiError && e.status === 401))
      )
        setQrLogin(true);
      setQr(null);
      const failures = Math.min(4, retryQr.current.failures + 1);
      retryQr.current = {
        failures,
        after: Date.now() + Math.min(60000, 4000 * 2 ** failures),
      };
      setQrError(true);
    } finally {
      checkingRef.current = false;
      setCheckingQr(false);
    }
  }
  const pollRef = useRef(pollUpi);
  pollRef.current = pollUpi;
  useEffect(() => {
    if (!draft || locked || qrLogin || !shop?.baseUrl) return;
    void pollRef.current();
    const timer = setInterval(() => {
      if (Date.now() >= retryQr.current.after) void pollRef.current();
    }, 4000);
    return () => clearInterval(timer);
  }, [draft?.id, locked, shop?.baseUrl, qrLogin]);
  useEffect(() => {
    const controller = new AbortController();
    let pending: Record<string, string> = {};
    let ready = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const flush = () => {
      const batch = Object.fromEntries(
        Object.entries(pending).filter(([id]) =>
          visibleImageKeys.current.has(id),
        ),
      );
      pending = {};
      timer = undefined;
      if (!controller.signal.aborted) {
        setImageReadyCount(ready);
        if (Object.keys(batch).length)
          setCachedImages((previous) => ({ ...previous, ...batch }));
      }
    };
    setImageReadyCount(0);
    if (shop && state && repo && !locked) {
      void cacheProductImages(
        repo.imageItems(),
        shop,
        imageFiles,
        controller.signal,
        (_id, uri, key) => {
          ready++;
          if (visibleImageKeys.current.has(key)) pending[key] = uri;
          if (!timer) timer = setTimeout(flush, 50);
        },
        imageFetch,
      ).catch(() => {});
    }
    return () => {
      controller.abort();
      if (timer) clearTimeout(timer);
    };
  }, [state?.items, repo, shop?.id, shop?.branchId, shop?.baseUrl, locked]);
  // Image identity includes the server, branch, URL and revision. An unchanged
  // catalogue refresh must not discard already displayed images.
  const imageScope = JSON.stringify([shop?.baseUrl, shop?.id, shop?.branchId]);
  const itemImageKey = (item: Item) => {
    const url =
      item.image && shop?.baseUrl && productImageUrl(item.image, shop.baseUrl);
    return url ? imageKey(imageScope, url, item.imageRevision) : "";
  };
  const visibleImageSignature = JSON.stringify(
    (catalogueView?.items ?? []).map(itemImageKey).filter(Boolean),
  );
  useEffect(() => {
    let active = true;
    const keys: string[] = locked ? [] : JSON.parse(visibleImageSignature);
    visibleImageKeys.current = new Set(keys);
    const keepVisible = <T,>(previous: Record<string, T>) => {
      const entries = Object.entries(previous).filter(([key]) =>
        visibleImageKeys.current.has(key),
      );
      return entries.length === Object.keys(previous).length
        ? previous
        : Object.fromEntries(entries);
    };
    setCachedImages(keepVisible);
    setFailedImages(keepVisible);
    void Promise.all(
      keys.map(async (key) => {
        const uri = await imageFiles.get(key).catch(() => null);
        if (uri && active)
          setCachedImages((previous) =>
            previous[key] === uri ? previous : { ...previous, [key]: uri },
          );
      }),
    );
    return () => {
      active = false;
    };
  }, [visibleImageSignature, locked]);
  const refresh = useCallback(
    async (onLoaded?: () => void) => {
      if (repo) {
        setState(await repo.load());
        // Keep basket and screen changes in the same render, before print I/O.
        onLoaded?.();
        setDirectJobs(await repo.directPrintJobs());
      }
    },
    [repo],
  );
  useEffect(() => setItemPage(0), [query, category, favouritesOnly]);
  // Loading the basket returns a fresh favourites array. Only its contents,
  // while filtering favourites, can change the catalogue query. Depending on
  // the array identity clears the grid on every item tap and collapses scroll.
  const catalogueFavouriteIds = JSON.stringify(
    favouritesOnly ? (state?.favourites ?? []) : [],
  );
  const homeList =
    !browseAll && !favouritesOnly && !category && !query && !itemPage;
  const popularIds = React.useMemo(() => {
    if (!homeList || !state?.shop) return "[]";
    const counts = new Map<string, number>();
    for (const sale of state.sales.slice(0, 200)) {
      if (
        sale.branchId !== state.shop.branchId ||
        sale.shopId !== state.shop.id
      )
        continue;
      for (const line of sale.cart.lines)
        if (line.itemId)
          counts.set(line.itemId, (counts.get(line.itemId) ?? 0) + 1);
    }
    return JSON.stringify(
      [...counts.keys()]
        .sort((a, b) => counts.get(b)! - counts.get(a)!)
        .slice(0, 12),
    );
  }, [homeList, state?.sales, state?.shop]);
  const catalogueQueryKey = JSON.stringify([
    shop?.baseUrl,
    shop?.id,
    shop?.branchId,
    shop?.staffId,
    query,
    category,
    itemPage,
    favouritesOnly,
    catalogueFavouriteIds,
    popularIds,
    locked,
  ]);
  const previousCatalogueQuery = useRef("");
  useEffect(() => {
    let active = true;
    // Clear on a different query/shop, but replace background updates atomically.
    if (previousCatalogueQuery.current !== catalogueQueryKey) {
      setCatalogueView(null);
      previousCatalogueQuery.current = catalogueQueryKey;
    }
    if (!repo || !shop || locked) return;
    const timer = setTimeout(
      () => {
        void repo
          .catalogue({
            ids: favouritesOnly ? JSON.parse(catalogueFavouriteIds) : undefined,
            search: query,
            category,
            offset: itemPage * 48,
            limit: 48,
          })
          .then(async (result) => {
            const ids: string[] = JSON.parse(popularIds);
            if (ids.length) {
              const popular = await repo.catalogue({ ids, limit: ids.length });
              const ordered = popular.items
                .slice()
                .sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
              result = {
                ...result,
                items: [
                  ...ordered,
                  ...result.items.filter((item) => !ids.includes(item.id)),
                ],
              };
            }
            if (active) {
              setCatalogueView((previous) =>
                JSON.stringify(previous) === JSON.stringify(result)
                  ? previous
                  : result,
              );
              if (itemPage && itemPage * 48 >= result.total) setItemPage(0);
            }
          })
          .catch(() => {
            if (active) setError("storageUnavailable");
          });
      },
      // Keep short prefixes debounced. Longer queries usually identify a specific item.
      !query ? 0 : query.trim().length < 3 ? 120 : 45,
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [
    repo,
    shop?.snapshotVersion,
    catalogueQueryKey,
    catalogueFavouriteIds,
    popularIds,
    favouritesOnly,
    state?.items,
    query,
    category,
    itemPage,
    locked,
  ]);
  useEffect(() => {
    let active = true;
    setCodeMatches(null);
    if (!repo || locked || !/^\d{1,6}$/.test(code) || screen !== "code") return;
    void repo
      .catalogue({ code: normalizeDigits(code), limit: 48 })
      .then((result) => {
        if (active) setCodeMatches({ code, items: result.items });
      })
      .catch(() => {
        if (active) setError("storageUnavailable");
      });
    return () => {
      active = false;
    };
  }, [repo, code, screen, locked, state?.items]);
  const go = (next: Screen) => {
    setPriceEdit(null);
    if (next === "cart" && screen !== next) Keyboard.dismiss();
    setCustomerResults(null);
    setConfirmReprint(false);
    if (scanWriting.current) return;
    setShowServerLogin(false);
    setError("");
    setNotice("");
    scannerValue.current = "";
    scannerInput.current?.clear();
    setScanResult("");
    if (next === "scanner") scannerHandled.current = false;
    if (next === "serverReceipts" && screen === "receipts")
      setServerReceipt(null);
    setEditingTender(null);
    if (next === "multiple") {
      setReference("");
      setChecked(false);
    }
    if (next === "cash") setCash("");
    if (next === "upi") setSplitCash("");
    if (next === "upi" || next === "card") {
      setAccountId(undefined);
      setChecked(false);
      setReference("");
    }
    if (next === screen) scrollRef.current?.scrollTo({ y: 0, animated: true });
    setScreen(next);
  };

  useEffect(() => {
    let active = true;
    let stage = "STARTUP-CREDENTIALS";
    (async () => {
      setBootFailure("");
      setError("");
      const enabled = await vault.hasPin();
      setPinEnabled(enabled);
      const profile = await vault.profile();
      if (profile) {
        setServer(profile.server);
        setUsername(profile.username);
      }
      const account = await vault.account();
      if (enabled && !account) {
        setLocked(true);
        return;
      }
      if (account) {
        setPassword(account.password);
      }
      setLocked(false);
      stage = "STARTUP-DB";
      const storage = await openStorage();
      const repository = new Repository(storage, uuid);
      await repository.recoverDirectPrints();
      await repository.pruneReceipts();
      setDirectJobs(await repository.directPrintJobs());
      stage = "STARTUP-SETTINGS";
      if (!(await storage.get("settings")))
        await repository.settings({
          locale: detectLocale(
            Localization.getLocales()[0]?.languageTag ?? "en",
          ),
          printer: "system",
          autoPrint: false,
        });
      stage = "STARTUP-RECORDS";
      const data = await repository.load();
      if (active) {
        setRepo(repository);
        setWorker(new SyncWorker(repository));
        setState(data);
      }
    })().catch((e) => {
      if (active) {
        setBootFailure(stage);
        setError(
          e instanceof Error && e.message === "nativeBuildRequired"
            ? e.message
            : "storageUnavailable",
        );
      }
    });
    return () => {
      active = false;
    };
  }, [bootAttempt]);
  useEffect(() => {
    let active = true;
    void vault.account().then((account) => {
      if (active)
        setHasCloudConnection(
          !!account?.cloudAuthorization ||
            !!account?.travel?.visits.some(
              (v) =>
                v.cloud &&
                v.branchId === shop?.branchId &&
                v.staffId === shop.staffId &&
                v.shopId === shop.id,
            ),
        );
    });
    return () => {
      active = false;
    };
  }, [shop?.baseUrl, shop?.branchId, shop?.staffId, shop?.id, locked]);
  useEffect(() => {
    if (!connectionError) setInternetOfferDismissed(false);
  }, [connectionError]);
  useEffect(() => {
    if (screen !== "serverSettings") {
      setBranchRequested(false);
      setTravelIntent(undefined);
      setInternetRequested(false);
      setWifiRequested(false);
    }
  }, [screen]);
  const choosingConnection = screen === "serverSettings";
  const syncNow = useCallback(
    async (force = false) => {
      if (
        !worker ||
        !repo ||
        locked ||
        confirmSignOut ||
        choosingConnection ||
        syncLock.current
      )
        return "reconnecting";
      syncLock.current = true;
      setSyncing(true);
      try {
        await worker.run(force);
        setConnectionError(worker.lastError || "");
        return worker.lastError || "";
      } catch (e) {
        const reason = e instanceof Error ? e.message : "networkError";
        setConnectionError(reason);
        return reason;
      } finally {
        // A failed catalogue refresh must not hide orders already acknowledged.
        try {
          setState(await repo.load());
        } finally {
          syncLock.current = false;
          setSyncing(false);
        }
      }
    },
    [worker, repo, locked, confirmSignOut, choosingConnection],
  );
  // The active sync may have read the outbox before checkout committed.
  // Coalesce sales and reconnections during that sync, then drain once.
  const [saleSyncPending, setSaleSyncPending] = useState(false);
  useEffect(() => {
    if (
      !saleSyncPending ||
      syncing ||
      locked ||
      confirmSignOut ||
      choosingConnection ||
      !worker ||
      syncLock.current
    )
      return;
    setSaleSyncPending(false);
    void syncNow(true);
  }, [
    saleSyncPending,
    syncing,
    locked,
    confirmSignOut,
    choosingConnection,
    worker,
    syncNow,
  ]);

  // Inventory writes bypass the sale catalogue. Coalesce a scanning batch
  // and wait for any older snapshot to finish before fetching the new one.
  const [networkDisconnected, setNetworkDisconnected] = useState(false);
  const [inventoryOffline, setInventoryOffline] = useState(false);
  const [quickStockActive, setQuickStockActive] = useState(false);
  const [inventoryChanged, setInventoryChanged] = useState(false);
  useEffect(() => {
    if (!inventoryChanged || screen !== "sell" || syncing || locked || !worker)
      return;
    setInventoryChanged(false);
    void syncNow(true);
  }, [inventoryChanged, screen, syncing, locked, worker, syncNow]);

  const refreshList = useCallback(async () => {
    if (actionLock.current || locked || syncLock.current) return;
    setRefreshingList(true);
    try {
      await syncNow(true);
    } catch {
      setError("storageUnavailable");
    } finally {
      setRefreshingList(false);
    }
  }, [syncNow, locked]);
  const refreshable =
    !!shop &&
    !locked &&
    [
      "sell",
      "held",
      "receipts",
      "connection",
      "offlineData",
      "printAttention",
    ].includes(screen);

  const backTarget: Screen =
    screen === "serverSettings"
      ? "connection"
      : screen === "externalScanner"
        ? "devices"
        : screen === "done" && receiptDetails
          ? "receipts"
          : screen === "serverReceipts"
            ? "receipts"
            : ["cash", "card", "upi"].includes(screen)
              ? "payment"
              : ["payment", "customer", "quantity"].includes(screen)
                ? "cart"
                : [
                      "language",
                      "printer",
                      "devices",
                      "connection",

                      "offlineData",

                      "printAttention",

                      "item",
                      "leaveTraining",
                      "pin",
                    ].includes(screen) && shop
                  ? "more"
                  : "sell";
  const navigateBack = () => {
    if (busy || actionLock.current) return true;
    if (showLabelMenu) {
      dismissLabelMenu();
      return true;
    }
    if (!shop && localSetup && screen !== "scanner" && screen !== "language") {
      if (localMethod !== "menu") {
        discovery.current?.abort();
        setPassword("");
        setError("");
        setLocalMethod(
          localMethod === "signin" && foundServers.length ? "wifi" : "menu",
        );
      } else setLocalSetup(false);
      return true;
    }
    if (locked || screen === "sell") return false;
    if (screen === "serverReceipts" && serverReceipt) {
      setServerReceipt(null);
      setError("");
      setNotice("");
      scrollRef.current?.scrollTo({ y: 0, animated: false });
      return true;
    }
    go(backTarget);
    return true;
  };
  useEffect(() => {
    const subscription = BackHandler.addEventListener(
      "hardwareBackPress",
      navigateBack,
    );
    return () => subscription.remove();
  });
  useEffect(() => {
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  }, [screen, selectedSale?.id]);
  const browseReceipt = (direction: "next" | "previous") => {
    if (busy || locked || !receiptDetails || screen !== "done" || !lastSale)
      return;
    const available = new Set(state?.sales.map((sale) => sale.id));
    const id = adjacentRecord(
      receiptOrder.current.filter((id) => available.has(id)),
      lastSale.id,
      direction,
    );
    const sale = state?.sales.find((s) => s.id === id);
    if (sale) {
      setLastSale(sale);
      setNotice("");
      setError("");
    }
  };
  useEffect(() => {
    if (!worker || !repo || locked || confirmSignOut) return;
    void syncNow();
    const timer = setInterval(() => void syncNow(), 30000);
    const listener = AppState.addEventListener("change", (value) => {
      if (value === "active") void syncNow(true);
    });
    // Show loss of connectivity immediately without moving payment controls.
    // Local tills do not require internet access. Only a device disconnect
    // changes this hint, and a late initial reading must not replace an event.
    let initialPending = true;
    const network = Network.addNetworkStateListener((value) => {
      if (value.isConnected === undefined) return;
      initialPending = false;
      setNetworkDisconnected(!value.isConnected);
      // Keep the reconnect request even if an older upload is still in flight.
      if (value.isConnected) setSaleSyncPending(true);
    });
    void Network.getNetworkStateAsync().then(
      (value) => {
        if (initialPending && value.isConnected !== undefined)
          setNetworkDisconnected(!value.isConnected);
      },
      () => {
        // Server sync still reports failures when network state is unavailable.
      },
    );
    return () => {
      initialPending = false;
      clearInterval(timer);
      listener.remove();
      network.remove();
    };
  }, [worker, repo, locked, confirmSignOut, syncNow]);
  useEffect(() => () => discovery.current?.abort(), []);
  const idleTravel =
    screen === "sell" &&
    !busy &&
    !locked &&
    !confirmSignOut &&
    !amount &&
    !query &&
    !code &&
    !staffNote &&
    !note &&
    !focusedField;
  // The old address is now answering for a different, verified till.
  // Keep the original branch offline until a switch actually completes.
  const verifiedArrival =
    idleTravel && arrival.length > 0 && connectionError === "tillUnknown";
  const travelIdle = useRef(false);
  travelIdle.current = idleTravel;
  const dismissed = useRef("");
  const manualChoice = useRef(false);
  useEffect(() => {
    const subscription = Network.addNetworkStateListener(() => {
      manualChoice.current = false;
    });
    const foreground = AppState.addEventListener("change", (state) => {
      if (state === "active") manualChoice.current = false;
    });
    return () => {
      subscription.remove();
      foreground.remove();
    };
  }, []);
  function startVisit(v: Visit) {
    if (actionLock.current || scanWriting.current) return;
    setTravelIntent(v);
    setArrival([]);
    go("serverSettings");
  }
  useEffect(() => {
    setArrival([]);
    if (!idleTravel || !shop || shop.mode !== "live" || !repo) return;
    let active = true,
      ctrl = new AbortController();
    async function check() {
      ctrl.abort();
      ctrl = new AbortController();
      const signal = ctrl.signal;
      setArrival([]);
      try {
        if (!shop || !repo || AppState.currentState !== "active") return;
        const travel = (await vault.account())?.travel;
        if (
          !travel ||
          travel.mode === "manual" ||
          !travel.visits.some((v) => v.proof) ||
          signal.aborted
        )
          return;
        const ip = await wifiAddress();
        const hits = await nearby(travel.visits, shop, ip, signal);
        if (
          !active ||
          signal.aborted ||
          !travelIdle.current ||
          AppState.currentState !== "active"
        )
          return;
        const key = hits
          .map((h) => h.proof?.handle)
          .sort()
          .join(",");
        if (!hits.length) {
          dismissed.current = "";
          return;
        }
        if (manualChoice.current || dismissed.current === key) return;
        const next = decision(
          travel.mode,
          hits,
          shop,
          !actionLock.current && !scanWriting.current,
        );
        if (next === "stay") return;
        try {
          await repo.checkBranchSwitch();
        } catch {
          return;
        }
        if (
          !active ||
          signal.aborted ||
          !travelIdle.current ||
          actionLock.current ||
          scanWriting.current ||
          AppState.currentState !== "active"
        )
          return;
        if (next === "auto") {
          dismissed.current = key;
          startVisit(hits[0]!);
        } else setArrival(hits);
      } catch {
        /* Connectivity changes must not interrupt the selling screen. */
      }
    }
    const timer = setTimeout(() => void check(), 600);
    const listener = Network.addNetworkStateListener(() => void check());
    const foreground = AppState.addEventListener("change", (v) => {
      if (v === "active") void check();
      else ctrl.abort();
    });
    return () => {
      active = false;
      clearTimeout(timer);
      ctrl.abort();
      listener.remove();
      foreground.remove();
    };
  }, [
    idleTravel,
    repo,
    shop?.baseUrl,
    shop?.branchId,
    shop?.staffId,
    shop?.id,
  ]);

  function acceptServer(value: string) {
    const details = parseServerInput(value);
    setServer(details.address);
    setLocalSetup(true);
    setLocalMethod("signin");
    setError("");
    setPassword("");
    setUsername("");
    setPairCode(details.code || "");
    setPairing(Boolean(details.code) || localMethod === "pair");
    discovery.current?.abort();
  }
  async function searchWifi() {
    if (discovery.current) {
      discovery.current.abort();
      return;
    }
    const controller = new AbortController();
    discovery.current = controller;
    setSearching(true);
    setFoundServers([]);
    setSearchProgress(0);
    setError("");
    let found = false;
    try {
      const ip = await wifiAddress();
      await discoverServers(
        ip,
        controller.signal,
        (hit) => {
          found = true;
          setFoundServers((rows) =>
            rows.some((row) => row.address === hit.address)
              ? rows
              : [...rows, hit],
          );
        },
        (done, total) => setSearchProgress(Math.round((done / total) * 100)),
      );
      if (!controller.signal.aborted && !found) setError("wifiNotFound");
    } catch (e) {
      if (!controller.signal.aborted)
        setError(e instanceof Error ? e.message : "networkError");
    } finally {
      if (discovery.current === controller) {
        discovery.current = null;
        setSearching(false);
      }
    }
  }

  const lock = () => {
    scans?.cancel();
    scannerValue.current = "";
    scannerInput.current?.clear();
    accountRequest.current?.abort();
    discovery.current?.abort();
    unlockAttempt.current++;
    setUnlocking(false);
    vault.lock();
    setLocked(true);
    setPin("");
    setPassword("");
    setRecovering(false);
    setError("");
  };
  async function unlockSession() {
    const attempt = ++unlockAttempt.current;
    setUnlocking(true);
    setError("");
    const timeout = setTimeout(() => {
      if (attempt !== unlockAttempt.current) return;
      unlockAttempt.current++;
      vault.lock();
      setUnlocking(false);
      setError("pinTimeout");
    }, 21000);
    try {
      await vault.unlock(pin);
      if (attempt !== unlockAttempt.current) return;
      setPin("");
      setLocked(false);
      // A warm resume already owns an open database and worker. Do not rebuild
      // those or wait for a network sync to unlock the checkout.
      if (!repo) setBootAttempt((n) => n + 1);
    } catch (e) {
      if (attempt === unlockAttempt.current)
        setError(e instanceof Error ? e.message : "pinWrong");
    } finally {
      clearTimeout(timeout);
      if (attempt === unlockAttempt.current) setUnlocking(false);
    }
  }
  async function signOut() {
    if (syncLock.current) {
      setError("signOutSyncing");
      return;
    }
    syncLock.current = true;
    unlockAttempt.current++;
    if (locked) vault.lock();
    setUnlocking(false);
    setBusy(true);
    try {
      const repository = repo ?? new Repository(await openStorage(), uuid);
      await repository.signOut();
      await vault.clear();
      setWorker(null);
      setRepo(null);
      setState(null);
      setPassword("");
      setUsername("");
      setServer("");
      setPin("");
      setPinEnabled(false);
      setLocked(false);
      setRecovering(false);
      setConfirmSignOut(false);
      setLocalSetup(changingServer);
      setLocalMethod("menu");
      setChangingServer(false);
      setCloudReconnect(false);
      setShowServerLogin(false);
      setConnectionError("");
      setBootAttempt((n) => n + 1);
      go("sell");
    } catch (e) {
      setError(e instanceof Error ? e.message : "unknownError");
      setConfirmSignOut(false);
    } finally {
      syncLock.current = false;
      setBusy(false);
    }
  }
  useEffect(() => {
    if (!pinEnabled) return;
    if (AppState.currentState === "background") lock();
    const listener = AppState.addEventListener("change", (value) => {
      if (value === "background") lock();
    });
    return () => listener.remove();
  }, [pinEnabled]);
  async function run(fn: () => Promise<void>, next?: Screen, cartOnly = false) {
    if (actionLock.current) return;
    actionLock.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await fn();
      if (!cartOnly) await refresh(next ? () => go(next) : undefined);
    } catch (e) {
      setError(e instanceof Error ? e.message : "unknownError");
    } finally {
      actionLock.current = false;
      setBusy(false);
    }
  }
  function enterQuantity(item: Item, lineId: string | null = null, value = "") {
    scans?.cancel();
    scannerInput.current?.blur();
    setQuantityItem(item);
    setQuantityLine(lineId);
    setQuantityValue(value);
    setError("");
    setScreen("quantity");
  }
  const [choice, setChoice] = useState<Item | null>(null);
  const [family, setFamily] = useState<Item[]>([]);
  const [picks, setPicks] = useState<number[][]>([]);
  function selectOptionItem(item: Item) {
    setChoice(item);
    setPicks((item.groups ?? []).map(() => []));
  }
  async function openOptions(item: Item) {
    const members = await repo!.variants(item);
    const found = members.find((m) => m.id === item.id);
    if (!found) throw Error("itemUnavailable");
    setFamily(members);
    selectOptionItem(found);
    scans?.cancel();
    scannerInput.current?.blur();
    Keyboard.dismiss();
    setScreen("options");
  }
  const [unmatchedBarcode, setUnmatchedBarcode] = useState("");
  async function acceptProductScan(value: string, format?: string) {
    let item: Item;
    try {
      item = await repo!.scanItem(value, format);
      setUnmatchedBarcode("");
    } catch (e) {
      if (e instanceof Error && e.message === "noMatch")
        setUnmatchedBarcode(value);
      throw e;
    }
    if (item.groups) {
      await openOptions(item);
      return { name: item.name, prompt: true };
    }
    if (item.quantityScale === 1000 && !item.requiresConfiguration) {
      enterQuantity(item);
      return { name: item.name, prompt: true };
    }
    await repo!.addItem(item);
    return { name: item.name, prompt: false };
  }
  async function addItem(item: Item) {
    if (item.groups || item.variant) {
      await run(() => openOptions(item));
      return;
    }
    if (item.quantityScale === 1000 && !item.requiresConfiguration) {
      enterQuantity(item);
      return;
    }
    if (actionLock.current && !addingItems.current) return;
    itemQueue.current.push(item);
    if (addingItems.current) return;
    addingItems.current = true;
    try {
      while (itemQueue.current.length) {
        const next = itemQueue.current.shift()!;
        // A simple item tap only writes the active basket. Publish its committed
        // value without re-reading all past sales, customers and print jobs.
        await run(
          async () => {
            await repo!.addItem(next, undefined, undefined, (cart, grant) => {
              setState((previous) =>
                previous?.shop &&
                previous.shop.id === grant.id &&
                previous.shop.baseUrl === grant.baseUrl &&
                previous.shop.staffId === grant.staffId &&
                previous.shop.branchId === grant.branchId &&
                previous.cart.id === cart.id
                  ? { ...previous, cart }
                  : previous,
              );
            });
          },
          undefined,
          true,
        );
      }
    } finally {
      addingItems.current = false;
    }
  }
  const [panel, setPanel] = useState<{
    cart: string;
    key: Panel;
    line?: string;
    quick?: boolean;
  } | null>(null);
  const [quickDetails, setQuickDetails] = useState<Details>();
  function startAmount(custom: boolean) {
    setQuickDetails(undefined);
    setCustomOnly(custom);
    setAmount("");
    setNote("");
    setStaffNote("");
    setEditingStaffNote(false);
    go("quick");
  }
  const quickPrice = safeAmount(amount);
  function quickTotal(details?: Details) {
    if (!shop || !quickPrice) return 0;
    const cart: Cart = {
      id: "",
      createdAt: "",
      details,
      lines: [
        {
          id: "",
          name: "",
          quantity: 1,
          price: quickPrice,
          taxBps: shop.quickTaxBps,
          taxInclusive: shop.quickTaxInclusive,
        },
      ],
    };
    reprice(cart, shop);
    return totals(cart.lines).total;
  }
  let quickDue = 0;
  if (screen === "quick") {
    try {
      quickDue = quickTotal(quickDetails);
    } catch {
      quickDue = 0;
    }
  }
  const quickStandalone = !customOnly && !state?.cart.lines.length;
  const preferredQuick = shop?.quickDefaults?.method ?? "cash";
  const quickLabel =
    (!customOnly && shop?.quickDefaults?.name) || t("customAmount");
  const directCash =
    quickStandalone &&
    preferredQuick === "cash" &&
    (shop?.paymentMethods ?? ["cash"]).includes("cash");
  function needsSeller(details?: Details) {
    const policy = shop?.saleActions;
    if (!policy) return false;
    const selected = details?.sellerId ?? policy.defaultId;
    return selected
      ? !policy.people?.some((p) => p.id === selected)
      : !!policy.required;
  }
  function startPayment() {
    if (!state || !shop) return;
    if (needsSeller(state.cart.details)) {
      setPanel({ cart: state.cart.id, key: "person" });
      return;
    }
    try {
      // Reject expired privileges and conflicting discounts before accepting funds.
      reprice(
        { ...state.cart, lines: state.cart.lines.map((line) => ({ ...line })) },
        shop,
        true,
      );
      go("payment");
    } catch (e) {
      setError(e instanceof Error ? e.message : "unknownError");
    }
  }
  function submitQuick(action: "add" | "record" | "payment") {
    if (
      !state ||
      !repo ||
      !shop?.permissions.quickSale ||
      !quickPrice ||
      !quickDue ||
      busy ||
      locked ||
      screen !== "quick"
    )
      return;
    if (quickStandalone && action !== "add" && needsSeller(quickDetails)) {
      setPanel({ cart: state.cart.id, key: "person", quick: true });
      return;
    }
    const name = note.trim() || quickLabel;
    void run(async () => {
      if (action === "record") {
        if (!directCash) return;
        const sale = await repo.checkout(
          state.cart.id,
          { method: "cash", received: quickDue, change: 0 },
          { name, price: quickPrice, staffNote, details: quickDetails },
        );
        await showReceipt(sale);
      } else {
        await repo.addQuick(
          quickPrice,
          name,
          state.cart.id,
          customOnly,
          staffNote,
          quickStandalone ? quickDetails : undefined,
        );
        setAmount("");
        setNote("");
        setStaffNote("");
        setEditingStaffNote(false);
        if (action !== "payment") go("cart");
        else if (
          preferredQuick === "card" &&
          shop.paymentMethods?.includes("card")
        )
          go("card");
        else if (preferredQuick === "upi" && (account || gateway)) go("upi");
        else go("payment");
      }
    });
  }
  async function finish(method: "cash" | "card" | "upi") {
    await run(async () => {
      if (!state || !repo || !shop) return;
      const payment =
        method === "cash"
          ? {
              method: "cash" as const,
              received: cash ? parseMoney(cash) : sum.total,
              change: 0,
            }
          : method === "card"
            ? {
                method: "card" as const,
                status: "staff-confirmed" as const,
                reference,
              }
            : {
                method: "upi" as const,
                account: account!,
                status: "staff-confirmed" as const,
                reference,
              };
      if (method === "card" && !checked) throw new Error("unavailable");
      if (method === "upi" && (!checked || !account))
        throw new Error("upiUnavailable");
      const sale = await repo.checkout(
        state.cart.id,
        method === "upi" && splitActive
          ? {
              method: "split",
              cashAmount: part,
              upiAmount: upiDue,
              account: account!,
              status: "staff-confirmed",
              reference: reference.trim(),
            }
          : payment,
      );
      await showReceipt(sale);
    });
  }
  async function showReceipt(sale: Sale) {
    if (!state || !repo || !shop) return;
    setSettlingReceipt(sale.id);
    setLastSale(sale);
    setBrowseAll(false);
    setFavouritesOnly(false);
    setCategory("");
    setItemPage(0);
    setReceiptDetails(false);
    setScreen("done");
    setQuery("");
    setAmount("");
    setNote("");
    setStaffNote("");
    setEditingStaffNote(false);
    if (
      state.settings.autoPrint &&
      state.settings.printer === "till" &&
      !sale.tillPrint &&
      !sale.training &&
      shop.permissions.receiptPrint
    )
      setNotice("selectCounter");
    if (state.settings.autoPrint && state.settings.printer === "system") {
      try {
        await printSale(sale, shop, state.settings, t);
      } catch (error) {
        setNotice(
          error instanceof Error &&
            ["receiptDesignMissing", "receiptDesignAssets"].includes(
              error.message,
            )
            ? error.message
            : "printUnknown",
        );
      }
    }
    if (state.settings.autoPrint && state.settings.printer === "bluetooth") {
      try {
        await printDirect(repo, sale, shop.name, state.settings.locale, t);
      } catch (error) {
        setNotice(
          error instanceof Error &&
            ["receiptDesignMissing", "receiptDesignAssets"].includes(
              error.message,
            )
            ? error.message
            : "printUnknown",
        );
      } finally {
        setDirectJobs(await repo.directPrintJobs());
      }
    }
    if (syncLock.current) setSaleSyncPending(true);
    else void syncNow(true);
  }
  const icon = (glyph: IconName, size = 20) => (
    <TillIcon name={glyph} size={size} color={palette.ink} />
  );
  const tillAction = (id?: string) =>
    id === "quick-sale" ||
    id === "custom-amount" ||
    id === "sell-scan" ||
    id === "sell-payment";
  const button = (
    label: string,
    onPress: () => void,
    primary = false,
    disabled = false,
    testID?: string,
  ) => (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={(busy && !locked) || disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        tillAction(testID) && {
          flexDirection: "row",
          gap: 6,
          minHeight: dimensions.width <= 340 ? 46 : 53,
          marginVertical: 0,
          paddingVertical: 6,
          paddingHorizontal: dimensions.width <= 340 ? 4 : 8,
          backgroundColor: palette.soft,
          borderWidth: 0,
          borderRadius: 14,
        },
        testID === "quick-payment" &&
          directCash && {
            borderWidth: 0,
            minHeight: 44,
            paddingHorizontal: 0,
            backgroundColor: palette.paper,
          },
        primary && styles.primary,
        ((busy && !locked) || disabled) && styles.disabled,
        pressed && styles.pressed,
      ]}
    >
      {testID === "sell-scan" && (
        <TillIcon name="maximize" size={17} color={palette.onAccent} />
      )}
      {testID === "quick-sale" && (
        <Text style={{ fontSize: 19, color: palette.accent }}>
          {currencyMark}
        </Text>
      )}
      {testID === "custom-amount" && (
        <TillIcon name="plus" size={18} color={palette.accent} />
      )}
      <Text
        style={[
          styles.buttonText,
          tillAction(testID) && {
            color: palette.accent,
            fontSize: 14,
            flexShrink: 1,
          },
          primary && styles.onAccent,
        ]}
      >
        {testID === "sell-scan" ? t("scanBarcode") : label}
      </Text>
    </Pressable>
  );
  const iconButton = (
    glyph: IconName,
    label: string,
    onPress: () => void,
    disabled = false,
  ) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      disabled={busy || disabled}
      style={({ pressed }) => [
        styles.iconButton,
        disabled && styles.disabled,
        pressed && styles.pressed,
      ]}
    >
      {icon(glyph)}
    </Pressable>
  );
  const field = (
    label: string,
    value: string,
    onChangeText: (value: string) => void,
    options: {
      numeric?: boolean;
      secret?: boolean;
      phone?: boolean;
      testID?: string;
      placeholder?: string;
    } = {},
  ) => (
    <View key={options.testID} style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput
        testID={options.testID}
        accessibilityLabel={label}
        value={value}
        onChangeText={onChangeText}
        secureTextEntry={options.secret}
        keyboardType={
          options.numeric
            ? "decimal-pad"
            : options.phone
              ? "phone-pad"
              : "default"
        }
        autoCapitalize="none"
        autoCorrect={false}
        placeholder={options.placeholder}
        placeholderTextColor={palette.muted}
        onFocus={() => setFocusedField(label)}
        onBlur={() => setFocusedField("")}
        style={[styles.input, focusedField === label && styles.inputFocused]}
      />
    </View>
  );
  const referenceTooLong = reference.length > paymentReferenceLimit;
  const referenceField = (required: boolean) => (
    <>
      {field(
        required ? t("reference") : t("reference") + " · " + t("optional"),
        reference,
        (value) => {
          setReference(value);
          setChecked(false);
        },
      )}
      {referenceTooLong && (
        <Text
          accessibilityRole="alert"
          style={[styles.fieldLabel, { color: palette.danger }]}
        >
          {reference.length + " / " + paymentReferenceLimit}
        </Text>
      )}
    </>
  );
  const heading = (text: string) => (
    <Text accessibilityRole="header" style={styles.heading}>
      {text}
    </Text>
  );
  const help = (text: string) => <Text style={styles.help}>{text}</Text>;
  const message = (text: string) => (
    <View style={styles.message}>
      <Text style={styles.body}>{text}</Text>
    </View>
  );
  const row = (label: string, value: string) => (
    <View style={styles.row}>
      <Text style={styles.body}>{label}</Text>
      <Text style={styles.value}>{value}</Text>
    </View>
  );
  const back = (target: Screen | (() => void) = "sell") => (
    <View style={styles.back}>
      {iconButton(
        "arrow-left",
        t("back"),
        typeof target === "function" ? target : () => go(target),
      )}
    </View>
  );
  const actionRow = (
    glyph: IconName,
    label: string,
    detail: string,
    onPress: () => void,
    disabled = false,
    testID?: string,
  ) => (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={detail}
      disabled={busy || disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.menu,
        disabled && styles.disabled,
        pressed && styles.pressed,
      ]}
    >
      <View style={styles.menuIcon}>{icon(glyph)}</View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={styles.menuTitle}>{label}</Text>
        {!!detail && <Text style={styles.small}>{detail}</Text>}
      </View>
      {icon("chevron-right", 17)}
    </Pressable>
  );
  const menu = (
    glyph: IconName,
    label: string,
    target: Screen,
    detail?: string,
  ) => (
    <Pressable
      key={target}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={detail}
      onPress={() => go(target)}
      style={screen === "more" ? styles.groupRow : styles.menu}
    >
      {screen === "more" ? (
        icon(glyph, 19)
      ) : (
        <View style={styles.menuIcon}>{icon(glyph)}</View>
      )}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={styles.body}>{label}</Text>
        {detail && target !== "held" && (
          <Text style={styles.small}>{detail}</Text>
        )}
      </View>
      {target === "held" && <Text style={styles.menuTitle}>{detail}</Text>}
      {icon("chevron-right", 17)}
    </Pressable>
  );
  const keypad = (
    onChange: React.Dispatch<React.SetStateAction<string>>,
    moneyPad: boolean,
  ) => (
    <View style={[styles.keypad, moneyPad && { gap: 4 }]}>
      {[
        "1",
        "2",
        "3",
        "4",
        "5",
        "6",
        "7",
        "8",
        "9",
        moneyPad ? "." : "clear",
        "0",
        "delete",
      ].map((key) => (
        <Pressable
          key={key}
          tabIndex={moneyPad && Platform.OS === "web" ? -1 : undefined}
          accessibilityRole="button"
          accessibilityLabel={
            key === "delete" ? t("remove") : key === "clear" ? t("clear") : key
          }
          style={({ pressed }) => [
            styles.key,
            moneyPad && {
              minHeight: dimensions.height < 760 ? 44 : 58,
              backgroundColor: dark ? palette.soft : "#F2F5FA",
              borderWidth: 0,
              borderRadius: 12,
            },
            screen === "code" &&
              !locked &&
              dimensions.height < 780 && { minHeight: 48 },
            pressed && styles.pressed,
          ]}
          onPress={() => {
            // More than one key can arrive before React paints the next frame.
            onChange((value) => {
              if (key === "delete") return value.slice(0, -1);
              if (key === "clear") return "";
              if (value.length >= (moneyPad ? 12 : 6)) return value;
              if (key === ".")
                return value.includes(".") ? value : (value || "0") + ".";
              if (moneyPad && (value.split(".")[1]?.length ?? 0) >= 2)
                return value;
              return value + key;
            });
          }}
        >
          {key === "delete" ? (
            icon("delete", 24)
          ) : (
            <Text
              style={key === "clear" ? styles.clearKeyText : styles.keyText}
            >
              {key === "clear" ? t("clear") : key}
            </Text>
          )}
        </Pressable>
      ))}
    </View>
  );
  // The basket shows each item after its own discount. Whole-sale
  // allocations are used for tax, returns and the payment total.
  const itemTotal = (line: Cart["lines"][number]) =>
    lineAmounts(
      line.savings ? { ...line, savings: { ...line.savings, sale: 0 } } : line,
    ).total;
  const currentLine = state?.cart.lines.find((l) => l.id === panel?.line);
  const summaryOf = (cart: Cart) => {
    const item = cart.lines.reduce((s, l) => s + (l.savings?.item ?? 0), 0),
      sale = cart.lines.reduce((s, l) => s + (l.savings?.sale ?? 0), 0);
    return { item, sale, saved: item + sale };
  };
  const savingsColor = dark ? "#88E5C1" : "#087353";
  const saleTools = () => {
    if (
      !state?.cart.lines.length ||
      !shop?.permissions.sell ||
      state.cart.tenderPlan ||
      locked
    )
      return null;
    const d = state.cart.details,
      policy = shop.saleActions;
    const { saved, sale } = summaryOf(state.cart);
    const seller = policy?.people?.find(
      (person) => person.id === (d?.sellerId ?? policy.defaultId),
    );
    const actions: {
      key: "discount" | "note" | "more";
      glyph: IconName;
      active?: boolean;
    }[] = [];
    if (policy?.discount)
      actions.push({ key: "discount", glyph: "tag", active: !!d?.discount });
    if (policy)
      actions.push({
        key: "note",
        glyph: "file-text",
        active: !!(d?.receiptNote || d?.staffNote),
      });
    actions.push({ key: "more", glyph: "more-horizontal" });
    const open = (key: Panel) => {
      Keyboard.dismiss();
      setPanel({ key, cart: state.cart.id });
    };
    return (
      <View style={{ gap: 6, marginBottom: 4 }}>
        {(!!saved || seller) && (
          <View
            style={{
              flexDirection: "row",
              gap: 8,
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            {!!saved && (
              <Pressable
                accessibilityRole="button"
                testID="saved-total"
                disabled={busy}
                onPress={() => open("more")}
                style={styles.saleStatus}
              >
                <TillIcon name="check-circle" size={16} color={savingsColor} />
                <Text
                  style={{
                    color: savingsColor,
                    fontWeight: "700",
                    flexShrink: 1,
                  }}
                >
                  {t("savedTotal")} {money(saved)}
                </Text>
              </Pressable>
            )}
            {seller && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={seller.name}
                accessibilityHint={t("salesperson")}
                disabled={busy}
                onPress={() => open("person")}
                style={styles.saleStatus}
              >
                <TillIcon name="user" size={16} color={palette.muted} />
                <Text
                  numberOfLines={1}
                  style={{ color: palette.ink, flexShrink: 1 }}
                >
                  {seller.name}
                </Text>
                <TillIcon
                  name="chevron-right"
                  size={15}
                  color={palette.muted}
                />
              </Pressable>
            )}
          </View>
        )}
        <View style={{ flexDirection: "row", gap: 7 }}>
          {actions.map(({ key, glyph, active }) => (
            <Pressable
              key={key}
              testID={"sale-" + key}
              accessibilityRole="button"
              accessibilityLabel={
                key === "discount" && sale > 0
                  ? t("saleDiscount") + " · " + money(sale)
                  : t(key)
              }
              accessibilityState={{ selected: !!active }}
              disabled={busy}
              onPress={() => open(key)}
              style={({ pressed }) => [
                styles.saleTool,
                active && {
                  backgroundColor: palette.soft,
                  borderColor: palette.accent,
                },
                pressed && styles.pressed,
              ]}
            >
              <TillIcon name={glyph} size={17} color={palette.accent} />
              <Text
                style={{
                  color: active ? palette.accent : palette.ink,
                  fontWeight: "600",
                  textAlign: "center",
                  flexShrink: 1,
                }}
              >
                {t(key)}
                {key === "note" && active ? " ✓" : ""}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>
    );
  };
  const actionSheet = () => {
    if (
      !panel ||
      !state ||
      !repo ||
      !shop ||
      !shop.permissions.sell ||
      state.cart.id !== panel.cart ||
      locked ||
      state.cart.tenderPlan ||
      (panel.line && !currentLine)
    )
      return null;
    const l = currentLine;
    const breakdown: [string, string][] = [];
    if (!panel.quick && !l) {
      const { items, item, sale, addedTax } = saleBreakdown(state.cart.lines);
      breakdown.push(
        [t("items"), money(items)],
        [t("itemSavings"), money(item)],
        [t("saleDiscount"), money(sale)],
      );
      if (addedTax) breakdown.push([t("tax"), money(addedTax)]);
      breakdown.push([t("amountDue"), money(sum.total)]);
    }
    const policy = shop.saleActions;
    const initial = panel.quick
      ? { ...quickDetails, staffNote }
      : l
        ? l.details
        : state.cart.details;
    const eligible =
      l &&
      (shop.permissions.priceOverride || shop.permissions.managerPrice) &&
      shop.discountLimit != null &&
      shop.discountLimit >= 0 &&
      l.itemId &&
      l.price > 0 &&
      l.snapshotVersion === shop.snapshotVersion &&
      !l.picks &&
      !l.cataloguePriced &&
      !l.quantityScale;
    return (
      <SaleSheet
        initial={panel.key}
        details={initial}
        breakdown={breakdown.length ? breakdown : undefined}
        item={l?.name}
        policy={policy}
        palette={palette}
        t={t}
        currency={currency}
        onClose={() => setPanel(null)}
        onApply={async (d) => {
          if (!policy) throw Error("serverUpgrade");
          if (panel.quick) {
            const { staffNote: privateText, ...rest } = d;
            const details = Object.values(rest).some(Boolean)
              ? rest
              : undefined;
            if (details?.discount && !quickPrice) throw Error("invalidAmount");
            if (quickPrice) quickTotal(details);
            setStaffNote(privateText ?? "");
            setQuickDetails(details);
            return;
          }
          await repo.editDetails(panel.cart, panel.line, d);
          await refresh();
        }}
        actions={
          l
            ? {
                quantity: () => {
                  setQuantityItem(null);
                  setQuantityLine(l.id);
                  setQuantityValue(String(l.quantity));
                  setScreen("quantity");
                },
                price: eligible
                  ? () => {
                      go("cart");
                      setPriceEdit({
                        lineId: l.id,
                        value: (l.price / 100).toFixed(2),
                        reason: l.adjustment?.reason ?? "",
                      });
                    }
                  : undefined,
                remove: shop.permissions.voidLine
                  ? () => void run(() => repo.quantity(l.id, -l.quantity))
                  : undefined,
              }
            : panel.quick
              ? {}
              : {
                  addCustomer: shop.permissions.customerWrite
                    ? () => {
                        setName("");
                        setPhone("");
                        go("customer");
                      }
                    : undefined,
                  hold: () =>
                    void run(
                      () =>
                        repo.hold(
                          holdDraft?.id === state.cart.id
                            ? holdDraft.label
                            : undefined,
                        ),
                      "held",
                    ),
                  held: state.held.length ? () => go("held") : undefined,
                }
        }
      />
    );
  };
  const cartSummary = () => {
    const { items, item, sale, addedTax } = saleBreakdown(state!.cart.lines);
    const saved = item + sale;
    const summaryRow = (label: string, value: number, id?: string) => {
      const color = id ? savingsColor : palette.muted;
      return (
        <View testID={id} style={styles.summaryRow}>
          <Text style={{ color, flex: 1 }}>{label}</Text>
          <Text style={{ color, fontWeight: "600", maxWidth: "60%" }}>
            {id ? "−" : ""}
            {money(value)}
          </Text>
        </View>
      );
    };
    return (
      <View testID="cart-summary" style={styles.cartSummary}>
        {saved > 0 && summaryRow(t("items"), items)}
        {item > 0 && summaryRow(t("itemSavings"), item, "cart-item-discount")}
        {sale > 0 && summaryRow(t("saleDiscount"), sale, "cart-sale-discount")}
        {sum.tax > 0 && (
          <>
            {(!saved || sum.tax !== addedTax) &&
              summaryRow(t("subtotal"), sum.total - sum.tax)}
            {summaryRow(t("tax"), sum.tax)}
          </>
        )}
        <View
          style={[
            styles.summaryRow,
            (saved > 0 || sum.tax > 0) && {
              borderTopWidth: 1,
              borderTopColor: palette.line,
              paddingTop: 10,
            },
          ]}
        >
          <Text style={[styles.value, { flex: 1 }]}>{t("total")}</Text>
          <Text
            style={{
              fontSize: 21,
              fontWeight: "700",
              color: palette.ink,
              maxWidth: "65%",
            }}
          >
            {money(sum.total)}
          </Text>
        </View>
      </View>
    );
  };
  const cartView = (inline = false) => (
    <>
      {state!.cart.lines.map((line) => (
        <View
          key={line.id}
          style={[
            styles.cartLine,
            !inline && {
              alignItems: "center",
              flexDirection: "row",
              flexWrap: "wrap",
              gap: 8,
              paddingVertical: 10,
            },
          ]}
        >
          <View
            style={
              inline
                ? { flex: 1 }
                : { flexGrow: 1, flexBasis: 132, minWidth: 0 }
            }
          >
            <View style={styles.searchRow}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("itemActions") + " · " + line.name}
                style={{ flex: 1, minHeight: 48, justifyContent: "center" }}
                onPress={() =>
                  setPanel({ key: "more", line: line.id, cart: state!.cart.id })
                }
              >
                <Text style={[styles.body, { fontWeight: "600" }]}>
                  <Text>{line.name}</Text> ›
                </Text>
                {!!line.savings?.item && (
                  <Text
                    accessibilityLabel={
                      t("itemDiscount") + " " + money(line.savings.item)
                    }
                    style={[
                      styles.small,
                      { color: savingsColor, fontWeight: "600" },
                    ]}
                  >
                    −{money(line.savings.item)}
                  </Text>
                )}
                {!!(line.details?.receiptNote || line.details?.staffNote) && (
                  <Text style={styles.small}>{t("note")} ✓</Text>
                )}
              </Pressable>
              {!inline && dimensions.width < 360 && (
                <Text style={styles.value}>{money(itemTotal(line))}</Text>
              )}
            </View>
            {!inline && !!line.staffNote && (
              <Text style={styles.small}>{t("staffNote")} ✓</Text>
            )}

            {line.quantity !== 1 ||
            line.adjustment ||
            line.savings?.item ||
            line.price !== itemTotal(line) ? (
              <Text style={styles.small}>
                {line.adjustment ? money(line.adjustment.original) + " → " : ""}
                {money(line.price)}
              </Text>
            ) : null}
            {inline && (
              <Text style={styles.value}>{money(itemTotal(line))}</Text>
            )}
            {!inline &&
              !line.savings &&
              (shop?.permissions.priceOverride ||
                shop?.permissions.managerPrice) &&
              shop.discountLimit != null &&
              shop.discountLimit >= 0 &&
              line.itemId &&
              line.price > 0 &&
              line.snapshotVersion === shop.snapshotVersion &&
              !line.picks &&
              !line.cataloguePriced &&
              !line.quantityScale &&
              iconButton("edit-2", t("price") + " · " + line.name, () =>
                setPriceEdit({
                  lineId: line.id,
                  value: (line.price / 100).toFixed(2),
                  reason: line.adjustment?.reason ?? "",
                }),
              )}
          </View>
          <View
            style={[
              styles.quantity,
              !inline && {
                maxWidth: "100%",
                backgroundColor: palette.soft,
                borderRadius: 14,
                gap: 0,
                flexWrap: "wrap",
              },
            ]}
          >
            {iconButton(
              "minus",
              t("remove") + " " + line.name,
              () => void run(() => repo!.quantity(line.id, -1)),
              state!.shop?.permissions.voidLine !== true,
            )}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("quantity") + " " + line.name}
              onPress={() => {
                setQuantityItem(null);
                setQuantityLine(line.id);
                setQuantityValue(String(line.quantity));
                setScreen("quantity");
              }}
              style={{
                minWidth: 44,
                minHeight: 44,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text style={styles.value}>
                {line.quantity}
                {line.unit ? " " + line.unit : ""}
              </Text>
            </Pressable>
            {iconButton(
              "plus",
              t("addOne") + " " + line.name,
              () => void run(() => repo!.quantity(line.id, 1)),
            )}
          </View>
          {!inline && dimensions.width >= 360 && (
            <Text
              style={[
                styles.value,
                { minWidth: 54, maxWidth: "100%", textAlign: "right" },
              ]}
            >
              {money(itemTotal(line))}
            </Text>
          )}
        </View>
      ))}
      {!inline && cartSummary()}
    </>
  );

  function content() {
    if (confirmSignOut)
      return (
        <>
          {heading(
            t(
              cloudReconnect
                ? "reconnectCloud"
                : changingServer
                  ? "changeServer"
                  : "switchUser",
            ),
          )}
          {cloudReconnect && help(t("reconnectCloudHelp"))}
          {help(t("signOutHelp"))}
          {error && help(t(error))}
          {syncing && help(t("signOutSyncing"))}
          {button(t("signOut"), () => void signOut(), true, busy || syncing)}
          {button(
            t("cancel"),
            () => {
              setConfirmSignOut(false);
              setChangingServer(false);
              setCloudReconnect(false);
            },
            false,
            busy,
          )}
        </>
      );
    if (locked)
      return (
        <>
          <View style={styles.center}>
            {heading(t(recovering ? "passwordRecovery" : "unlock"))}
          </View>
          <View
            style={{
              alignSelf: "center",
              backgroundColor: palette.soft,
              borderRadius: 16,
              padding: 14,
              marginBottom: 12,
            }}
          >
            {icon("lock", 24)}
          </View>
          {help(username || t("pinHelp"))}
          {error && (
            <Text accessibilityRole="alert" style={styles.body}>
              {t(error)}
            </Text>
          )}
          {recovering ? (
            <>
              {field(t("username"), username, setUsername)}
              {field(t("password"), password, setPassword, { secret: true })}
              {button(
                t("signIn"),
                () =>
                  void run(async () => {
                    const attempt = ++unlockAttempt.current;
                    const storage = await openStorage();
                    const saved = await new Repository(storage, uuid).load();
                    if (
                      !saved.shop ||
                      saved.shop.mode === "training" ||
                      !saved.shop.baseUrl
                    )
                      throw new Error("pinTrainingRecovery");
                    const data = await new PosnicApi(
                      saved.shop.baseUrl,
                    ).connect(username, password, undefined, false);
                    if (attempt !== unlockAttempt.current) return;
                    if (
                      data.shop.id !== saved.shop.id ||
                      data.shop.branchId !== saved.shop.branchId ||
                      data.shop.staffId !== saved.shop.staffId
                    )
                      throw new Error("permissionDenied");
                    await vault.recover({
                      token: data.token,
                      username,
                      password,
                      server: saved.shop.baseUrl,
                    });
                    setPinEnabled(false);
                    setLocked(false);
                    setRecovering(false);
                    setBootAttempt((n) => n + 1);
                    go("pin");
                  }),
                true,
                busy || !username || !password,
              )}
              {button(t("back"), () => {
                unlockAttempt.current++;
                setRecovering(false);
                setError("");
              })}
            </>
          ) : (
            <>
              {field(
                t("pin"),
                pin,
                (value) =>
                  setPin(normalizeDigits(value).replace(/\D/g, "").slice(0, 6)),
                { numeric: true, secret: true },
              )}
              {keypad(setPin, false)}
              {button(
                t("unlock"),
                () => void unlockSession(),
                true,
                pin.length < 4 || unlocking,
              )}
              {unlocking && (
                <>
                  {help(t("unlocking"))}
                  {button(t("cancel"), lock)}
                </>
              )}
              {button(t("passwordRecovery"), () => {
                unlockAttempt.current++;
                vault.lock();
                setUnlocking(false);
                setRecovering(true);
                setError("");
              })}
            </>
          )}
          {button(t("switchUser"), () => setConfirmSignOut(true))}
        </>
      );

    if (!state || !repo)
      return (
        <View style={styles.loading}>
          {bootFailure ? (
            <>
              <Text accessibilityRole="alert" style={styles.body}>
                {t(error || "storageUnavailable")}
              </Text>
              {help(bootFailure)}
              {button(
                t("retry"),
                () => setBootAttempt((attempt) => attempt + 1),
                true,
              )}
            </>
          ) : (
            <>
              <ActivityIndicator color={palette.accent} />
              {help(t("loading"))}
            </>
          )}
        </View>
      );
    if (!shop && screen !== "scanner" && screen !== "language")
      return (
        <>
          {!localSetup && (
            <View style={styles.intro}>
              {
                <View
                  style={styles.welcomeArt}
                  accessibilityElementsHidden
                  importantForAccessibility="no-hide-descendants"
                >
                  <View style={styles.welcomeReceipt}>
                    <TillIcon
                      name="shopping-bag"
                      size={32}
                      color={palette.accent}
                    />
                    <View style={styles.receiptRule} />
                    <View style={[styles.receiptRule, { width: 58 }]} />
                    <View style={styles.welcomeCheck}>
                      <TillIcon
                        name="check"
                        size={22}
                        color={palette.onAccent}
                      />
                    </View>
                  </View>
                </View>
              }
              {heading(t("welcome"))}
              {help(t("connectHelp"))}
            </View>
          )}
          {!localSetup ? (
            <View style={styles.setupCard}>
              <View
                style={{ flexDirection: "row", alignItems: "center", gap: 8 }}
              >
                {icon("cloud", 18)}
                <Text style={styles.fieldLabel}>{t("cloudAccount")}</Text>
              </View>
              {help(t("accountConnectHelp"))}
              {(["login", "signup"] as const).map((intent) => (
                <React.Fragment key={intent}>
                  {button(
                    t(intent === "login" ? "signIn" : "createAccount"),
                    () =>
                      void run(async () => {
                        const controller = new AbortController();
                        accountRequest.current = controller;
                        try {
                          const grant = await authorizeAccount(
                            intent,
                            async (url, code) => {
                              setAuthorizationCode(code);
                              await openAccountBrowser(url, controller.signal);
                            },
                            controller.signal,
                          );
                          await foreground(controller.signal);
                          const data = await new PosnicApi(
                            grant.baseUrl,
                          ).connect("", "", grant.code, true, grant.verifier);
                          await repo.pair(data.shop, data.items);
                          const initial = {
                            token: data.token,
                            username: data.shop.staffName,
                            password: "",
                            server: grant.baseUrl,
                            cloudAuthorization: cloudAuthorization(grant),
                          };
                          await vault.remember({
                            travel: rememberVisit(
                              undefined,
                              data.shop,
                              visitFor(data.shop, initial),
                            ),
                            token: data.token,
                            username: data.shop.staffName,
                            password: "",
                            server: grant.baseUrl,
                            cloudAuthorization: cloudAuthorization(grant),
                          });
                          setPin("");
                          setPinConfirm("");
                          go("sell");
                        } finally {
                          setAuthorizationCode("");
                          accountRequest.current = null;
                        }
                      }),
                    intent === "login",
                  )}
                </React.Fragment>
              ))}
              {!localSetup && (
                <>
                  {button(
                    t("trainingStart"),
                    () =>
                      void run(async () => {
                        await repo.startTraining();
                        go("sell");
                      }),
                    false,
                    false,
                    "start-training",
                  )}
                  {help(t("trainingHelp"))}
                </>
              )}
              {!!authorizationCode && (
                <>
                  {help(t("authorizeInBrowser") + " " + authorizationCode)}
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => accountRequest.current?.abort()}
                    style={styles.button}
                  >
                    <Text style={styles.buttonText}>{t("cancel")}</Text>
                  </Pressable>
                </>
              )}
              <View
                style={{
                  borderTopWidth: 1,
                  borderTopColor: palette.line,
                  paddingTop: 18,
                  marginTop: 12,
                }}
              >
                <View
                  style={{ flexDirection: "row", alignItems: "center", gap: 8 }}
                >
                  {icon("server", 18)}
                  <Text style={styles.fieldLabel}>{t("selfHosted")}</Text>
                </View>
                {help(t("selfHostedHelp"))}
                {button(t("connectLocalShop"), () => {
                  setError("");
                  setLocalMethod("menu");
                  setLocalSetup(true);
                })}
              </View>
            </View>
          ) : (
            <View style={styles.setupCard}>
              {localMethod === "menu" &&
                button(t("backToAccount"), () => {
                  discovery.current?.abort();
                  setError("");
                  setLocalSetup(false);
                })}
              {localMethod === "menu" ? (
                <>
                  {help(t("wifiHelp"))}
                  {actionRow("wifi", t("searchWifi"), t("wifiRequired"), () => {
                    setPairing(false);
                    setPairCode("");
                    setLocalMethod("wifi");
                    void searchWifi();
                  })}
                  {actionRow("maximize", t("shopQr"), t("pairHelp"), () =>
                    go("scanner"),
                  )}
                  {actionRow("key", t("pairCode"), t("pairHelp"), () => {
                    setPairing(true);
                    setLocalMethod("pair");
                  })}
                  {actionRow(
                    "globe",
                    t("server"),
                    t("addressHelp"),
                    () => {
                      setPairing(false);
                      setLocalMethod("address");
                    },
                    false,
                    "manual-server",
                  )}
                </>
              ) : (
                <>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t(
                      localMethod === "signin" ? "changeServer" : "back",
                    )}
                    disabled={busy}
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 8,
                      minHeight: 44,
                    }}
                    onPress={() => {
                      discovery.current?.abort();
                      setPassword("");
                      setPairCode("");
                      setError("");
                      setLocalMethod(
                        localMethod === "signin" && foundServers.length
                          ? "wifi"
                          : "menu",
                      );
                    }}
                  >
                    {icon("arrow-left", 18)}
                    <Text style={styles.buttonText}>
                      {t(localMethod === "signin" ? "changeServer" : "back")}
                    </Text>
                  </Pressable>
                  {localMethod === "signin" ? (
                    <>
                      {heading(t("signInToServer"))}
                      <View
                        style={[styles.menu, { backgroundColor: palette.soft }]}
                        testID="selected-server"
                      >
                        <View style={styles.menuIcon}>{icon("server")}</View>
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <Text style={styles.menuTitle}>Posnic POS</Text>
                          <Text style={styles.small}>{server}</Text>
                        </View>
                        {icon("check-circle")}
                      </View>
                    </>
                  ) : localMethod === "wifi" ? (
                    <>
                      {heading(t("chooseServer"))}
                      {help(t("chooseServerHelp"))}
                      {searching && (
                        <ActivityIndicator color={palette.accent} />
                      )}
                      <Text
                        accessibilityLiveRegion="polite"
                        style={styles.small}
                      >
                        {searching
                          ? t("searchingWifi") + " " + searchProgress + "%"
                          : t("searchWifi")}
                      </Text>
                      {foundServers.map((hit) => (
                        <View key={hit.address}>
                          {actionRow(
                            "server",
                            hit.name || t("nearbyShop"),
                            new URL(hit.address).host +
                              " · " +
                              (hit.compatible
                                ? hit.version
                                : t("serverUpgrade")),
                            () => acceptServer(hit.address),
                            !hit.compatible,
                            "found-server",
                          )}
                        </View>
                      ))}
                      {button(
                        t(searching ? "stopSearch" : "searchWifi"),
                        () => void searchWifi(),
                      )}
                      {actionRow(
                        "globe",
                        t("server"),
                        t("addressHelp"),
                        () => {
                          discovery.current?.abort();
                          setLocalMethod("address");
                          setError("");
                        },
                        false,
                        "manual-server",
                      )}
                    </>
                  ) : (
                    <>
                      {heading(t("chooseServer"))}
                      {help(t("addressHelp"))}
                      <Text style={styles.fieldLabel}>{t("server")}</Text>
                      <TextInput
                        accessibilityLabel={t("server")}
                        testID="server-input"
                        value={server}
                        onChangeText={setServer}
                        autoCapitalize="none"
                        autoCorrect={false}
                        placeholder={t("serverPlaceholder")}
                        placeholderTextColor={palette.muted}
                        style={styles.input}
                      />
                      {button(
                        t("next"),
                        () =>
                          void run(async () => {
                            const details = parseServerInput(server);
                            const runtime = await new PosnicApi(
                              details.address,
                            ).probe();
                            if (runtime.features?.mobilePosV1 !== true)
                              throw new Error("serverUpgrade");
                            acceptServer(server);
                          }),
                        true,
                        !server.trim(),
                        "choose-server-next",
                      )}
                      {actionRow("maximize", t("shopQr"), t("pairHelp"), () =>
                        go("scanner"),
                      )}
                    </>
                  )}
                  {localMethod === "signin" && (
                    <>
                      {button(t(pairing ? "signIn" : "pairCode"), () => {
                        setPairing(!pairing);
                        setPassword("");
                        setPairCode("");
                        setError("");
                      })}
                      {pairing ? (
                        <>
                          {field(t("pairCode"), pairCode, setPairCode)}
                          {help(t("pairHelp"))}
                        </>
                      ) : (
                        <>
                          {field(t("username"), username, setUsername)}
                          {field(t("password"), password, setPassword, {
                            secret: true,
                          })}
                          {help(t("rememberHelp"))}
                        </>
                      )}
                      {button(
                        t(pairing ? "pair" : "signIn"),
                        () =>
                          void run(async () => {
                            const details = parseServerInput(server);
                            const data = await new PosnicApi(
                              details.address,
                            ).connect(
                              username,
                              password,
                              details.code ||
                                (pairing ? pairCode.trim() : undefined),
                            );
                            const proof = await new PosnicApi(
                              details.address,
                            ).registerTill(data.shop, data.token);
                            const first = {
                              server: details.address,
                              username: pairing
                                ? data.shop.staffName
                                : username,
                              password: "",
                              token: data.token,
                            };
                            await repo.pair(data.shop, data.items);
                            await vault.remember({
                              proof,
                              travel: rememberVisit(
                                undefined,
                                data.shop,
                                visitFor(data.shop, first, proof),
                              ),
                              token: data.token,
                              username: pairing
                                ? data.shop.staffName
                                : username,
                              password: pairing ? "" : password,
                              server: details.address,
                            });
                            setPairCode("");
                            setPin("");
                            setPinConfirm("");
                            go("sell");
                          }),
                        true,
                        !server ||
                          (pairing ? !pairCode.trim() : !username || !password),
                      )}
                    </>
                  )}
                </>
              )}
            </View>
          )}
        </>
      );
    if (screen === "language")
      return (
        <>
          {back(shop ? "more" : "sell")}
          {heading(t("language"))}
          {help(t("fontReview"))}
          {languages.map((language) => (
            <Pressable
              accessibilityRole="radio"
              aria-checked={locale === language.code}
              accessibilityState={{ checked: locale === language.code }}
              key={language.code}
              style={styles.menu}
              onPress={() =>
                void run(() =>
                  repo.settings({ ...state.settings, locale: language.code }),
                )
              }
            >
              <View style={{ flex: 1 }}>
                <Text style={styles.body}>
                  {language.name}
                  {language.beta ? " · " + t("beta") : ""}
                </Text>
                {language.code !== "en" && (
                  <Text style={styles.small}>
                    {t("languageCoverage")}:{" "}
                    {translationCoverage(language.code).translated}/
                    {translationCoverage(language.code).total}
                  </Text>
                )}
              </View>
              {locale === language.code ? icon("check") : null}
            </Pressable>
          ))}
        </>
      );
    if (screen === "scanner")
      return (
        <>
          {back(shop ? "sell" : "sell")}
          {heading(t(shop ? "scan" : "shopQr"))}
          {!cameraPermission?.granted ? (
            <>
              {help(t(cameraRecovery ? "cameraSettings" : "cameraPermission"))}
              {button(
                t(cameraRecovery ?? "allowCamera"),
                () =>
                  void requestCameraPermission(cameraRecovery === "settings"),
                true,
              )}
            </>
          ) : (
            <CameraView
              style={styles.camera}
              facing="back"
              barcodeScannerSettings={{ barcodeTypes: itemBarcodeTypes }}
              onBarcodeScanned={({ data, type }) => {
                if (scannerHandled.current) return;
                scannerHandled.current = true;
                if (!shop) {
                  try {
                    acceptServer(data);
                    go("sell");
                  } catch (e) {
                    setError("invalidServer");
                    scannerHandled.current = false;
                  }
                } else {
                  go("sell");
                  void run(async () => {
                    await acceptProductScan(data, type);
                  });
                }
              }}
            />
          )}
        </>
      );
    if (!shop) return null;
    if (
      (screen === "aiAssist" || screen === "aiAssistSettings") &&
      shop.mode === "live" &&
      shop.baseUrl &&
      shop.capabilities.aiAssist
    )
      return (
        <AssistChat
          key={[shop.baseUrl, shop.id, shop.branchId, shop.staffId].join("/")}
          initialSettings={screen === "aiAssistSettings"}
          base={shop.baseUrl}
          palette={palette}
          locale={locale}
          currency={shop.currency}
          t={t}
          close={() => go(screen === "aiAssistSettings" ? "more" : "sell")}
        />
      );
    // A refresh can withdraw sell permission while a basket or tender is open.
    // Leave the stored basket and unsent receipts intact for recovery.
    if (
      !shop.permissions.sell &&
      ([
        "code",
        "options",
        "quantity",
        "cart",
        "payment",
        "multiple",
        "card",
        "cash",
        "upi",
        "held",
        "customer",
      ].includes(screen) ||
        (!shop.capabilities.inventory && ["sell", "quick"].includes(screen)))
    )
      return (
        <>
          {heading(t("permissionDenied"))}
          {button(
            t("connection"),
            () => go("connection"),
            true,
            false,
            "review-access",
          )}
          {button(t("more"), () => go("more"))}
        </>
      );
    if (screen === "inventory" && !shop.capabilities.inventory)
      return (
        <>
          {heading(t("inventory"))}
          {help(t("permissionDenied"))}
          {button(t("back"), () => go("sell"))}
        </>
      );
    if (
      screen === "inventory" ||
      (!shop.permissions.sell &&
        shop.capabilities.inventory &&
        (screen === "sell" || screen === "quick"))
    )
      return (
        <Inventory
          onOfflineChange={setInventoryOffline}
          onQuickStockChange={setQuickStockActive}
          onChanged={() => setInventoryChanged(true)}
          connectionError={connectionError}
          reconnect={() => {
            setInternetRequested(isLocalServer(shop.baseUrl!));
            go("serverSettings");
          }}
          repo={repo}
          shop={shop}
          t={t}
          back={() => go("sell")}
          colors={{ ...palette, surface: palette.paper, tint: palette.soft }}
        />
      );
    if (screen === "item" && shop.mode === "live")
      return (
        <NewProduct
          key={JSON.stringify([
            shop.baseUrl,
            shop.id,
            shop.branchId,
            shop.staffId,
          ])}
          reconnect={async () => {
            const reason = await syncNow();
            if (reason) throw Error(reason);
          }}
          repo={repo}
          shop={shop}
          t={t}
          back={() => go("more")}
          openInventory={() => go("inventory")}
          colors={{ ...palette, surface: palette.paper, tint: palette.soft }}
          saved={async (item, add) => {
            if (add) {
              if (item.quantityScale === 1000) enterQuantity(item);
              else {
                await repo.addItem(item);
                go("sell");
              }
            } else go("sell");
            await refresh();
          }}
        />
      );
    const plan = state.cart.tenderPlan;
    if (
      plan &&
      ["sell", "cart", "cash", "card", "upi", "payment", "quick"].includes(
        screen,
      )
    )
      return (
        <>
          {heading(t("multiple"))}
          {button(
            t("remaining") + " · " + money(tenderBalance(plan).remaining),
            () => go("multiple"),
            true,
          )}
        </>
      );
    switch (screen) {
      case "multiple": {
        const methods = shop.tenderMethods ?? [];
        const rows = plan?.rows ?? [];
        const balance = plan
          ? tenderBalance(plan)
          : { remaining: sum.total, change: 0, complete: false };
        const pending = rows.find((r) => !r.confirmation);
        const received = editingTender ? safeAmount(editingTender.amount) : 0;
        const selected = methods.find(
          (m) => m.id === (editingTender?.methodId ?? pending?.methodId),
        );
        const isCash = selected?.kind === "cash";
        const start = (
          id = uuid(),
          methodId = methods[0]?.id ?? "",
          amount = balance.remaining,
        ) => {
          setEditingTender({ id, methodId, amount: (amount / 100).toFixed(2) });
          setReference("");
          setChecked(false);
        };
        const confirmed = rows.some((r) => r.confirmation);
        return (
          <>
            {heading(t("multiple") + " · " + money(sum.total))}
            {rows.map((row, i) => (
              <View key={row.id} style={styles.message}>
                <Text style={styles.fieldLabel}>
                  {i +
                    1 +
                    ". " +
                    (methods.find((m) => m.id === row.methodId)?.label ??
                      row.methodId) +
                    " · " +
                    money(row.confirmation?.applied ?? row.received)}
                </Text>
                {row.confirmation && help(t("paid"))}
              </View>
            ))}
            <Text style={styles.amount}>
              {t("remaining") + " · " + money(balance.remaining)}
            </Text>
            {!!balance.change &&
              help(t("change") + " · " + money(balance.change))}
            {editingTender ? (
              <>
                {methods.map((m) => (
                  <View key={m.id}>
                    {button(
                      m.label,
                      () =>
                        setEditingTender({ ...editingTender, methodId: m.id }),
                      m.id === editingTender.methodId,
                    )}
                  </View>
                ))}
                {field(
                  t("amount"),
                  editingTender.amount,
                  (v) => setEditingTender({ ...editingTender, amount: v }),
                  { numeric: true },
                )}
                {button(
                  t("save"),
                  () =>
                    void run(async () => {
                      await repo.updateTender(state.cart.id, {
                        type: "edit",
                        id: editingTender.id,
                        methodId: editingTender.methodId,
                        received,
                      });
                      setEditingTender(null);
                      setChecked(false);
                      setReference("");
                    }),
                  true,
                  !selected ||
                    received <= 0 ||
                    (!confirmed && received >= balance.remaining) ||
                    (!isCash && received > balance.remaining),
                )}
                {button(t("cancel"), () => setEditingTender(null))}
              </>
            ) : pending ? (
              <>
                {button(t("edit"), () =>
                  start(pending.id, pending.methodId, pending.received),
                )}
                {button(
                  t("remove"),
                  () =>
                    void run(async () => {
                      await repo.updateTender(state.cart.id, {
                        type: "remove",
                        id: pending.id,
                      });
                      setReference("");
                      setChecked(false);
                    }),
                )}
                {isCash ? (
                  help(
                    t("cashReceived") +
                      " · " +
                      money(pending.received) +
                      " / " +
                      t("change") +
                      " · " +
                      money(Math.max(0, pending.received - balance.remaining)),
                  )
                ) : (
                  <>
                    {help(t("manualPayment"))}
                    {referenceField(true)}
                    <View style={styles.row}>
                      <Text style={[styles.body, { flex: 1 }]}>
                        {t("confirmPayment")}
                      </Text>
                      <Switch
                        accessibilityLabel={t("confirmPayment")}
                        value={checked}
                        onValueChange={setChecked}
                      />
                    </View>
                  </>
                )}
                {button(
                  (isCash ? t("cashReceived") : t("recordPayment")) +
                    " · " +
                    money(pending.received),
                  () =>
                    void run(async () => {
                      await repo.updateTender(state.cart.id, {
                        type: "confirm",
                        expected: pending,
                        reference: isCash ? "" : reference,
                      });
                      setReference("");
                      setChecked(false);
                    }),
                  true,
                  !selected ||
                    (!isCash &&
                      (!checked || !reference.trim() || referenceTooLong)),
                )}
              </>
            ) : balance.complete ? (
              button(
                t("recordSale") + " · " + money(sum.total),
                () =>
                  void run(async () => {
                    await showReceipt(
                      await repo.checkout(state.cart.id, {
                        method: "multiple",
                        rows: [],
                      }),
                    );
                  }),
                true,
              )
            ) : (
              button(t("addPayment"), () => start(), true, !methods.length)
            )}
            {!editingTender &&
              !confirmed &&
              button(
                t("cancel"),
                () =>
                  void run(async () => {
                    if (plan)
                      await repo.updateTender(state.cart.id, {
                        type: "cancel",
                      });
                  }, "payment"),
              )}
          </>
        );
      }
      case "sell":
      case "quick": {
        const shown = homeList
          ? (catalogueView?.items.slice(0, 4) ?? [])
          : (catalogueView?.items ?? []);
        const shownCount = catalogueView?.total ?? 0;
        const columns =
          dimensions.width > 700 ? 4 : dimensions.width > 520 ? 3 : 2;
        return (
          <>
            {!!arrival.length && idleTravel && (
              <View style={styles.setupCard}>
                {heading(
                  t(arrival.length > 1 ? "chooseServer" : "trustedTill"),
                )}
                {help(t("currentBranch") + " · " + shop.branchName)}
                {arrival.map((v) => (
                  <React.Fragment key={v.proof!.handle}>
                    {button(
                      t("switchBranch") +
                        " · " +
                        v.name +
                        " · " +
                        v.branchId.slice(-6).toUpperCase() +
                        " · " +
                        new URL(v.server).host,
                      () => startVisit(v),
                      true,
                    )}
                  </React.Fragment>
                ))}
                {button(t("stayBranch"), () => {
                  dismissed.current = arrival
                    .map((h) => h.proof?.handle)
                    .sort()
                    .join(",");
                  setArrival([]);
                })}
              </View>
            )}
            {shop.mode === "live" &&
              shop.baseUrl &&
              isLocalServer(shop.baseUrl) &&
              isUnreachable(connectionError) &&
              hasCloudConnection &&
              !internetOfferDismissed && (
                <View style={styles.setupCard}>
                  {heading(t("switchInternet"))}
                  {help(t("switchInternetHelp"))}
                  {button(
                    t("connectionInternet"),
                    () => {
                      setInternetRequested(true);
                      go("serverSettings");
                    },
                    true,
                  )}
                  {button(t("stayWifi"), () => setInternetOfferDismissed(true))}
                </View>
              )}
            {screen === "quick" && (
              <View style={styles.searchRow}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => go("sell")}
                  style={[styles.searchRow, { minHeight: 44, flex: 1, gap: 3 }]}
                >
                  {icon("chevron-left", 16)}
                  <Text style={{ color: palette.ink, flexShrink: 1 }}>
                    {t("back")}
                  </Text>
                </Pressable>
                <Text
                  accessibilityRole="header"
                  style={[
                    styles.menuTitle,
                    { flexShrink: 1, textAlign: "center", fontSize: 18 },
                  ]}
                >
                  {t(customOnly ? "customAmount" : "quickSale")}
                </Text>
                <View style={{ flex: 1, alignItems: "flex-end" }}>
                  {quickStandalone && (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={t("add")}
                      testID="quick-add"
                      disabled={busy || !quickPrice}
                      onPress={() => submitQuick("add")}
                      style={[
                        styles.searchRow,
                        { minHeight: 44, gap: 4 },
                        !quickPrice && styles.disabled,
                      ]}
                    >
                      {icon("shopping-cart", 16)}
                      <Text style={{ color: palette.ink, flexShrink: 1 }}>
                        {t("add")}
                      </Text>
                    </Pressable>
                  )}
                </View>
              </View>
            )}
            {screen === "sell" && !catalogueSearchActive && (
              <View style={styles.searchRow}>
                <Text
                  accessibilityRole="header"
                  style={[
                    styles.menuTitle,
                    {
                      flex: 1,
                      fontSize: dimensions.width <= 340 ? 24 : 28,
                      lineHeight: dimensions.width <= 340 ? 30 : 35,
                      fontWeight: "700",
                    },
                  ]}
                >
                  {t(state.cart.lines.length ? "cart" : "newSale")}
                </Text>
              </View>
            )}
            {screen === "sell" ? (
              <>
                {!catalogueSearchActive &&
                  !!state.held.length &&
                  menu(
                    "pause-circle",
                    t("held") + " · " + state.held.length,
                    "held",
                  )}
                <View style={styles.searchRow}>
                  <View
                    style={[
                      styles.searchRow,
                      {
                        flex: 1,
                        paddingStart: 12,
                        backgroundColor: dark ? palette.paper : "#F6F8FB",
                        borderWidth: 1,
                        borderColor: palette.line,
                        borderRadius: 16,
                      },
                    ]}
                  >
                    <TillIcon name="search" size={18} color={palette.muted} />
                    <TextInput
                      accessibilityLabel={t("search")}
                      placeholder={t("search")}
                      placeholderTextColor={palette.muted}
                      value={query}
                      onChangeText={setQuery}
                      style={[
                        styles.input,
                        {
                          flex: 1,
                          minWidth: 0,
                          margin: 0,
                          paddingHorizontal: 0,
                          minHeight: 50,
                          borderWidth: 0,
                          backgroundColor: "transparent",
                        },
                      ]}
                      returnKeyType="search"
                      onSubmitEditing={() => {
                        if (query)
                          void run(async () => {
                            const exact = await repo.catalogue({
                              code: normalizeDigits(query),
                              limit: 2,
                            });
                            if (exact.total === 1) {
                              if (
                                exact.items[0]!.groups ||
                                exact.items[0]!.variant
                              )
                                await openOptions(exact.items[0]!);
                              else if (exact.items[0]!.quantityScale === 1000)
                                enterQuantity(exact.items[0]!);
                              else await repo.addItem(exact.items[0]!);
                              setQuery("");
                            } else if (exact.total > 1)
                              throw Error("multipleMatches");
                          });
                      }}
                    />
                  </View>
                  {!!query && iconButton("x", t("clear"), () => setQuery(""))}
                  {!catalogueSearchActive &&
                    (localPhotoReading ? (
                      <Pressable
                        testID="sale-actions"
                        accessibilityState={{ expanded: showLabelMenu }}
                        accessibilityRole="button"
                        accessibilityLabel={t("addSale")}
                        onPress={() => {
                          setLabelMenu(!labelMenu);
                          setLabelText(null);
                        }}
                        style={{
                          width: 51,
                          height: 51,
                          alignItems: "center",
                          justifyContent: "center",
                          backgroundColor: palette.soft,
                          borderRadius: 14,
                        }}
                      >
                        <TillIcon
                          name="plus"
                          size={24}
                          color={palette.accent}
                        />
                      </Pressable>
                    ) : shop.permissions.quickSale ? (
                      <View style={{ maxWidth: "46%" }}>
                        {button(
                          t("customAmount"),
                          () => startAmount(true),
                          false,
                          false,
                          "custom-amount",
                        )}
                      </View>
                    ) : null)}
                </View>

                {!catalogueSearchActive && (
                  <View style={styles.searchRow}>
                    <View style={{ flex: 1 }}>
                      {button(
                        t("scan"),
                        () => go("scanner"),
                        true,
                        false,
                        "sell-scan",
                      )}
                    </View>
                    {state.cart.lines.length > 0 ? (
                      <View style={{ flex: 1 }}>
                        {button(
                          t("charge") + " · " + money(sum.total),
                          startPayment,
                          true,
                          sum.total <= 0,
                          "sell-payment",
                        )}
                      </View>
                    ) : (
                      shop.permissions.quickSale && (
                        <View style={{ flex: 1 }}>
                          {button(
                            t("quickSale"),
                            () => startAmount(false),
                            false,
                            false,
                            "quick-sale",
                          )}
                        </View>
                      )
                    )}
                  </View>
                )}
                {!catalogueSearchActive &&
                  (homeList ? (
                    <View
                      style={[
                        styles.searchRow,
                        { marginTop: dimensions.height < 720 ? 0 : 6 },
                      ]}
                    >
                      <Text
                        accessibilityRole="header"
                        style={{
                          flex: 1,
                          fontWeight: "700",
                          fontSize: 18,
                          color: palette.ink,
                        }}
                      >
                        {t("popularItems")}
                      </Text>
                      <Pressable
                        testID="favourites-filter"
                        accessibilityRole="button"
                        accessibilityLabel={t("favourites")}
                        onPress={() => setFavouritesOnly(true)}
                        style={{
                          minWidth: 44,
                          minHeight: 44,
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                      >
                        {icon("star", 17)}
                      </Pressable>
                      <Pressable
                        testID="all-items"
                        accessibilityRole="button"
                        accessibilityLabel={t("all")}
                        onPress={() => setBrowseAll(true)}
                        style={[
                          styles.searchRow,
                          { minHeight: 44, maxWidth: "42%" },
                        ]}
                      >
                        <Text
                          style={{
                            color: palette.accent,
                            flexShrink: 1,
                            fontWeight: "500",
                          }}
                        >
                          {t("viewAll")}
                        </Text>
                        <TillIcon
                          name="chevron-right"
                          size={18}
                          color={palette.accent}
                        />
                      </Pressable>
                    </View>
                  ) : (
                    <View style={styles.searchRow}>
                      <ScrollView
                        style={{ flex: 1 }}
                        scrollsToTop={false}
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        contentContainerStyle={[
                          styles.categories,
                          { flexWrap: "nowrap" },
                        ]}
                      >
                        <Pressable
                          testID="favourites-filter"
                          accessibilityRole="button"
                          accessibilityState={{ selected: favouritesOnly }}
                          onPress={() => setFavouritesOnly(!favouritesOnly)}
                          style={[
                            styles.chip,
                            favouritesOnly && styles.chipActive,
                          ]}
                        >
                          <Text style={styles.small}>
                            {"☆ " + t("favourites")}
                          </Text>
                        </Pressable>
                        {!homeList && (
                          <Pressable
                            accessibilityRole="button"
                            onPress={() => {
                              setBrowseAll(false);
                              setCategory("");
                              setFavouritesOnly(false);
                              setItemPage(0);
                              setQuery("");
                            }}
                            style={styles.chip}
                          >
                            <Text style={styles.small}>{t("sell")}</Text>
                          </Pressable>
                        )}
                        {[
                          "",
                          ...state.catalogue.categories.filter(
                            (c) =>
                              !(
                                state.catalogue.categories.length === 1 &&
                                c === t("items") &&
                                shown.length === state.catalogue.count &&
                                shown.every((item) => item.category === c)
                              ),
                          ),
                        ].map((cat) => (
                          <Pressable
                            key={cat}
                            testID={cat ? undefined : "all-items"}
                            onPress={() => {
                              setCategory(cat);
                              setFavouritesOnly(false);
                              setItemPage(0);
                              setBrowseAll(true);
                            }}
                            accessibilityRole="button"
                            aria-selected={
                              !homeList && !favouritesOnly && category === cat
                            }
                            accessibilityState={{
                              selected:
                                !homeList &&
                                !favouritesOnly &&
                                category === cat,
                            }}
                            style={[
                              styles.chip,
                              !homeList &&
                                !favouritesOnly &&
                                category === cat &&
                                styles.chipActive,
                            ]}
                          >
                            <Text
                              style={[
                                styles.small,
                                category === cat && { color: palette.accent },
                              ]}
                            >
                              {cat || t("all")}
                            </Text>
                          </Pressable>
                        ))}
                      </ScrollView>
                      {iconButton(
                        "refresh-cw",
                        t("refresh"),
                        () => void refreshList(),
                        syncing || refreshingList,
                      )}
                    </View>
                  ))}
                <FlatList
                  keyboardShouldPersistTaps="handled"
                  scrollsToTop={false}
                  scrollEnabled={false}
                  // The outer screen owns scrolling. Mount the whole bounded
                  // page so lower rows never depend on inner scroll events.
                  key={columns + (homeList ? "-home" : "-page")}
                  initialNumToRender={48}
                  maxToRenderPerBatch={48}
                  numColumns={columns}
                  data={shown}
                  keyExtractor={(item) => item.id}
                  columnWrapperStyle={{ gap: homeList ? 11 : 8 }}
                  contentContainerStyle={{ gap: homeList ? 11 : 8 }}
                  ListEmptyComponent={
                    catalogueView ? (
                      <View style={{ gap: 12, paddingVertical: 20 }}>
                        {heading(
                          t(
                            favouritesOnly
                              ? "favouritesHelp"
                              : query || category
                                ? "noMatch"
                                : "catalogueEmpty",
                          ),
                        )}
                        {!query &&
                          !category &&
                          !favouritesOnly &&
                          shop.permissions.itemWrite &&
                          help(t("catalogueEmptyHelp"))}
                        {shop.permissions.itemWrite &&
                          button(t("newItem"), () => go("item"), true)}
                        {button(t("refresh"), () => void refreshList())}
                        {shop.permissions.quickSale &&
                          button(t("code"), () => go("code"))}
                      </View>
                    ) : (
                      <ActivityIndicator color={palette.accent} />
                    )
                  }
                  renderItem={({ item, index }) => (
                    <View
                      style={[
                        styles.tile,
                        { maxWidth: `${100 / columns - 1.5}%` },
                      ]}
                    >
                      <Pressable
                        testID={"item-" + item.id}
                        accessibilityRole="button"
                        accessibilityLabel={item.name + " " + money(item.price)}
                        onPress={() => {
                          if (catalogueSearchActive) Keyboard.dismiss();
                          void addItem(item);
                        }}
                        style={({ pressed }) => [
                          { width: "100%" },
                          pressed && styles.pressed,
                        ]}
                      >
                        <View
                          style={[
                            styles.art,
                            item.shape === "circle" && { borderRadius: 40 },
                            item.shape === "diamond" && { borderRadius: 12 },
                            homeList && {
                              width: "100%",
                              height: dimensions.height < 720 ? 64 : 85,
                              marginTop: 0,
                              marginStart: 0,
                              borderRadius: 0,
                              backgroundColor: dark
                                ? palette.soft
                                : ["#E5F1FC", "#FFF1D9", "#FFF0DE", "#E4F4EC"][
                                    index % 4
                                  ],
                            },
                          ]}
                        >
                          {cachedImages[itemImageKey(item)] &&
                          !failedImages[itemImageKey(item)] ? (
                            <Image
                              source={{ uri: cachedImages[itemImageKey(item)] }}
                              onError={() =>
                                setFailedImages((previous) => ({
                                  ...previous,
                                  [itemImageKey(item)]: true,
                                }))
                              }
                              style={{ width: "100%", height: "100%" }}
                              resizeMode="cover"
                            />
                          ) : itemGlyph(item.visual) ? (
                            <Text style={{ fontSize: homeList ? 46 : 25 }}>
                              {itemGlyph(item.visual)}
                            </Text>
                          ) : (
                            icon("package", 25)
                          )}
                        </View>
                        {homeList && (
                          <View
                            style={[
                              styles.itemCount,
                              { backgroundColor: palette.paper },
                            ]}
                          >
                            <TillIcon
                              name="plus"
                              size={17}
                              color={palette.accent}
                            />
                          </View>
                        )}
                        {state.cart.lines.some(
                          (line) => line.itemId === item.id,
                        ) && (
                          <View style={styles.itemCount}>
                            <Text style={styles.itemCountText}>
                              {state.cart.lines
                                .filter((line) => line.itemId === item.id)
                                .reduce(
                                  (count, line) => count + line.quantity,
                                  0,
                                )}
                            </Text>
                          </View>
                        )}
                        <View style={styles.tileLabel}>
                          <Text style={styles.itemName} numberOfLines={2}>
                            {item.name}
                          </Text>
                          {!!item.stockLocations?.length && (
                            <Text
                              accessibilityLabel={item.stockLocations.join(
                                "; ",
                              )}
                            >
                              {item.stockLocations.join(" · ")}
                            </Text>
                          )}
                          <Text style={styles.itemPrice}>
                            {money(item.price)}
                          </Text>
                        </View>
                      </Pressable>
                      <Pressable
                        testID={"favourite-" + item.id}
                        accessibilityRole="button"
                        accessibilityLabel={
                          t(
                            state.favourites?.includes(item.id)
                              ? "removeFavourite"
                              : "addFavourite",
                          ) +
                          " · " +
                          item.name
                        }
                        accessibilityState={{
                          selected: !!state.favourites?.includes(item.id),
                        }}
                        onPress={() =>
                          void run(() => repo.toggleFavourite(item.id))
                        }
                        style={{
                          position: "absolute",
                          start: 0,
                          top: 0,
                          width: 44,
                          height: 44,
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                      >
                        <TillIcon
                          name="star"
                          size={16}
                          color={
                            state.favourites?.includes(item.id)
                              ? palette.accent
                              : palette.muted
                          }
                        />
                      </Pressable>
                    </View>
                  )}
                />
                {!homeList && shownCount > 48 && (
                  <View style={styles.row}>
                    {iconButton("chevron-left", t("back"), () =>
                      setItemPage(Math.max(0, itemPage - 1)),
                    )}
                    <Text style={styles.small}>
                      {itemPage + 1} / {Math.ceil(shownCount / 48)}
                    </Text>
                    {iconButton("chevron-right", t("more"), () =>
                      setItemPage(
                        Math.min(Math.ceil(shownCount / 48) - 1, itemPage + 1),
                      ),
                    )}
                  </View>
                )}
                {homeList && !catalogueSearchActive && !!shown.length && (
                  <View style={{ alignSelf: "flex-end" }}>
                    {iconButton(
                      "refresh-cw",
                      t("refresh"),
                      () => void refreshList(),
                      syncing || refreshingList,
                    )}
                  </View>
                )}
                {!catalogueSearchActive &&
                  homeList &&
                  state.cart.lines.length > 0 &&
                  cartView(true)}
              </>
            ) : (
              <>
                <Text
                  style={[styles.small, { textAlign: "center", fontSize: 14 }]}
                >
                  {shop.branchName || shop.name}
                </Text>
                <View
                  style={[
                    styles.searchRow,
                    { justifyContent: "center", gap: 0 },
                  ]}
                >
                  {!!amount && prefixCurrency && (
                    <Text style={styles.quickValue}>{currencyMark}</Text>
                  )}
                  <View
                    style={{ maxWidth: "78%", minWidth: amount ? 24 : 120 }}
                  >
                    <Text
                      accessible={false}
                      aria-hidden={true}
                      numberOfLines={1}
                      style={[
                        styles.quickValue,
                        { opacity: 0, paddingHorizontal: 3 },
                      ]}
                    >
                      {amount || money(0)}
                    </Text>
                    <TextInput
                      accessibilityLabel={t("amount")}
                      testID="quick-amount"
                      inputMode="decimal"
                      keyboardType="decimal-pad"
                      returnKeyType="done"
                      onSubmitEditing={() =>
                        submitQuick(
                          directCash
                            ? "record"
                            : quickStandalone
                              ? "payment"
                              : "add",
                        )
                      }
                      value={amount}
                      onChangeText={setAmount}
                      placeholder={money(0)}
                      placeholderTextColor={palette.muted}
                      style={[
                        styles.quickValue,
                        {
                          position: "absolute",
                          top: 0,
                          bottom: 0,
                          start: 0,
                          width: "100%",
                          padding: 0,
                        },
                      ]}
                    />
                  </View>
                  {!!amount && !prefixCurrency && (
                    <Text style={styles.quickValue}>{currencyMark}</Text>
                  )}
                </View>
                {/* Never stack a software keyboard on top of the in-app keypad. */}
                {!keyboardOpen && keypad(setAmount, true)}
                <View
                  style={[
                    styles.searchRow,
                    {
                      marginTop: keyboardOpen
                        ? 0
                        : dimensions.height < 720
                          ? 8
                          : 18,
                      justifyContent: "space-between",
                    },
                  ]}
                >
                  {[false, true].map((privateField) => (
                    <Pressable
                      key={String(privateField)}
                      accessibilityRole="tab"
                      accessibilityState={{
                        selected: editingStaffNote === privateField,
                      }}
                      tabIndex={-1}
                      onPress={() => setEditingStaffNote(privateField)}
                      style={{
                        minHeight: 44,
                        flexShrink: 1,
                        justifyContent: "center",
                        borderBottomWidth: 2,
                        borderBottomColor:
                          editingStaffNote === privateField
                            ? palette.accent
                            : "transparent",
                      }}
                    >
                      <Text
                        style={{
                          color:
                            editingStaffNote === privateField
                              ? palette.accent
                              : palette.muted,
                          fontWeight: "600",
                        }}
                      >
                        {t(privateField ? "staffNote" : "itemEditName")}
                      </Text>
                    </Pressable>
                  ))}

                  {quickStandalone && shop.saleActions ? (
                    <Pressable
                      accessibilityRole="button"
                      testID="quick-more"
                      tabIndex={-1}
                      style={{ minHeight: 48, justifyContent: "center" }}
                      onPress={() =>
                        setPanel({
                          key: "more",
                          quick: true,
                          cart: state.cart.id,
                        })
                      }
                    >
                      <Text style={{ color: palette.accent }}>
                        {t("more")}
                        {quickDetails ? " ✓" : ""}
                      </Text>
                    </Pressable>
                  ) : (
                    <Text style={styles.small}>{t("optional")}</Text>
                  )}
                </View>

                <TextInput
                  accessibilityLabel={
                    t(editingStaffNote ? "staffNote" : "description") +
                    " · " +
                    t("optional")
                  }
                  placeholder={editingStaffNote ? t("staffNote") : quickLabel}
                  maxLength={editingStaffNote ? 240 : undefined}

                  placeholderTextColor={palette.muted}
                  value={editingStaffNote ? staffNote : note}
                  onChangeText={editingStaffNote ? setStaffNote : setNote}

                  returnKeyType="done"
                  onSubmitEditing={() =>
                    submitQuick(
                      directCash
                        ? "record"
                        : quickStandalone
                          ? "payment"
                          : "add",
                    )
                  }
                  style={[styles.input, { margin: 0, minHeight: 44 }]}
                />
              </>
            )}
          </>
        );
      }
      case "code": {
        const resolved = codeMatches?.code === code ? codeMatches.items : null;
        const matches = resolved ?? [];
        return (
          <>
            <View
              style={{ flexDirection: "row", alignItems: "flex-end", gap: 10 }}
            >
              {iconButton("arrow-left", t("back"), () => go("sell"))}
              <View style={{ flex: 1 }}>
                {field(
                  t("quickCode"),
                  code,
                  (s) => setCode(normalizeDigits(s)),
                  { numeric: true },
                )}
              </View>
            </View>
            {keypad(setCode, false)}
            <View
              accessibilityLiveRegion="polite"
              style={{ minHeight: 60, justifyContent: "center" }}
            >
              {code && !/^\d{1,6}$/.test(code)
                ? help(t("invalidCode"))
                : !code
                  ? help(t("codeHelp"))
                  : null}
              {matches.length === 1
                ? message(matches[0]!.name + " · " + money(matches[0]!.price))
                : code && resolved
                  ? message(t(matches.length ? "multipleMatches" : "noMatch"))
                  : null}
            </View>
            {matches.length > 1
              ? matches.map((i) => button(i.name, () => void addItem(i)))
              : button(
                  t("add"),
                  () =>
                    void run(async () => {
                      if (matches[0]!.groups || matches[0]!.variant)
                        await openOptions(matches[0]!);
                      else if (matches[0]!.quantityScale === 1000)
                        enterQuantity(matches[0]!);
                      else {
                        await repo.addItem(matches[0]!);
                        go("sell");
                      }
                      setCode("");
                    }),
                  true,
                  matches.length !== 1,
                )}
          </>
        );
      }
      case "options": {
        if (!choice) return back("sell");
        const groups = choice.groups ?? [];
        const due = groups.reduce(
          (total, g, n) =>
            total +
            (picks[n] ?? []).reduce(
              (sum, i) => sum + (g.choices[i]?.delta ?? 0),
              0,
            ),
          choice.price,
        );
        const valid =
          due >= 0 &&
          groups.every(
            (g, n) =>
              (picks[n]?.length ?? 0) >= g.min &&
              (picks[n]?.length ?? 0) <= g.max,
          );
        return (
          <>
            {back("sell")}
            {heading(choice.variant?.parent || choice.name)}
            {choice.variant && help(choice.variant.axis)}
            {choice.variant &&
              family.map((m) => (
                <View key={m.id}>
                  {button(
                    (m.id === choice.id ? "✓ " : "") +
                      (m.variant?.value || m.name) +
                      " · " +
                      money(m.price),
                    () => selectOptionItem(m),
                    m.id === choice.id,
                    false,
                    "variant-" + m.id,
                  )}
                </View>
              ))}
            {groups.map((g, n) => (
              <View key={g.id} style={{ gap: 8 }}>
                {heading(g.name)}
                {help(
                  g.min === 0
                    ? t("optional") +
                        " · " +
                        t("pickMax").replace(
                          "{n}",
                          String(Math.min(g.max, g.choices.length)),
                        )
                    : t("pickOptions").replace(
                        "{n}",
                        g.min === g.max
                          ? String(g.min)
                          : g.min + "–" + Math.min(g.max, g.choices.length),
                      ),
                )}
                {g.choices.map((o, i) => {
                  const selected = picks[n] ?? [];
                  const checked = selected.includes(i);
                  return (
                    <View key={i}>
                      {button(
                        (checked ? "✓ " : "") +
                          o.name +
                          (o.delta
                            ? " · " + (o.delta > 0 ? "+" : "") + money(o.delta)
                            : ""),
                        () => {
                          const values = checked
                            ? selected.filter((v) => v !== i)
                            : g.max === 1
                              ? [i]
                              : [...selected, i].sort((a, b) => a - b);
                          setPicks(picks.map((s, k) => (k === n ? values : s)));
                        },
                        checked,
                        !checked && g.max > 1 && selected.length >= g.max,
                        "option-" + n + "-" + i,
                      )}
                    </View>
                  );
                })}
              </View>
            ))}
            {button(
              t("add") + " · " + money(due),
              () =>
                void run(async () => {
                  if (choice.quantityScale) {
                    enterQuantity(choice);
                    return;
                  }
                  await repo.addItem(
                    choice,
                    1,
                    choice.groups ? picks : undefined,
                  );
                  setChoice(null);
                  go("sell");
                }),
              true,
              !valid,
              "options-add",
            )}
          </>
        );
      }
      case "quantity": {
        const line = state.cart.lines.find((row) => row.id === quantityLine);
        const target = quantityItem ?? line;
        if (!target)
          return (
            <>
              {back("cart")}
              {help(t("notFound"))}
            </>
          );
        const scale = target.quantityScale ?? 1;
        return (
          <>
            {back(quantityLine ? "cart" : "sell")}
            {heading(t("quantity"))}
            {help(target.name + (target.unit ? " · " + target.unit : ""))}
            {field(t("quantity"), quantityValue, setQuantityValue, {
              numeric: true,
            })}
            {scale === 1000 && help(t("quantityHelp"))}
            {button(
              t("save"),
              () =>
                void run(async () => {
                  const value = parseQuantity(quantityValue, scale);
                  if (quantityLine) await repo.setQuantity(quantityLine, value);
                  else if (quantityItem)
                    await repo.addItem(quantityItem, value);
                  go("cart");
                }),
              true,
              busy || !quantityValue,
            )}
          </>
        );
      }
      case "cart":
        if (priceEdit) {
          const line = state.cart.lines.find((l) => l.id === priceEdit.lineId);
          const original = line?.adjustment?.original ?? line?.price ?? 0;
          const target = safeAmount(priceEdit.value);
          const manager =
            shop.permissions.managerPrice &&
            target !== original &&
            (!shop.permissions.priceOverride ||
              ((shop.discountLimit ?? 0) > 0 &&
                (original - target) * 100 > original * shop.discountLimit!));
          if (line)
            return (
              <>
                {heading(line.name)}
                {row(
                  t("price"),
                  money(line.adjustment?.original ?? line.price),
                )}
                {row(t("quantity"), String(line.quantity))}
                {!!shop.discountLimit &&
                  shop.discountLimit < 100 &&
                  row(t("maxDiscount"), shop.discountLimit + "%")}
                {field(
                  t("price"),
                  priceEdit.value,
                  (value) => {
                    setManagerPin("");
                    setPriceEdit({ ...priceEdit, value });
                  },
                  { numeric: true, testID: "adjust-price" },
                )}
                {field(
                  t("priceChangeReason"),
                  priceEdit.reason,
                  (v) => {
                    setManagerPin("");
                    setPriceEdit({ ...priceEdit, reason: v.slice(0, 120) });
                  },
                  { testID: "price-reason" },
                )}
                {manager &&
                  target > 0 &&
                  row(
                    t("total"),
                    money(lineAmounts({ ...line, price: target }).total),
                  )}
                {manager && help(t("priceApprovalScope"))}
                {manager &&
                  field(
                    t("managerApprovalPin"),
                    managerPin,
                    (v) => setManagerPin(v.replace(/\D/g, "").slice(0, 8)),
                    { secret: true, numeric: true, testID: "price-pin" },
                  )}
                {button(
                  t("save"),
                  () =>
                    void run(async () => {
                      setManagerPin("");
                      const ticket = manager
                        ? await new PosnicApi(shop.baseUrl!).approvePrice(
                            state.cart.id,
                            {
                              ...line,
                              price: parseMoney(priceEdit.value),
                              adjustment: {
                                original,
                                reason: priceEdit.reason.trim(),
                              },
                            },
                            managerPin,
                          )
                        : undefined;
                      await repo.changePrice(
                        line.id,
                        parseMoney(priceEdit.value),
                        priceEdit.reason,
                        ticket,
                      );
                      Keyboard.dismiss();
                      setPriceEdit(null);
                    }),
                  true,
                  !priceEdit.reason.trim() ||
                    !priceEdit.value ||
                    (!!manager && managerPin.length < 4),
                  "save-price",
                )}
                {button(t("cancel"), () => {
                  Keyboard.dismiss();
                  setManagerPin("");
                  setPriceEdit(null);
                })}
              </>
            );
        }
        return (
          <>
            <View style={styles.searchRow}>
              {back()}
              <Text
                accessibilityRole="header"
                style={[styles.heading, { flex: 1 }]}
              >
                {t("cart")}
              </Text>
              {!!state.cart.lines.length && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("hold")}
                  disabled={busy}
                  onPress={() =>
                    void run(async () => {
                      Keyboard.dismiss();
                      await repo.hold(
                        holdDraft?.id === state.cart.id
                          ? holdDraft.label
                          : undefined,
                      );
                      setHoldDraft(null);
                    }, "held")
                  }
                  style={[
                    styles.searchRow,
                    { maxWidth: "40%", minHeight: 44, gap: 4 },
                  ]}
                >
                  <TillIcon name="pause" size={15} color={palette.accent} />
                  <Text style={{ color: palette.accent, flexShrink: 1 }}>
                    {t("hold")}
                  </Text>
                </Pressable>
              )}
            </View>
            {!keyboardOpen && (
              <>
                {!!state.cart.lines.length && (
                  <View style={styles.searchRow}>
                    <Text style={[styles.menuTitle, { flex: 1 }]}>
                      {itemSummary(state.cart.lines)}
                    </Text>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => {
                        setBrowseAll(true);
                        go("sell");
                      }}
                      style={[
                        styles.searchRow,
                        { minHeight: 44, maxWidth: "48%" },
                      ]}
                    >
                      <Text style={{ color: palette.accent, flexShrink: 1 }}>
                        {t("all")}
                      </Text>
                      <TillIcon
                        name="chevron-right"
                        size={18}
                        color={palette.accent}
                      />
                    </Pressable>
                  </View>
                )}

                {!state.cart.lines.length &&
                  button(t("add"), () => go("sell"), true)}
                {cartView()}
                {shop.permissions.customerWrite &&
                  button(
                    state.cart.customer?.name ||
                      state.cart.customer?.phone ||
                      "+ " + t("addCustomer"),
                    () => {
                      setName("");
                      setPhone("");
                      go("customer");
                    },
                  )}
              </>
            )}
            {!!state.cart.lines.length &&
              field(
                t("held") + " · " + t("name") + " (" + t("optional") + ")",
                holdDraft?.id === state.cart.id
                  ? holdDraft.label
                  : (state.cart.holdLabel ?? ""),
                (label) =>
                  setHoldDraft({
                    id: state.cart.id,
                    label: label.slice(0, 40),
                  }),
                { testID: "hold-label" },
              )}
          </>
        );
      case "payment":
        return (
          <>
            {back("cart")}
            <View style={styles.center}>
              {heading(t("charge"))}
              <Text style={styles.amount}>{money(sum.total)}</Text>
              <Text style={styles.small}>{itemSummary(state.cart.lines)}</Text>
            </View>
            {(shop.paymentMethods ?? ["cash"]).includes("cash") &&
              actionRow(
                "dollar-sign",
                t("cash") + " · " + money(sum.total),
                t("cashReceived"),
                () => go("cash"),
                !state.cart.lines.length || sum.total <= 0,
              )}
            {shop.paymentMethods?.includes("card") &&
              actionRow(
                "credit-card",
                t("card"),
                t("manualPayment"),
                () => go("card"),
                !state.cart.lines.length || sum.total <= 0,
              )}
            {!!shop.tenderMethods?.length &&
              shop.capabilities.saleSync &&
              actionRow(
                "credit-card",
                t("multiple"),
                shop.tenderMethods.map((m) => m.label).join(" · "),
                () => go("multiple"),
                !state.cart.lines.length || sum.total <= 0,
              )}
            {(account || gateway) &&
              actionRow(
                "maximize",
                splitEnabled ? t("upi") + " / " + t("split") : t("upi"),
                gateway ? "Razorpay · " + t("autoVerify") : t("manualPayment"),
                () => go("upi"),
                !state.cart.lines.length || sum.total <= 0,
              )}
            <View style={styles.message}>
              <Text style={styles.fieldLabel}>{t("paymentDevices")}</Text>
              <Text style={styles.small}>{t("unavailable")}</Text>
            </View>
          </>
        );
      case "card":
        return (
          <>
            {back("payment")}
            {heading(t("card"))}
            <Text style={styles.amount}>{money(sum.total)}</Text>
            {help(t("manualPayment"))}
            {referenceField(false)}
            <View style={styles.row}>
              <Text style={[styles.body, { flex: 1 }]}>
                {t("confirmPayment")}
              </Text>
              <Switch
                accessibilityLabel={t("confirmPayment")}
                value={checked}
                onValueChange={setChecked}
              />
            </View>
            {button(
              t("recordPayment"),
              () => void finish("card"),
              true,
              !checked ||
                referenceTooLong ||
                !shop.paymentMethods?.includes("card"),
            )}
          </>
        );
      case "cash":
        return (
          <>
            {back("payment")}
            <Text style={styles.amount}>{money(sum.total)}</Text>
            {field(t("cashReceived"), cash, setCash, {
              numeric: true,
              placeholder: (sum.total / 100).toFixed(2),
              testID: "cash-received",
            })}
            <View style={styles.categories}>
              {cashShortcuts(sum.total, currency).map((value) => (
                <Pressable
                  key={value}
                  style={styles.chip}
                  onPress={() => setCash((value / 100).toFixed(2))}
                >
                  <Text style={styles.body}>
                    {value === sum.total ? t("exact") : money(value)}
                  </Text>
                </Pressable>
              ))}
            </View>
            {row(
              t("change"),
              money(
                Math.max(0, (cash ? safeAmount(cash) : sum.total) - sum.total),
              ),
            )}
            {button(
              t("done") + " · " + t("cashReceived"),
              () => void finish("cash"),
              true,
              (cash ? safeAmount(cash) : sum.total) < sum.total,
              "finish-cash",
            )}
          </>
        );
      case "upi": {
        if (splitActive && !splitEnabled)
          return (
            <>
              {back("payment")}
              {message(t("splitDisabled"))}
              {row(t("total"), money(sum.total))}
              {part > 0 && row(t("cashReceived"), money(part))}
            </>
          );
        if (gateway)
          return (
            <>
              {back("payment")}
              {heading(
                gateway.test ? "Razorpay · " + t("testMode") : "Razorpay UPI",
              )}
              <Text style={styles.amount}>{money(sum.total)}</Text>
              {splitEnabled &&
                field(
                  t("cashReceived") + " · " + t("optional"),
                  splitCash,
                  setSplitCash,
                  { numeric: true, testID: "split-cash" },
                )}
              {upiDue > 0
                ? row(t("upi"), money(upiDue))
                : message(t("invalidAmount"))}
              {help(t("qrOnline"))}
              {button(
                t("upiCreate"),
                () =>
                  void run(async () => {
                    setQr(null);
                    setQrError(false);
                    setQrImageFailed(false);
                    await repo!.checkout(state.cart.id, {
                      ...(splitActive
                        ? {
                            method: "split" as const,
                            cashAmount: part,
                            upiAmount: upiDue,
                          }
                        : { method: "upi" as const }),
                      gatewayId: gateway.id,
                      status: "awaiting-provider",
                    });
                  }),
                true,
                !upiDue,
                "create-upi",
              )}
            </>
          );
        if (!account)
          return (
            <>
              {back("payment")}
              {message(t("permissionDenied"))}
            </>
          );
        let uri = "";
        try {
          uri = upiUri(account, upiDue, currency, state.cart.id);
        } catch {}
        return (
          <>
            {back("payment")}
            <Text style={styles.amount}>{money(sum.total)}</Text>

            {heading(t("account"))}
            {mobileUpiAccounts(shop).map((a) => (
              <Pressable
                key={a.id}
                accessibilityRole="radio"
                aria-checked={account.id === a.id}
                accessibilityState={{ checked: account.id === a.id }}
                style={styles.menu}
                onPress={() => {
                  setAccountId(a.id);
                  setChecked(false);
                  setReference("");
                }}
              >
                <View style={{ flex: 1 }}>
                  <Text style={styles.body}>
                    {a.name}
                    {a.id === shop.defaultUpiAccountId
                      ? " · " + t("default")
                      : ""}
                  </Text>
                  <Text style={[styles.small, { writingDirection: "ltr" }]}>
                    {a.vpa}
                  </Text>
                </View>
                {account.id === a.id ? icon("check") : null}
              </Pressable>
            ))}
            {splitEnabled && account.verification === "manual" && (
              <>
                {field(
                  t("split") +
                    " · " +
                    t("cashReceived") +
                    " (" +
                    t("optional") +
                    ")",
                  splitCash,
                  (v) => {
                    setSplitCash(v);
                    setChecked(false);
                    setReference("");
                  },
                  { numeric: true, testID: "split-cash" },
                )}
                {splitActive &&
                  (upiDue > 0
                    ? row(t("upi"), money(upiDue))
                    : message(t("invalidAmount")))}
              </>
            )}
            {account.verification === "provider" ? (
              message(t("providerRequired"))
            ) : uri ? (
              <>
                <View style={styles.qr}>
                  <QRCode value={uri} size={210} />
                </View>
                {help(t("manualPayment"))}
                {referenceField(splitActive)}
                <View style={styles.row}>
                  <Text style={[styles.body, { flex: 1 }]}>
                    {t("confirmPayment")}
                  </Text>
                  <Switch
                    accessibilityLabel={t("confirmPayment")}
                    value={checked}
                    onValueChange={setChecked}
                  />
                </View>
                {button(
                  t("recordPayment"),
                  () => void finish("upi"),
                  true,
                  !checked ||
                    !shop.permissions.manualUpi ||
                    referenceTooLong ||
                    (splitActive && (!reference.trim() || !upiDue)),
                )}
              </>
            ) : (
              message(t("upiUnavailable"))
            )}
          </>
        );
      }
      case "done":
        return (
          <>
            {receiptDetails && back("receipts")}
            {lastSale ? (
              <>
                {!receiptDetails && (
                  <View style={styles.center}>
                    {icon(reviewSale ? "alert-circle" : "check", 28)}
                    {heading(t(reviewSale ? "review" : "saved"))}
                  </View>
                )}
                {lastSale.payment.method === "upi" &&
                  lastSale.payment.status === "verified" &&
                  help(
                    t("providerVerified") + " · " + lastSale.payment.reference,
                  )}
                {lastSale.payment.method === "multiple" &&
                  lastSale.payment.rows.map((r) => (
                    <Text key={r.id} style={styles.body}>
                      {r.label +
                        " · " +
                        money(r.applied) +
                        (r.change
                          ? " · " + t("change") + " " + money(r.change)
                          : "")}
                    </Text>
                  ))}
                {lastSale.payment.method === "split" && (
                  <>
                    {row(t("cash"), money(lastSale.payment.cashAmount))}
                    {row(t("upi"), money(lastSale.payment.upiAmount))}
                    {help(
                      lastSale.payment.status === "verified"
                        ? "Razorpay · " + lastSale.payment.reference
                        : t("unverified"),
                    )}
                  </>
                )}
                {lastSale.payment.method === "cash" && (
                  <View testID="change-due" accessibilityLiveRegion="polite">
                    {row(
                      t("cashReceived"),
                      formatMoney(
                        lastSale.payment.received,
                        lastSale.currency,
                        locale,
                      ),
                    )}
                    <Text
                      style={[
                        styles.amount,
                        { fontSize: 30, marginVertical: 6 },
                      ]}
                    >
                      {t("change")}{" "}
                      {formatMoney(
                        lastSale.payment.change,
                        lastSale.currency,
                        locale,
                      )}
                    </Text>
                  </View>
                )}
                {row(
                  t("total"),
                  formatMoney(lastSale.total, lastSale.currency, locale),
                )}
                {message(
                  reviewSale
                    ? t("savedLocally") + " · " + t("review")
                    : t(
                        lastSale.training
                          ? "training"
                          : lastSale.sync === "synced"
                            ? "synced"
                            : "savedLocally",
                      ),
                )}
                {reviewReason &&
                  reviewReason !== connectionError &&
                  help(t(reviewReason))}
                <Text
                  selectable
                  style={[styles.body, styles.reference]}
                  testID="receipt-number"
                >
                  {lastSale.receipt}
                </Text>
                {receiptDetails && (
                  <View testID="sale-lines">
                    {help(
                      receiptTime(lastSale, locale, {
                        dateStyle: "medium",
                        timeStyle: "long",
                      }),
                    )}
                    {help(t(lastSale.payment.method))}
                    {!!lastSale.cart.customer?.name &&
                      help(lastSale.cart.customer.name)}
                    {lastSale.cart.creditedName &&
                      row(t("salesperson"), lastSale.cart.creditedName)}
                    {lastSale.cart.details?.receiptNote &&
                      help(lastSale.cart.details.receiptNote)}
                    {!!summaryOf(lastSale.cart).saved &&
                      help(
                        t("savedTotal") +
                          " " +
                          formatMoney(
                            summaryOf(lastSale.cart).saved,
                            lastSale.currency,
                            locale,
                          ),
                      )}
                    {lastSale.cart.lines.map((line) => (
                      <View key={line.id} style={styles.cartLine}>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.body}>{line.name}</Text>
                          {line.details?.receiptNote &&
                            help(line.details.receiptNote)}
                          {line.staffNote &&
                            lastSale.staffId === shop.staffId && (
                              <Text style={styles.small}>
                                {t("staffNote") + " · " + line.staffNote}
                              </Text>
                            )}
                          <Text style={styles.small}>
                            {line.quantity} {line.unit} ×{" "}
                            {line.adjustment
                              ? formatMoney(
                                  line.adjustment.original,
                                  lastSale.currency,
                                  locale,
                                ) + " → "
                              : ""}
                            {formatMoney(line.price, lastSale.currency, locale)}
                          </Text>
                        </View>
                        <Text style={styles.value}>
                          {formatMoney(
                            lineAmounts(line).total,
                            lastSale.currency,
                            locale,
                          )}
                        </Text>
                      </View>
                    ))}
                    {lastSale.tax > 0 &&
                      row(
                        t("tax"),
                        formatMoney(lastSale.tax, lastSale.currency, locale),
                      )}
                  </View>
                )}
                {lastSale.cloudReceivedAt &&
                  help(
                    t("cloudReceived") +
                      " · " +
                      new Date(lastSale.cloudReceivedAt).toLocaleString(locale),
                  )}
                {!lastSale.training &&
                  lastSale.sync === "synced" &&
                  shop.capabilities.cloudDelivery &&
                  !lastSale.cloudReceivedAt &&
                  help(t("cloudWaiting"))}
                {directJobs.some((j) => j.saleId === lastSale.id) && (
                  <>
                    {help(
                      t(
                        directJobs.find((j) => j.saleId === lastSale.id)
                          ?.state === "confirmed"
                          ? "confirmPrinted"
                          : "printCheckPaper",
                      ),
                    )}
                    {button(
                      t("confirmPrinted"),
                      () =>
                        void run(async () => {
                          await repo.completeDirectPrint(
                            lastSale.id,
                            "confirmed",
                          );
                          setDirectJobs(await repo.directPrintJobs());
                        }),
                      false,
                      shop.permissions.receiptPrint !== true,
                    )}
                    <View style={styles.row}>
                      <Text style={[styles.body, { flex: 1 }]}>
                        {t("reprintConfirm")}
                      </Text>
                      <Switch
                        accessibilityLabel={t("reprintConfirm")}
                        value={confirmReprint}
                        onValueChange={setConfirmReprint}
                      />
                    </View>
                  </>
                )}
                {lastSale.receiptCounter &&
                  lastSale.tillPrint &&
                  (state.settings.printer !== "till" ||
                    lastSale.receiptCounter.scope !== counterScope(shop) ||
                    lastSale.receiptCounter.id !==
                      selectedCounter(shop, state.settings)?.id) &&
                  help(t("printCheckPaper"))}
                {receiptJob?.saleId === lastSale.id && (
                  <Text style={styles.small}>
                    {t(receiptJobMessage[receiptJob.state])}
                  </Text>
                )}
                {copyJob && shop.permissions.receiptPrint && (
                  <View style={styles.row}>
                    <Text style={[styles.body, { flex: 1 }]}>
                      {t("reprintConfirm")}
                    </Text>
                    <Switch
                      accessibilityLabel={t("reprintConfirm")}
                      value={confirmReprint}
                      onValueChange={setConfirmReprint}
                    />
                  </View>
                )}
                {lastSale.tillPrint &&
                  (!lastSale.receiptCounter ||
                    lastSale.receiptCounter.scope === counterScope(shop)) &&
                  !reviewSale &&
                  shop.capabilities.printStatus &&
                  button(
                    t("refresh"),
                    () =>
                      void run(async () => {
                        const status = await new PosnicApi(
                          shop.baseUrl!,
                        ).printReceiptStatus(lastSale.id);
                        setConfirmReprint(false);
                        setReceiptJob(status);
                      }),
                    false,
                    shop.permissions.receiptPrint !== true,
                    "refresh-print-status",
                  )}
                {receiptDetails &&
                  !lastSale.training &&
                  lastSale.sync === "synced" &&
                  shop.mode === "live" &&
                  shop.baseUrl &&
                  (lastSale.payment.method === "cash" ||
                    (lastSale.payment.method === "multiple" &&
                      lastSale.payment.rows.every((r) => r.kind === "cash")) ||
                    ("status" in lastSale.payment &&
                      lastSale.payment.status === "verified")) &&
                  button(
                    t("returnAmount") + " / " + t("exchangeTitle"),
                    () =>
                      void run(async () => {
                        const page = await new PosnicApi(
                          shop.baseUrl!,
                        ).receipts(shop, lastSale.receipt);
                        // Receipt numbers can recur on another phone. Never
                        // act on a fuzzy match or the first search result.
                        const match = page.receipts.find(
                          (r) =>
                            r.id === lastSale.id &&
                            r.receipt === lastSale.receipt &&
                            r.currency === lastSale.currency &&
                            r.total === lastSale.total &&
                            r.method === lastSale.payment.method,
                        );
                        if (!match) throw new Error("receiptNotFound");
                        if (!match.returnJournal && !match.pendingRefund)
                          throw new Error("refundAtTill");
                        setServerQuery(lastSale.receipt);
                        setSearchedQuery(lastSale.receipt);
                        setServerReceipts([match]);
                        setServerCursor(null);
                        setServerSearched(true);
                        setServerReceipt(match);
                        go("serverReceipts");
                      }),
                    false,
                    busy,
                    "receipt-returns",
                  )}
                {receiptDetails && receiptOrder.current.length > 1 && (
                  <View style={styles.row}>
                    <View style={{ flex: 1 }}>
                      {button(
                        t("previous"),
                        () => browseReceipt("previous"),
                        false,
                        busy ||
                          !adjacentRecord(
                            receiptOrder.current,
                            lastSale.id,
                            "previous",
                          ),
                        "previous-receipt",
                      )}
                    </View>
                    <Text style={styles.small}>
                      {receiptOrder.current.indexOf(lastSale.id) + 1} /{" "}
                      {receiptOrder.current.length}
                    </Text>
                    <View style={{ flex: 1 }}>
                      {button(
                        t("next"),
                        () => browseReceipt("next"),
                        false,
                        busy ||
                          !adjacentRecord(
                            receiptOrder.current,
                            lastSale.id,
                            "next",
                          ),
                        "next-receipt",
                      )}
                    </View>
                  </View>
                )}
                {button(
                  t("newSale"),
                  () => {
                    setLastSale(null);
                    setQuery("");
                    go("sell");
                  },
                  true,
                  guardReceiptActions,
                  "new-sale",
                )}
                {button(
                  t("print"),
                  () =>
                    void run(async () => {
                      if (state.settings.printer === "till") {
                        if (
                          copyJob &&
                          confirmReprint &&
                          lastSale.receiptCounter
                        ) {
                          setConfirmReprint(false);
                          setReceiptJob({
                            saleId: lastSale.id,
                            state: "not_found",
                          });
                          await new PosnicApi(shop.baseUrl!).reprintReceipt(
                            lastSale.id,
                            lastSale.receiptCounter.id,
                            copyJob,
                          );
                          setReceiptJob({
                            saleId: lastSale.id,
                            state: "queued",
                          });
                          return;
                        }
                        await repo.queueTillPrint(lastSale.id);
                        setNotice("printQueued");
                        void syncNow(true);
                      } else if (state.settings.printer === "bluetooth") {
                        try {
                          await printDirect(
                            repo,
                            lastSale,
                            shop.name,
                            state.settings.locale,
                            t,
                            confirmReprint,
                          );
                          setNotice("printCheckPaper");
                        } finally {
                          setConfirmReprint(false);
                          setDirectJobs(await repo.directPrintJobs());
                        }
                      } else {
                        const result = await printSale(
                          lastSale,
                          shop,
                          state.settings,
                          t,
                        );
                        setNotice(result === "dismissed" ? "" : "printed");
                      }
                    }),
                  false,
                  guardReceiptActions ||
                    shop.permissions.receiptPrint !== true ||
                    (reviewSale && state.settings.printer === "till") ||
                    (!!lastSale.receiptCounter &&
                      !!lastSale.tillPrint &&
                      !(copyJob && confirmReprint)),
                )}
              </>
            ) : (
              button(t("newSale"), () => go("sell"), true)
            )}
          </>
        );
      case "held":
        return (
          <>
            {heading(t("held"))}
            {button(
              t("refresh"),
              () => void refreshList(),
              false,
              syncing || busy,
            )}
            {!state.held.length && help(t("noHeld"))}
            {state.held.map((cart) => (
              <Pressable
                key={cart.id}
                style={styles.menu}
                disabled={busy}
                onPress={() => void run(() => repo.resume(cart.id), "cart")}
              >
                <View style={{ flex: 1 }}>
                  <Text style={styles.body}>
                    {[cart.holdLabel, cart.customer?.name]
                      .filter(Boolean)
                      .join(" · ") || t("heldAt")}
                  </Text>
                  <Text numberOfLines={2} style={styles.small}>
                    {cart.lines
                      .map((l) => l.quantity + " × " + l.name)
                      .join(", ")}
                  </Text>
                  <Text style={styles.small}>
                    {new Date(cart.createdAt).toLocaleTimeString(locale)} ·{" "}
                    {itemSummary(cart.lines)}
                  </Text>
                </View>
                <Text style={styles.value}>
                  {money(totals(cart.lines).total)}
                </Text>
                {icon("chevron-right")}
              </Pressable>
            ))}
          </>
        );
      case "receipts": {
        // GestureScroll owns scrolling. Bound mounted rows while searching the entire local history.
        const term = receiptQuery.trim().toLocaleLowerCase(locale);
        const matches = term
          ? state.sales.filter((sale) =>
              (sale.receipt + " " + (sale.cart.customer?.name || ""))
                .toLocaleLowerCase(locale)
                .includes(term),
            )
          : state.sales;
        const size = 32;
        const pages = Math.ceil(matches.length / size);
        const page = Math.min(receiptPage, Math.max(0, pages - 1));
        const jump = (index: number) => {
          setReceiptPage(index);
          scrollRef.current?.scrollTo({ y: 0, animated: false });
        };
        const pager = () =>
          pages > 1 && (
            <View style={styles.row}>
              {iconButton(
                rtl ? "chevron-right" : "chevron-left",
                t("previous"),
                () => jump(page - 1),
                page === 0,
              )}
              <Text style={styles.small}>
                {page + 1} / {pages}
              </Text>
              {iconButton(
                rtl ? "chevron-left" : "chevron-right",
                t("next"),
                () => jump(page + 1),
                page === pages - 1,
              )}
            </View>
          );
        return (
          <>
            <View style={styles.sectionHeader}>
              {heading(t("receipts"))}
              {iconButton(
                "refresh-cw",
                t("refresh"),
                () => void refreshList(),
                syncing || busy,
              )}
            </View>
            {field(
              t("receipts") + " · " + t("customer"),
              receiptQuery,
              (value) => {
                setReceiptQuery(value);
                setReceiptPage(0);
              },
              {
                testID: "receipt-search",
              },
            )}

            {shop.mode === "live" &&
              menu("search", t("olderReceipts"), "serverReceipts")}
            {!matches.length &&
              help(t(term ? "receiptNotFound" : "noReceipts"))}
            {pager()}
            {matches.slice(page * size, (page + 1) * size).map((sale) => (
              <Pressable
                key={sale.id}
                accessibilityRole="button"
                accessibilityLabel={sale.receipt}
                style={[
                  styles.menu,
                  sale.sync === "pending" && {
                    backgroundColor: palette.wash,
                    borderRadius: 12,
                    paddingHorizontal: 12,
                  },
                ]}
                onPress={() => {
                  receiptOrder.current = matches.map((s) => s.id);
                  setReceiptDetails(true);
                  setLastSale(sale);
                  go("done");
                }}
              >
                <View style={{ flex: 1 }}>
                  <Text style={[styles.body, styles.reference]}>
                    {sale.receipt}
                  </Text>
                  <Text style={styles.small}>
                    {receiptTime(sale, locale, {
                      day: "numeric",
                      month: "short",
                      hour: "2-digit",
                      minute: "2-digit",
                      timeZoneName: "short",
                    })}{" "}
                    · {t(sale.training ? "training" : sale.sync)} ·{" "}
                    {t(sale.payment.method)}
                  </Text>
                </View>
                <Text style={styles.value}>{money(sale.total)}</Text>
                {icon("chevron-right")}
              </Pressable>
            ))}
            {pager()}
          </>
        );
      }
      case "customer": {
        const term = normalizeDigits(phone.trim()) || name.trim();
        const key = JSON.stringify([
          shop.baseUrl,
          shop.id,
          shop.branchId,
          shop.staffId,
          state.cart.id,
          term,
        ]);
        const matches =
          customerResults?.key === key ? customerResults.rows : undefined;
        return (
          <>
            {back("cart")}
            {heading(t("addCustomer"))}
            {field(t("name"), name, setName)}
            {field(t("phone") + " · " + t("optional"), phone, setPhone, {
              phone: true,
            })}
            {shop.mode === "live" &&
              shop.baseUrl &&
              shop.permissions.customerLookup &&
              shop.permissions.customerWrite &&
              shop.permissions.sell && (
                <>
                  {button(
                    t("findCustomer"),
                    () =>
                      void run(async () => {
                        Keyboard.dismiss();
                        setCustomerResults(null);
                        const rows = await new PosnicApi(
                          shop.baseUrl!,
                        ).customerSearch(shop, term);
                        setCustomerResults({ key, rows });
                      }),
                    false,
                    busy || term.length < 3 || term.length > 80,
                  )}
                  {matches?.length === 0 &&
                    help(t("branch") + " · " + t("customer") + " · 0")}
                  {matches?.map((c) => (
                    <View key={c.id}>
                      {actionRow(
                        "user",
                        c.name || t("customer"),
                        shop.branchName + (c.phone ? " · •••• " + c.phone : ""),
                        () =>
                          void run(async () => {
                            await repo.attachBranchCustomer(
                              shop,
                              state.cart.id,
                              c,
                            );
                            go("cart");
                          }),
                      )}
                    </View>
                  ))}
                </>
              )}
            {shop.permissions.customerWrite && (name.trim() || phone.trim())
              ? state.customers
                  .filter(
                    (c) =>
                      (!name.trim() ||
                        c.name
                          .toLocaleLowerCase(locale)
                          .includes(name.trim().toLocaleLowerCase(locale))) &&
                      (!phone.trim() || c.phone.includes(phone.trim())),
                  )
                  .slice(0, 5)
                  .map((c) => (
                    <View key={c.id}>
                      {actionRow(
                        "user",
                        c.name || t("customer"),
                        c.phone ? "•••• " + c.phone.slice(-4) : t("customer"),
                        () =>
                          void run(async () => {
                            await repo.selectCustomer(c.id);
                            go("cart");
                          }),
                      )}
                    </View>
                  ))
              : null}
            {button(
              t("save"),
              () =>
                void run(async () => {
                  await repo.customer(name, phone);
                  go("cart");
                }),
              true,
              !name.trim() && !phone.trim(),
            )}
          </>
        );
      }
      case "item":
        return (
          <>
            {back("more")}
            {heading(t("newItem"))}
            {shop.mode !== "training" ? (
              message(t("serverRequired"))
            ) : (
              <>
                {field(t("name"), name, setName)}
                {field(t("price"), itemPrice, setItemPrice, { numeric: true })}
                {field(
                  t("quickCode") + " · " + t("optional"),
                  itemCode,
                  setItemCode,
                  { numeric: true },
                )}
                {field(t("visual"), itemVisual, setItemVisual)}
                {button(
                  t("save"),
                  () =>
                    void run(async () => {
                      await repo.createItem({
                        id: uuid(),
                        name,
                        price: parseMoney(itemPrice),
                        code: quickCode(itemCode),
                        category: t("items"),
                        visual: itemVisual || "📦",
                        taxBps: shop.quickTaxBps,
                        taxInclusive: shop.quickTaxInclusive,
                        active: true,
                      });
                      setName("");
                      setItemPrice("");
                      setItemCode("");
                      go("sell");
                    }),
                  true,
                  !name.trim() || !itemPrice,
                )}
              </>
            )}
          </>
        );

      case "serverReceipts":
        return (
          <>
            {back(navigateBack)}
            {!serverReceipt && (
              <>
                {heading(t("olderReceipts"))}
                {help(t("ownReceipts"))}
                {field(
                  t("receipts") + " · " + t("customer"),
                  serverQuery,
                  (value) => {
                    setServerQuery(value);
                    setServerSearched(false);
                    setServerReceipt(null);
                    setServerReceipts([]);
                    setServerCursor(null);
                  },
                )}
                {button(
                  t("olderReceipts"),
                  () =>
                    void run(async () => {
                      Keyboard.dismiss();
                      setServerReceipt(null);
                      setServerReceipts([]);
                      setServerCursor(null);
                      setServerSearched(false);
                      const page = await new PosnicApi(shop.baseUrl!).receipts(
                        shop,
                        serverQuery,
                      );
                      setServerReceipts(page.receipts);
                      setServerCursor(page.next);
                      setSearchedQuery(serverQuery);
                      setServerSearched(true);
                    }),
                  true,
                  busy || shop.mode === "training" || !shop.baseUrl,
                )}
                {serverSearched &&
                  !serverReceipts.length &&
                  help(
                    t(searchedQuery.trim() ? "receiptNotFound" : "noReceipts"),
                  )}
              </>
            )}
            {serverReceipt ? (
              <>
                <Text
                  selectable
                  accessibilityRole="header"
                  style={[styles.heading, styles.reference]}
                >
                  {serverReceipt.receipt}
                </Text>
                {serverReceipt.pendingRefund &&
                  (!serverReceipt.returnJournal ||
                    !serverReceipt.returnIds) && (
                    <View
                      accessibilityRole="alert"
                      style={styles.refundWarning}
                    >
                      {serverReceipt.pendingRefund.replacement && (
                        <Text style={styles.body}>{t("exchangeWait")}</Text>
                      )}
                      <Text style={[styles.body, { color: palette.danger }]}>
                        {t("refundCheckWarning")}
                      </Text>
                      {serverReceipt.method !== "cash" && (
                        <Text style={styles.body}>{t("refundSafety")}</Text>
                      )}
                    </View>
                  )}
                {!!serverReceipt.billNumber && (
                  <Text
                    selectable
                    testID="bill-reference"
                    style={[styles.help, styles.reference]}
                  >
                    {serverReceipt.billNumber}
                  </Text>
                )}
                {help(
                  receiptTime(serverReceipt, locale, {
                    dateStyle: "medium",
                    timeStyle: "long",
                  }),
                )}
                {serverReceipt.salesperson &&
                  row(t("salesperson"), serverReceipt.salesperson.name)}
                {serverReceipt.receiptNote && help(serverReceipt.receiptNote)}
                {serverReceipt.lines.map((line, index) => (
                  <View key={index}>
                    {line.receiptNote && help(line.receiptNote)}
                    {!!line.itemSavings &&
                      row(
                        t("itemDiscount"),
                        formatMoney(
                          line.itemSavings,
                          serverReceipt.currency,
                          locale,
                        ),
                      )}
                    {!!line.saleSavings &&
                      row(
                        t("saleDiscount"),
                        formatMoney(
                          line.saleSavings,
                          serverReceipt.currency,
                          locale,
                        ),
                      )}
                    {row(
                      line.name +
                        " × " +
                        line.quantity +
                        (line.unit ? " " + line.unit : "") +
                        (line.originalPrice != null
                          ? " · " +
                            formatMoney(
                              line.originalPrice,
                              serverReceipt.currency,
                              locale,
                            ) +
                            " → " +
                            formatMoney(
                              line.price,
                              serverReceipt.currency,
                              locale,
                            )
                          : ""),
                      formatMoney(
                        line.amount ?? Math.round(line.price * line.quantity),
                        serverReceipt.currency,
                        locale,
                      ),
                    )}
                    {!serverReceipt.availabilityStale &&
                      !serverReceipt.pendingRefund &&
                      !!serverReceipt.returnJournal &&
                      !!serverReceipt.returnIds?.length &&
                      line.returnableQuantity !== undefined &&
                      Number.isSafeInteger(line.quantity) &&
                      line.returnableQuantity <= line.quantity &&
                      help(
                        t("returnableUnits") +
                          " · " +
                          line.returnableQuantity +
                          (line.unit ? " " + line.unit : ""),
                      )}
                  </View>
                ))}
                {row(
                  t("total"),
                  formatMoney(
                    serverReceipt.total,
                    serverReceipt.currency,
                    locale,
                  ),
                )}
                {serverReceipt.tax > 0 &&
                  row(
                    t("tax"),
                    formatMoney(
                      serverReceipt.tax,
                      serverReceipt.currency,
                      locale,
                    ),
                  )}
                {/* A replacement is booked at full value. Only the exchange
                    confirmation knows the net cash paid or returned. */}
                {help(
                  t(
                    serverReceipt.exchangeReturn
                      ? "replacement"
                      : serverReceipt.method,
                  ),
                )}
                {serverReceipt.verifiedUpi &&
                  help(
                    t("providerVerified") + " · " + serverReceipt.verifiedUpi,
                  )}
                {serverReceipt.tenders?.map((r, i) => (
                  <View key={i}>
                    {row(
                      r.label,
                      formatMoney(r.applied, serverReceipt.currency, locale),
                    )}
                    {!!r.change &&
                      row(
                        t("change"),
                        formatMoney(r.change, serverReceipt.currency, locale),
                      )}
                  </View>
                ))}
                {serverReceipt.method === "split" &&
                  serverReceipt.cashAmount != null &&
                  serverReceipt.upiAmount != null && (
                    <>
                      {row(
                        t("cash"),
                        formatMoney(
                          serverReceipt.cashAmount,
                          serverReceipt.currency,
                          locale,
                        ),
                      )}
                      {row(
                        t("upi"),
                        formatMoney(
                          serverReceipt.upiAmount,
                          serverReceipt.currency,
                          locale,
                        ),
                      )}
                      {!serverReceipt.verifiedUpi && help(t("unverified"))}
                    </>
                  )}
                {!serverReceipt.exchangeReturn &&
                  serverReceipt.method === "cash" &&
                  serverReceipt.received != null &&
                  serverReceipt.change != null && (
                    <>
                      {row(
                        t("cashReceived"),
                        formatMoney(
                          serverReceipt.received,
                          serverReceipt.currency,
                          locale,
                        ),
                      )}
                      {row(
                        t("change"),
                        formatMoney(
                          serverReceipt.change,
                          serverReceipt.currency,
                          locale,
                        ),
                      )}
                    </>
                  )}
                {serverReceipt.exchangeReturn &&
                  help(
                    t("exchangeTitle") +
                      " · " +
                      serverReceipt.exchangeFor +
                      " · " +
                      serverReceipt.exchangeReturn,
                  )}
                {shop.baseUrl && (
                  <CashReturnPanel
                    key={JSON.stringify([
                      shop.baseUrl,
                      shop.id,
                      shop.staffId,
                      shop.branchId,
                      serverReceipt.returnJournal,
                    ])}
                    receipt={serverReceipt}
                    invalidateResults={() => {
                      // A confirmation may have committed even if the reply was lost.
                      // Keep the receipt and retry details, but hide the old balance.
                      setServerReceipt((current) =>
                        current === serverReceipt
                          ? { ...current, availabilityStale: true }
                          : current,
                      );
                      setServerReceipts([]);
                      setServerCursor(null);
                      setServerSearched(false);
                    }}
                    snapshotVersion={shop.snapshotVersion}
                    search={
                      serverReceipt.canExchange &&
                      shop.permissions.sell &&
                      shop.paymentMethods?.includes("cash")
                        ? async (search) =>
                            (await repo!.catalogue({ search, limit: 24 })).items
                        : undefined
                    }
                    base={shop.baseUrl}
                    t={t}
                    run={run}
                    money={(n) =>
                      formatMoney(n, serverReceipt.currency, locale)
                    }
                    help={help}
                    field={field}
                    button={button}
                  />
                )}
                {button(t("back"), navigateBack)}
              </>
            ) : (
              <>
                {serverReceipts.map((receipt) => (
                  <Pressable
                    key={receipt.id}
                    style={styles.menu}
                    accessibilityRole="button"
                    accessibilityLabel={receipt.receipt}
                    accessibilityHint={
                      receipt.returnIds?.length
                        ? t("recordedReturns") +
                          " · " +
                          receipt.returnIds.length
                        : undefined
                    }
                    onPress={() => setServerReceipt(receipt)}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.body, styles.reference]}>
                        {receipt.receipt}
                      </Text>
                      {!!receipt.billNumber && (
                        <Text style={[styles.help, styles.reference]}>
                          {receipt.billNumber}
                        </Text>
                      )}
                      {!!receipt.returnIds?.length &&
                        help(
                          t("recordedReturns") +
                            " · " +
                            receipt.returnIds.length,
                        )}
                      <Text style={styles.small}>
                        {detailLabel(
                          receiptTime(receipt, locale),
                          receipt.customer,
                        )}
                      </Text>
                    </View>
                    <Text style={styles.value}>
                      {formatMoney(receipt.total, receipt.currency, locale)}
                    </Text>
                  </Pressable>
                ))}
                {serverCursor &&
                  button(
                    t("next"),
                    () =>
                      void run(async () => {
                        const page = await new PosnicApi(
                          shop.baseUrl!,
                        ).receipts(shop, searchedQuery, serverCursor);
                        setServerReceipts(page.receipts);
                        setServerCursor(page.next);
                        scrollRef.current?.scrollTo({ y: 0, animated: true });
                      }),
                    false,
                    busy,
                  )}
              </>
            )}
          </>
        );
      case "offlineData":
        return (
          <>
            {back("connection")}
            {heading(t("offlineData"))}
            <View style={styles.profileCard}>
              <View style={{ flex: 1 }}>
                {row(t("catalogue"), String(state.catalogue.count))}
                {row(t("receipts"), String(state.sales.length))}
                {row(
                  t("productImages"),
                  imageReadyCount + " / " + state.catalogue.imageCount,
                )}
                {row(t("pending"), String(pendingCount))}
                {reviewCount > 0 && row(t("review"), String(reviewCount))}
                {diskUsage &&
                  row(
                    t("appStorage"),
                    new Intl.NumberFormat(locale, {
                      maximumFractionDigits: 1,
                    }).format(diskUsage.used / 1048576) + " MB",
                  )}
                {diskUsage &&
                  row(
                    t("freeStorage"),
                    new Intl.NumberFormat(locale, {
                      maximumFractionDigits: 1,
                    }).format(diskUsage.available / 1048576) + " MB",
                  )}
              </View>
            </View>
            {state.catalogueUpdatedAt &&
              help(
                t("catalogue") +
                  " · " +
                  new Date(state.catalogueUpdatedAt).toLocaleString(locale),
              )}
            {help(t("protectedData"))}
            {diskUsage &&
              diskUsage.available < 100 * 1048576 &&
              message(t("storageLow"))}
            {message(
              t("offlineUntil") +
                ": " +
                new Date(shop.offlineUntil).toLocaleString(locale),
            )}
            {Date.parse(shop.offlineUntil) <= Date.now() &&
              message(t("grantExpired"))}
            {help(
              t("historyPolicy") +
                ": " +
                (shop.historyPolicy?.days ?? 90) +
                " / " +
                (shop.historyPolicy?.maxReceipts ?? 10000),
            )}
            {menu("refresh-cw", t("connection"), "connection")}
            {menu("printer", t("printer"), "printer")}
          </>
        );
      case "printAttention":
        return (
          <>
            {back("connection")}
            {heading(t("printCheckPaper"))}
            {help(t("printUnknown"))}
            {directJobs.filter(printNeedsAttention).map((job) => {
              const sale = state.sales.find((s) => s.id === job.saleId);
              if (!sale) return null;
              return (
                <Pressable
                  key={job.id}
                  accessibilityRole="button"
                  accessibilityLabel={sale.receipt}
                  style={styles.menu}
                  onPress={() => {
                    receiptOrder.current = state.sales.map((s) => s.id);
                    setLastSale(sale);
                    setReceiptDetails(true);
                    go("done");
                  }}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.body, styles.reference]}>
                      {sale.receipt}
                    </Text>
                    <Text style={styles.small}>
                      {job.printer.name} ·{" "}
                      {new Date(job.updatedAt).toLocaleString(locale)}
                    </Text>
                  </View>
                  {icon("chevron-right")}
                </Pressable>
              );
            })}
            {menu("printer", t("printer"), "printer")}
          </>
        );
      case "serverSettings":
        return (
          <Connections
            shop={shop}
            repo={repo}
            t={t}
            travelIntent={travelIntent}
            branches={branchRequested}
            internet={internetRequested}
            wifi={wifiRequested}
            colors={palette}
            back={() => {
              setInternetRequested(false);
              go("sell");
            }}
            apply={async (
              data,
              loginName,
              signal,
              authorization,
              approvedBranch,
              existingProof,
              parkBaskets,
            ) => {
              if (actionLock.current) throw Error("signOutSyncing");
              actionLock.current = true;
              let ownsSync = false;
              try {
                const deadline = Date.now() + 30000;
                while (
                  syncLock.current &&
                  Date.now() < deadline &&
                  !signal.aborted
                )
                  await new Promise((resolve) => setTimeout(resolve, 100));
                if (signal.aborted) throw Error("authorizationCancelled");
                if (syncLock.current) throw Error("signOutSyncing");
                syncLock.current = true;
                ownsSync = true;
                const previous = await vault.account();
                const branchChanged = shop.branchId !== data.shop.branchId;
                const local = isLocalServer(data.shop.baseUrl!);
                const proof =
                  existingProof ??
                  previous?.travel?.visits.find(
                    (v) =>
                      v.token === data.token &&
                      v.branchId === data.shop.branchId &&
                      v.server === data.shop.baseUrl,
                  )?.proof ??
                  (local
                    ? await new PosnicApi(data.shop.baseUrl!).registerTill(
                        data.shop,
                        data.token,
                      )
                    : undefined);
                if (signal.aborted) throw Error("authorizationCancelled");
                const currentAccount = {
                  token: data.token,
                  username: loginName,
                  password: "",
                  server: data.shop.baseUrl!,
                  cloudAuthorization:
                    authorization ??
                    (!branchChanged ? previous?.cloudAuthorization : undefined),
                };
                const visit = visitFor(data.shop, currentAccount, proof);
                const travel = rememberVisit(
                  previous?.travel,
                  data.shop,
                  visit,
                );

                if (
                  branchChanged &&
                  ((!authorization && !proof) ||
                    approvedBranch !== data.shop.branchId)
                )
                  throw Error("connectionWrongShop");
                const saveAccount = branchChanged
                  ? vault.remember.bind(vault)
                  : vault.rememberConnection.bind(vault);
                await saveAccount({
                  proof,
                  travel,
                  token: data.token,
                  username: loginName,
                  password: "",
                  server: data.shop.baseUrl!,
                  ...(authorization
                    ? { cloudAuthorization: authorization }
                    : {}),
                });
                try {
                  await repo.switchConnection(
                    data.shop,
                    data.items,
                    approvedBranch,
                    proof ? data.shop.baseUrl : undefined,
                    parkBaskets,
                  );
                } catch (error) {
                  if (previous) await vault.remember(previous);
                  else await vault.clear();
                  throw error;
                }
                if (branchChanged || shop.baseUrl !== data.shop.baseUrl) {
                  setLastSale(null);
                  setServerReceipts([]);
                  setServerReceipt(null);
                  setServerCursor(null);
                  setServerQuery("");
                  setReceiptQuery("");
                  setSearchedQuery("");
                  setServerSearched(false);
                  setAmount("");
                  setNote("");
                  setStaffNote("");
                  setEditingStaffNote(false);
                  setName("");
                  setPhone("");
                  setItemPrice("");
                  setItemCode("");
                  setCode("");
                  setCash("");
                  setAccountId(undefined);
                  setReference("");
                  setChecked(false);
                  setCatalogueView(null);
                  setFavouritesOnly(false);
                  setItemPage(0);
                  setQuantityItem(null);
                  setQuantityLine(null);
                  itemQueue.current = [];
                }
                setServer(data.shop.baseUrl!);
                setUsername(loginName);
                setPassword("");
                setConnectionError("");
                setQuery("");
                setCategory("");
                // Load both before leaving connection settings. Publishing Sell
                // across an await can start the sync effect while we own its lock.
                const [nextState, nextJobs] = await Promise.all([
                  repo.load(),
                  repo.directPrintJobs(),
                ]);
                setState(nextState);
                setDirectJobs(nextJobs);
                setInternetRequested(false);
                go("sell");
                manualChoice.current = !travelIntent;
                if (parkBaskets) setNotice("keepBaskets");
                else if (travelIntent) setNotice("travelConnected");
              } finally {
                if (ownsSync) syncLock.current = false;
                actionLock.current = false;
              }
            }}
          />
        );
      case "connection":
        return (
          <>
            {back("more")}
            {heading(t("connection"))}
            {shop.mode === "live" &&
              menu("server", t("serverSettings"), "serverSettings")}
            {message(
              shop.mode === "training"
                ? t("trainingHelp")
                : (shop.baseUrl ?? ""),
            )}
            {row(
              t("synced"),
              String(
                state.sales.filter((s) => !s.training && s.sync === "synced")
                  .length,
              ),
            )}
            {shop.mode === "training" ? (
              row(t("receipts"), String(state.sales.length))
            ) : shop.capabilities.cloudDelivery ? (
              <>
                {row(
                  t("cloudReceived"),
                  String(
                    state.sales.filter((sale) => sale.cloudReceivedAt).length,
                  ),
                )}
                {help(t("cloudReceiptHelp"))}
              </>
            ) : (
              help(t("serverAcceptance"))
            )}
            {menu(
              "database",
              t("offlineData"),
              "offlineData",
              String(state.catalogue.count) + " · " + t("items"),
            )}
            {directJobs.some(printNeedsAttention) &&
              menu(
                "alert-circle",
                t("printCheckPaper"),
                "printAttention",
                String(directJobs.filter(printNeedsAttention).length),
              )}
            {row(t("pending"), String(pendingCount))}
            {row(t("review"), String(reviewCount))}
            {help(t("offlineReady"))}
            {help(t("wifiFirst"))}
            {connectionError &&
              message(describeConnection(t, connectionError, shop.baseUrl))}
            {button(
              t(syncing ? "reconnecting" : "syncNow"),
              () => void syncNow(true),
              true,
              shop.mode === "training" || syncing,
            )}
            {showRetryHelp && help(t("keepSelling"))}
            {state.outbox.map((entry) => {
              const sale = state.sales.find((s) => s.id === entry.saleId);
              return (
                <Pressable
                  key={entry.id}
                  style={styles.menu}
                  accessibilityRole="button"
                  disabled={!sale}
                  onPress={() => {
                    if (sale) {
                      receiptOrder.current = state.sales.map((s) => s.id);
                      setLastSale(sale);
                      setReceiptDetails(true);
                      go("done");
                    }
                  }}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={styles.body}>
                      {sale?.receipt ?? entry.saleId}
                    </Text>
                    <Text style={styles.small}>
                      {t(entry.state)}
                      {entry.error ? " · " + t(entry.error) : ""}
                    </Text>
                  </View>
                  {sale && (
                    <Text style={styles.value}>{money(sale.total)}</Text>
                  )}
                </Pressable>
              );
            })}
          </>
        );
      case "printer": {
        const current = selectedCounter(shop, state.settings);
        const pick = counterOptions?.find((c) => c.id === counterId);
        const refreshCounters = () =>
          void run(async () => {
            if (checkingCounter) return;
            if (!shop.baseUrl) throw Error("networkError");
            const ticket = ++counterRun.current;
            const choices = await new PosnicApi(shop.baseUrl).receiptCounters(
              shop.branchId,
            );
            if (ticket !== counterRun.current) return;
            setCounterOptions(choices);
            setCounterId(choices.find((c) => c.id === current?.id)?.id ?? "");
            if (!choices.length) throw Error("counterUnavailable");
          });
        const check = async () => {
          if (!pick || !shop.baseUrl || checkingCounter) return;
          const ticket = ++counterRun.current;
          const active = () => ticket === counterRun.current;
          setCheckingCounter(true);
          setError("");
          try {
            const ok = await new PosnicApi(shop.baseUrl).checkCounter(
              pick.id,
              active,
            );
            if (!ok || !active()) return;
            await repo.selectCounter(counterScope(shop), pick);
            if (active()) {
              await refresh();
              setCounterOptions(null);
            }
          } catch {
            if (active()) setError("counterUnavailable");
          } finally {
            if (active()) setCheckingCounter(false);
          }
        };
        return (
          <>
            {back("more")}
            {heading(t("printer"))}
            {help(
              t(
                !shop.receiptProfile
                  ? "receiptDesignMissing"
                  : shop.receiptProfile.assetsComplete
                    ? "receiptDesignReady"
                    : "receiptDesignAssets",
              ),
            )}
            {(
              [
                "system",
                "till",
                ...(directPrinterAvailable ? ["bluetooth" as const] : []),
              ] as const
            ).map((value) => (
              <Pressable
                key={value}
                accessibilityRole="radio"
                aria-checked={state.settings.printer === value}
                accessibilityState={{
                  checked: state.settings.printer === value,
                  disabled:
                    checkingCounter ||
                    (value === "till" && !shop.capabilities.tillPrint),
                }}
                disabled={
                  checkingCounter ||
                  (value === "till" && !shop.capabilities.tillPrint)
                }
                style={[
                  styles.menu,
                  value === "till" &&
                    !shop.capabilities.tillPrint &&
                    styles.disabled,
                ]}
                onPress={() =>
                  value === "till" && shop.capabilities.receiptCounters
                    ? refreshCounters()
                    : void run(async () => {
                        counterRun.current++;
                        setCheckingCounter(false);
                        setCounterOptions(null);
                        await repo.settings({
                          ...state.settings,
                          printer: value,
                        });
                      })
                }
              >
                <View style={{ flex: 1 }}>
                  <Text style={styles.body}>
                    {t(
                      value === "bluetooth"
                        ? "directReceiptPrinter"
                        : value === "system"
                          ? "systemPrinter"
                          : "tillPrinter",
                    )}
                  </Text>
                  {value === "till" && !shop.capabilities.tillPrint && (
                    <Text style={styles.small}>{t("unavailable")}</Text>
                  )}
                </View>
                {state.settings.printer === value ? icon("check") : null}
              </Pressable>
            ))}
            {shop.capabilities.receiptCounters &&
              shop.permissions.receiptPrint && (
                <>
                  {state.settings.printer === "till" &&
                    help(current?.name ?? t("selectCounter"))}
                  {checkingCounter ? (
                    <>
                      {help(t("printWaiting"))}
                      {button(t("cancel"), () => {
                        counterRun.current++;
                        setCheckingCounter(false);
                      })}
                    </>
                  ) : (
                    counterOptions && (
                      <>
                        <CounterChoice
                          label={t("selectCounter")}
                          searchLabel={t("counterSearch")}
                          empty={t("selectCounter")}
                          options={counterOptions}
                          value={counterId}
                          select={setCounterId}
                          colors={palette}
                        />
                        {button(
                          t("checkCounter"),
                          () => void check(),
                          true,
                          !pick,
                        )}
                        {button(t("refresh"), refreshCounters)}
                      </>
                    )
                  )}
                </>
              )}
            {state.settings.printer === "bluetooth" && (
              <>
                {help(t("directPrinterHelp"))}
                {state.settings.directPrinter &&
                  message(state.settings.directPrinter.name)}
                {button(
                  t("pairedPrinters"),
                  () =>
                    void run(async () => setPrinters(await pairedPrinters())),
                )}
                {button(
                  t("usbPrinters"),
                  () => void run(async () => setPrinters(await usbPrinters())),
                )}
                {printers.map((printer) => (
                  <View key={printer.address}>
                    {button(
                      printer.name,
                      () =>
                        void run(async () =>
                          repo.settings({
                            ...state.settings,
                            directPrinter: {
                              ...(await authorizeDirectPrinter(printer)),
                              width: state.settings.directPrinter?.width ?? 384,
                            },
                          }),
                        ),
                    )}
                  </View>
                ))}
                <View style={styles.row}>
                  {[384, 576].map((width) => (
                    <View key={width} style={{ flex: 1 }}>
                      {button(
                        width === 384 ? "58 mm" : "80 mm",
                        () =>
                          void run(async () => {
                            if (!state.settings.directPrinter)
                              throw new Error("deviceUnavailable");
                            await repo.settings({
                              ...state.settings,
                              directPrinter: {
                                ...state.settings.directPrinter,
                                width: width as 384 | 576,
                              },
                            });
                          }),
                        state.settings.directPrinter?.width === width,
                      )}
                    </View>
                  ))}
                </View>
                {state.settings.directPrinter && (
                  <>
                    <View style={styles.row}>
                      <Text style={[styles.body, { flex: 1 }]}>
                        {t("cashDrawer")}
                      </Text>
                      <Switch
                        accessibilityLabel={t("cashDrawer")}
                        value={
                          state.settings.directPrinter.cashDrawer !== undefined
                        }
                        disabled={shop.permissions.receiptPrint !== true}
                        onValueChange={(enabled) =>
                          void run(() =>
                            repo.settings({
                              ...state.settings,
                              directPrinter: {
                                ...state.settings.directPrinter!,
                                cashDrawer: enabled ? 0 : undefined,
                              },
                            }),
                          )
                        }
                      />
                    </View>
                    {help(t("cashDrawerHelp"))}
                    {state.settings.directPrinter.cashDrawer !== undefined && (
                      <View style={styles.row}>
                        {([0, 1] as const).map((pin) => (
                          <View key={pin} style={{ flex: 1 }}>
                            {button(
                              t("drawerPin") + " " + (pin === 0 ? "2" : "5"),
                              () =>
                                void run(() =>
                                  repo.settings({
                                    ...state.settings,
                                    directPrinter: {
                                      ...state.settings.directPrinter!,
                                      cashDrawer: pin,
                                    },
                                  }),
                                ),
                              state.settings.directPrinter?.cashDrawer === pin,
                            )}
                          </View>
                        ))}
                      </View>
                    )}
                  </>
                )}
              </>
            )}
            {help(t("printSystemHelp"))}
            <View style={styles.row}>
              <Text style={[styles.body, { flex: 1 }]}>{t("autoPrint")}</Text>
              <Switch
                value={state.settings.autoPrint}
                disabled={shop.permissions.receiptPrint !== true}
                onValueChange={(value) =>
                  void run(() =>
                    repo.settings({ ...state.settings, autoPrint: value }),
                  )
                }
              />
            </View>
            {button(
              t("testPrint"),
              () =>
                void run(async () => {
                  if (state.settings.printer === "bluetooth") {
                    await testDirect(
                      state.settings,
                      shop.name + "\n" + t("testPrint"),
                    );
                    setNotice("printCheckPaper");
                  } else {
                    await printTest(shop, state.settings, t);
                    if (state.settings.printer === "till")
                      setNotice("printQueued");
                  }
                }),
              false,
              checkingCounter || shop.permissions.receiptPrint !== true,
            )}
          </>
        );
      }
      case "pin":
        return (
          <>
            {back("more")}
            {heading(t("setPin"))}
            {busy && (
              <View accessibilityRole="progressbar">
                <ActivityIndicator color={palette.accent} />
                {help(t("pinSetupWorking"))}
              </View>
            )}
            {help(t("pinHelp"))}
            {field(
              t("pin"),
              pin,
              (value) =>
                setPin(normalizeDigits(value).replace(/\D/g, "").slice(0, 6)),
              { numeric: true, secret: true },
            )}
            {field(
              t("confirmPin"),
              pinConfirm,
              (value) =>
                setPinConfirm(
                  normalizeDigits(value).replace(/\D/g, "").slice(0, 6),
                ),
              { numeric: true, secret: true },
            )}
            {button(
              t("save"),
              () =>
                void run(async () => {
                  if (pin !== pinConfirm) throw new Error("pinMismatch");
                  try {
                    await vault.enroll(pin);
                  } catch (error) {
                    if (
                      error instanceof Error &&
                      error.message === "pinTimeout"
                    )
                      throw Error("pinSetupTimeout");
                    throw error;
                  }
                  setPinEnabled(true);
                  setPin("");
                  setPinConfirm("");
                  go("sell");
                }),
              true,
              pin.length < 4 || pinConfirm.length < 4,
            )}
          </>
        );
      case "devices":
        return (
          <>
            {back("more")}
            {heading(t("devices"))}
            {help(t("deviceSetupHelp"))}
            {deviceOptions(shop).map((device) => (
              <React.Fragment key={device.id}>
                {actionRow(
                  device.id === "camera" || device.id === "hid"
                    ? "maximize"
                    : device.id === "till-print"
                      ? "printer"
                      : "smartphone",
                  t(device.label),
                  t(
                    device.id === "hid"
                      ? "externalScannerHelp"
                      : device.id === "camera"
                        ? "scan"
                        : "printSystemHelp",
                  ),
                  () => {
                    if (device.id === "camera") go("scanner");
                    else if (device.id === "hid") go("externalScanner");
                    else
                      void run(async () => {
                        await repo.settings({
                          ...state.settings,
                          printer:
                            device.id === "till-print" ? "till" : "system",
                        });
                        go("printer");
                      });
                  },
                  !device.enabled,
                  "device-" + device.id,
                )}
              </React.Fragment>
            ))}
            {help(t("printSystemHelp"))}
            {heading(t("paymentDevices"))}
            {help(t("unavailable"))}
          </>
        );
      case "externalScanner":
        return (
          <>
            {back("devices")}
            {heading(t("externalScanner"))}
            {help(t("externalScannerHelp"))}
            {help(t(scannerFocused ? "scannerReady" : "scannerPaused"))}
            <TextInput
              ref={scannerInput}
              testID="scanner-input"
              accessibilityLabel={t("externalScanner")}
              style={styles.input}
              defaultValue=""
              autoFocus
              autoCorrect={false}
              autoCapitalize="none"
              showSoftInputOnFocus={false}
              blurOnSubmit={false}
              submitBehavior="submit"
              maxLength={513}
              onFocus={() => setScannerFocused(true)}
              onBlur={() => {
                setScannerFocused(false);
                scannerValue.current = "";
                scannerInput.current?.clear();
              }}
              onChangeText={(value) => {
                scannerValue.current = value;
              }}
              onSubmitEditing={(event) => {
                const scanned = event.nativeEvent.text || scannerValue.current;
                if (
                  !scans ||
                  (actionLock.current && !scanWriting.current) ||
                  locked ||
                  !scanned ||
                  AppState.currentState === "background"
                )
                  return;
                const value = scanned;
                scannerValue.current = "";
                scannerInput.current?.clear();
                setScanResult("");
                setBusy(true);
                scanWriting.current++;
                actionLock.current = true;
                setError("");
                void scans
                  .submit(value)
                  .then(async (name) => {
                    setScanResult(name);
                    await refresh();
                  })
                  .catch((error) =>
                    setError(
                      error instanceof Error ? error.message : "unknownError",
                    ),
                  )
                  .finally(() => {
                    scanWriting.current--;
                    if (!scanWriting.current) {
                      actionLock.current = false;
                      setBusy(false);
                    }
                  });
              }}
            />
            {button(t("resumeScanner"), () => scannerInput.current?.focus())}
            {!!scanResult && (
              <Text
                accessibilityLiveRegion="polite"
                style={styles.body}
                testID="scan-result"
              >
                {scanResult}
              </Text>
            )}
            {row(t("total"), money(sum.total))}
            {button(
              t("cart"),
              () => go("cart"),
              true,
              !state.cart.lines.length,
            )}
          </>
        );
      case "leaveTraining":
        return (
          <>
            {back("more")}
            {heading(t("leaveTraining"))}
            {help(t("clearPracticeHelp"))}
            {button(
              t("clearPractice"),
              () =>
                void run(async () => {
                  await repo.leaveTraining();
                  await vault.clear();
                  setPinEnabled(false);
                  setLastSale(null);
                  setQuery("");
                  setCategory("");
                  setAmount("");
                  setNote("");
                  setStaffNote("");
                  setEditingStaffNote(false);
                  go("sell");
                }),
              true,
            )}
            {button(t("cancel"), () => go("more"))}
          </>
        );
      default:
        return (
          <>
            {shop.permissions.sell && (
              <>
                <Text accessibilityRole="header" style={styles.menuTitle}>
                  {t("sell")}
                </Text>
                <View style={styles.menuGroup}>
                  {menu(
                    "pause-circle",
                    t("held"),
                    "held",
                    String(state.held.length),
                  )}
                  {menu("grid", t("code"), "code")}
                </View>
              </>
            )}
            {(shop.permissions.itemWrite ||
              (shop.mode === "live" && shop.capabilities.inventory)) && (
              <>
                <Text accessibilityRole="header" style={styles.menuTitle}>
                  {t("items")}
                </Text>
                <View style={styles.menuGroup}>
                  {shop.permissions.itemWrite &&
                    menu("package", t("newItem"), "item")}
                  {shop.mode === "live" &&
                    shop.capabilities.inventory &&
                    menu("layers", t("inventory"), "inventory")}
                </View>
              </>
            )}
            <View style={styles.menuGroup}>
              {menu("printer", t("printer"), "printer")}
              {menu("cpu", t("devices"), "devices")}
              {menu("refresh-cw", t("connection"), "connection")}
              {menu("database", t("offlineData"), "offlineData")}
            </View>
            <Text accessibilityRole="header" style={styles.menuTitle}>
              {t("settings")} · {shop.staffName}
            </Text>
            <View style={styles.menuGroup}>
              {menu(
                "globe",
                t("language"),
                "language",
                languages.find((l) => l.code === locale)?.name,
              )}
              {menu("lock", t("setPin"), "pin")}
              {shop.mode === "live" &&
                shop.baseUrl &&
                shop.capabilities.aiAssist &&
                menu("zap", "AI Assist", "aiAssistSettings", t("settings"))}
            </View>
            {pinEnabled && button(t("lockNow"), lock)}
            {button(
              t("privacyPolicy"),
              () =>
                void run(() =>
                  Linking.openURL(
                    "https://github.com/Posnic/Mobile-App/blob/main/docs/PRIVACY.md",
                  ),
                ),
            )}
            {button(
              t("deleteAccountRequest"),
              () =>
                void run(() =>
                  Linking.openURL(
                    "https://github.com/Posnic/Mobile-App/blob/main/docs/PRIVACY.md#access-deletion-and-account-requests",
                  ),
                ),
            )}

            {button(t("switchUser"), () => setConfirmSignOut(true))}
            {shop.mode === "training" && help(t("trainingHelp"))}
            {shop.mode === "training" &&
              menu("log-out", t("leaveTraining"), "leaveTraining")}
          </>
        );
    }
  }
  const navs: { target: Screen; label: string; glyph: IconName }[] = [
    {
      target: "sell",
      label:
        shop && !shop.permissions.sell && shop.capabilities.inventory
          ? "inventory"
          : "sell",
      glyph:
        shop && !shop.permissions.sell && shop.capabilities.inventory
          ? "package"
          : "shopping-cart",
    },
    { target: "receipts", label: "receipts", glyph: "file-text" },
    { target: "more", label: "tillMenu", glyph: "menu" },
  ];
  if (draft && shop && !locked) {
    const due =
      draft.payment.method === "split" ? draft.payment.upiAmount : draft.total;
    return (
      <SafeAreaView style={styles.safe} edges={["top", "bottom"]}>
        <ScrollView contentContainerStyle={styles.content}>
          {heading(
            shop.razorpay?.test
              ? "Razorpay · " + t("testMode")
              : "Razorpay UPI",
          )}
          <Text style={styles.amount}>{money(due)}</Text>
          {draft.payment.method === "split" &&
            row(t("cash"), money(draft.payment.cashAmount))}
          {qr && qr.expires * 1000 > Date.now() && (
            <View style={styles.qr}>
              <Image
                accessibilityLabel="Razorpay UPI QR"
                style={{ width: 256, height: 256 }}
                resizeMode="contain"
                key={qr.image}
                source={{ uri: qr.image }}
                onLoad={() => setQrImageFailed(false)}
                onError={() => {
                  setQrImageFailed(true);
                  // Remove the failed image so a retry can load the same URL.
                  setQr((current) =>
                    current?.image === qr.image ? null : current,
                  );
                }}
              />
            </View>
          )}
          {qrImageFailed && !qrError ? (
            <View style={styles.message}>
              <Text accessibilityRole="alert" style={styles.body}>
                {t("qrImageError")}
              </Text>
            </View>
          ) : (
            message(
              qrError ? t("qrUnknown") : qr ? t("qrWaiting") : t("qrChecking"),
            )
          )}
          {qrLogin ? (
            <>
              {heading(t("serverSignIn"))}
              {field(t("username"), username, setUsername)}
              {field(t("password"), password, setPassword, { secret: true })}
              {error && message(t(error))}
              {button(
                t("signIn"),
                () =>
                  void run(async () => {
                    const base = shop.baseUrl!;
                    const previous = await vault.accountFor(base);
                    if (previous?.proof) await verifiedToken(previous, base);
                    const data = await new PosnicApi(base).connect(
                      username,
                      password,
                      undefined,
                      false,
                    );
                    if (
                      data.shop.id !== draft.shopId ||
                      data.shop.branchId !== draft.branchId ||
                      data.shop.staffId !== draft.staffId
                    )
                      throw Error("permissionDenied");
                    const proof = await new PosnicApi(base).registerTill(
                      data.shop,
                      data.token,
                    );
                    const identity = {
                      server: base,
                      username,
                      password: "",
                      token: data.token,
                    };
                    await vault.rememberConnection({
                      ...identity,
                      proof,
                      travel: rememberVisit(
                        previous?.travel,
                        data.shop,
                        visitFor(data.shop, identity, proof),
                      ),
                    });
                    setPassword("");
                    // Sign-in verified the same shop, branch and cashier. Refresh
                    // suspended grants even if an older sync is still finishing.
                    setConnectionError((reason) =>
                      reason === "serverSignIn" ? "" : reason,
                    );
                    setSaleSyncPending(true);
                    setQrLogin(false);
                  }),
                true,
              )}
            </>
          ) : (
            <>
              {button(t("qrCheck"), () => void pollUpi(), true, checkingQr)}
              {button(
                t("qrCancel"),
                () => void pollUpi(true),
                false,
                checkingQr,
              )}
            </>
          )}
        </ScrollView>
      </SafeAreaView>
    );
  }
  // A background sync can change status between touch-down and release.
  // Keep the status chip visible and put transient details below payment actions.
  const keepCheckoutStable =
    ["cart", "payment", "cash", "card", "upi", "serverReceipts"].includes(
      screen,
    ) &&
    (!connectionError ||
      connectionError === "savedLocally" ||
      isUnreachable(connectionError));
  const connectionBanner = shop?.mode === "live" &&
    (connectionError ||
      (!!state?.outbox.length &&
        screen !== "item" &&
        screen !== "inventory")) && (
      <View style={styles.message} accessibilityLiveRegion="polite">
        <Text style={styles.small}>
          {verifiedArrival
            ? t("currentBranch") +
              " · " +
              shop.branchName +
              " · " +
              t("offlineWorking")
            : connectionError
              ? describeConnection(
                  t,
                  connectionError === "grantExpired" && screen === "item"
                    ? "itemAccessExpired"
                    : connectionError,
                  shop.baseUrl,
                )
              : ""}
          {isUnreachable(connectionError) &&
          shop.baseUrl &&
          isLocalServer(shop.baseUrl)
            ? " · " + t("localAddressHelp")
            : ""}
          {screen === "inventory" && isUnreachable(connectionError)
            ? " · " + t("inventoryOnlineConfirm")
            : ""}
          {screen !== "item" &&
            screen !== "inventory" &&
            !!state?.outbox.length && (
              <>
                {connectionError ? " · " : ""}
                {[
                  reviewCount > 0 &&
                    t("review") + " · " + reviewCount + " · " + t("connection"),
                  pendingCount > 0 && pendingCount + " " + t("waitingToSend"),
                  showRetryHelp && t("keepSelling"),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </>
            )}
        </Text>
      </View>
    );
  const labelAction = (
    glyph: IconName,
    title: string,
    onPress: () => void,
    testID?: string,
  ) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      testID={testID}
      onPress={onPress}
      disabled={busy}
      style={({ pressed }) => [
        styles.searchRow,
        {
          minHeight: 58,
          borderBottomWidth: 1,
          borderBottomColor: palette.line,
          gap: 12,
        },
        pressed && styles.pressed,
      ]}
    >
      <TillIcon name={glyph} color={palette.accent} size={19} />
      <Text style={[styles.body, { fontWeight: "600", flex: 1 }]}>{title}</Text>
      {icon("chevron-right", 17)}
    </Pressable>
  );
  const layout = (
    <SafeAreaView style={styles.safe} edges={["top", "bottom"]}>
      <StatusBar style={dark ? "light" : "dark"} />
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={
          Platform.OS === "ios"
            ? "padding"
            : Platform.OS === "android" && screen === "quick"
              ? "height"
              : undefined
        }
      >
        <View
          accessibilityElementsHidden={showLabelMenu}
          importantForAccessibility={
            showLabelMenu ? "no-hide-descendants" : "auto"
          }
          style={[styles.shell, rtl && { direction: "rtl" }]}
        >
          {(screen !== "quick" || locked) && (
            <View
              style={[
                styles.header,
                screen === "sell" && { borderBottomWidth: 0 },
                shop &&
                  !locked && {
                    paddingVertical: 6,
                    paddingHorizontal: 14,
                    minHeight: 48,
                  },
              ]}
            >
              <View style={{ flex: 1, minWidth: 0 }}>
                {(!shop ||
                  locked ||
                  (screen !== "sell" &&
                    screen !== "quick" &&
                    screen !== "cart")) && <Brand dark={dark} />}
                {shop?.mode === "live" &&
                !locked &&
                (screen === "sell" || screen === "quick") ? (
                  <Pressable
                    testID="branch-picker"
                    accessibilityRole="button"
                    accessibilityLabel={
                      t("switchBranch") + " · " + shop.branchName
                    }
                    hitSlop={6}
                    onPress={() => {
                      setBranchRequested(true);
                      go("serverSettings");
                    }}
                    style={{
                      flexDirection: "row",
                      gap: 4,
                      alignItems: "center",
                      minHeight: 32,
                    }}
                  >
                    {icon("shopping-bag", 18)}
                    <Text
                      numberOfLines={2}
                      style={[
                        styles.small,
                        {
                          fontSize: 15,
                          color: palette.ink,
                          fontWeight: "600",
                          flexShrink: 1,
                        },
                      ]}
                    >
                      {shop.branchName || shop.name}
                    </Text>
                    <TillIcon
                      name="chevron-down"
                      size={16}
                      color={palette.accent}
                    />
                  </Pressable>
                ) : (
                  <Text style={styles.small} numberOfLines={1}>
                    {shop
                      ? shop.name +
                        (shop.branchName !== shop.name
                          ? " · " + shop.branchName
                          : "")
                      : t("connect")}
                  </Text>
                )}
              </View>
              {!shop &&
                iconButton("globe", t("language"), () => go("language"))}
              {shop?.mode === "live" && !locked && (
                <View style={{ flexDirection: "row", gap: 4 }}>
                  {([true, false] as const).map((local) => (
                    <Pressable
                      key={String(local)}
                      testID={local ? "route-wifi" : "route-internet"}
                      accessibilityRole="button"
                      accessibilityLabel={
                        t("connection") +
                        " · " +
                        t(local ? "connectionWifi" : "connectionInternet")
                      }
                      accessibilityState={{
                        selected: isLocalServer(shop.baseUrl!) === local,
                      }}
                      aria-pressed={isLocalServer(shop.baseUrl!) === local}
                      onPress={() => {
                        if (
                          isLocalServer(shop.baseUrl!) === local &&
                          !connectionError
                        )
                          return;
                        setWifiRequested(local);
                        setInternetRequested(!local);
                        go("serverSettings");
                      }}
                      style={{
                        width: 44,
                        height: 44,
                        borderRadius: 14,
                        alignItems: "center",
                        justifyContent: "center",
                        backgroundColor:
                          isLocalServer(shop.baseUrl!) === local
                            ? palette.soft
                            : "transparent",
                        borderWidth: 1,
                        borderColor:
                          isLocalServer(shop.baseUrl!) === local
                            ? palette.accent
                            : palette.line,
                      }}
                    >
                      <TillIcon
                        name={local ? "wifi" : "globe"}
                        size={21}
                        color={
                          isLocalServer(shop.baseUrl!) === local
                            ? palette.accent
                            : palette.muted
                        }
                      />
                    </Pressable>
                  ))}
                </View>
              )}
              {shop && !locked && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("connection")}
                  onPress={() => go("connection")}
                  style={[
                    styles.status,
                    screen === "sell" && {
                      backgroundColor: "transparent",
                      paddingHorizontal: 0,
                    },
                    keepCheckoutStable && {
                      width: 112,
                      justifyContent: "center",
                    },
                  ]}
                >
                  <View
                    style={[
                      styles.statusDot,
                      {
                        backgroundColor:
                          connectionError ||
                          networkDisconnected ||
                          inventoryOffline ||
                          state?.outbox.length
                            ? palette.muted
                            : "#139672",
                      },
                    ]}
                  />
                  <Text
                    style={[
                      styles.statusText,
                      !!state?.outbox.length && { color: palette.muted },
                    ]}
                  >
                    {t(
                      shop.mode === "training"
                        ? "training"
                        : reviewCount > 0
                          ? "review"
                          : connectionError &&
                              connectionError !== "savedLocally"
                            ? verifiedArrival || isUnreachable(connectionError)
                              ? "offlineWorking"
                              : "review"
                            : state?.outbox.length
                              ? "pending"
                              : networkDisconnected || inventoryOffline
                                ? "offlineWorking"
                                : "ready",
                    )}
                  </Text>
                </Pressable>
              )}
            </View>
          )}
          {!keepCheckoutStable && connectionBanner}
          {error && state && !locked && (
            <View accessibilityRole="alert" style={styles.error}>
              <Text style={[styles.body, { color: palette.danger, flex: 1 }]}>
                {t(error)}
              </Text>
              {error === "noMatch" &&
                unmatchedBarcode &&
                state.shop?.permissions.itemWrite &&
                button(
                  t("newItem"),
                  () =>
                    void run(async () => {
                      const existing = await repo!.productDraft();
                      if (!existing)
                        await repo!.saveProductDraft({
                          id: Crypto.randomUUID(),
                          form: {
                            ...emptyProduct(),
                            barcode: unmatchedBarcode,
                          },
                          submitted: false,
                        });
                      setUnmatchedBarcode("");
                      setError("");
                      go("item");
                    }),
                )}
              {iconButton("x", t("dismiss"), () => setError(""))}
            </View>
          )}
          {notice && (
            <View accessibilityLiveRegion="polite" style={styles.message}>
              <Text style={styles.body}>{t(notice)}</Text>
            </View>
          )}
          <GestureScroll
            testID="screen-scroll"
            {...stockKeyboard(quickStockActive, screen === "externalScanner")}
            scrollRef={scrollRef}
            revealFields={
              screen === "inventory" ||
              (screen === "cart" && !!priceEdit) ||
              screen === "serverReceipts" ||
              screen === "item" ||
              shop?.permissions.sell === false
            }
            width={dimensions.width}
            rtl={rtl}
            canGoBack={screen !== "sell" && !locked}
            details={screen === "done" && receiptDetails && !locked}
            blocked={busy || locked}
            onNavigate={(action) =>
              action === "back" ? void navigateBack() : browseReceipt(action)
            }
            refreshControl={
              refreshable ? (
                <RefreshControl
                  refreshing={refreshingList}
                  enabled={!busy}
                  onRefresh={() => void refreshList()}
                  tintColor={palette.accent}
                  colors={[palette.accent]}
                />
              ) : undefined
            }
            contentContainerStyle={
              screen === "quick" || screen === "code"
                ? [
                    styles.content,
                    {
                      paddingHorizontal: dimensions.width <= 340 ? 12 : 18,
                      paddingVertical: 6,
                      paddingBottom: 6,
                      gap:
                        screen === "quick" &&
                        !keyboardOpen &&
                        dimensions.height >= 760
                          ? 12
                          : 6,
                    },
                  ]
                : screen === "sell"
                  ? [
                      styles.content,
                      {
                        paddingHorizontal: dimensions.width <= 340 ? 12 : 18,
                        paddingTop: 6,
                        gap: dimensions.height < 720 ? 7 : 10,
                      },
                    ]
                  : styles.content
            }
          >
            {content()}
            {keepCheckoutStable && connectionBanner}
          </GestureScroll>
          {screen === "cart" &&
            shop?.permissions.sell &&
            state &&
            !state.cart.tenderPlan &&
            !locked &&
            !priceEdit &&
            !keyboardOpen &&
            !!state.cart.lines.length && (
              <View style={styles.checkoutDock}>
                {saleTools()}
                {button(
                  t("charge") + " · " + money(sum.total),
                  startPayment,
                  true,
                  !state.cart.lines.length || sum.total <= 0,
                  "take-payment",
                )}
              </View>
            )}
          {screen === "quick" &&
            shop?.permissions.sell &&
            !locked &&
            repo &&
            state &&
            !state.cart.tenderPlan && (
              <View style={styles.checkoutDock}>
                <View style={styles.searchRow}>
                  {quickStandalone ? (
                    <Text style={{ color: palette.ink, flex: 1 }}>
                      {directCash
                        ? t("paymentLabel") + " · " + t("cash")
                        : t("paymentLabel")}
                    </Text>
                  ) : (
                    <View style={{ flex: 1 }}>
                      {button(
                        t("add"),
                        () => submitQuick("add"),
                        !quickStandalone,
                        !quickPrice,
                        "quick-add",
                      )}
                    </View>
                  )}
                  {!customOnly && !state.cart.lines.length && (
                    <View style={{ flex: 1 }}>
                      {button(
                        directCash
                          ? t("otherPayment")
                          : preferredQuick === "card" &&
                              shop.paymentMethods?.includes("card")
                            ? t("card")
                            : preferredQuick === "upi" && (account || gateway)
                              ? t("upi")
                              : t("charge"),
                        () => submitQuick("payment"),
                        !directCash,
                        !quickPrice,
                        "quick-payment",
                      )}
                    </View>
                  )}
                </View>
                {directCash ? (
                  <Pressable
                    testID="quick-record"
                    accessibilityRole="button"
                    accessibilityLabel={
                      t("recordSale") +
                      " · " +
                      t("cash") +
                      " " +
                      money(quickDue)
                    }
                    disabled={busy || !quickDue}
                    onPress={() => submitQuick("record")}
                    style={({ pressed }) => [
                      styles.checkoutButton,
                      (busy || !quickDue) && styles.disabled,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text style={[styles.checkoutLabel, { fontSize: 16 }]}>
                      {t("recordSale")}
                    </Text>
                    <Text style={styles.checkoutTotal}>{money(quickDue)}</Text>
                    <TillIcon
                      name="chevron-right"
                      size={18}
                      color={palette.onAccent}
                    />
                  </Pressable>
                ) : (
                  row(t("total"), money(quickDue))
                )}
              </View>
            )}
          {shop?.mode === "live" &&
            shop.permissions.sell &&
            !catalogueSearchActive &&
            shop.baseUrl &&
            shop.capabilities.aiAssist &&
            !locked &&
            screen === "sell" && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="AI Assist"
                testID="open-ai-assist"
                onPress={() => go("aiAssist")}
                style={{
                  alignSelf: "flex-end",
                  marginRight: 16,
                  marginVertical: 4,
                  padding: 12,
                  borderRadius: 24,
                  backgroundColor: palette.accent,
                }}
              >
                <TillIcon name="zap" size={21} color={palette.onAccent} />
              </Pressable>
            )}
          {shop?.permissions.sell &&
            state &&
            !state.cart.tenderPlan &&
            !locked &&
            !catalogueSearchActive &&
            screen === "sell" && (
              <View
                style={[
                  styles.checkoutDock,
                  // Reserve the action row while browsing a long list so that
                  // the first add cannot move the next item under the finger.
                  !state.cart.lines.length &&
                    (homeList
                      ? {
                          paddingVertical: 0,
                          paddingTop: 0,
                          paddingBottom: 0,
                        }
                      : { paddingTop: 58 }),
                ]}
              >
                {saleTools()}
                <Pressable
                  testID="view-cart"
                  accessibilityRole="button"
                  accessibilityLabel={
                    state.cart.lines.length
                      ? `${t("cart")} · ${money(sum.total)}`
                      : t("items") + " · 0 · " + money(0)
                  }
                  disabled={busy || !state.cart.lines.length}
                  onPress={() => go("cart")}
                  style={({ pressed }) => [
                    styles.checkoutButton,
                    !state.cart.lines.length && styles.checkoutEmpty,
                    pressed && styles.pressed,
                  ]}
                >
                  <TillIcon
                    name="shopping-cart"
                    size={21}
                    color={
                      state.cart.lines.length ? palette.onAccent : palette.muted
                    }
                  />
                  <Text
                    style={[
                      styles.checkoutLabel,
                      !state.cart.lines.length && { color: palette.muted },
                    ]}
                  >
                    {state.cart.lines.length
                      ? itemSummary(state.cart.lines)
                      : "0 " + t("items")}
                  </Text>
                  {!state.cart.lines.length && (
                    <Text
                      style={[
                        styles.buttonText,
                        { fontSize: 18, fontWeight: "700" },
                      ]}
                    >
                      {money(0)}
                    </Text>
                  )}
                  {!!state.cart.lines.length && (
                    <>
                      <Text style={styles.checkoutTotal}>
                        {money(sum.total)}
                      </Text>
                      <TillIcon
                        name="arrow-right"
                        size={20}
                        color={palette.onAccent}
                      />
                    </>
                  )}
                </Pressable>
              </View>
            )}
          {busy && (
            <View style={styles.busy}>
              <ActivityIndicator color={palette.accent} />
            </View>
          )}
          {shop && !locked && screen !== "quick" && (
            <View style={styles.nav}>
              {navs.map((nav) => {
                const selected =
                  screen === nav.target ||
                  (nav.target === "receipts" &&
                    screen === "done" &&
                    receiptDetails) ||
                  (nav.target === "sell" &&
                    !(screen === "done" && receiptDetails) &&
                    [
                      "cart",
                      "payment",
                      "cash",
                      "card",
                      "upi",
                      "quick",
                      "code",
                      "done",
                      "scanner",
                      "customer",
                    ].includes(screen));
                return (
                  <Pressable
                    key={nav.target}
                    accessibilityRole="tab"
                    aria-selected={selected}
                    accessibilityState={{ selected }}
                    accessibilityLabel={t(nav.label)}
                    onPress={() => go(nav.target)}
                    style={[styles.navItem, selected && styles.chipActive]}
                  >
                    <TillIcon
                      name={nav.glyph}
                      size={20}
                      color={selected ? palette.accent : palette.muted}
                    />
                    <Text
                      style={[
                        styles.navLabel,
                        selected && { color: palette.accent },
                      ]}
                    >
                      {t(nav.label)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          )}
        </View>
        {showLabelMenu && (
          <View
            accessibilityViewIsModal
            style={[
              StyleSheet.absoluteFill,
              {
                backgroundColor: "rgba(14,35,64,0.4)",
                justifyContent: "flex-end",
              },
              rtl && { direction: "rtl" },
            ]}
          >
            <Pressable
              accessible={false}
              style={StyleSheet.absoluteFill}
              onPress={dismissLabelMenu}
            />
            <View
              style={{
                backgroundColor: palette.paper,
                borderTopStartRadius: 24,
                borderTopEndRadius: 24,
                padding: 18,
                maxHeight: "85%",
              }}
            >
              <View style={styles.searchRow}>
                <Text
                  accessibilityRole="header"
                  style={[styles.heading, { fontSize: 22, flex: 1 }]}
                >
                  {t("addSale")}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("close")}
                  onPress={dismissLabelMenu}
                  style={{
                    width: 44,
                    height: 44,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  {icon("x")}
                </Pressable>
              </View>
              <ScrollView
                keyboardShouldPersistTaps="handled"
                style={{ flexGrow: 0 }}
              >
                {busy && <ActivityIndicator color={palette.accent} />}
                {error && help(t(error))}
                {!labelText ? (
                  <>
                    {shop?.permissions.quickSale &&
                      labelAction(
                        "plus-circle",
                        t("customAmount"),
                        () => {
                          dismissLabelMenu();
                          startAmount(true);
                        },
                        "custom-amount",
                      )}
                    <Text
                      style={[styles.small, { marginTop: 14, fontSize: 14 }]}
                    >
                      {t("lookupLabel")}
                    </Text>
                    {labelAction("camera", t("photoTake"), () =>
                      chooseLabel("camera"),
                    )}
                    {labelAction("image", t("labelGallery"), () =>
                      chooseLabel("gallery"),
                    )}
                  </>
                ) : (
                  <>
                    {help(t(labelText.length ? "photoChooseHelp" : "noMatch"))}
                    {labelText.map((line) => (
                      <View key={line}>
                        {button(line, () => {
                          setFavouritesOnly(false);
                          setCategory("");
                          setBrowseAll(true);
                          setItemPage(0);
                          setQuery(line);
                          setLabelText(null);
                          setLabelMenu(false);
                        })}
                      </View>
                    ))}
                  </>
                )}
              </ScrollView>
            </View>
          </View>
        )}
        {actionSheet()}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
  return <NavigationRTL.Provider value={rtl}>{layout}</NavigationRTL.Provider>;
}
function safeAmount(value: string) {
  try {
    return parseMoney(value);
  } catch {
    return 0;
  }
}
function makeStyles(p: {
  paper: string;
  ink: string;
  muted: string;
  line: string;
  wash: string;
  accent: string;
  onAccent: string;
  soft: string;
  danger: string;
}) {
  return StyleSheet.create({
    center: { alignItems: "center" },
    sectionHeader: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      gap: 12,
    },
    menuIcon: {
      width: 44,
      height: 44,
      borderRadius: 14,
      backgroundColor: p.soft,
      alignItems: "center",
      justifyContent: "center",
    },
    menuTitle: {
      fontSize: 15,
      fontWeight: "600",
      color: p.ink,
      lineHeight: 22,
    },
    profileCard: {
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
      padding: 18,
      borderRadius: 18,
      borderColor: p.line,
      borderWidth: 1,
      backgroundColor: p.paper,
    },
    welcomeArt: {
      height: 150,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: p.soft,
      borderRadius: 32,
      marginBottom: 20,
    },
    welcomeReceipt: {
      padding: 22,
      width: 140,
      height: 130,
      backgroundColor: p.paper,
      borderRadius: 16,
      transform: [{ rotate: "-7deg" }],
    },
    receiptRule: {
      height: 5,
      width: 90,
      borderRadius: 3,
      backgroundColor: p.line,
      marginTop: 13,
    },
    welcomeCheck: {
      position: "absolute",
      end: -20,
      bottom: 6,
      width: 44,
      height: 44,
      borderRadius: 15,
      backgroundColor: p.accent,
      alignItems: "center",
      justifyContent: "center",
    },
    intro: { paddingTop: 10, paddingBottom: 4 },
    introIcon: {
      width: 52,
      height: 52,
      borderRadius: 17,
      backgroundColor: p.soft,
      alignItems: "center",
      justifyContent: "center",
      marginBottom: 6,
    },
    setupCard: {
      padding: 0,
      gap: 12,
      backgroundColor: p.wash,
    },
    connectionTools: { flexDirection: "row", gap: 10 },
    inputFocused: { borderColor: p.accent, backgroundColor: p.paper },
    summaryRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 10,
    },
    saleStatus: {
      minHeight: 44,
      flexDirection: "row",
      alignItems: "center",
      flexShrink: 1,
      gap: 6,
    },
    saleTool: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 5,
      minHeight: 48,
      paddingHorizontal: 4,
      paddingVertical: 6,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: p.line,
      backgroundColor: p.paper,
    },
    cartSummary: {
      backgroundColor: p.soft,
      padding: 14,
      borderRadius: 16,
      gap: 8,
    },
    checkoutDock: {
      paddingHorizontal: 16,
      paddingTop: 10,
      paddingBottom: 12,
      backgroundColor: p.wash,
      borderTopWidth: 1,
      borderTopColor: p.line,
    },
    checkoutButton: {
      minHeight: 58,
      borderRadius: 17,
      paddingHorizontal: 18,
      paddingVertical: 12,
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      backgroundColor: p.accent,
    },
    checkoutEmpty: { backgroundColor: p.paper, paddingHorizontal: 2 },
    checkoutLabel: {
      flex: 1,
      color: p.onAccent,
      fontSize: 14,
      fontWeight: "600",
    },
    checkoutTotal: {
      color: p.onAccent,
      fontSize: 20,
      fontWeight: "700",
      fontVariant: ["tabular-nums"],
    },
    connectOptions: { flexDirection: "row", gap: 6 },
    connectOption: {
      flex: 1,
      minHeight: 70,
      padding: 8,
      borderRadius: 12,
      backgroundColor: p.wash,
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
    },
    safe: { flex: 1, backgroundColor: p.wash },
    shell: {
      flex: 1,
      width: "100%",
      maxWidth: 900,
      alignSelf: "center",
      backgroundColor: p.wash,
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 20,
      paddingVertical: 12,
      backgroundColor: p.paper,
      gap: 10,
      borderBottomWidth: 1,
      borderBottomColor: p.line,
    },
    brand: { fontSize: 24, fontWeight: "700", color: p.ink, letterSpacing: -1 },
    small: { fontSize: 12, color: p.muted, lineHeight: 18 },
    status: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      padding: 9,
      borderRadius: 12,
      backgroundColor: p.soft,
      maxWidth: 125,
    },
    statusDot: { width: 6, height: 6, borderRadius: 3 },
    statusText: {
      fontSize: 11,
      fontWeight: "600",
      color: p.accent,
      flexShrink: 1,
    },
    content: { padding: 22, gap: 14, paddingBottom: 28 },
    heading: {
      fontSize: 25,
      fontWeight: "700",
      color: p.ink,
      letterSpacing: -0.6,
      marginVertical: 8,
    },
    reference: {
      fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace",
      writingDirection: "ltr",
    },
    help: { fontSize: 14, lineHeight: 21, color: p.muted, marginVertical: 4 },
    body: { fontSize: 16, lineHeight: 23, color: p.ink },
    value: { fontSize: 17, fontWeight: "600", color: p.ink },
    button: {
      minHeight: 50,
      paddingHorizontal: 16,
      paddingVertical: 12,
      borderRadius: 13,
      borderWidth: 1,
      borderColor: p.line,
      backgroundColor: p.paper,
      justifyContent: "center",
      alignItems: "center",
      marginVertical: 3,
    },
    buttonText: {
      fontSize: 15,
      fontWeight: "600",
      color: p.ink,
      textAlign: "center",
    },
    primary: { backgroundColor: p.accent, borderColor: p.accent },
    onAccent: { color: p.onAccent },
    disabled: { opacity: 0.45 },
    pressed: { opacity: 0.82, transform: [{ scale: 0.98 }] },
    iconButton: {
      width: 46,
      height: 46,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: p.paper,
      borderWidth: 1,
      borderColor: p.line,
      borderRadius: 14,
    },
    field: { gap: 7, marginVertical: 3 },
    fieldLabel: { fontSize: 12, fontWeight: "600", color: p.muted },
    input: {
      minHeight: 48,
      borderRadius: 12,
      padding: 12,
      backgroundColor: p.paper,
      color: p.ink,
      fontSize: 16,
      borderWidth: 1,
      borderColor: p.line,
    },
    row: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
      paddingVertical: 13,
      borderBottomWidth: 1,
      borderBottomColor: p.line,
    },
    menuGroup: {
      backgroundColor: p.paper,
      borderWidth: 1,
      borderRadius: 12,
      borderColor: p.line,
      paddingHorizontal: 12,
    },
    groupRow: {
      flexDirection: "row",
      alignItems: "center",
      minHeight: 50,
      paddingVertical: 8,
      gap: 12,
    },
    menu: {
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
      padding: 16,
      borderWidth: 1,
      borderColor: p.line,
      borderRadius: 16,
      backgroundColor: p.paper,
      minHeight: 66,
    },
    message: {
      backgroundColor: p.soft,
      padding: 14,
      borderRadius: 12,
      marginVertical: 4,
    },
    refundWarning: {
      gap: 6,
      paddingVertical: 10,
      borderBottomColor: p.line,
      borderBottomWidth: 1,
    },
    error: {
      padding: 12,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      borderBottomWidth: 1,
      borderBottomColor: p.line,
    },
    segments: {
      flexDirection: "row",
      backgroundColor: p.soft,
      padding: 4,
      borderRadius: 16,
      gap: 4,
    },
    segment: {
      flex: 1,
      minHeight: 46,
      justifyContent: "center",
      padding: 8,
      borderRadius: 11,
    },
    segmentActive: { backgroundColor: p.paper },
    searchRow: { flexDirection: "row", gap: 8, alignItems: "center" },
    categories: {
      flexDirection: "row",
      gap: 8,
      paddingVertical: 4,
      flexWrap: "wrap",
    },
    chip: {
      minHeight: 44,
      paddingHorizontal: 13,
      paddingVertical: 10,
      justifyContent: "center",
      borderRadius: 22,
      backgroundColor: p.paper,
    },
    chipActive: { backgroundColor: p.soft },
    quickValue: {
      fontSize: 36,
      fontWeight: "700",
      color: p.ink,
      textAlign: "center",
    },
    tile: {
      flex: 1,
      backgroundColor: p.paper,
      borderRadius: 16,
      overflow: "hidden",
      borderWidth: 1,
      borderColor: p.line,
    },
    art: {
      width: 44,
      height: 44,
      marginTop: 14,
      marginStart: 14,
      borderRadius: 13,
      backgroundColor: p.wash,
      alignItems: "center",
      justifyContent: "center",
      overflow: "hidden",
    },
    tileLabel: { paddingHorizontal: 11, paddingVertical: 10, gap: 4 },
    itemName: { fontSize: 16, lineHeight: 20, fontWeight: "600", color: p.ink },
    itemPrice: { fontSize: 15, fontWeight: "500", color: p.muted },

    itemCount: {
      position: "absolute",
      top: 8,
      end: 8,
      minWidth: 28,
      minHeight: 28,
      borderRadius: 14,

      paddingHorizontal: 5,
      backgroundColor: p.accent,
      alignItems: "center",
      justifyContent: "center",
    },
    itemCountText: { color: p.onAccent, fontWeight: "700", fontSize: 11 },
    amount: {
      fontSize: 44,
      fontWeight: "600",
      fontVariant: ["tabular-nums"],
      textAlign: "center",
      color: p.ink,
      marginVertical: 18,
      letterSpacing: -1,
    },
    keypad: {
      direction: "ltr",
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
    },
    key: {
      width: "30%",
      flexGrow: 1,
      minHeight: 62,
      borderRadius: 16,
      backgroundColor: p.paper,
      borderWidth: 1,
      borderColor: p.line,
      justifyContent: "center",
      alignItems: "center",
    },
    keyText: { fontSize: 24, color: p.ink },
    clearKeyText: {
      fontSize: 16,
      maxWidth: "90%",
      textAlign: "center",
      color: p.ink,
    },
    cartLine: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingVertical: 13,
      borderBottomWidth: 1,
      borderBottomColor: p.line,
    },
    quantity: { flexDirection: "row", alignItems: "center", gap: 8 },
    back: { alignSelf: "flex-start" },
    nav: {
      backgroundColor: p.paper,
      flexDirection: "row",
      padding: 5,
      borderTopWidth: 1,
      borderTopColor: p.line,
      gap: 4,
    },
    navItem: {
      flex: 1,
      minWidth: 0,
      minHeight: 52,
      justifyContent: "center",
      alignItems: "center",
      gap: 5,
      borderRadius: 12,
      padding: 4,
    },
    navLabel: {
      width: "100%",
      fontSize: 12,
      color: p.muted,
      textAlign: "center",
    },
    loading: { padding: 30, alignItems: "center", gap: 20 },
    busy: { position: "absolute", top: 16, right: 16 },
    qr: {
      padding: 18,
      backgroundColor: "#fff",
      alignSelf: "center",
      borderRadius: 12,
      marginVertical: 12,
    },
    success: {
      width: 72,
      height: 72,
      borderRadius: 36,
      backgroundColor: p.soft,
      alignItems: "center",
      justifyContent: "center",
      alignSelf: "center",
      marginTop: 16,
    },
    camera: {
      minHeight: 340,
      maxHeight: 340,
      borderRadius: 18,
      overflow: "hidden",
    },
  });
}
