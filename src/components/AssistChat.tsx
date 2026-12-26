import { stockReview, transferReview } from "../services/assistTransfer";
import { catalogReviews } from "../services/assistCatalogCsv";
import { currentReportChoices } from "../services/assistReportChoices";
import { PurchaseHistory } from "./PurchaseHistory";
import type { PurchaseProgress } from "../services/assistPurchase";
import {
  fit,
  selection,
  quantityOptions,
  stepQuantity,
  validQuantity,
  type Plan,
} from "../services/assistBudget";
import {
  watchAssistAccess,
  type AccessState,
} from "../services/assistAccessWatch";
import { quotationLines } from "../services/assistQuotation";
import { mergeApproval } from "../services/assistMerge";
import {
  deliveryLines,
  type DeliveryLine,
  type DeliveryChoice,
  type DeliveryPreview,
} from "../services/assistDelivery";
import {
  SchedulePreview,
  ScheduleManager,
  type ScheduleState,
} from "./AssistSchedules";
import { matchesOwner } from "../services/assistSchedule";
import { AssistSupplierPayment } from "./AssistSupplierPayment";
import type { SupplierOutcome } from "../services/assistSupplierPayment";
import { AssistReport } from "./AssistReport";
import { ModelPicker } from "./AssistModelPicker";
import {
  chatModels,
  selectedModel,
  type ModelChoice,
} from "../services/assistModels";
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Platform,
  AppState,
  ActivityIndicator,
  Modal,
  ScrollView,
  useWindowDimensions,
  Linking,
  Image,
  Pressable,
  Text,
  TextInput,
  View,
} from "react-native";
import Feather from "@expo/vector-icons/Feather";
import { vault } from "../platform/vault";
import {
  refundLines,
  remapRefundDraft,
  pendingRefund,
  refundMarker,
} from "../services/assistRefund";
import { pendingCheckout } from "../services/assistCheckoutMarker";
import {
  checkoutSnapshot,
  promotionOptions,
  validCataloguePreview,
  verifiedCollection,
  conversionPreview,
} from "../services/mobileAssist";
import { ApiError, PosnicApi } from "../services/api";
import {
  MobileAssist,
  periodLabels,
  receiptDays,
  saleSelection,
  type SalePicker,
  type AssistAccess,
  type KotLookup,
  type AssistTurn,
  type BasketCheck,
  type RefundQuote,
  type AssistItem,
  type AssistTax,
  type HistoryPage,
  type SavedMessage,
} from "../services/mobileAssist";

import { pickAssistItemPhoto } from "../platform/assistItemPhoto";
import { canDictate, startDictation } from "../platform/assistDictation";
import { localPdf, pickAssistFile } from "../platform/assistFilePicker";
import {
  canReviewLines,
  documentExcerpt,
  namedDocumentPrompt,
  readOrderDocument,
} from "../services/assistDocument";
import {
  prepareCart,
  quantityValue,
  type CartRow,
} from "../services/assistCart";
import { splitPreview, splitInputError } from "../services/assistSplit";
import { revisedTender, tenderPreview } from "../services/assistTender";
import { translator } from "../i18n";
import { cashReply } from "../services/assistCashReply";
import { readAssistCsv } from "../services/assistCsv";
import { documentReadingPrompt } from "../services/assistDocumentPrompts";
type SpreadsheetRow = {
  row: number;
  name: string;
  sku: string;
  before: number | null;
  after: number;
  action?: "create" | "update";
  stockBefore?: number | null;
  stockAfter?: number;
};
function SpreadsheetReview({
  saved,
  rows,
  p,
  t,
}: {
  saved: boolean;
  rows: SpreadsheetRow[];
  p: Props["palette"];
  t: Props["t"];
}) {
  const [offset, setOffset] = useState(0);
  const size = 3;
  const range = Math.min(rows.length, offset + size);
  const pair = {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 6,
  } as const;
  function step(label: string, delta: number, disabled: boolean) {
    return (
      <Pressable
        accessibilityRole="button"
        disabled={disabled}
        accessibilityState={{ disabled }}
        onPress={() => setOffset(offset + delta)}
        style={({ pressed }) => ({
          minHeight: 44,
          justifyContent: "center",
          paddingHorizontal: 12,
          borderRadius: 10,
          borderWidth: 1,
          borderColor: p.line,
          backgroundColor: pressed ? p.soft : p.paper,
        })}
      >
        <Text
          style={{ color: disabled ? p.muted : p.accent, fontWeight: "600" }}
        >
          {label}
        </Text>
      </Pressable>
    );
  }
  return (
    <View style={{ gap: 8 }}>
      {rows.slice(offset, range).map((r) => (
        <View
          key={r.row}
          style={{
            backgroundColor: p.paper,
            borderColor: p.line,
            borderWidth: 1,
            borderRadius: 12,
            padding: 12,
            gap: 6,
          }}
        >
          <View style={pair}>
            <Text selectable style={{ color: p.muted, fontSize: 13 }}>
              #{r.row} · {r.sku}
            </Text>
            {!saved && r.action && (
              <Text style={{ color: p.accent, fontWeight: "600" }}>
                {t(r.action === "create" ? "add" : "edit")}
              </Text>
            )}
          </View>
          <Text
            selectable
            style={{ color: p.ink, fontWeight: "700", fontSize: 16 }}
          >
            {r.name}
          </Text>
          <View style={pair}>
            <Text style={{ color: p.muted }}>{t("price")}</Text>
            <Text
              style={{
                color: p.ink,
                fontWeight: "600",
                fontVariant: ["tabular-nums"],
              }}
            >
              {saved || r.action === "create" ? "" : (r.before ?? "—") + " → "}
              {r.after}
            </Text>
          </View>
          {r.stockAfter !== undefined && (
            <View style={pair}>
              <Text style={{ color: p.muted }}>{t("inventory")}</Text>
              <Text style={{ color: p.ink, fontWeight: "600" }}>
                {saved || r.action === "create"
                  ? ""
                  : (r.stockBefore ?? "—") + " → "}
                {r.stockAfter}
              </Text>
            </View>
          )}
        </View>
      ))}
      {rows.length > size && (
        <View style={pair}>
          {step(t("previous"), -size, offset === 0)}
          <Text accessibilityLiveRegion="polite" style={{ color: p.ink }}>
            {offset + 1}–{range} / {rows.length}
          </Text>
          {step(t("next"), size, range === rows.length)}
        </View>
      )}
    </View>
  );
}

type ChatFile = {
  recovery?: "rows" | "audit";
  spreadsheetRows?: SpreadsheetRow[];
  name: string;
  document?: ReturnType<typeof readOrderDocument>;
  documentReview?: AssistTurn;
  staleSale?: boolean;
  photo?: { data: string; target: string };
  selection?: ReturnType<typeof readAssistCsv> & { rowNumbers?: number[] };
  review?: string;
  answer?: string;
  tables?: Awaited<ReturnType<MobileAssist["kitchenTables"]>>;
  tableSearch?: string;
  ticket?: Awaited<ReturnType<MobileAssist["prepareKitchenTicket"]>>;
};
type DeliveryOutcome = {
  state: "Partial" | "Received" | "unknown";
  review: Omit<DeliveryPreview, "token">;
};
function PurchasePlanEditor({
  plan,
  p,
  t,
  busy,
  review,
}: {
  plan: Plan;
  p: Props["palette"];
  t: Props["t"];
  busy: boolean;
  review: (values: string[]) => void;
}) {
  const [values, change] = useState(() =>
    plan.rows.map((row) => String(row.buy)),
  );
  const [undo, restore] = useState<string[]>();
  const { currency, limit, lot } = plan.scope.budget;
  const money = (n: number) =>
    currency +
    " " +
    BigInt(n) / BigInt(100) +
    "." +
    String(n % 100).padStart(2, "0");
  let total: number | undefined;
  try {
    total = selection(plan, values).total;
  } catch {
    /* Invalid entries stay editable. */
  }
  const over = total !== undefined && total > limit;
  const disabled = !total || over || busy;
  return (
    <View
      testID="assist-budget"
      style={{
        gap: 12,
        borderWidth: 1,
        borderColor: p.line,
        borderRadius: 12,
        padding: 14,
      }}
    >
      <Text
        accessibilityRole="header"
        style={{ color: p.ink, fontSize: 17, fontWeight: "700" }}
      >
        {t("assistPurchaseReview")}
      </Text>
      {plan.rows.map((row, index) => {
        const value = values[index]!;
        const options = quantityOptions(row.need, lot);
        const valid =
          /^\d+$/.test(value) && validQuantity(Number(value), row.need, lot);
        const edit = (text: string) => {
          restore(undefined);
          change((old) => old.map((v, i) => (i === index ? text : v)));
        };
        const step = (direction: -1 | 1) => {
          if (!lot) return null;
          const next = stepQuantity(value, row.need, lot, direction);
          const locked = busy || next === undefined;
          const icon = direction === 1 ? "plus" : "minus";
          return (
            <Pressable
              testID={"assist-budget-" + icon + "-" + index}
              accessibilityRole="button"
              accessibilityState={{ disabled: locked }}
              accessibilityLabel={
                t(direction === 1 ? "inventoryIncrease" : "inventoryDecrease") +
                " · " +
                row.name
              }
              disabled={locked}
              onPress={() => {
                if (!locked) edit(String(next));
              }}
              style={({ pressed }) => ({
                width: 46,
                height: 46,
                borderRadius: 10,
                borderColor: p.line,
                borderWidth: 1,
                backgroundColor: pressed ? p.line : p.soft,
                opacity: locked ? 0.45 : 1,
                justifyContent: "center",
                alignItems: "center",
              })}
            >
              <Feather name={icon} size={18} color={p.accent} />
            </Pressable>
          );
        };
        return (
          <View
            key={row.id}
            style={{
              gap: 6,
              paddingTop: 10,
              borderTopWidth: 1,
              borderColor: p.line,
            }}
          >
            <Text style={{ color: p.ink, fontWeight: "600" }}>{row.name}</Text>
            <Text style={{ color: p.muted }}>
              {row.enabled
                ? row.supplier + " · " + money(row.unit)
                : t("assistBudgetMissing")}
            </Text>
            {row.enabled && (
              <Text style={{ color: p.muted }}>
                {t("quantity")} · {options}
              </Text>
            )}
            {row.enabled && (
              <View
                style={{
                  flexDirection: lot ? "column" : "row",
                  gap: 8,
                  alignItems: lot ? "stretch" : "center",
                }}
              >
                <View
                  style={{ flexDirection: "row", alignItems: "center", gap: 8 }}
                >
                  {step(-1)}
                  <TextInput
                    accessibilityLabel={
                      t("quantity") + " · " + row.name + " (" + options + ")"
                    }
                    testID={"assist-budget-" + index}
                    editable={!busy}
                    value={value}
                    keyboardType="number-pad"
                    style={{
                      borderRadius: 8,
                      borderWidth: 1,
                      borderColor: valid ? p.line : p.danger,
                      color: p.ink,
                      minHeight: 46,
                      width: lot ? 0 : 88,
                      minWidth: 0,
                      flex: lot ? 1 : undefined,
                      textAlign: lot ? "center" : "auto",
                      padding: 10,
                    }}
                    onChangeText={edit}
                  />
                  {step(1)}
                </View>
                <View style={{ flex: lot ? undefined : 1 }}>
                  <Text
                    style={{
                      color: valid ? p.ink : p.danger,
                      textAlign: "right",
                    }}
                  >
                    {valid
                      ? money(Number(value) * row.unit)
                      : t("quantity") + " " + options}
                  </Text>
                </View>
              </View>
            )}
          </View>
        );
      })}
      <Text
        accessibilityLiveRegion="polite"
        style={{
          fontWeight: "700",
          color: over || total === undefined ? p.danger : p.ink,
        }}
      >
        {t("total")} · {total === undefined ? "—" : money(total)} /{" "}
        {money(limit)}
      </Text>
      {(over || undo) && (
        <Pressable
          accessibilityRole="button"
          disabled={busy}
          testID="assist-budget-fit"
          onPress={() => {
            if (undo) {
              change(undo);
              restore(undefined);
            } else {
              restore(values);
              change(fit(plan, values));
            }
          }}
          style={{
            minHeight: 46,
            justifyContent: "center",
            padding: 10,
            borderRadius: 10,
            backgroundColor: p.soft,
          }}
        >
          <Text
            style={{ textAlign: "center", color: p.accent, fontWeight: "600" }}
          >
            {t(undo ? "assistBudgetUndo" : "assistBudgetFit")}
          </Text>
        </Pressable>
      )}
      <Pressable
        accessibilityRole="button"
        disabled={disabled}
        testID="assist-budget-review"
        onPress={() => review(values)}
        style={{
          minHeight: 46,
          justifyContent: "center",
          padding: 10,
          borderRadius: 10,
          backgroundColor: disabled ? p.soft : p.accent,
        }}
      >
        <Text
          style={{
            textAlign: "center",
            color: disabled ? p.muted : p.onAccent,
            fontWeight: "700",
          }}
        >
          {t("inventoryReview")}
        </Text>
      </Pressable>
    </View>
  );
}

const snapshotExports = new Set([
  "business_review",
  "comparison",
  "quote_funnel",
  "profit_opportunities",
  "purchase_budget",
  "sales_forecast",
  "daily_discounts",
  "daily_refunds",
  "weekly_sales",
  "monthly_sales",
  "payment_mix",
  "category_performance",
]);
const checkedReports = new Set([
  "employee_sales",
  "employee_performance",
  "employee_ranking",
  "customer_ranking",
  "customer_breakdown",
  "business_health",
  ...snapshotExports,
]);

type Entry = {
  transferState?: "saved" | "already" | "cancelled" | "unknown" | "refused";
  draftCancelled?: boolean;
  savedFeedback?: SavedMessage["payload"]["feedback_state"];
  conversionState?: "uncertain" | "saved" | "cancelled" | "refused";
  conversionMessage?: string;
  collectionState?: "uncertain" | "saved" | "cancelled" | "rejected";
  collectionError?: string;
  scheduleState?: ScheduleState;
  reviewFilter?: string;
  pendingDecision?: "save" | "cancel" | "edit";
  cancelledMessage?: string;
  revisionText?: string;
  supplierOutcome?: SupplierOutcome;
  delivery?: DeliveryOutcome;
  refund?: {
    retired?: boolean;
    quote?: RefundQuote;
    qty?: string[];
    selected?: string[];
    damaged?: string[];
    reload?: boolean;
    recorded?: string;
    uncertain?: boolean;
    message?: string;
  };
  settled?: boolean;
  basket?: AssistTurn["receipt_summary"];
  checkoutDraft?: { branch_id: string; lines_text: string };
  suspendedSale?: {
    splitFields?: Record<string, string>;
    reply: AssistTurn;
    tender?: string;
    waitingForCash?: boolean;
    tenderError?: string;
  };
  canRefreshPrint?: boolean;
  question: string;
  reply: AssistTurn;
  budgetSummary?: string;
  localDocument?: boolean;
  result?: string;
  staleSale?: boolean;
  changedSale?: string;
  splitFields?: Record<string, string>;
  waitingForCash?: boolean;
  tenderError?: string;
  tender?: string;
  decisionStatus?: "saved" | "cancelled";
  savedItemId?: string;
  savedTaxId?: string;
  item?: AssistItem;
};
// Bind approval to the exact basket visible when the message was queued.
function currentCart(entry?: Pick<Entry, "reply" | "result">) {
  return entry?.reply.cash_review && !entry.result
    ? entry.reply.cash_review + ":" + (entry.reply.revision ?? 0)
    : undefined;
}
function reportOptions(
  reply: AssistTurn,
  branch: string,
  conversation?: string,
): {
  code: string;
  question: string;
  movementItemId?: string;
}[] {
  if (reply.reportChoices)
    return currentReportChoices(reply, conversation, branch).map(
      (question) => ({ code: question, question }),
    );
  if (reply.intent === "employee_sales") {
    if (!conversation || reply.conversation_id !== conversation) return [];
    return (reply.cashierChoices ?? []).map((name) => ({
      code: name,
      question: name,
    }));
  }
  if (reply.intent === "stock_movements")
    return (reply.stock_choices ?? []).map(({ item_id, label, prompt }) => ({
      code: label,
      question: prompt,
      movementItemId: item_id,
    }));
  return promotionOptions(reply);
}

type QueuedQuestion = {
  model?: ModelChoice;
  selection?: {
    label: string;
    cart?: string;
    check?: BasketCheck;
    movementItemId?: string;
  };
  cashReview?: string;
  pausedCart?: string;
  tender?: string;
  id: number;
  text: string;
  documentId?: number;
};
type Props = {
  checkoutScope: string;
  shopId: string;
  staffId: string;
  branchId: string;
  initialSettings?: boolean;
  scrollRef: React.RefObject<ScrollView | null>;
  base: string;
  locale: string;
  currency: string;
  t: (key: string) => string;
  close: () => void;
  onAccessChanged: () => void;
  palette: Record<
    | "paper"
    | "ink"
    | "muted"
    | "line"
    | "accent"
    | "onAccent"
    | "soft"
    | "danger",
    string
  >;
};
const modes = {
  read: "assistRead",
  ask: "assistAsk",
  auto: "assistAuto",
} as const;

function ReceiptList({
  viewport,
  report,
  p,
  t,
}: {
  viewport: number;
  report: NonNullable<AssistTurn["recent_sales"]>;
  p: Props["palette"];
  t: Props["t"];
}) {
  const [offset, setOffset] = useState(0);
  const { fontScale } = useWindowDimensions();
  // Reserve the heading and pager within the transcript, excluding the composer and app chrome.
  const size = Math.min(
      5,
      Math.max(
        1,
        Math.floor((viewport - 140) / (115 * Math.max(1, fontScale))),
      ),
    ),
    count = report.entries.length;
  const start = Math.floor(Math.min(offset, count - 1) / size) * size;
  const muted = { color: p.muted, fontSize: 13, lineHeight: 19 };
  const strong = { color: p.ink, fontWeight: "600" } as const;
  const pair = {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 6,
  } as const;
  function step(delta: number, label: string, disabled: boolean) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={() => setOffset(start + delta * size)}
        style={({ pressed }) => ({
          minHeight: 44,
          minWidth: 64,
          justifyContent: "center",
          alignItems: "center",
          borderRadius: 9,
          paddingHorizontal: 10,
          backgroundColor: pressed ? p.soft : p.paper,
          borderColor: p.line,
          borderWidth: 1,
        })}
      >
        <Text style={{ ...strong, color: disabled ? p.muted : p.accent }}>
          {label}
        </Text>
      </Pressable>
    );
  }
  return (
    <View
      testID="assist-receipts"
      style={{
        borderColor: p.line,
        borderWidth: 1,
        borderRadius: 14,
        backgroundColor: p.paper,
        overflow: "hidden",
      }}
    >
      <Text
        accessibilityRole="header"
        style={{
          ...strong,
          backgroundColor: p.soft,
          padding: 13,
          fontSize: 16,
          lineHeight: 22,
        }}
      >
        {report.heading}
      </Text>
      {report.entries.slice(start, start + size).map((r) => (
        <View
          key={r.id}
          style={{
            borderTopColor: p.line,
            borderTopWidth: 1,
            padding: 13,
            gap: 5,
          }}
        >
          <View style={pair}>
            <Text selectable style={{ ...strong, fontSize: 15 }}>
              {r.receipt}
            </Text>
            <Text
              selectable
              style={{ ...strong, fontSize: 17, fontVariant: ["tabular-nums"] }}
            >
              {r.amount}
            </Text>
          </View>
          {r.customer ? (
            <Text selectable style={{ color: p.ink }}>
              {r.customer}
            </Text>
          ) : null}
          <View style={pair}>
            <Text style={muted}>{r.date}</Text>
            {r.payment ? <Text style={muted}>{r.payment}</Text> : null}
          </View>
          {r.balance ? (
            <Text style={{ ...strong, color: p.danger }}>
              {t("assistBalanceDue")} · {r.balance}
            </Text>
          ) : null}
          {r.lines?.map((line, index) => {
            const value = Number(line.price);
            const price =
              line.price != null &&
              String(line.price).trim() &&
              Number.isFinite(value)
                ? [
                    r.currency,
                    value.toLocaleString("en", {
                      useGrouping: false,
                      minimumFractionDigits: r.currencyDigits,
                      maximumFractionDigits: 8,
                    }),
                  ].join(" ")
                : "—";
            return (
              <View
                key={index}
                style={{
                  ...pair,
                  borderTopColor: p.line,
                  borderTopWidth: 1,
                  marginTop: 5,
                  paddingTop: 10,
                }}
              >
                <Text selectable style={{ color: p.ink }}>
                  {line.name || "—"}
                </Text>
                <Text selectable style={muted}>
                  {line.qty ?? "—"} × {price}
                </Text>
              </View>
            );
          })}
        </View>
      ))}
      {count > size ? (
        <View
          style={{
            ...pair,
            borderTopColor: p.line,
            borderTopWidth: 1,
            padding: 10,
          }}
        >
          {step(-1, t("previous"), start === 0)}
          <Text accessibilityLiveRegion="polite" style={muted}>
            {start + 1}–{Math.min(count, start + size)} / {count}
          </Text>
          {step(1, t("next"), start + size >= count)}
        </View>
      ) : null}
    </View>
  );
}

function SaleChoices({
  picker,
  enquiryOnly = false,
  currency,
  api,
  palette: p,
  t,
  disabled,
  choose,
}: Pick<Props, "palette" | "t" | "currency"> & {
  enquiryOnly?: boolean;
  picker: Pick<SalePicker, "query" | "choices" | "quantity" | "quoted"> & {
    enquiry?: BasketCheck["enquiry"];
  };
  api: MobileAssist;
  disabled: boolean;
  choose: (item: SalePicker["choices"][number]) => void;
}) {
  const [query, setQuery] = useState(picker.query);
  const [result, setResult] = useState<{
    query: string;
    items?: SalePicker["choices"];
  }>({ query: picker.query, items: picker.choices });
  const [attempt, retry] = useState(0);
  const term = query.trim();
  useEffect(() => {
    if (!term || term === picker.query || disabled) return;
    let active = true;
    const timer = setTimeout(() => {
      void api.searchSaleItems(term, enquiryOnly).then(
        (items) => {
          if (active) setResult({ query: term, items });
        },
        () => {
          if (active) setResult({ query: term });
        },
      );
    }, 250);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [api, term, picker, disabled, attempt, enquiryOnly]);
  const items = term === picker.query ? picker.choices : result.items;
  return (
    <View style={{ gap: 8 }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          borderWidth: 1,
          borderColor: p.line,
          borderRadius: 12,
          paddingHorizontal: 12,
          gap: 8,
        }}
      >
        <Feather name="search" size={18} color={p.muted} />
        <TextInput
          autoFocus
          selectTextOnFocus
          testID="assist-item-search"
          accessibilityLabel={t("search")}
          placeholder={t("search")}
          value={query}
          onChangeText={(v) => {
            setQuery(v);
            setResult({ query: "" });
          }}
          maxLength={100}
          editable={!disabled}
          style={{ flex: 1, minHeight: 46, color: p.ink }}
        />
        {query ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("clear")}
            onPress={() => setQuery("")}
            disabled={disabled}
            style={{ padding: 10 }}
          >
            <Feather name="x" size={18} color={p.muted} />
          </Pressable>
        ) : null}
      </View>
      {!term ? null : term !== picker.query && term !== result.query ? (
        <ActivityIndicator color={p.accent} />
      ) : !items ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            setResult({ query: "" });
            retry((n) => n + 1);
          }}
          style={{ backgroundColor: p.soft, borderRadius: 10, padding: 14 }}
        >
          <Text style={{ color: p.accent }}>{t("retry")}</Text>
        </Pressable>
      ) : !items.length ? (
        <Text style={{ color: p.muted }}>{t("noItems")}</Text>
      ) : (
        items.map((item) => (
          <Pressable
            key={item.id}
            accessibilityRole="button"
            accessibilityLabel={[item.name, item.unit, item.code]
              .filter(Boolean)
              .join(" · ")}
            disabled={disabled}
            onPress={() => choose(item)}
            style={({ pressed }) => ({
              flexDirection: "row",
              alignItems: "center",
              gap: 10,
              borderRadius: 12,
              padding: 12,
              borderColor: p.line,
              borderWidth: 1,
              backgroundColor: p.soft,
              opacity: pressed || disabled ? 0.55 : 1,
            })}
          >
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={{ fontWeight: "600", color: p.ink }}>
                {item.name}
                {item.unit ? " · " + item.unit : ""}
              </Text>
              {item.selling_price !== undefined && (
                <Text
                  style={{
                    color:
                      picker.quoted &&
                      Number(picker.quoted) !== item.selling_price
                        ? p.danger
                        : p.ink,
                    fontWeight: "500",
                  }}
                >
                  {t("price")} · {currency} {item.selling_price}
                </Text>
              )}
              {!!item.code && (
                <Text style={{ color: p.muted }}>{item.code}</Text>
              )}
            </View>
            {picker.enquiry !== "stock" && (
              <Text style={{ color: p.accent, fontWeight: "600" }}>
                {picker.quantity} ×
              </Text>
            )}
            <Feather
              name={enquiryOnly ? "search" : "plus-circle"}
              size={20}
              color={p.accent}
            />
          </Pressable>
        ))
      )}
    </View>
  );
}

function CartEditor({
  review,
  rows: initial,
  discount: initialDiscount,
  method,
  api,
  palette: p,
  t,
  currency,
  disabled,
  error,
  save,
  cancel,
}: Pick<Props, "palette" | "t" | "currency"> & {
  review: AssistTurn;
  rows: CartRow[];
  method?: string;
  discount: number;
  api: MobileAssist;
  disabled: boolean;
  error?: string | null;
  save: (draft: NonNullable<ReturnType<typeof prepareCart>>) => void;
  cancel: () => void;
}) {
  const [rows, setRows] = useState(initial);
  const [discount, setDiscount] = useState(String(initialDiscount));
  const [adding, setAdding] = useState(false);
  const picker = useMemo(() => ({ query: "", choices: [], quantity: 1 }), []);
  const draft = useMemo(() => prepareCart(rows, discount), [rows, discount]);
  const [quote, setQuote] = useState<{
    draft: NonNullable<typeof draft>;
    total?: number;
  }>();
  const original = useMemo(
    () => prepareCart(initial, String(initialDiscount)),
    [initial, initialDiscount],
  );
  const unchanged =
    draft &&
    draft.lines_text === original?.lines_text &&
    draft.discount_percent === original.discount_percent;
  useEffect(() => {
    if (!draft || unchanged || disabled) return;
    let current = true;
    const timer = setTimeout(() => {
      api.calculateCart(review, draft).then(
        (total) => {
          if (current) setQuote({ draft, total });
        },
        () => {
          if (current) setQuote({ draft });
        },
      );
    }, 80);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [api, review, draft, disabled, unchanged]);
  const summary = review.receipt_summary!;
  const total = unchanged
    ? summary.total
    : quote && quote.draft === draft
      ? quote.total
      : undefined;
  const field = {
    color: p.ink,
    backgroundColor: p.paper,
    borderColor: p.line,
    borderRadius: 10,
    borderWidth: 1,
    minHeight: 46,
    paddingHorizontal: 10,
    textAlign: "center" as const,
    fontSize: 16,
  };
  const row = {
    flexDirection: "row" as const,
    alignItems: "center" as const,
    gap: 8,
    flexWrap: "wrap" as const,
  };
  function button(
    icon: React.ComponentProps<typeof Feather>["name"],
    label: string,
    click: () => void,
    off = false,
    primary = false,
    iconOnly = false,
  ) {
    const unavailable = off || disabled;
    const filled = primary && !unavailable;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        disabled={unavailable}
        style={({ pressed }) => ({
          ...row,
          justifyContent: "center",
          minWidth: 44,
          minHeight: 46,
          alignContent: "center",
          paddingHorizontal: iconOnly ? 8 : 14,
          borderWidth: 1,
          borderColor: filled ? p.accent : p.line,
          borderRadius: 11,
          backgroundColor: filled
            ? p.accent
            : unavailable || pressed
              ? p.soft
              : p.paper,
        })}
        onPress={click}
      >
        <Feather
          name={icon}
          size={18}
          color={unavailable ? p.muted : filled ? p.onAccent : p.accent}
        />
        {!iconOnly && (
          <Text
            style={{
              color: unavailable ? p.muted : filled ? p.onAccent : p.ink,
              fontWeight: "600",
              flexShrink: 1,
            }}
          >
            {label}
          </Text>
        )}
      </Pressable>
    );
  }
  function updateQty(id: string, qty: string) {
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, qty } : r)));
  }
  const valid = rows.every((r) => quantityValue(r.qty) !== undefined);
  return (
    <ScrollView
      testID="assist-cart-editor"
      style={{ flex: 1 }}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ gap: 14, padding: 16 }}
    >
      <View style={{ ...row, justifyContent: "space-between" }}>
        <Text
          accessibilityRole="header"
          style={{
            fontSize: 20,
            fontWeight: "700",
            color: p.ink,
            flexShrink: 1,
          }}
        >
          {t("cart")}
        </Text>
        {button("x", t("cancel"), cancel, false, false, true)}
      </View>
      <View
        style={{
          gap: 14,
          borderWidth: 1,
          borderColor: p.line,
          borderRadius: 14,
          padding: 14,
          backgroundColor: p.paper,
        }}
      >
        {rows.map((r, i) => {
          const n = quantityValue(r.qty);
          const step = (delta: number) =>
            updateQty(
              r.id,
              String(Math.round((Number(n) + delta) * 1000) / 1000),
            );
          return (
            <View
              key={r.id}
              style={{
                gap: 9,
                borderBottomWidth: 1,
                borderColor: p.line,
                paddingBottom: 14,
              }}
            >
              <View style={{ ...row, justifyContent: "space-between" }}>
                <Text
                  style={{
                    fontWeight: "700",
                    fontSize: 16,
                    color: p.ink,
                    flexShrink: 1,
                  }}
                >
                  {r.name}
                </Text>
                {r.price !== undefined && (
                  <Text style={{ color: p.muted }}>
                    {currency} {r.price}
                  </Text>
                )}
              </View>
              <View style={row}>
                {button(
                  "minus",
                  t("remove") + " · " + r.name,
                  () => step(-1),
                  !n || n <= 1,
                  false,
                  true,
                )}
                <TextInput
                  testID={"assist-qty-" + i}
                  accessibilityLabel={t("quantity") + " · " + r.name}
                  value={r.qty}
                  editable={!disabled}
                  onChangeText={(v) => updateQty(r.id, v)}
                  selectTextOnFocus
                  keyboardType="decimal-pad"
                  style={{
                    ...field,
                    flex: 1,
                    minWidth: 68,
                    borderColor: n ? p.line : p.danger,
                  }}
                />
                {button(
                  "plus",
                  t("add") + " · " + r.name,
                  () => step(1),
                  !n || n > 998,
                  false,
                  true,
                )}
                {rows.length > 1 &&
                  button(
                    "trash-2",
                    t("clear") + " · " + r.name,
                    () => setRows((prev) => prev.filter((x) => x.id !== r.id)),
                    false,
                    false,
                    true,
                  )}
              </View>
              {!n && (
                <Text accessibilityRole="alert" style={{ color: p.danger }}>
                  {t("invalidQuantity")}
                </Text>
              )}
            </View>
          );
        })}
        {adding ? (
          <View style={{ gap: 8 }}>
            <SaleChoices
              picker={picker}
              api={api}
              currency={currency}
              palette={p}
              t={t}
              disabled={disabled}
              choose={(item) => {
                const old = rows.find((r) => r.id === item.id);
                if (old)
                  updateQty(
                    old.id,
                    String(
                      Math.round((Number(quantityValue(old.qty)) + 1) * 1000) /
                        1000,
                    ),
                  );
                else
                  setRows([
                    ...rows,
                    {
                      id: item.id,
                      name: item.name,
                      price: item.selling_price,
                      qty: "1",
                    },
                  ]);
                setAdding(false);
              }}
            />
            {button("x", t("close"), () => setAdding(false))}
          </View>
        ) : (
          button("plus", t("add"), () => setAdding(true), !valid)
        )}
        <View style={{ ...row, justifyContent: "space-between" }}>
          <Text style={{ color: p.ink, fontWeight: "600" }}>
            {t("assistDiscount")} (%)
          </Text>
          <TextInput
            accessibilityLabel={t("assistDiscount")}
            testID="assist-discount"
            keyboardType="decimal-pad"
            value={discount}
            editable={!disabled}
            onChangeText={setDiscount}
            selectTextOnFocus
            style={{ ...field, minWidth: 88 }}
          />
        </View>
        {draft && (
          <View
            style={{
              ...row,
              backgroundColor: p.soft,
              padding: 12,
              borderRadius: 10,
              justifyContent: "space-between",
            }}
          >
            <Text style={{ color: p.ink }}>{t("total")}</Text>
            <Text
              testID="assist-draft-total"
              accessibilityLiveRegion="polite"
              style={{
                color: p.ink,
                fontSize: 18,
                fontWeight: "700",
                fontVariant: ["tabular-nums"],
              }}
            >
              {total !== undefined
                ? summary.currency + " " + total.toFixed(summary.currencyDigits)
                : quote?.draft === draft
                  ? t("unavailable")
                  : t("loading")}
            </Text>
          </View>
        )}
        {!draft && valid && (
          <Text accessibilityRole="alert" style={{ color: p.danger }}>
            {t("assistDiscount")} · 0–100% · {t("invalidAmount")}
          </Text>
        )}
      </View>
      {!!error && (
        <Text accessibilityRole="alert" style={{ color: p.danger }}>
          {error}
        </Text>
      )}
      {button(
        "check",
        method ? t("inventoryReview") + " · " + method : t("assistCashReview"),
        () => draft && save(draft),
        !draft || adding,
        true,
      )}
    </ScrollView>
  );
}

function AssistDelivery({
  outcome,
  record,
  instruction,
  choices,
  api,
  p,
  t,
  run,
  busy,
}: {
  outcome?: DeliveryOutcome;
  record: (result: DeliveryOutcome) => void;
  instruction: string;
  choices: DeliveryChoice[];
  api: MobileAssist;
  p: Props["palette"];
  t: Props["t"];
  run: (fn: () => Promise<void>) => Promise<void>;
  busy: boolean;
}) {
  const [selected, setOrder] = useState<DeliveryChoice>();
  const order = outcome?.review ?? selected;
  const [lines, setLines] = useState<DeliveryLine[]>([]);
  const [values, setValues] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<DeliveryPreview>();
  const state = outcome?.state;
  const summary = outcome?.review ?? preview;
  const [notice, setNotice] = useState("");
  const submitted = useRef(false);
  const chosen = deliveryLines(lines, values);
  function action(
    label: string,
    press: () => void,
    primary = false,
    disabled = false,
  ) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        disabled={busy || disabled}
        onPress={press}
        style={({ pressed }) => ({
          opacity: busy || disabled ? 0.48 : pressed ? 0.75 : 1,
          minHeight: 46,
          justifyContent: "center",
          paddingHorizontal: 14,
          paddingVertical: 10,
          borderRadius: 12,
          borderColor: primary ? p.accent : p.line,
          borderWidth: 1,
          backgroundColor: primary ? p.accent : p.paper,
        })}
      >
        <Text
          style={{
            color: primary ? p.onAccent : p.ink,
            fontWeight: "600",
            textAlign: primary ? "center" : "left",
          }}
        >
          {label}
        </Text>
      </Pressable>
    );
  }
  const step = (fn: () => Promise<void>) =>
    void run(async () => {
      setNotice("");
      try {
        await fn();
      } catch (e) {
        setNotice(
          e instanceof ApiError && e.detail ? e.detail : t("deliveryChanged"),
        );
      }
    });
  const cancel = () => {
    setOrder(undefined);
    setPreview(undefined);
    setValues({});
    setLines([]);
    setNotice("");
  };
  const commit = () => {
    if (!preview || submitted.current) return;
    void run(async () => {
      submitted.current = true;
      const { supplier, reference, items } = preview;
      let status: DeliveryOutcome["state"];
      try {
        status = await api.confirmDelivery(lines, preview);
      } catch {
        status = "unknown";
      }
      setPreview(undefined);
      record({ review: { supplier, reference, items }, state: status });
    });
  };
  return (
    <View
      testID="assist-delivery"
      style={{
        borderRadius: 16,
        borderWidth: 1,
        borderColor: p.line,
        backgroundColor: p.paper,
        padding: 14,
        gap: 12,
      }}
    >
      <Text style={{ fontSize: 17, fontWeight: "700", color: p.ink }}>
        {t("inventoryreceive")}
      </Text>
      {!order ? (
        <>
          <Text style={{ color: p.muted, lineHeight: 21 }}>{instruction}</Text>
          {choices.map((c) => (
            <View key={c.id}>
              {action(c.supplier + " · " + c.reference, () =>
                step(async () => {
                  const pending = await api.pendingDelivery(c);
                  setLines(pending);
                  setOrder(c);
                }),
              )}
            </View>
          ))}
        </>
      ) : (
        <>
          <Text style={{ fontWeight: "600", color: p.ink }}>
            {order.supplier} · {order.reference}
          </Text>
          {summary ? (
            <>
              {summary.items.map((item) => (
                <View
                  key={item.item_id}
                  style={{
                    gap: 4,
                    borderTopWidth: 1,
                    borderTopColor: p.line,
                    paddingTop: 10,
                  }}
                >
                  <Text style={{ color: p.ink, fontWeight: "600" }}>
                    {item.name} · {item.sku}
                  </Text>
                  <Text style={{ color: p.ink }}>
                    {state === "unknown"
                      ? t("quantity")
                      : t("inventoryIncrease") + " +"}
                    {state === "unknown" ? " · " : ""}
                    {item.qty}
                  </Text>
                </View>
              ))}
              {state ? (
                <Text
                  accessibilityRole="alert"
                  testID="delivery-result"
                  style={{
                    fontWeight: "600",
                    color: state === "unknown" ? p.danger : p.ink,
                  }}
                >
                  {t(
                    state === "unknown"
                      ? "deliveryUncertain"
                      : state === "Partial"
                        ? "deliveryPartial"
                        : "deliveryDone",
                  )}
                </Text>
              ) : (
                <>
                  {action(t("inventoryConfirm"), commit, true)}
                  {action(t("edit"), () => setPreview(undefined))}
                </>
              )}
            </>
          ) : (
            <>
              {lines.map((line) => {
                const value = values[line.item_id] ?? "";
                const invalid =
                  !!value.trim() && !deliveryLines([line], values);
                return (
                  <View key={line.item_id} style={{ gap: 6 }}>
                    <Text style={{ color: p.ink, fontWeight: "600" }}>
                      {line.name} · {line.sku}
                    </Text>
                    <Text style={{ color: p.muted }}>
                      {t("deliveryOutstanding")} · {line.remaining}
                    </Text>
                    <TextInput
                      editable={!busy}
                      testID={"delivery-" + line.item_id}
                      accessibilityLabel={t("quantity") + " · " + line.sku}
                      keyboardType="decimal-pad"
                      placeholder="—"
                      placeholderTextColor={p.muted}
                      value={value}
                      style={{
                        borderRadius: 10,
                        minHeight: 46,
                        paddingHorizontal: 12,
                        fontSize: 16,
                        color: p.ink,
                        borderWidth: 1,
                        borderColor: invalid ? p.danger : p.line,
                      }}
                      onChangeText={(v) => {
                        setValues((old) => ({ ...old, [line.item_id]: v }));
                        setNotice("");
                      }}
                    />
                    {invalid && (
                      <Text style={{ color: p.danger }}>
                        {t("quantity")} &gt; 0 · ≤ {line.remaining} · 0.001
                      </Text>
                    )}
                  </View>
                );
              })}
              {action(
                t("inventoryReview"),
                () => {
                  if (chosen && selected)
                    step(async () =>
                      setPreview(await api.reviewDelivery(selected, chosen)),
                    );
                },
                true,
                !chosen,
              )}
            </>
          )}
          {!state && action(t("cancel"), cancel)}
        </>
      )}
      {!!notice && (
        <Text accessibilityRole="alert" style={{ color: p.danger }}>
          {notice}
        </Text>
      )}
    </View>
  );
}

// Labels follow the invoice request. The signed method stays canonical.
const invoiceWording = {
  hi: {
    methods: {
      Cash: "नकद",
      Card: "कार्ड",
      UPI: "यूपीआई",
      Cheque: "चेक",
      "Bank transfer": "बैंक ट्रांसफर",
    },
    due: "बकाया",
    confirm: "भुगतान की पुष्टि करें",
    saved: "भुगतान दर्ज हुआ।",
    retry: "फिर जाँचें",
    warning: "पुष्टि नहीं मिली। उसी भुगतान की जाँच करें। फिर से पैसे न लें।",
  },
  ta: {
    methods: {
      Cash: "ரொக்கம்",
      Card: "கார்டு",
      UPI: "யுபிஐ",
      Cheque: "காசோலை",
      "Bank transfer": "வங்கி பரிமாற்றம்",
    },
    due: "மீதி",
    confirm: "வரவை உறுதிசெய்",
    saved: "பணம் பதிவு செய்யப்பட்டது.",
    retry: "மீண்டும் சரிபார்",
    warning:
      "வரவு உறுதியாகவில்லை. அதே வரவைச் சரிபார்க்கவும். மறுபடியும் பணம் வாங்க வேண்டாம்.",
  },
} as const;

function HelpSource({
  source,
  api,
  p,
  t,
  disabled,
}: {
  source: NonNullable<AssistTurn["citations"]>[number];
  api: MobileAssist;
  p: Props["palette"];
  t: Props["t"];
  disabled: boolean;
}) {
  const [state, setState] = useState<{
    text?: string;
    failed?: boolean;
    loading?: boolean;
  }>({});
  const opener = useRef<View>(null);
  const closeButton = useRef<View>(null);
  const dismiss = () => {
    setState({});
    if (Platform.OS === "web")
      requestAnimationFrame(() => opener.current?.focus());
  };
  if (!("document_id" in source))
    return (
      <Text selectable style={{ color: p.muted }}>
        {source.title}
      </Text>
    );
  async function toggle() {
    if (state.text) return;
    if (disabled || state.loading || !("document_id" in source)) return;
    setState({ loading: true });
    try {
      setState({ text: await api.openCitation(source) });
    } catch {
      setState({ failed: true });
    }
  }
  return (
    <View style={{ gap: 6 }}>
      <Pressable
        ref={opener}
        testID="assist-citation"
        accessibilityRole="button"
        accessibilityState={{ expanded: !!state.text, busy: !!state.loading }}
        disabled={state.loading || (!state.text && disabled)}
        onPress={() => void toggle()}
        style={{
          minHeight: 44,
          alignSelf: "flex-start",
          justifyContent: "center",
          padding: 10,
          borderColor: p.line,
          borderWidth: 1,
          borderRadius: 10,
        }}
      >
        <Text style={{ color: p.ink, fontWeight: "600" }}>
          {state.failed ? t("retry") + " · " : ""}
          {source.title}
          {state.loading ? " …" : ""}
        </Text>
      </Pressable>
      {state.failed && (
        <Text accessibilityRole="alert" style={{ color: p.danger }}>
          {t("unavailable")}
        </Text>
      )}
      {!!state.text && (
        <Modal
          transparent
          visible
          onRequestClose={dismiss}
          onShow={() => closeButton.current?.focus()}
        >
          <View
            style={{
              flex: 1,
              backgroundColor: "rgba(0,0,0,0.42)",
              paddingHorizontal: 12,
              paddingVertical: 36,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <View
              accessibilityViewIsModal
              style={{
                width: "100%",
                maxWidth: 620,
                maxHeight: "90%",
                backgroundColor: p.paper,
                borderRadius: 16,
                padding: 16,
                gap: 12,
              }}
            >
              <View
                style={{ flexDirection: "row", alignItems: "center", gap: 10 }}
              >
                <Text
                  accessibilityRole="header"
                  numberOfLines={3}
                  style={{
                    flex: 1,
                    fontWeight: "700",
                    fontSize: 17,
                    color: p.ink,
                  }}
                >
                  {source.title}
                </Text>
                <Pressable
                  ref={closeButton}
                  testID="assist-source-close"
                  accessibilityRole="button"
                  onPress={dismiss}
                  style={{
                    minHeight: 44,
                    paddingHorizontal: 10,
                    borderWidth: 1,
                    borderColor: p.line,
                    borderRadius: 10,
                    justifyContent: "center",
                  }}
                >
                  <Text style={{ color: p.ink, fontWeight: "600" }}>
                    {t("close")}
                  </Text>
                </Pressable>
              </View>
              <ScrollView
                testID="assist-source-text"
                style={{
                  flexShrink: 1,
                  borderTopWidth: 1,
                  borderColor: p.line,
                }}
                contentContainerStyle={{ paddingVertical: 12 }}
              >
                <Text
                  selectable
                  style={{ color: p.ink, fontSize: 16, lineHeight: 24 }}
                >
                  {state.text}
                </Text>
              </ScrollView>
            </View>
          </View>
        </Modal>
      )}
    </View>
  );
}
export function AssistChat({
  shopId,
  staffId,
  checkoutScope,
  branchId,
  base,
  initialSettings = false,
  scrollRef,
  palette: p,
  locale,
  currency,
  t,
  close,
  onAccessChanged,
}: Props) {
  const api = useMemo(
    () =>
      new MobileAssist(
        new PosnicApi(base, fetch, 60000, { id: shopId, branchId, staffId }),
      ),
    [base, shopId, branchId, staffId],
  );
  const [recovery, setRecovery] = useState<{
    raw: string;
    refund?: Entry;
    summary?: AssistTurn["receipt_summary"];
    state:
      | "unknown"
      | "ready"
      | "processing"
      | "unavailable"
      | "verify_stock"
      | "payment_required";
    refundConflict?: string;
    repairBill?: string;
  }>();
  const pendingPayment = useRef(false);
  const revealedTurn = useRef(-1);
  const turnOffsets = useRef<number[]>([]);
  const lastReview = useRef<string | undefined>(undefined);
  const lastSaleChange = useRef<AssistTurn | undefined>(undefined);
  const [access, setAccess] = useState<AssistAccess>();
  const [initialRevision, setInitialRevision] = useState<string>();
  const [accessState, setAccessState] = useState<AccessState>("ready");
  const watch = useRef<ReturnType<typeof watchAssistAccess> | undefined>(
    undefined,
  );
  const accessChangedRef = useRef(onAccessChanged);
  accessChangedRef.current = onAccessChanged;
  useEffect(() => {
    if (!initialRevision) return;
    const current = watchAssistAccess(
      initialRevision,
      () => api.accessRevision(),
      (state) => {
        setAccessState(state);
        if (state === "denied") accessChangedRef.current();
      },
    );
    watch.current = current;
    const listener = AppState.addEventListener("change", (state) => {
      if (state === "active") void current.resume();
      else current.suspend();
    });
    if (AppState.currentState && AppState.currentState !== "active")
      current.suspend();
    return () => {
      current.stop();
      listener.remove();
      watch.current = undefined;
    };
  }, [api, initialRevision]);
  const [model, setModel] = useState<ModelChoice>();
  const models = useMemo(() => chatModels(access), [access]);
  const choice = selectedModel(models, model, access?.models?.defaultModel);
  const [cartIndex, setCartIndex] = useState<number>();
  const [entries, setEntries] = useState<Entry[]>([]);
  const [votes, setVotes] = useState<Record<string, boolean>>({});
  const [notes, setNotes] = useState<Record<string, string | undefined>>({});
  const [conversation, setConversation] = useState<string>();
  const receiptContext = useRef<string | undefined>(undefined);
  const [savedItems, setSavedItems] = useState<
    Record<number, AssistItem | undefined>
  >({});
  const [openTaxes, setOpenTaxes] = useState<
    Record<string, AssistTax | undefined>
  >({});
  const [saved, setSaved] = useState<SavedMessage[]>([]);
  const [history, setHistory] = useState<HistoryPage | null>(null);
  const [historyQuery, setHistoryQuery] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [historyError, setHistoryError] = useState<"search" | "page">();
  const [failedQuery, setFailedQuery] = useState("");
  const [failedChat, setFailedChat] = useState<string>();
  const [input, setInput] = useState("");
  const composerRef = useRef<TextInput>(null);
  const composerScroll = useRef<ScrollView>(null);
  const inputY = useRef(0);
  const { height: viewportHeight } = useWindowDimensions();
  const shortScreen = viewportHeight < 480;
  const [transcriptWidth, setTranscriptWidth] = useState(0);
  const [transcriptHeight, setTranscriptHeight] = useState(0);
  const revealInput = () =>
    composerScroll.current?.scrollTo({
      y: Math.max(0, inputY.current - 6),
      animated: false,
    });
  const revealTurn = (y: number) =>
    scrollRef.current?.scrollTo({ y, animated: false });
  const [showStarter, setShowStarter] = useState(false);
  const [queue, setQueue] = useState<QueuedQuestion[]>([]);
  const nextQuestion = useRef(0);
  const attachmentId = useRef(0);
  const [editing, setEditing] = useState<{ id: number; text: string }>();
  const [asking, setAsking] = useState("");
  const [paused, setPaused] = useState(false);
  const [settings, setSettings] = useState(initialSettings);
  const [managed, setManaged] = useState<HistoryPage | null>(null);
  const [pendingDelete, setPendingDelete] = useState<string>();
  const [supportAttachment, setSupportAttachment] = useState<{
    original: string;
    text: string;
    conversation?: string;
    exchange?: string;
  }>();
  const [supportOpen, setSupportOpen] = useState(false);
  const [supportChat, setSupportChat] = useState<{
    id: string;
    title: string;
    messages: SavedMessage[];
  }>();
  const [email, setEmail] = useState("");
  const [issue, setIssue] = useState("");
  const [reference, setReference] = useState("");
  const [attachments, setAttachments] = useState(false);
  const [file, setFile] = useState<ChatFile | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const capture = useRef<ReturnType<typeof startDictation> | null>(null);
  const [recording, setRecording] = useState(false);
  const active = useRef(false),
    mounted = useRef(true);
  const run = useCallback(
    async (work: () => Promise<void>) => {
      if (active.current) return;
      active.current = true;
      setBusy(true);
      setError("");
      try {
        await work();
      } catch (e) {
        if (mounted.current)
          setError(
            e instanceof ApiError
              ? e.detail || t(e.message)
              : e instanceof Error &&
                  e.message === "assistWorkbookInvalid" &&
                  "cell" in e &&
                  "field" in e
                ? e.cell + " · " + e.field + "\n" + t(e.message)
                : e instanceof Error &&
                    [
                      "availability4",
                      "assistCsvInvalid",
                      "assistWorkbookInvalid",
                      "assistFileInvalid",
                      "assistPdfInvalid",
                      "photoInvalid",
                      "assistMicUnavailable",
                    ].includes(e.message)
                  ? t(e.message)
                  : t("networkError"),
          );
      } finally {
        active.current = false;
        if (mounted.current) setBusy(false);
      }
    },
    [t],
  );
  // Retrying access must restore the same checkout guard as a cold start.
  function openSession() {
    return run(async () => {
      const value = await api.access();
      const raw = await vault.checkoutMarker(checkoutScope);
      if (!mounted.current) return;
      // A wording or shop refresh can run openSession again without
      // unmounting this transcript. Never adopt changed rights in place.
      if (initialRevision && initialRevision !== value.accessRevision) {
        setAccessState("denied");
        accessChangedRef.current();
        return;
      }
      setInitialRevision((previous) => previous ?? value.accessRevision);
      setAccess(value);
      if (raw) {
        pendingPayment.current = true;
        setRecovery({ raw, state: "unknown" });
        await reconcile(raw, false);
      }
    });
  }
  useEffect(() => {
    mounted.current = true;
    void openSession();
    return () => {
      mounted.current = false;
      capture.current?.abort();
      capture.current = null;
    };
  }, [api, run, checkoutScope]);
  function dictate() {
    if (capture.current) {
      capture.current.finish();
      return;
    }
    if (!access?.cloud || !access.voice || !canDictate()) return;
    void run(async () => {
      const session = startDictation();
      capture.current = session;
      setRecording(true);
      try {
        const pcm = await session.result.catch(() => {
          throw Error("assistMicUnavailable");
        });
        if (!mounted.current || capture.current !== session) return;
        setRecording(false);
        const text = pcm ? (await api.dictate(pcm)).trim() : "";
        if (!mounted.current || capture.current !== session) return;
        if (!text) {
          setError(t("assistNoSpeech"));
          return;
        }
        setInput((previous) =>
          [previous.trimEnd(), text].filter(Boolean).join(" "),
        );
      } finally {
        if (capture.current === session) {
          capture.current = null;
          if (mounted.current) setRecording(false);
        }
      }
    });
  }
  const update = (index: number, patch: Partial<Entry>) => {
    if (mounted.current)
      setEntries((all) =>
        all.map((entry, i) => (i === index ? { ...entry, ...patch } : entry)),
      );
  };
  // Side conversations preserve the cart identity for edits only. Approval
  // still requires a visible review with the exact revision and tender.
  function appendTurn(next: Entry) {
    setEntries((all) => {
      const last = all.at(-1);
      const source = last?.suspendedSale ?? last;
      const key = currentCart(source);
      const picker = next.reply.item_picker;
      const suspendedSale =
        source &&
        key &&
        !next.reply.cash_review &&
        (!picker || key === picker.cart_review)
          ? {
              reply: source.reply,
              tender: source.tender,
              waitingForCash: source.waitingForCash,
              tenderError: source.tenderError,
              splitFields: source.splitFields,
            }
          : undefined;
      return [
        ...all.map((old) => {
          if (old.suspendedSale) return { ...old, suspendedSale: undefined };
          if (!currentCart(old)) return old;
          const bill = old.reply.receipt_summary;
          return {
            ...old,
            waitingForCash: false,
            reply: {
              ...old.reply,
              cash_review: undefined,
              answer:
                t(bill?.credit ? "assistCreditReview" : "assistCashReview") +
                " · " +
                (bill
                  ? bill.currency +
                    " " +
                    bill.total.toFixed(bill.currencyDigits)
                  : t("cart")),
            },
          };
        }),
        {
          ...next,
          suspendedSale,
          tender:
            next.tender ??
            (source && key && !last?.staleSale
              ? revisedTender(source.reply, next.reply, source.tender)
              : undefined),
        },
      ];
    });
  }
  const cancelPaused = (question: string) => {
    const sale = entries.at(-1)?.suspendedSale;
    if (
      !sale ||
      active.current ||
      pendingPayment.current ||
      queue.length ||
      !canApplyChanges
    )
      return;
    void run(async () => {
      await api.cancelCheckout(sale.reply);
      if (!mounted.current) return;
      setEntries((all) => {
        const last = all.at(-1);
        if (!last || last.suspendedSale !== sale) return all;
        return [
          ...all.slice(0, -1),
          { ...last, suspendedSale: undefined },
          {
            question,
            reply: {
              answer: checkoutMessage(sale.reply, "assistCheckoutCancelled"),
            },
          },
        ];
      });
    });
  };
  function recordApproval(i: number, entry: Entry) {
    const { reply, result, pendingDecision, revisionText, decisionStatus } =
      entry;
    const details = reply.review_details;
    if (!details || !validCataloguePreview(reply)) return null;
    if (reply.catalog_branch !== branchId) {
      return (
        <Text accessibilityRole="alert" style={{ color: p.danger }}>
          {t("connectionWrongShop")}
        </Text>
      );
    }
    const heading =
      "phone" in details
        ? t("addCustomer")
        : "discount" in details
          ? t("category")
          : "previous" in details
            ? t("price")
            : t("newItem");
    const status =
      revisionText !== undefined
        ? t("edit")
        : pendingDecision
          ? t("retry")
          : decisionStatus === "saved"
            ? t("synced")
            : decisionStatus === "cancelled"
              ? t("inventorycancelled")
              : result
                ? ""
                : t("inventoryReview");
    const fields: [string, string][] = [];
    if ("phone" in details) fields.push([t("phone"), details.phone]);
    else if ("discount" in details)
      fields.push([t("assistDiscount"), details.discount + "%"]);
    else if ("previous" in details) {
      const before =
        details.previous === null
          ? "—"
          : details.currency + " " + details.previous;
      const after = details.currency + " " + details.amount;
      fields.push([
        t("price"),
        before + (locale.startsWith("en") ? " to " : " → ") + after,
      ]);
    } else {
      fields.push(
        [t("price"), details.currency + " " + details.amount],
        [t("availabilityStock"), String(details.stock)],
      );
      if (details.includedTax)
        fields.push([t("productTaxIncluded"), details.includedTax]);
    }
    const compact = transcriptHeight > 0 && transcriptHeight < 400;
    const landscapeReview =
      compact &&
      transcriptWidth >= 620 &&
      !result &&
      revisionText === undefined &&
      !pendingDecision;
    return (
      <View
        testID="catalog-card"
        onLayout={(event) => {
          if (
            !compact ||
            result ||
            i !== entries.length - 1 ||
            lastReview.current === reply.proposal ||
            revisionText !== undefined
          )
            return;
          lastReview.current = reply.proposal;
          const y = event.nativeEvent.layout.y;
          requestAnimationFrame(() => {
            if (mounted.current && lastReview.current === reply.proposal)
              revealTurn((turnOffsets.current[i] ?? 0) + y - 4);
          });
        }}
        style={{
          flexDirection: landscapeReview ? "row" : "column",
          alignItems: landscapeReview ? "center" : "stretch",
          gap: compact ? 7 : 12,
          borderRadius: 16,
          borderWidth: 1,
          borderColor: p.line,
          padding: landscapeReview ? 6 : compact ? 10 : 14,
          backgroundColor: p.paper,
        }}
      >
        <View
          style={{
            gap: compact ? 1 : 4,
            width: landscapeReview ? 148 : undefined,
          }}
        >
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: 6,
            }}
          >
            <Text
              accessibilityRole="header"
              style={{
                color: p.ink,
                fontSize: 17,
                fontWeight: "700",
                flexShrink: 1,
              }}
            >
              {heading}
            </Text>
            {!!status && (
              <Text
                testID="catalog-state"
                style={{
                  color: p.ink,
                  backgroundColor: p.soft,
                  fontSize: 13,
                  fontWeight: "600",
                  paddingVertical: 4,
                  paddingHorizontal: 9,
                  borderRadius: 12,
                }}
              >
                {status}
              </Text>
            )}
          </View>
          <Text style={{ color: p.muted }}>{details.outlet}</Text>
        </View>
        <View
          style={{
            backgroundColor: p.soft,
            borderRadius: 10,
            flex: landscapeReview ? 1 : undefined,
            padding: compact ? 8 : 12,
            gap: compact ? 2 : 5,
          }}
        >
          <Text
            selectable
            style={{ color: p.ink, fontSize: 16, fontWeight: "700" }}
          >
            {details.name}
          </Text>
          {"sku" in details && details.sku && (
            <Text selectable style={{ color: p.muted }}>
              SKU {details.sku}
            </Text>
          )}
          {fields.map(([label, value]) => (
            <View key={label} style={{ gap: 3, marginTop: compact ? 1 : 5 }}>
              {label !== heading && (
                <Text style={{ color: p.muted, fontSize: 13 }}>{label}</Text>
              )}
              <Text
                selectable
                testID="catalog-value"
                style={{
                  color: p.ink,
                  fontWeight: "600",
                  fontSize: 16,
                  fontVariant: ["tabular-nums"],
                }}
              >
                {value}
              </Text>
            </View>
          ))}
        </View>
        {result ? (
          <Text
            selectable
            accessibilityLiveRegion="polite"
            style={{ color: p.ink, lineHeight: 21 }}
          >
            {result}
          </Text>
        ) : (
          catalogDecision(i, entry, landscapeReview)
        )}
      </View>
    );
  }

  function stockPanel(i: number, entry: Entry) {
    const review =
      branchId &&
      (entry.reply.stock_review
        ? stockReview(entry.reply, branchId)
        : transferReview(entry.reply, branchId));
    if (!review)
      return (
        <Text accessibilityRole="alert" style={{ color: p.danger }}>
          {t("assistUnverifiedDraft")}
        </Text>
      );
    const adjustment = "manager" in review;
    const kind = adjustment ? "adjustment" : "transfer";
    const manager = adjustment && review.manager;
    const scale = adjustment ? 1000 : 1;
    const { quantity, unit, name, sku } = adjustment
      ? review.snapshot
      : review.snapshot.plan;
    const legs = adjustment
      ? [review.snapshot]
      : [review.snapshot.plan.source, review.snapshot.plan.destination];
    const state = entry.transferState;
    const latest = i === entries.length - 1;
    const locked =
      busy ||
      queue.length > 0 ||
      !canApplyChanges ||
      pendingPayment.current ||
      !latest ||
      !!state;
    const decide = (cancel: boolean) =>
      void run(async () => {
        if (locked) return;
        try {
          const saved = adjustment
            ? await api.decideStock(entry.reply, branchId, cancel)
            : await api.decideTransfer(entry.reply, branchId, cancel);
          update(i, { transferState: saved });
        } catch (error) {
          const refused =
            error instanceof ApiError &&
            [400, 403, 404, 409].includes(error.status);
          update(i, { transferState: refused ? "refused" : "unknown" });
        }
      });
    const message =
      state === "cancelled"
        ? "inventorycancelled"
        : state === "saved" || state === "already"
          ? "inventorycomplete"
          : state === "unknown"
            ? "inventoryUncertain"
            : state === "refused" || !latest || !canApplyChanges
              ? "assistUnverifiedDraft"
              : "inventoryDraftHelp";
    return (
      <View
        testID={"assist-" + kind}
        style={{
          backgroundColor: p.paper,
          borderRadius: 14,
          borderWidth: 1,
          borderColor: p.line,
          padding: 12,
          gap: 10,
        }}
      >
        <Text
          style={{ color: p.ink, fontWeight: "700", fontSize: 16 }}
          selectable
        >
          {name} · {sku}
        </Text>
        <Text style={{ color: p.ink, fontWeight: "600" }}>
          {adjustment ? t(`inventory${review.snapshot.mode}`) + " · " : ""}
          {quantity / scale} {unit}
        </Text>
        {state !== "cancelled" &&
          legs.map((leg) => (
            <View
              key={leg.branch}
              style={{
                flexDirection: "row",
                justifyContent: "space-between",
                flexWrap: "wrap",
                gap: 6,
                borderTopWidth: 1,
                borderTopColor: p.line,
                paddingTop: 8,
              }}
            >
              <Text style={{ color: p.ink, flexShrink: 1 }}>{leg.outlet}</Text>
              <Text style={{ color: p.ink, fontWeight: "600" }}>
                {leg.before / scale} → {leg.after / scale}
              </Text>
            </View>
          ))}
        <Text
          accessibilityLiveRegion="polite"
          selectable
          style={{
            color:
              state === "unknown" || state === "refused" ? p.danger : p.muted,
          }}
        >
          {manager && message === "inventoryDraftHelp"
            ? entry.reply.answer
            : t(message)}
          {!adjustment && (state === "saved" || state === "already")
            ? " · " + review.id
            : ""}
        </Text>
        {!state && latest && canApplyChanges && (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {(manager ? [true] : [false, true]).map((cancel) => (
              <Pressable
                key={String(cancel)}
                testID={kind + (cancel ? "-cancel" : "-confirm")}
                accessibilityRole="button"
                disabled={locked}
                onPress={() => decide(cancel)}
                style={({ pressed }) => ({
                  minHeight: 46,
                  paddingHorizontal: 12,
                  paddingVertical: 10,
                  flexGrow: 1,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: cancel ? p.paper : p.accent,
                  borderRadius: 10,
                  borderWidth: 1,
                  borderColor: cancel ? p.muted : p.accent,
                  opacity: locked || pressed ? 0.6 : 1,
                })}
              >
                <Text
                  style={{
                    color: cancel ? p.ink : p.onAccent,
                    fontWeight: "600",
                  }}
                >
                  {t(cancel ? "cancel" : "inventoryConfirm")}
                </Text>
              </Pressable>
            ))}
          </View>
        )}
      </View>
    );
  }
  function conversionPanel(i: number, entry: Entry) {
    const view = conversionPreview(entry.reply, branchId);
    if (!view)
      return (
        <Text accessibilityRole="alert" style={{ color: p.danger }}>
          {t("supplierReviewMismatch")}
        </Text>
      );
    const state = entry.conversionState;
    const retry = state === "uncertain";
    const latest = i === entries.length - 1;
    const actionable = retry || (!state && latest);
    const locked =
      busy || queue.length > 0 || !canApplyChanges || pendingPayment.current;
    const order = view.kind === "order";
    const label = t(order ? "assistIssueInvoice" : "assistDraftInvoice");
    const record = () =>
      void run(async () => {
        if (locked || !branchId || !actionable) return;
        try {
          const saved = await api.convertInvoice(entry.reply, branchId);
          update(i, {
            conversionState: "saved",
            conversionMessage:
              t(
                saved.existing ? "assistExistingInvoice" : "assistInvoiceSaved",
              ) +
              " · " +
              saved.invoice_id,
          });
        } catch (error) {
          const refused =
            error instanceof ApiError &&
            [400, 403, 404, 409].includes(error.status);
          update(i, {
            conversionState: refused ? "refused" : "uncertain",
            conversionMessage: refused
              ? error.detail || t("supplierReviewMismatch")
              : t("assistDecisionRetry"),
          });
        }
      });
    const compact = transcriptHeight < 400;
    const button = (
      key: string,
      text: string,
      action: () => void,
      primary = false,
    ) => (
      <Pressable
        accessibilityRole="button"
        testID={"conversion-" + key}
        disabled={locked}
        onPress={action}
        style={({ pressed }) => ({
          flexGrow: 1,
          minHeight: 46,
          paddingHorizontal: 12,
          paddingVertical: 10,
          justifyContent: "center",
          alignItems: "center",
          borderRadius: 10,
          borderWidth: 1,
          borderColor: primary ? p.accent : p.muted,
          backgroundColor: primary ? p.accent : p.paper,
          opacity: locked || pressed ? 0.6 : 1,
        })}
      >
        <Text
          style={{ fontWeight: "600", color: primary ? p.onAccent : p.ink }}
        >
          {text}
        </Text>
      </Pressable>
    );
    return (
      <View
        testID="conversion-review"
        style={{
          padding: compact ? 9 : 14,
          gap: compact ? 6 : 11,
          borderRadius: 16,
          borderColor: p.line,
          borderWidth: 1,
        }}
        onLayout={({ nativeEvent: { layout } }) => {
          if (
            !latest ||
            state ||
            lastReview.current === entry.reply.invoice_review
          )
            return;
          lastReview.current = entry.reply.invoice_review;
          requestAnimationFrame(() => {
            if (
              mounted.current &&
              lastReview.current === entry.reply.invoice_review
            )
              revealTurn(
                Math.max(0, (turnOffsets.current[i] ?? 0) + layout.y - 4),
              );
          });
        }}
      >
        <Text
          accessibilityRole="header"
          selectable
          style={{ fontSize: 17, fontWeight: "700", color: p.ink }}
        >
          {view.number}
        </Text>
        <Text style={{ color: p.muted }}>
          {t(order ? "assistNoRebooking" : "assistDraftOnly")}
        </Text>
        <View
          style={{
            backgroundColor: p.soft,
            borderRadius: 10,
            padding: 10,
            gap: 7,
          }}
        >
          {view.rows.map(([name, qty, price], index) => (
            <View
              key={index}
              style={{
                flexDirection: "row",
                justifyContent: "space-between",
                flexWrap: "wrap",
                gap: 6,
              }}
            >
              <Text selectable style={{ color: p.ink, flexShrink: 1 }}>
                {name}
              </Text>
              <Text
                selectable
                style={{ color: p.ink, fontVariant: ["tabular-nums"] }}
              >
                {qty} × {price.toFixed(2)}
              </Text>
            </View>
          ))}
          <View
            style={{
              flexDirection: "row",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: 8,
            }}
          >
            <Text selectable style={{ color: p.muted }}>
              {t("tax")} · {view.tax.toFixed(2)}
            </Text>
            <Text selectable style={{ color: p.ink, fontWeight: "700" }}>
              {t("total")} · {view.total.toFixed(2)}
            </Text>
          </View>
        </View>
        {!!entry.conversionMessage && (
          <Text
            testID="conversion-state"
            accessibilityLiveRegion="polite"
            selectable
            style={{
              color: retry || state === "refused" ? p.danger : p.ink,
              fontWeight: "600",
            }}
          >
            {entry.conversionMessage}
          </Text>
        )}
        {actionable &&
          (canApplyChanges ? (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {button(
                "confirm",
                retry ? t("retry") + " · " + label : label,
                record,
                true,
              )}
              {!retry &&
                button("cancel", t("cancel"), () =>
                  update(i, {
                    conversionState: "cancelled",
                    conversionMessage: t("inventorycancelled"),
                  }),
                )}
            </View>
          ) : (
            <Text style={{ color: p.muted }}>{t("assistRead")}</Text>
          ))}
      </View>
    );
  }

  function collectionPanel(i: number, entry: Entry) {
    const { reply, collectionState: state } = entry;
    const language = reply.invoice_payment_language;
    const wording = language ? translator(language) : t;
    const copy = language && invoiceWording[language];
    const latest = i === entries.length - 1;
    const locked =
      busy || queue.length > 0 || !canApplyChanges || pendingPayment.current;
    const compact = transcriptHeight > 0 && transcriptHeight < 320;
    const button = (
      name: string,
      label: string,
      press: () => void,
      primary = false,
    ) => (
      <Pressable
        key={name}
        testID={"invoice-" + name}
        accessibilityRole="button"
        disabled={locked}
        onPress={press}
        style={({ pressed }) => ({
          flexGrow: 1,
          minHeight: 46,
          paddingHorizontal: 14,
          paddingVertical: 10,
          ...(compact && (name === "confirm" || name === "cancel")
            ? {
                flexBasis: primary ? "64%" : "30%",
                paddingHorizontal: 6,
                paddingVertical: 6,
              }
            : {}),
          alignItems: "center",
          justifyContent: "center",
          borderRadius: 10,
          borderWidth: 1,
          borderColor: primary ? p.accent : p.line,
          backgroundColor: primary ? p.accent : pressed ? p.soft : p.paper,
          opacity: locked || pressed ? 0.65 : 1,
        })}
      >
        <Text
          style={{
            color: primary ? p.onAccent : p.ink,
            fontWeight: "600",
            textAlign: "center",
          }}
        >
          {label}
        </Text>
      </Pressable>
    );
    if (reply.intent === "invoice_payment_details")
      return (
        <View style={{ gap: 12 }}>
          <Text
            selectable
            style={{ color: p.ink, fontSize: 16, lineHeight: 23 }}
          >
            {reply.answer}
          </Text>
          {latest && canApplyChanges && !!reply.suggestions?.length && (
            <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
              {[...new Set(reply.suggestions)].map((method) => {
                const label = copy?.methods[method] ?? method;
                return button(method, label, () =>
                  submitQuestion(label, false),
                );
              })}
            </View>
          )}
        </View>
      );
    const c = verifiedCollection(reply, branchId);
    if (!c)
      return (
        <Text
          testID="invoice-invalid"
          accessibilityRole="alert"
          style={{ color: p.danger }}
        >
          {wording("supplierReviewMismatch")}
        </Text>
      );
    const retry = state === "uncertain";
    const done = state === "saved";
    const closed = done || state === "cancelled" || state === "rejected";
    // Once a new turn removes the payment controls, the proposed balance
    // must not look like a receipt. Keep saved outcomes and retry controls.
    if (!latest && !closed && !retry) {
      return (
        <Text
          testID="previous-invoice-payment"
          selectable
          style={{ color: p.muted }}
        >
          {c.number} · {wording("inventoryReview")} ·{" "}
          {wording("inventoryInactive")}
        </Text>
      );
    }
    const record = () =>
      void run(async () => {
        if (locked || !branchId || closed || (!latest && !retry)) return;
        try {
          await api.collectInvoice(reply, branchId);
          update(i, { collectionState: "saved", collectionError: undefined });
        } catch (e) {
          const refused =
            e instanceof ApiError && [400, 403, 409].includes(e.status);
          update(i, {
            collectionState: refused ? "rejected" : "uncertain",
            collectionError: refused
              ? e.detail || wording("supplierReviewMismatch")
              : (copy?.warning ?? t("assistDecisionRetry")),
          });
        }
      });
    const money = (value: number) =>
      c.currency + " " + (value / 100).toFixed(2);
    return (
      <View
        testID="invoice-review"
        onLayout={({ nativeEvent: { layout } }) => {
          if (!latest || closed || lastReview.current === c.request_id) return;
          lastReview.current = c.request_id;
          requestAnimationFrame(() => {
            if (mounted.current && lastReview.current === c.request_id)
              revealTurn(
                Math.max(0, (turnOffsets.current[i] ?? 0) + layout.y - 4),
              );
          });
        }}
        style={{
          borderRadius: 16,
          borderColor: p.line,
          borderWidth: 1,
          padding: compact ? 8 : 12,
          gap: compact ? 6 : 10,
        }}
      >
        <View
          style={{
            flexDirection: "row",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 6,
          }}
        >
          <Text
            selectable
            accessibilityRole="header"
            style={{
              color: p.ink,
              fontWeight: "700",
              fontSize: 17,
              flexShrink: 1,
            }}
          >
            {c.number}
          </Text>
          <Text
            style={{
              backgroundColor: p.soft,
              color: p.ink,
              paddingHorizontal: 10,
              paddingVertical: 5,
              borderRadius: 12,
            }}
          >
            {copy?.methods[c.method] ?? c.method}
          </Text>
        </View>
        <View
          style={{
            backgroundColor: p.soft,
            borderRadius: 10,
            padding: compact ? 6 : 10,
            gap: compact ? 3 : 5,
          }}
        >
          <Text style={{ color: p.muted }}>{wording("amount")}</Text>
          <Text
            selectable
            style={{ color: p.ink, fontSize: 21, fontWeight: "700" }}
          >
            {money(c.amount)}
          </Text>
          {(!closed || done) && !retry && (
            <Text selectable style={{ color: p.ink }}>
              {copy?.due ?? t("assistBalanceDue")} · {money(c.due)} →{" "}
              {money(c.due - c.amount)}
            </Text>
          )}
        </View>
        {(closed || retry) && (
          <Text
            testID="invoice-state"
            accessibilityLiveRegion="polite"
            style={{
              color: entry.collectionError ? p.danger : p.ink,
              fontWeight: "600",
            }}
          >
            {entry.collectionError ||
              (done
                ? (copy?.saved ?? t("supplierRecorded"))
                : wording("inventorycancelled"))}
          </Text>
        )}
        {!closed &&
          (latest || retry) &&
          (canApplyChanges ? (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {button(
                "confirm",
                retry
                  ? (copy?.retry ?? t("retry") + " · " + t("supplierRecord"))
                  : (copy?.confirm ?? t("recordPayment")),
                record,
                true,
              )}
              {!retry &&
                button("cancel", wording("cancel"), () =>
                  update(i, { collectionState: "cancelled" }),
                )}
            </View>
          ) : (
            <Text style={{ color: p.muted }}>{wording("assistRead")}</Text>
          ))}
      </View>
    );
  }

  function catalogDecision(i: number, entry: Entry, sideBySide = false) {
    const { reply, question, revisionText, pendingDecision } = entry;
    if (reply.catalog_branch && reply.catalog_branch !== branchId)
      return (
        <Text accessibilityRole="alert" style={{ color: p.ink }}>
          {t("connectionWrongShop")}
        </Text>
      );
    const editing = revisionText !== undefined;
    const filtered = !!entry.reviewFilter?.trim() && !editing;
    const valid = validCataloguePreview(reply);
    const changes =
      valid && reply.batch_size
        ? (reply.assignmentCount ??
          (reply.catalog_kind === "barcodes"
            ? reply.batch_size
            : reply.presentation?.rows.filter((row) => row[2] !== row[3])
                .length))
        : undefined;
    const locked = busy || queue.length > 0 || pendingPayment.current;
    const choose = (decision: "save" | "cancel" | "edit") =>
      void run(async () => {
        if (locked || (pendingDecision && pendingDecision !== decision)) return;
        try {
          if (decision === "save") {
            if (!canApplyChanges || filtered || !valid) return;
            const saved = await api.confirm(reply);
            if (saved.intent === "catalog_partial") {
              update(i, {
                reply: {
                  answer: saved.answer!,
                  intent: saved.intent,
                  presentation: saved.presentation,
                  conversation_id: reply.conversation_id,
                },
                pendingDecision: undefined,
                reviewFilter: undefined,
              });
              return;
            }
            update(i, {
              result: saved.answer,
              decisionStatus:
                saved.intent === "catalog_saved" ? "saved" : undefined,
              savedItemId: saved.itemId ?? undefined,
              savedTaxId: saved.taxId ?? undefined,
              pendingDecision: undefined,
            });
          } else {
            const cancelled = await api.cancelProposal(reply);
            if (decision === "edit")
              update(i, {
                revisionText: question,
                cancelledMessage: cancelled.answer,
                decisionStatus: "cancelled",
                pendingDecision: undefined,
              });
            else
              update(i, {
                result: cancelled.answer,
                decisionStatus: "cancelled",
                pendingDecision: undefined,
              });
          }
        } catch (error) {
          if (error instanceof ApiError && [400, 409].includes(error.status)) {
            update(i, {
              result: error.detail || t("inventoryUncertain"),
              pendingDecision: undefined,
            });
          } else if (
            !(error instanceof ApiError) ||
            !error.status ||
            error.status === 408 ||
            error.status >= 500
          ) {
            // Only retry the same proposal and decision after an ambiguous response.
            update(i, { pendingDecision: decision });
            return;
          }
          throw error;
        }
      });
    const button = (
      id: string,
      label: string,
      action: () => void,
      primary = false,
      disabled = false,
    ) => (
      <Pressable
        testID={"catalog-" + id}
        accessibilityRole="button"
        disabled={locked || disabled}
        onPress={action}
        style={({ pressed }) => ({
          minHeight: 46,
          flexGrow: 1,
          flexBasis: id === "clear-filter" ? "auto" : primary ? "100%" : 96,
          borderRadius: 10,
          borderWidth: 1,
          borderColor: primary ? p.accent : p.muted,
          backgroundColor: primary ? p.accent : "transparent",
          justifyContent: "center",
          alignItems: "center",
          paddingHorizontal: 12,
          paddingVertical: 10,
          opacity: locked || disabled || pressed ? 0.55 : 1,
        })}
      >
        <Text
          style={{ fontWeight: "700", color: primary ? p.onAccent : p.ink }}
        >
          {label}
        </Text>
      </Pressable>
    );
    return (
      <View
        style={{ gap: 10, width: sideBySide ? 218 : undefined }}
        testID="catalog-decision"
      >
        {valid &&
          !editing &&
          reply.catalog_kind === "bundle" &&
          reply.presentation && (
            <View
              testID="bundle-preview"
              style={{
                padding: 12,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: p.line,
                backgroundColor: p.soft,
                gap: 8,
              }}
            >
              <Text style={{ color: p.ink, fontSize: 16, fontWeight: "700" }}>
                {reply.presentation.title}
              </Text>
              {reply.presentation.rows.map(([name, quantity], index) => (
                <View
                  key={index}
                  style={{
                    flexDirection: "row",
                    gap: 8,
                    alignItems: "baseline",
                  }}
                >
                  <Text style={{ flex: 1, color: p.ink }}>{name}</Text>
                  <Text
                    accessibilityLabel={t("quantity") + " " + quantity}
                    style={{ color: p.ink, fontWeight: "600" }}
                  >
                    × {quantity}
                  </Text>
                </View>
              ))}
              <Text
                style={{
                  color: p.ink,
                  lineHeight: 20,
                  paddingTop: 8,
                  borderTopWidth: 1,
                  borderTopColor: p.line,
                }}
              >
                {reply.presentation.note}
              </Text>
            </View>
          )}
        {valid &&
          !editing &&
          reply.availability_review &&
          (reply.catalog_kind === "restore" ||
            reply.catalog_kind === "archive") && (
            <View
              testID="availability-preview"
              style={{
                padding: 12,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: p.line,
                backgroundColor: p.soft,
                gap: 4,
              }}
            >
              <Text style={{ color: p.ink, fontSize: 16, fontWeight: "700" }}>
                {reply.availability_review.name}
              </Text>
              <Text style={{ color: p.ink }}>
                {reply.availability_review.outlet}
                {reply.availability_review.sku
                  ? " · SKU " + reply.availability_review.sku
                  : ""}
              </Text>
              <Text style={{ color: p.ink, fontWeight: "600", lineHeight: 22 }}>
                {reply.availability_review.from
                  ? t("availability8")
                  : t("availability7")}
                {" → "}
                {reply.availability_review.to
                  ? t("availability9")
                  : t("availability10")}
              </Text>
              {!!reply.presentation?.note && (
                <Text style={{ color: p.ink }}>{reply.presentation.note}</Text>
              )}
            </View>
          )}
        {!valid && !editing && (
          <Text accessibilityRole="alert" style={{ color: p.danger }}>
            {t("assistIncompleteReview")}
          </Text>
        )}
        {filtered && (
          <>
            <Text
              accessibilityLiveRegion="polite"
              style={{ color: p.ink, lineHeight: 22 }}
            >
              {t("assistClearReview")}
            </Text>
            {button("clear-filter", t("all"), () =>
              update(i, { reviewFilter: "" }),
            )}
          </>
        )}
        {pendingDecision && (
          <Text
            accessibilityLiveRegion="polite"
            style={{ color: p.ink, lineHeight: 22 }}
          >
            {t("assistDecisionRetry")}
          </Text>
        )}
        {editing && (
          <>
            <Text accessibilityLiveRegion="polite" style={{ color: p.ink }}>
              {entry.cancelledMessage}
            </Text>
            <TextInput
              testID="catalog-revision"
              accessibilityLabel={t("edit")}
              autoFocus
              value={revisionText}
              onChangeText={(revisionText) => update(i, { revisionText })}
              multiline
              maxLength={1000}
              editable={!locked}
              style={{
                borderWidth: 1,
                borderRadius: 10,
                padding: 12,
                color: p.ink,
                borderColor: p.muted,
                minHeight: 80,
                fontSize: 16,
              }}
            />
          </>
        )}
        {valid &&
          !filtered &&
          !editing &&
          !pendingDecision &&
          reply.catalog_kind === "merge_items" && (
            <View testID="merge-balances" style={{ gap: 4 }}>
              {mergeApproval(reply)?.merge_rows.map(
                ([sku, action, before, after]) => (
                  <Text
                    key={sku}
                    style={{ color: p.ink, fontWeight: "600", lineHeight: 21 }}
                  >
                    {sku} · {action} · {before} → {after}
                  </Text>
                ),
              )}
            </View>
          )}
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {editing ? (
            <>
              {button(
                "send",
                t("assistSend"),
                () => {
                  if (!revisionText.trim() || !access || locked) return;
                  submitQuestion(revisionText.trim(), false, undefined, true);
                  update(i, {
                    result: entry.cancelledMessage,
                    revisionText: undefined,
                  });
                },
                true,
                !revisionText.trim() ||
                  !canApplyChanges ||
                  i !== entries.length - 1,
              )}
              {button("discard", t("cancel"), () =>
                update(i, {
                  result: entry.cancelledMessage,
                  revisionText: undefined,
                }),
              )}
            </>
          ) : pendingDecision ? (
            button(
              "retry",
              t("retry") + " · " + t(pendingDecision),
              () => choose(pendingDecision),
              true,
              pendingDecision === "save" &&
                (!canApplyChanges || filtered || !valid),
            )
          ) : (
            <>
              {button(
                "save",
                reply.catalog_kind === "merge_items"
                  ? t("assistMergeProducts")
                  : reply.catalog_kind === "bundle"
                    ? t("save") + " · " + reply.presentation?.title
                    : reply.catalog_kind === "restore" ||
                        reply.catalog_kind === "archive"
                      ? t("availability13")
                      : changes
                        ? t("availability13") + " · " + changes
                        : t("save"),
                () => choose("save"),
                true,
                !canApplyChanges || filtered || !valid,
              )}
              {!entry.localDocument &&
                i === entries.length - 1 &&
                button(
                  "edit",
                  t("edit"),
                  () => choose("edit"),
                  false,
                  !canApplyChanges,
                )}
              {button("cancel", t("cancel"), () => choose("cancel"))}
            </>
          )}
        </View>
      </View>
    );
  }

  const submitQuestion = (
    text: string,
    clearInput: boolean,
    selection?: QueuedQuestion["selection"],
    revisionOnly = false,
  ) => {
    if (!text || !access || pendingPayment.current) return;
    const last = entries.at(-1);
    if (!selection && last?.suspendedSale) {
      if (
        /^(?:please\s+)?(?:cancel|discard)\s+(?:(?:this|the|my|current)\s+)?(?:checkout|sale|cart|basket)[.!]?$/iu.test(
          text,
        )
      ) {
        if (active.current || queue.length) return;
        if (!canApplyChanges) {
          setError(t("assistRead"));
          return;
        }
        cancelPaused(text);
        if (clearInput) setInput("");
        return;
      }
      if (cashReply(text, t) === "yes") {
        setError(t("assistResumePayment"));
        if (clearInput) setInput("");
        return;
      }
    }
    const entry = {
      id: ++nextQuestion.current,
      model: choice,
      selection,
      cashReview: currentCart(last),
      pausedCart: currentCart(last?.suspendedSale),
      tender: entries.at(-1)?.tender,
      text,
      documentId:
        !revisionOnly && !selection && file?.document
          ? attachmentId.current
          : undefined,
    };
    if (!queue.length) setPaused(false);
    setQueue((current) => [...current, entry]);
    if (clearInput) setInput("");
  };
  // Recheck visible reports before rendering the follow-up. Replace the
  // entire reply so report controls and feedback disappear with the figures.
  const refreshOpenReports = async (denied?: {
    kind: "health" | "catalog";
    branch: string;
  }) => {
    // Catalog exports are checked by the catalog endpoint. The history
    // report_access list only covers reports with exchange grants.
    const targets =
      denied?.kind === "catalog" ? catalogReviews : checkedReports;
    const live = new Set(
      entries.filter((row) => targets.has(row.reply.intent ?? "")),
    );
    const restored = new Set(
      saved.filter(
        (row) =>
          row.role === "assistant" && targets.has(row.payload.intent ?? ""),
      ),
    );
    if (!live.size && !restored.size) return;
    let allowed = new Set<string>();
    let answer = t("permissionDenied");
    if (!denied) {
      try {
        if (conversation) allowed = await api.reportAccess(conversation);
      } catch (error) {
        answer =
          error instanceof ApiError ? t(error.message) : t("networkError");
      }
    }
    // An export denial applies to this outlet. Do not wait for
    // another request or hide unrelated reports in the same conversation.
    const restricted = (reply: AssistTurn | SavedMessage["payload"]) =>
      denied
        ? denied.kind === "catalog"
          ? reply.catalog_branch === denied.branch
          : reply.intent === "business_health" &&
            reply.scope?.branch_id === denied.branch
        : !allowed.has(reply.exchange_id ?? "");
    if (!mounted.current) return;
    if (live.size)
      setEntries((rows) =>
        rows.map((row) =>
          live.has(row) && restricted(row.reply)
            ? { question: row.question, reply: { answer } }
            : row,
        ),
      );
    if (restored.size)
      setSaved((rows) =>
        rows.map((row) =>
          restored.has(row) && restricted(row.payload)
            ? { ...row, payload: { answer } }
            : row,
        ),
      );
    return allowed;
  };
  useEffect(() => {
    const entry = queue[0];
    if (
      !entry ||
      accessState !== "ready" ||
      pendingPayment.current ||
      active.current ||
      busy ||
      editing ||
      paused ||
      settings ||
      history ||
      !access
    )
      return;
    const question = entry.text;
    void run(async () => {
      setAsking(entry.selection?.label ?? question);
      setQueue((current) => current.filter((row) => row.id !== entry.id));
      let answered = false;
      try {
        const attached =
          entry.documentId === attachmentId.current ? file : null;
        const named = namedDocumentPrompt(
          question,
          attached?.document ? attached.name : undefined,
        );
        const excerpt = documentExcerpt(
          named?.prompt ?? question,
          access.cloud ? (attached?.document?.text ?? "") : "",
          access.cloud ? attached?.document?.pages : undefined,
          entry.documentId !== undefined,
        );
        if (
          named?.missing ||
          excerpt !== undefined ||
          (named && !access.cloud)
        ) {
          appendTurn({
            question,
            localDocument: true,
            reply: {
              answer: !access.cloud
                ? t("assistFileRequiresCloud")
                : named?.missing || !attached?.document
                  ? t("assistAttachNamed")
                  : excerpt || t("assistTextNoMatch"),
              cloud_offer:
                !access.cloud && access.state === "expired"
                  ? "renew"
                  : !access.cloud && access.state === "community"
                    ? "signup"
                    : undefined,
            },
          });
          return;
        }
        const pendingIndex = entries.length - 1;
        const pending = entries[pendingIndex];
        const choice = pending?.reply.cash_review
          ? cashReply(
              question,
              t,
              pending.reply.receipt_summary?.payment_method,
              pending.reply.receipt_summary?.credit,
            )
          : undefined;
        if (
          pending?.reply.cash_review &&
          entry.cashReview === currentCart(pending) &&
          !pending.result &&
          choice
        ) {
          if (choice === "yes") {
            if (!canApplyChanges) throw new Error(t("assistRead"));
            if (pending.tenderError) {
              setError(pending.tenderError);
              return;
            }
            if (
              pending.splitFields ||
              pending.reply.receipt_summary?.split_draft ||
              pending.reply.receipt_summary?.allocation
            ) {
              setError(t("assistConfirmPayments"));
              return;
            }
            if (entry.tender !== pending.tender) {
              setError(t("assistChangedSale"));
              return;
            }
            const cash = tenderPreview(
              pending.reply.receipt_summary,
              pending.tender,
            );
            if (cash?.problem) {
              setError(
                cash.problem === "invalidAmount"
                  ? cash.raw.trim()
                    ? tenderHint(cash.digits)
                    : cashEntryHint(pending.reply)
                  : t(cash.problem),
              );
              return;
            }
            answered = true;
            if (pending.staleSale) {
              await refreshSale(pending.reply, pendingIndex);
              return;
            }
            const sale = await confirmReview(
              pending.reply,
              pending.tender,
              pendingIndex,
            );
            if (!sale) return;
            if (mounted.current) {
              receiptContext.current = sale.sales_id ?? undefined;
              update(pendingIndex, {
                settled: true,
                result: checkoutResult(sale, pending.reply),
              });
            }
          } else if (choice === "cancel") {
            await api.cancelCheckout(pending.reply);
            update(pendingIndex, {
              result: checkoutMessage(pending.reply, "assistCheckoutCancelled"),
            });
          } else {
            update(pendingIndex, { waitingForCash: true });
          }
          return;
        }
        // The server can supersede a bound review even if its reply is lost.
        setEntries((rows) =>
          rows.map((row) =>
            row.reply.refund_turn &&
            !row.refund?.recorded &&
            !row.refund?.uncertain &&
            !row.refund?.retired
              ? { ...row, refund: { retired: true } }
              : row,
          ),
        );
        const reply = await api
          .ask(
            question,
            locale,
            conversation,
            localPdf,
            receiptContext.current,
            entry.selection?.cart ??
              currentCart(pending) ??
              (entry.pausedCart === currentCart(pending?.suspendedSale)
                ? entry.pausedCart
                : undefined),
            entry.model,
            entry.selection?.check,
            entry.selection?.movementItemId,
            canApplyChanges && pending?.checkoutDraft?.branch_id === branchId
              ? pending?.checkoutDraft
              : undefined,
          )
          .finally(async () => {
            await refreshOpenReports();
          });
        const basket =
          reply.intent === "sale_checkout_action" &&
          reply.action &&
          canApplyChanges &&
          !currentCart(pending) &&
          !pending?.suspendedSale
            ? await api.checkoutBasket(reply.action.lines_text)
            : undefined;
        if (mounted.current) {
          answered = true;
          if (
            (reply.intent === "business_health" &&
              (!branchId || reply.scope?.branch_id !== branchId)) ||
            (reply.proposal &&
              reply.catalog_branch &&
              reply.catalog_branch !== branchId)
          ) {
            appendTurn({
              question,
              reply: { answer: t("connectionWrongShop") },
            });
            return;
          }
          receiptContext.current =
            reply.receipt_print?.id ?? reply.receipt_context;
          const source = pending?.suspendedSale ?? pending;
          const bill = source?.reply.receipt_summary;
          const split = reply.split_amounts;
          const pick = reply.cart_item_choice;
          if (split || pick) {
            const matches =
              source &&
              bill &&
              !pending?.staleSale &&
              canApplyChanges &&
              currentCart(source) === (split ?? pick)?.review;
            if (
              !matches ||
              (split &&
                (split.total !== bill.total ||
                  split.currency !== bill.currency ||
                  split.digits !== bill.currencyDigits ||
                  new Set(split.methods).size !== split.methods.length ||
                  !split.methods.every((method) =>
                    bill.split_choices?.includes(method),
                  ))) ||
              (pick &&
                !pick.adding &&
                (!pick.choices.length ||
                  !pick.choices.every((item) =>
                    bill.lines?.some(
                      (line) =>
                        line.item_id === item.id &&
                        line.qty === item.qty &&
                        line.item_name === item.name,
                    ),
                  )))
            ) {
              setError(t("assistChangedSale"));
              return;
            }
            if (split) {
              appendTurn({
                question,
                reply: {
                  ...source.reply,
                  exchange_id: reply.exchange_id,
                  receipt_summary: { ...bill, split_choices: split.methods },
                },
                splitFields: Object.fromEntries(
                  split.methods.map((method) => [method, ""]),
                ),
                tenderError: source.tenderError,
              });
              return;
            }
          }
          let refund: Entry["refund"];
          if (reply.intent === "sale_return" && reply.receipt_context) {
            try {
              refund = await api.requestedRefund(
                reply.receipt_context,
                reply.refund_request,
                reply.refund_turn,
              );
            } catch (error) {
              refund = {
                reload: error instanceof ApiError && error.status === 409,
                message:
                  error instanceof ApiError
                    ? error.detail || t(error.message)
                    : t("networkError"),
              };
            }
            if (!mounted.current) return;
          }
          appendTurn({
            question: entry.selection?.label ?? question,
            reply,
            refund,
            basket,
            checkoutDraft:
              basket?.lines && branchId
                ? {
                    branch_id: branchId,
                    lines_text: basket.lines
                      .map((line) => line.qty + " x " + line.item_id)
                      .join("\n"),
                  }
                : reply.checkout_draft_active &&
                    canApplyChanges &&
                    pending?.checkoutDraft?.branch_id === branchId
                  ? pending?.checkoutDraft
                  : undefined,
          });
          if (reply.conversation_id) setConversation(reply.conversation_id);
          if (
            access.cloud &&
            access.mode === "auto" &&
            reply.receipt_print?.auto &&
            reply.receipt_print.requestId
          )
            await printReceipt(reply, false);
        }
      } catch (error) {
        if (mounted.current) {
          setPaused(!entry.selection);
          if (!answered && !entry.selection) {
            receiptContext.current = undefined;
            setQueue((current) => [entry, ...current]);
            if (error instanceof ApiError && error.status === 400) {
              setEditing(
                (current) => current ?? { id: entry.id, text: entry.text },
              );
            }
          }
        }
        throw error;
      } finally {
        if (mounted.current) setAsking("");
      }
    });
  });
  const resumeSale = (i: number) => {
    if (active.current || queue.length || pendingPayment.current) return;
    setError("");
    setEntries((all) => {
      const last = all[i];
      if (i !== all.length - 1 || !last?.suspendedSale) return all;
      return [
        ...all.slice(0, i),
        { ...last, suspendedSale: undefined },
        { question: t("assistResumeSale"), ...last.suspendedSale },
      ];
    });
  };
  function exportPermission(reply: AssistTurn | SavedMessage["payload"]) {
    if (snapshotExports.has(reply.intent ?? "")) {
      const exchange = reply.exchange_id;
      if (
        !branchId ||
        reply.scope?.branch_id !== branchId ||
        !conversation ||
        !exchange
      )
        return null;
      // A report CSV is assembled locally from the saved snapshot. Check
      // current access before exporting and again after a native picker.
      return async () => {
        const allowed = await refreshOpenReports();
        if (!allowed?.has(exchange))
          throw new ApiError("permissionDenied", 403);
      };
    }
    if (
      reply.intent !== "stock_ageing" &&
      !(
        reply.intent === "stock_movements" &&
        reply.stock_direction === "outliers"
      )
    )
      return undefined;
    if (
      reply.intent === "stock_movements" &&
      reply.presentation?.columns.includes("Changed by") &&
      (!reply.employee_ids?.length || !reply.employee_revision)
    )
      return null;
    return branchId && reply.scope?.branch_id === branchId && initialRevision
      ? () => api.authorizeStockExport(branchId, initialRevision, reply)
      : null;
  }

  function reportExport(reply: AssistTurn | SavedMessage["payload"]) {
    if (catalogReviews.has(reply.intent ?? ""))
      return branchId &&
        reply.catalog_branch === branchId &&
        reply.presentation?.rows.length &&
        (reply.intent !== "incomplete_catalog" ||
          typeof reply.checks_purchase_cost === "boolean")
        ? async () => {
            try {
              return await api.catalogCsv(reply, branchId);
            } catch (error) {
              if (
                error instanceof ApiError &&
                (error.status === 403 || error.status === 401)
              )
                await refreshOpenReports({ kind: "catalog", branch: branchId });
              throw error;
            }
          }
        : null;
    if (
      reply.presentation?.layout === "stockPlanning" &&
      reply.period === "reorder_planning"
    )
      return branchId &&
        reply.scope?.branch_id === branchId &&
        reply.scope.planning_export
        ? () => api.planningCsv(reply, branchId)
        : null;
    if (
      reply.intent === "stock_movements" &&
      reply.stock_direction !== "outliers"
    )
      return branchId &&
        reply.scope?.branch_id === branchId &&
        initialRevision &&
        reply.ledger_export
        ? () => api.ledgerCsv(reply, branchId, initialRevision)
        : null;
    if (
      reply.intent &&
      [
        "category_performance",
        "payment_mix",
        "top_items",
        "slow_items",
        "no_sale_items",
        "product_margin",
        "product_revenue",
        "product_profit",
        "product_loss",
      ].includes(reply.intent)
    )
      return branchId &&
        reply.scope?.branch_id === branchId &&
        reply.ranking_export
        ? () => api.rankingCsv(reply, branchId)
        : null;
    if (reply.intent === "business_health") {
      if (
        !branchId ||
        reply.scope?.branch_id !== branchId ||
        !reply.complete ||
        !reply.health_export
      )
        return null;
      return async () => {
        try {
          return await api.healthCsv(reply, branchId);
        } catch (error) {
          if (error instanceof ApiError && error.status === 403)
            await refreshOpenReports({ kind: "health", branch: branchId });
          throw error;
        }
      };
    }
    if (
      reply.intent &&
      ["out_of_stock", "negative_stock", "zero_stock"].includes(reply.intent)
    )
      return branchId &&
        reply.catalog_branch === branchId &&
        reply.pageHashes?.length &&
        reply.presentation?.stockCount
        ? () => api.stockCsv(reply, branchId)
        : null;
    if (reply.intent === "tax_payable")
      return branchId && reply.tax_export
        ? () => api.taxCsv(reply, branchId)
        : null;
    return undefined;
  }

  function cancelledList(
    reply: AssistTurn | SavedMessage["payload"],
    latest: boolean,
  ) {
    const list = reply.invoice_list;
    if (!list || !branchId || reply.scope?.branch_id !== branchId)
      return (
        <Text accessibilityRole="alert" style={{ color: p.danger }}>
          {t("unavailable")}
        </Text>
      );
    const locked = busy || !!queue.length || !!pendingPayment.current;
    const { entries: rows, page, total, previous, next } = list;
    const start = (page - 1) * 10;
    const link = (label: string, request: string, primary: boolean) => (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        disabled={locked}
        onPress={() => submitQuestion(request, false, undefined, true)}
        style={({ pressed }) => ({
          flexGrow: 1,
          minHeight: 46,
          alignItems: "center",
          justifyContent: "center",
          borderWidth: 1,
          borderColor: primary ? p.accent : p.line,
          borderRadius: 12,
          backgroundColor: primary ? p.accent : p.paper,
          paddingHorizontal: 14,
          opacity: locked ? 0.5 : pressed ? 0.75 : 1,
        })}
      >
        <Text
          style={{ fontWeight: "600", color: primary ? p.onAccent : p.ink }}
        >
          {label}
        </Text>
      </Pressable>
    );
    return (
      <View testID="cancelled-invoices" style={{ gap: 10 }}>
        <Text
          accessibilityRole="header"
          style={{ fontSize: 17, fontWeight: "700", color: p.ink }}
        >
          {reply.answer}
        </Text>
        {!!rows.length && (
          <Text testID="invoice-range" style={{ color: p.muted }}>
            {rows.length === 1
              ? start + 1
              : `${start + 1}–${start + rows.length}`}{" "}
            / {total}
          </Text>
        )}
        {rows.map((row) => (
          <View
            key={row.id}
            testID="cancelled-invoice"
            style={{
              borderRadius: 12,
              borderWidth: 1,
              borderColor: p.line,
              backgroundColor: p.paper,
              padding: 12,
              gap: 5,
            }}
          >
            <Text
              selectable
              style={{ color: p.ink, fontWeight: "700", fontSize: 16 }}
            >
              {row.number}
            </Text>
            {!!row.customer && (
              <Text selectable style={{ color: p.ink }}>
                {row.customer}
              </Text>
            )}
            <Text style={{ color: p.muted, fontSize: 13 }}>
              {row.cancelled || t("unavailable")}
            </Text>
            {!!row.reason && (
              <Text selectable style={{ color: p.ink, lineHeight: 21 }}>
                {row.reason}
              </Text>
            )}
          </View>
        ))}
        {latest && !!(previous || next) && (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {!!previous && link(t("previous"), previous, false)}
            {!!next && link(t("next"), next, true)}
          </View>
        )}
      </View>
    );
  }

  const send = () => {
    if (input.length <= 1000) submitQuestion(input.trim(), true);
  };
  async function printReceipt(
    reply: AssistTurn,
    confirmed: boolean | "refresh",
  ) {
    if (!reply.receipt_print) return;
    const status =
      confirmed === "refresh"
        ? await api.printStatus(reply.receipt_print)
        : await api.printReceipt(reply.receipt_print, confirmed);
    if (!status || !mounted.current) return;
    const result = t(
      status === "queued"
        ? "printWaiting"
        : status === "printing"
          ? "printWorking"
          : status === "done"
            ? "printReportedDone"
            : "printCheckPaper",
    );
    setEntries((all) =>
      all.map((entry) =>
        entry.reply === reply
          ? { ...entry, result, canRefreshPrint: status !== "done" }
          : entry,
      ),
    );
  }
  const canApplyChanges = !!access?.cloud && access.mode !== "read";
  const scheduler =
    canApplyChanges &&
    access?.scheduleOwner &&
    access.scheduleOwner.branch_id === branchId
      ? access.scheduleOwner
      : undefined;
  const control = (
    name: React.ComponentProps<typeof Feather>["name"],
    label: string,
    action: () => void,
    disabled = busy,
  ) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={action}
      style={{
        padding: 12,
        minWidth: 44,
        minHeight: 44,
        borderRadius: 22,
        backgroundColor: disabled ? p.soft : "transparent",
      }}
    >
      <Feather name={name} color={disabled ? p.muted : p.accent} size={20} />
    </Pressable>
  );
  const [pendingDrafts, setPendingDrafts] = useState<string[]>([]);
  const checkingDraft = (reply: AssistTurn) =>
    pendingDrafts.includes(
      reply.quotation_draft_id ?? reply.purchase_action_id ?? "",
    );
  const [cancelling, setCancelling] = useState<ReadonlySet<string>>(new Set());
  const cancellationPending = (reply: AssistTurn) =>
    cancelling.has(reply.purchase_action_id ?? reply.quotation_draft_id ?? "");
  function cancelDraftControl(reply: AssistTurn, index?: number) {
    const action = reply.purchase_action_id ?? reply.quotation_draft_id;
    if (
      !action ||
      !(reply.purchase_review || reply.sale_review) ||
      checkingDraft(reply)
    )
      return null;
    const retry = cancellationPending(reply);
    const decide = (checkOnly: boolean) =>
      void run(async () => {
        setCancelling((previous) => new Set(previous).add(action));
        try {
          await api.cancelReview(reply, checkOnly);
        } catch {
          // Never restore Save while the outcome is unknown.
          return;
        }
        if (!mounted.current) return;
        const result = t("inventorycancelled");
        if (index !== undefined)
          update(index, { result, draftCancelled: true });
        else
          setFile((current) =>
            current?.documentReview === reply
              ? { name: current.name, answer: result }
              : current,
          );
        setCancelling((previous) => {
          const next = new Set(previous);
          next.delete(action);
          return next;
        });
      });
    return (
      <View style={{ gap: 8 }}>
        {retry && (
          <Text accessibilityRole="alert" style={{ color: p.ink }}>
            {t("inventoryUncertain")}
          </Text>
        )}
        <View style={{ ...row, gap: 8, flexWrap: "wrap" }}>
          {retry &&
            checkoutControl(
              "refresh-cw",
              t("refresh"),
              () => decide(true),
              busy || !access?.cloud,
            )}
          {checkoutControl(
            "x",
            retry ? t("retry") + " · " + t("cancel") : t("cancel"),
            () => decide(false),
            busy || !canApplyChanges,
          )}
        </View>
      </View>
    );
  }
  async function refreshSale(reply: AssistTurn, index?: number) {
    const preview = await api.reviseCart(reply, { refresh: true });
    if (!mounted.current) return;
    const prior = reply.receipt_summary;
    const next = preview.receipt_summary;
    const display = (r: typeof next) =>
      r.currency + " " + r.total.toFixed(r.currencyDigits);
    const changedSale = [
      next.credit && next.customer,
      t("assistChangedSale"),
      prior && display(prior) + " → " + display(next),
    ]
      .filter(Boolean)
      .join("\n");
    if (index === undefined) {
      setFile((current) =>
        current?.documentReview?.cash_review === reply.cash_review
          ? {
              ...current,
              staleSale: false,
              documentReview: preview,
              answer: changedSale + "\n" + preview.answer,
            }
          : current,
      );
      return;
    }
    update(index, {
      reply: { ...reply, ...preview },
      staleSale: false,
      changedSale,
      tender: undefined,
      waitingForCash: false,
    });
  }
  const [progress, setProgress] = useState<
    Record<string, PurchaseProgress | undefined>
  >({});
  const purchaseLabel = (reply: AssistTurn) => {
    const part = progress[reply.purchase_action_id ?? ""];
    return part
      ? (part.token
          ? t("assistSavePurchaseDrafts")
          : t("assistReviewRemaining")) +
          " · " +
          part.steps.length
      : t(checkingDraft(reply) ? "refresh" : "assistSavePurchaseDrafts");
  };
  function progressPanel(reply: AssistTurn) {
    const part = progress[reply.purchase_action_id ?? ""];
    if (!part) {
      if (!reply.purchase_review || !checkingDraft(reply)) return null;
      return (
        <Text
          accessibilityRole="alert"
          testID="assist-purchase-uncertain"
          style={{
            color: p.ink,
            borderColor: p.line,
            borderWidth: 1,
            borderRadius: 12,
            padding: 12,
          }}
        >
          {t("inventoryUncertain")}
        </Text>
      );
    }
    const supplier = (i: number) => reply.purchase_groups![i]!.supplier_name;
    return (
      <View
        testID="assist-partial-orders"
        accessibilityLiveRegion="polite"
        style={{
          borderWidth: 1,
          borderColor: p.line,
          padding: 14,
          borderRadius: 12,
          gap: 7,
        }}
      >
        <Text style={{ color: p.ink, fontWeight: "700" }}>
          {t("assistPurchaseSaved")} · {part.saved.length}/
          {reply.purchase_order_count}
        </Text>
        {part.saved.map((row) => (
          <Text key={row.step} style={{ color: p.ink }}>
            {supplier(row.step)} · {row.po_id}
          </Text>
        ))}
        <Text style={{ color: p.accent, marginTop: 6, fontWeight: "700" }}>
          {t("assistReviewRemaining")}
        </Text>
        {part.steps.map((i) => (
          <Text key={i} style={{ color: p.ink }}>
            {supplier(i)} · {currency}{" "}
            {(reply.purchase_groups![i]!.order_total_cents / 100).toFixed(2)}
          </Text>
        ))}
      </View>
    );
  }
  async function reconcileOrders(
    reply: AssistTurn,
    action: string,
  ): Promise<Awaited<ReturnType<MobileAssist["confirm"]>> | undefined> {
    const part = progress[action];
    const show = (value?: PurchaseProgress) => {
      if (mounted.current)
        setProgress((prev) => ({ ...prev, [action]: value }));
    };
    if (part) {
      show();
      if (!part.token) {
        const token = await api.reviewRemaining(reply, part);
        show({ ...part, token });
        return;
      }
      try {
        await api.approveRemaining(reply, part);
      } catch {
        // Always reconcile against all supplier steps, including lost responses.
      }
    }
    const state = await api.purchaseProgress(reply);
    if (state.partial) {
      show(state.partial);
      return;
    }
    if (mounted.current)
      setPendingDrafts((ids) => ids.filter((id) => id !== action));
    return state.complete;
  }
  async function confirmReview(
    reply: AssistTurn,
    tender?: string,
    index?: number,
  ) {
    if (
      reply.purchase_return_token ||
      reply.sale_review ||
      reply.purchase_review
    ) {
      const action = reply.quotation_draft_id ?? reply.purchase_action_id;
      if (!checkingDraft(reply)) {
        try {
          return await api.confirm(reply, tender);
        } catch (error) {
          if (
            error instanceof ApiError &&
            error.status >= 400 &&
            error.status < 500 &&
            !(
              error.status === 400 &&
              reply.purchase_review &&
              (reply.purchase_order_count ?? 0) > 1
            )
          )
            throw error;
          if (!action) throw new ApiError("inventoryUncertain");
          setPendingDrafts((ids) => [...ids, action]);
        }
      }
      try {
        if (
          action &&
          reply.purchase_review &&
          (reply.purchase_order_count ?? 0) > 1
        )
          return await reconcileOrders(reply, action);
        const saved = reply.purchase_return_token
          ? await api.recoverSupplierReturn(reply)
          : reply.sale_review
            ? await api.recoverQuotation(reply)
            : await api.recoverPurchase(reply);
        if (mounted.current)
          setPendingDrafts((ids) => ids.filter((n) => n !== action));
        return saved;
      } catch {
        // Purchase reviews retain their own status prompt next to Refresh.
        if (reply.purchase_review) return;
        throw new ApiError("inventoryUncertain");
      }
    }
    if (!reply.cash_review) return api.confirm(reply, tender);
    // Journal the exact request before sending. Unknown outcomes must never
    // re-enter the text queue or take a new amount from the composer.
    const raw = JSON.stringify(checkoutSnapshot(reply, tender));
    pendingPayment.current = true;
    try {
      await vault.checkoutMarker(checkoutScope, { expected: null, next: raw });
    } catch (error) {
      pendingPayment.current = false;
      const previous = await vault.checkoutMarker(checkoutScope);
      if (previous && mounted.current) {
        pendingPayment.current = true;
        setRecovery({ raw: previous, state: "unknown" });
      }
      throw error;
    }
    let rejected = false;
    try {
      const saved = await api.confirm(reply, tender).catch((error) => {
        rejected =
          error instanceof ApiError &&
          error.status === 400 &&
          error.code === "CHECKOUT_REVIEW_CHANGED";
        throw error;
      });
      if (mounted.current) {
        await vault.checkoutMarker(checkoutScope, {
          expected: raw,
          next: null,
        });
        pendingPayment.current = false;
      }
      return saved;
    } catch (error) {
      // Only a definite pre-submission rejection can release the payment journal.
      if (rejected && mounted.current) {
        try {
          await vault.checkoutMarker(checkoutScope, {
            expected: raw,
            next: null,
          });
          pendingPayment.current = false;
        } catch {
          setPaused(true);
          setRecovery({ raw, state: "unknown" });
          throw error;
        }
        if (index === undefined) {
          setFile((current) =>
            current ? { ...current, staleSale: true } : current,
          );
        } else {
          update(index, {
            staleSale: true,
            tender: undefined,
            changedSale: t("assistChangedSale"),
          });
        }
        await refreshSale(reply, index);
        return;
      }
      if (mounted.current) {
        setPaused(true);
        setRecovery({ raw, state: "unknown" });
      }
      throw error;
    }
  }
  // Replace a live review in place. After an app restart there is no
  // original entry, so restore the signed review from the status response.
  function showRecordedRefund(entry: Entry) {
    receiptContext.current = entry.reply.receipt_context;
    setEntries((all) => {
      const review = entry.refund?.quote?.review_id;
      const i = all.findIndex(
        (e) =>
          review &&
          e.reply.receipt_context === entry.reply.receipt_context &&
          e.refund?.quote?.review_id === review,
      );
      return i < 0
        ? [...all, entry]
        : all.map((e, j) => (i === j ? { ...e, refund: entry.refund } : e));
    });
  }
  async function repairHistory(raw: string, bill: string) {
    const marker = pendingCheckout(raw);
    if (
      !marker ||
      !canApplyChanges ||
      recovery?.repairBill !== bill ||
      (await vault.checkoutMarker(checkoutScope)) !== raw
    )
      return;
    // Re-read the exact review. Permission, receipt or inventory may have changed.
    const status = await api.checkoutStatus(marker);
    if (!mounted.current) return;
    if (
      status.state === "verify_stock" &&
      status.can_repair_stock &&
      status.review_number === bill &&
      (await vault.checkoutMarker(checkoutScope)) === raw
    ) {
      await api.repairCheckoutStock(marker);
    }
    // Only the authoritative status can clear the pending marker.
    if (mounted.current) await reconcile(raw, false);
  }
  async function reconcile(raw: string, retry: boolean) {
    const refund = pendingRefund(raw);
    if (refund) {
      if ((await vault.checkoutMarker(checkoutScope)) !== raw) return;
      try {
        const status = await api.refundStatus(refund);
        if (!mounted.current) return;
        if (status.state === "processing") {
          setRecovery({ raw, state: "processing" });
          return;
        }
        const entry: Entry = {
          question: "",
          reply: {
            answer: status.summary.receipt,
            intent: "sale_return",
            receipt_context: refund.sale,
          },
          refund: {
            quote: {
              ...status.summary,
              review_id: refund.review_id,
              available: [],
              expected_return_count: 0,
            },
            uncertain: status.state === "ready",
            recorded:
              status.state === "recorded" ? status.result.return_id : undefined,
          },
        };
        if (status.state === "ready") {
          setRecovery({ raw, state: "ready", refund: entry });
          return;
        }
        await clearRefund(raw);
        showRecordedRefund(entry);
      } catch (e) {
        setRecovery({
          raw,
          refundConflict:
            e instanceof ApiError && e.status === 409 ? e.detail : undefined,
          state:
            e instanceof ApiError && [400, 404, 409].includes(e.status)
              ? "unavailable"
              : "unknown",
        });
        // Losing access cannot establish whether the refund was committed.
        if (e instanceof ApiError && e.status === 403) throw e;
      }
      return;
    }
    const marker = pendingCheckout(raw);
    if (!marker) {
      setRecovery({ raw, state: "unavailable" });
      return;
    }
    if ((await vault.checkoutMarker(checkoutScope)) !== raw) return;
    try {
      const status = await api.checkoutStatus(marker);
      if (!mounted.current) return;
      if (
        status.state === "processing" ||
        status.state === "verify_stock" ||
        status.state === "payment_required" ||
        (status.state === "ready" && !retry)
      ) {
        setRecovery({
          raw,
          state: status.state,
          repairBill:
            status.state === "verify_stock" && status.can_repair_stock
              ? status.review_number
              : undefined,
          summary: status.receipt_summary,
        });
        return;
      }
      const saved =
        status.state === "recorded"
          ? status.receipt
          : await api.retryCheckout(marker);
      if (!mounted.current) return;
      await vault.checkoutMarker(checkoutScope, { expected: raw, next: null });
      pendingPayment.current = false;
      const { currency, currencyDigits, total } = marker;
      const summary =
        status.receipt_summary ??
        (currency && currencyDigits !== undefined && total !== undefined
          ? { currency, currencyDigits, total }
          : undefined);
      const reply = { answer: t("receipt"), receipt_summary: summary };
      const result = checkoutResult(saved, reply);
      receiptContext.current = saved.sales_id;
      setEntries((all) => {
        const found = all.some(
          (e) => e.reply.cash_review === marker.cash_review,
        );
        return found
          ? all.map((e) =>
              e.reply.cash_review === marker.cash_review
                ? { ...e, result, settled: true }
                : e,
            )
          : [...all, { reply, question: "", result, settled: true }];
      });
      setFile((current) =>
        current?.documentReview?.cash_review === marker.cash_review
          ? null
          : current,
      );
      setRecovery(undefined);
    } catch (error) {
      if (mounted.current)
        setRecovery({
          raw,
          state:
            error instanceof ApiError && [404, 409].includes(error.status)
              ? "unavailable"
              : "unknown",
        });
      throw error;
    }
  }
  function checkoutResult(
    saved: Awaited<ReturnType<MobileAssist["confirm"]>>,
    reply: AssistTurn,
  ) {
    const label = [
      t("saved"),
      saved.sale_number,
      reply.receipt_summary?.credit
        ? t("assistCreditSale")
        : paymentLabel(reply.receipt_summary?.payment_method),
    ]
      .filter(Boolean)
      .join(" · ");
    const bill = reply.receipt_summary;
    if (bill?.allocation)
      return [
        label,
        ...Object.entries(bill.allocation).map(
          ([method, paid]) =>
            paymentLabel(method) +
            " · " +
            bill.currency +
            " " +
            paid.toFixed(bill.currencyDigits),
        ),
      ].join("\n");
    if (
      !bill ||
      saved.cash_received === undefined ||
      saved.change_due === undefined
    )
      return label;
    const amount = (value: number) =>
      bill.currency + " " + value.toFixed(bill.currencyDigits);
    return [
      label,
      t("cashReceived") + " · " + amount(saved.cash_received),
      t("change") + " · " + amount(saved.change_due),
    ].join("\n");
  }
  function paymentLabel(method?: string) {
    return method === "Upi" ? "UPI" : method;
  }
  function structuredReview(reply: AssistTurn) {
    const b = reply.receipt_summary;
    return !!(
      reply.cash_review &&
      b?.lines?.length &&
      b.customer &&
      !b.bundle_offer
    );
  }
  function cashEntryHint(reply: AssistTurn) {
    const language = reply.receipt_summary?.review_language;
    const wording = language ? translator(language) : t;
    return wording("assistCashEntry").replace(
      "{exact}",
      cashCopy(reply)?.exact ?? t("exact"),
    );
  }
  function tenderHint(digits: number) {
    return (
      t("cashReceived") +
      " · " +
      t("assistTenderPrecision").replace("{digits}", String(digits))
    );
  }
  function checkoutMessage(
    reply: AssistTurn,
    key: "assistCheckoutCancelled" | "assistWaitingCash",
  ) {
    const language = reply.receipt_summary?.review_language;
    return language ? translator(language)(key) : t(key);
  }
  function closedReceipt(reply: AssistTurn) {
    // Preserve item lines and amounts, but never ask again after cancellation.
    const prompt = reply.receipt_summary?.payment_question;
    return prompt && reply.answer.startsWith(prompt + "\n")
      ? reply.answer.slice(prompt.length + 1)
      : reply.answer;
  }
  function cashCopy(reply: Entry["reply"]) {
    const bill = reply.receipt_summary;
    if (
      !reply.cash_review ||
      !bill ||
      bill.credit ||
      bill.payment_method ||
      bill.allocation ||
      bill.split_draft
    )
      return undefined;
    return bill.cash_labels;
  }
  function cashField(entry: Entry, i: number) {
    const preview = tenderPreview(entry.reply.receipt_summary, entry.tender);
    const bill = entry.reply.receipt_summary;
    if (!bill || (!preview && !structuredReview(entry.reply))) return null;
    const { currency, currencyDigits: digits } = bill;
    const { problem, raw, exact, change } = preview ?? {
      exact: bill.total.toFixed(digits),
      problem: undefined,
      raw: "",
      change: "",
    };
    const labels = cashCopy(entry.reply);
    const label = (labels?.received ?? t("cashReceived")) + " · " + currency;
    const feedbackId = "assist-tender-feedback-" + i;
    const feedback =
      problem === "invalidAmount"
        ? raw.trim()
          ? t("assistTenderPrecision").replace("{digits}", String(digits))
          : cashEntryHint(entry.reply)
        : (problem
            ? (labels?.due ?? t("assistBalanceDue"))
            : (labels?.change ?? t("change"))) +
          " · " +
          currency +
          " " +
          change;
    const revealTender = () => {
      if (Platform.OS !== "web") return;
      requestAnimationFrame(() => {
        const group = document.getElementById(feedbackId + "-group");
        if (group?.contains(document.activeElement))
          group.scrollIntoView({ block: "nearest", inline: "nearest" });
      });
    };
    const editTender = (tender: string) => {
      if (
        error === tenderHint(digits) ||
        error === cashEntryHint(entry.reply) ||
        error === t("insufficientCash")
      )
        setError("");
      update(i, { tender });
      revealTender();
    };
    const methods = bill.payment_choices;
    const selected = bill.split_draft
      ? undefined
      : (bill.payment_method ?? "Cash");
    const locked = busy || queue.length > 0 || !canApplyChanges;
    const initial = () =>
      Object.fromEntries(
        (bill.split_choices ?? []).map((method) => [
          method,
          (bill.split_draft ?? bill.allocation)?.[method]?.toFixed(digits) ??
            "",
        ]),
      );
    const fields =
      entry.splitFields ?? (bill.split_draft ? initial() : undefined);
    const split = fields && splitPreview(bill, fields);
    const splitId = "assist-split-" + i;
    const compactSplit =
      shortScreen &&
      transcriptWidth >= 610 &&
      (bill.split_choices?.length ?? 0) <= 3;
    const balance =
      split &&
      (split.singleMethod
        ? t("assistSplitMinimum")
        : t(split.over ? "assistReduceSplit" : "assistRemaining") +
          " · " +
          currency +
          " " +
          split.remaining);
    const splitErrors = (fields ? (bill.split_choices ?? []) : []).flatMap(
      (method) => {
        const issue = splitInputError(fields?.[method] ?? "", digits);
        return issue
          ? [{ method, hint: t(issue).replace("{digits}", String(digits)) }]
          : [];
      },
    );
    const revealSplit = (method: string) => {
      if (Platform.OS !== "web") return;
      requestAnimationFrame(() => {
        const input = document.getElementById(splitId + "-" + method);
        if (!input || document.activeElement !== input) return;
        input.scrollIntoView({ block: "nearest", inline: "nearest" });
        const description = input.getAttribute("aria-describedby");
        if (description)
          document
            .getElementById(description)
            ?.scrollIntoView({ block: "nearest", inline: "nearest" });
      });
    };
    const editable =
      !!bill?.lines?.length &&
      !bill.bundle_offer &&
      bill.lines.every((l) => l.item_id) &&
      canApplyChanges;
    return (
      <View
        testID="assist-payment-review"
        style={{
          borderColor: p.line,
          borderWidth: 1,
          borderRadius: 12,
          padding: 12,
          gap: 10,
          backgroundColor: p.paper,
        }}
      >
        {structuredReview(entry.reply) && (
          <>
            <View style={[row, { gap: 8 }]}>
              <Feather name="shopping-cart" color={p.accent} size={19} />
              <Text
                accessibilityRole="header"
                style={{
                  color: p.ink,
                  fontSize: 17,
                  fontWeight: "700",
                  flexShrink: 1,
                }}
              >
                {fields || bill.allocation
                  ? t("assistSplit")
                  : bill.credit
                    ? t("assistCreditReview")
                    : bill.payment_method
                      ? t("cart") + " · " + paymentLabel(bill.payment_method)
                      : t("assistCashReview")}
              </Text>
            </View>
            <Text style={{ color: p.ink }}>
              {t("customer")} · {bill?.customer}
            </Text>
            {receiptItems(bill)}
          </>
        )}
        <View
          style={{
            ...row,
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: 6,
          }}
        >
          <Text style={{ color: p.muted }}>{t("total")}</Text>
          <Text style={{ color: p.ink, fontSize: 19, fontWeight: "700" }}>
            {currency} {exact}
          </Text>
        </View>
        {!!bill.split_choices?.length && !fields && canApplyChanges && (
          <View style={row}>
            {checkoutControl(
              "edit-2",
              (bill.allocation ? t("edit") + " · " : "") + t("assistSplit"),
              () => update(i, { splitFields: initial() }),
              locked,
            )}
          </View>
        )}
        {editable && !fields && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("edit") + " · " + t("cart")}
            testID="assist-edit-cart"
            disabled={busy || !!queue.length}
            onPress={() => {
              setError("");
              setCartIndex(i);
            }}
            style={({ pressed }) => ({
              ...row,
              gap: 8,
              justifyContent: "center",
              minHeight: 44,
              borderRadius: 10,
              borderWidth: 1,
              borderColor: p.line,
              backgroundColor: pressed ? p.paper : p.soft,
              opacity: busy || queue.length ? 0.5 : 1,
            })}
          >
            <Feather name="edit-2" size={16} color={p.accent} />
            <Text style={{ color: p.accent, fontWeight: "600" }}>
              {t("edit")} · {t("cart")}
            </Text>
          </Pressable>
        )}
        {bill.split_draft && !!methods?.length && canApplyChanges && (
          <Text style={{ color: p.ink, fontWeight: "600" }}>
            {t("assistSingleMethod")}
          </Text>
        )}
        {methods &&
          (!fields || bill.split_draft) &&
          (methods.length > 1 || !!bill.split_draft) &&
          canApplyChanges && (
            <View style={{ ...row, flexWrap: "wrap", gap: 6 }}>
              {methods.map((method) => {
                const chosen = method === selected;
                const disabled = busy || queue.length > 0;
                return (
                  <Pressable
                    key={method}
                    accessibilityRole="radio"
                    aria-checked={chosen}
                    accessibilityState={{ checked: chosen, disabled }}
                    testID={"assist-pay-" + method}
                    disabled={disabled}
                    onPress={() => {
                      if ((chosen && !entry.tenderError) || disabled) return;
                      void run(async () => {
                        const preview = await api
                          .reviseCart(entry.reply, {
                            payment_method: method,
                          })
                          .catch((error: unknown) => {
                            const reason =
                              error instanceof ApiError
                                ? error.detail || t(error.message)
                                : t("networkError");
                            const label = paymentLabel(method) ?? method;
                            update(i, {
                              tenderError: reason
                                .toLowerCase()
                                .includes(label.toLowerCase())
                                ? reason
                                : label + " · " + reason,
                            });
                          });
                        if (!preview) return;
                        if (mounted.current)
                          update(i, {
                            reply: { ...entry.reply, ...preview },
                            tenderError: undefined,
                            splitFields: undefined,
                            tender: undefined,
                            waitingForCash: false,
                          });
                      });
                    }}
                    style={({ pressed }) => ({
                      ...row,
                      minHeight: 46,
                      flexGrow: 1,
                      flexBasis: 70,
                      gap: 5,
                      justifyContent: "center",
                      borderRadius: 10,
                      borderWidth: 1,
                      borderColor: chosen ? p.accent : p.line,
                      backgroundColor: chosen || pressed ? p.soft : p.paper,
                      opacity: disabled ? 0.6 : 1,
                    })}
                  >
                    {chosen && (
                      <Feather
                        name={entry.tenderError ? "refresh-cw" : "check"}
                        size={16}
                        color={p.accent}
                      />
                    )}
                    <Text
                      style={{
                        color: chosen ? p.accent : p.ink,
                        fontWeight: "600",
                      }}
                    >
                      {t(method.toLowerCase())}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          )}
        {entry.tenderError && (
          <Text
            testID="assist-tender-error"
            accessibilityRole="alert"
            accessibilityLiveRegion="assertive"
            style={{ color: p.danger, fontWeight: "600" }}
          >
            {entry.tenderError}
          </Text>
        )}
        {fields && bill.split_choices ? (
          <View
            style={{
              gap: 10,
              borderTopWidth: 1,
              borderColor: p.line,
              paddingTop: 12,
            }}
            testID="assist-split-editor"
          >
            <Text style={{ fontWeight: "600", color: p.ink }}>
              {t("assistSplit")} · {currency}
            </Text>
            <View
              style={{
                flexDirection: compactSplit ? "row" : "column",
                gap: 10,
                flexWrap: compactSplit ? "wrap" : "nowrap",
              }}
            >
              {bill.split_choices.map((method) => {
                const issue = splitErrors.find(
                  (error) => error.method === method,
                );
                const description = issue
                  ? splitId + "-error-" + method
                  : balance
                    ? splitId + "-balance"
                    : undefined;
                return (
                  <View
                    key={method}
                    style={{
                      ...row,
                      flexWrap: "wrap",
                      gap: 8,
                      ...(compactSplit ? { flexGrow: 1, flexBasis: 160 } : {}),
                    }}
                  >
                    <Text
                      style={{
                        color: p.ink,
                        flexGrow: 1,
                        flexBasis: compactSplit ? 42 : 90,
                      }}
                    >
                      {paymentLabel(method)}
                    </Text>
                    <TextInput
                      nativeID={splitId + "-" + method}
                      testID={"assist-split-" + method}
                      accessibilityLabel={
                        paymentLabel(method) + " · " + currency
                      }
                      accessibilityHint={issue?.hint ?? balance}
                      {...(Platform.OS === "web"
                        ? {
                            "aria-describedby": description,
                            "aria-invalid": !!issue,
                          }
                        : {})}
                      keyboardType="decimal-pad"
                      editable={!locked}
                      maxLength={22}
                      value={fields[method] ?? ""}
                      onFocus={() => revealSplit(method)}
                      onChangeText={(text) => {
                        update(i, {
                          splitFields: { ...fields, [method]: text },
                        });
                        revealSplit(method);
                      }}
                      placeholder={(0).toFixed(digits)}
                      placeholderTextColor={p.muted}
                      style={{
                        borderWidth: 1,
                        borderColor: issue ? p.danger : p.line,
                        borderRadius: 10,
                        minHeight: 46,
                        width: compactSplit ? 108 : 132,
                        paddingHorizontal: 12,
                        textAlign: "right",
                        color: p.ink,
                        backgroundColor: p.paper,
                        fontVariant: ["tabular-nums"],
                      }}
                    />
                  </View>
                );
              })}
            </View>
            {splitErrors.map(({ method, hint }) => (
              <Text
                key={method}
                nativeID={splitId + "-error-" + method}
                testID={"assist-split-error-" + method}
                accessibilityLiveRegion="polite"
                style={{ color: p.danger }}
              >
                {paymentLabel(method)} · {hint}
              </Text>
            ))}
            {split && (
              <Text
                nativeID={splitId + "-balance"}
                testID="assist-split-balance"
                accessibilityLiveRegion="polite"
                style={{
                  color: split.over || split.singleMethod ? p.danger : p.ink,
                }}
              >
                {balance}
              </Text>
            )}
            {split && split.suggestion.length > 0 && (
              <Pressable
                testID="assist-split-allocate"
                accessibilityRole="button"
                disabled={locked}
                accessibilityState={{ disabled: locked }}
                onPress={() => {
                  if (locked) return;
                  const next = { ...fields };
                  for (const { method, amount } of split.suggestion)
                    next[method] = amount;
                  update(i, { splitFields: next });
                  // The allocation button disappears. Return keyboard focus to the first edited amount.
                  if (Platform.OS === "web" && split.suggestion[0]) {
                    const method = split.suggestion[0].method;
                    document
                      .getElementById(splitId + "-" + method)
                      ?.focus({ preventScroll: true });
                    revealSplit(method);
                  }
                }}
                style={({ pressed }) => ({
                  minHeight: 46,
                  borderWidth: 1,
                  borderColor: p.accent,
                  borderRadius: 10,
                  padding: 10,
                  gap: 4,
                  backgroundColor: p.paper,
                  opacity: locked ? 0.5 : pressed ? 0.7 : 1,
                })}
              >
                <Text style={{ color: p.ink, fontWeight: "700" }}>
                  {t(
                    split.suggestion.length === bill.split_choices.length
                      ? "assistSplitEven"
                      : "assistSplitFill",
                  )}
                </Text>
                <Text style={{ color: p.ink, fontVariant: ["tabular-nums"] }}>
                  {split.suggestion
                    .map(({ method, amount }) => {
                      const previous = fields[method]?.trim();
                      return (
                        paymentLabel(method) +
                        " " +
                        (previous ? previous + " → " : "") +
                        amount
                      );
                    })
                    .join(" · ")}
                </Text>
              </Pressable>
            )}
            <Pressable
              testID="assist-split-review"
              accessibilityRole="button"
              disabled={!split?.parts || locked}
              accessibilityState={{ disabled: !split?.parts || locked }}
              onPress={() => {
                const parts = split?.parts;
                if (!parts || locked) return;
                void run(async () => {
                  const preview = await api.reviseCart(entry.reply, {
                    split_payments: parts,
                  });
                  if (mounted.current)
                    update(i, {
                      reply: { ...entry.reply, ...preview },
                      tender: undefined,
                      splitFields: undefined,
                      tenderError: undefined,
                      waitingForCash: false,
                    });
                });
              }}
              style={({ pressed }) => ({
                minHeight: 46,
                padding: 10,
                borderRadius: 10,
                alignItems: "center",
                justifyContent: "center",
                opacity: pressed ? 0.7 : 1,
                backgroundColor: !split?.parts || locked ? p.muted : p.accent,
              })}
            >
              <Text style={{ color: p.onAccent, fontWeight: "700" }}>
                {t("inventoryReview")} · {t("assistSplit")}
              </Text>
            </Pressable>
            {!bill.split_draft && (
              <View style={row}>
                {checkoutControl(
                  "arrow-left",
                  t("back"),
                  () => update(i, { splitFields: undefined }),
                  busy,
                )}
              </View>
            )}
          </View>
        ) : bill.allocation ? (
          <View testID="assist-split-summary" style={{ gap: 8 }}>
            {Object.entries(bill.allocation).map(([method, value]) => (
              <View
                key={method}
                style={{
                  ...row,
                  justifyContent: "space-between",
                  flexWrap: "wrap",
                }}
              >
                <Text style={{ color: p.ink }}>{paymentLabel(method)}</Text>
                <Text
                  style={{
                    color: p.ink,
                    fontWeight: "600",
                    fontVariant: ["tabular-nums"],
                  }}
                >
                  {currency} {value.toFixed(digits)}
                </Text>
              </View>
            ))}
          </View>
        ) : entry.tenderError ? null : bill.credit ? (
          <Text style={{ color: p.ink }}>{t("assistCreditNotice")}</Text>
        ) : bill.payment_method ? (
          <Text
            accessibilityLiveRegion="polite"
            style={{ color: p.ink, fontWeight: "600" }}
          >
            {bill.payment_question ?? entry.reply.answer.split("\n")[0]}
          </Text>
        ) : (
          <>
            {!!bill.payment_question && (
              <Text style={{ color: p.ink }}>{bill.payment_question}</Text>
            )}
            <View
              nativeID={feedbackId + "-group"}
              style={{ gap: shortScreen ? 4 : 8 }}
            >
              <View style={{ ...row, flexWrap: "wrap", gap: 8 }}>
                <Text
                  testID="assist-tender-label"
                  style={{
                    color: p.ink,
                    fontWeight: "600",
                    flexBasis:
                      shortScreen && transcriptWidth >= 520 ? "auto" : "100%",
                  }}
                >
                  {label}
                </Text>
                <TextInput
                  accessibilityLabel={label}
                  accessibilityHint={feedback}
                  {...(Platform.OS === "web"
                    ? {
                        "aria-describedby": feedbackId,
                        "aria-invalid": !!problem,
                      }
                    : {})}
                  testID="assist-tender"
                  keyboardType="decimal-pad"
                  value={raw}
                  placeholder={
                    entry.tender === ""
                      ? (labels?.received ?? t("cashReceived"))
                      : exact
                  }
                  placeholderTextColor={p.muted}
                  editable={!busy && queue.length === 0 && canApplyChanges}
                  onFocus={revealTender}
                  onChangeText={editTender}
                  style={{
                    flexGrow: 1,
                    flexBasis: 108,
                    minHeight: 46,
                    borderWidth: 1,
                    borderColor: problem ? p.danger : p.line,
                    borderRadius: 9,
                    padding: 10,
                    fontSize: 17,
                    color: p.ink,
                    textAlign: "right",
                  }}
                />
                <Pressable
                  accessibilityRole="button"
                  disabled={busy || queue.length > 0 || !canApplyChanges}
                  onPress={() => editTender(exact)}
                  style={{
                    minHeight: 46,
                    justifyContent: "center",
                    paddingHorizontal: 10,
                    borderWidth: 1,
                    borderRadius: 9,
                    borderColor: p.line,
                    backgroundColor: p.soft,
                  }}
                >
                  <Text style={{ color: p.accent, fontWeight: "600" }}>
                    {labels?.exact ?? t("exact")}
                  </Text>
                </Pressable>
              </View>
              <Text
                nativeID={feedbackId}
                accessibilityLiveRegion="polite"
                style={{ color: problem ? p.danger : p.ink, fontWeight: "600" }}
              >
                {feedback}
              </Text>
            </View>
          </>
        )}
      </View>
    );
  }
  const checkoutControl = (
    icon: "clock" | "x" | "arrow-left" | "edit-2" | "refresh-cw",
    label: string,
    onPress: () => void,
    disabled: boolean,
  ) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        ...row,
        justifyContent: "center",
        gap: 6,
        minHeight: 44,
        flexGrow: 1,
        flexBasis: 100,
        borderColor: p.line,
        borderWidth: 1,
        borderRadius: 10,
        padding: 8,
        backgroundColor: disabled || pressed ? p.soft : p.paper,
      })}
    >
      <Feather name={icon} color={disabled ? p.muted : p.ink} size={16} />
      <Text
        style={{
          color: disabled ? p.muted : p.ink,
          fontWeight: "600",
          flexShrink: 1,
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
  const taxControl = (id?: string | null) => {
    if (!access?.cloud || !id) return null;
    const tax = openTaxes[id];
    return (
      <View>
        <Pressable
          accessibilityRole="button"
          disabled={busy}
          onPress={() =>
            void run(async () => {
              const value = tax ? undefined : await api.tax(id);
              if (mounted.current)
                setOpenTaxes((previous) => ({ ...previous, [id]: value }));
            })
          }
        >
          <Text style={{ color: p.accent, paddingVertical: 10 }}>
            {tax ? t("close") + " · " + tax.name : t("assistViewTaxRate")}
          </Text>
        </Pressable>
        {tax && (
          <Text selectable style={{ color: p.ink }}>
            {[
              tax.name,
              new Intl.NumberFormat(locale, {
                style: "percent",
                maximumFractionDigits: 2,
              }).format(tax.rate / 100),
              tax.branch_name,
            ]
              .filter(Boolean)
              .join(" · ")}
          </Text>
        )}
      </View>
    );
  };
  const requestedDetails = useRef<number | undefined>(undefined);
  const itemControl = (
    id: string,
    item: AssistItem | undefined,
    show: (value: AssistItem | undefined) => void,
    turn?: number,
  ) => (
    <>
      <Pressable
        accessibilityRole="button"
        testID="catalog-item-details"
        disabled={busy}
        style={({ pressed }) => ({
          minHeight: 46,
          borderWidth: 1,
          borderColor: p.muted,
          borderRadius: 10,
          alignItems: "center",
          justifyContent: "center",
          paddingHorizontal: 12,
          backgroundColor: pressed ? p.soft : p.paper,
        })}
        onPress={() =>
          void run(async () => {
            const value = item ? undefined : await api.item(id);
            if (mounted.current) {
              requestedDetails.current = value ? turn : undefined;
              show(value);
            }
          })
        }
      >
        <Text style={{ color: p.accent, paddingVertical: 10 }}>
          {item ? t("close") + " · " + item.name : t("assistViewItem")}
        </Text>
      </Pressable>
      {item && (
        <View
          testID="catalog-item-summary"
          onLayout={({ nativeEvent: { layout } }) => {
            if (turn === undefined || requestedDetails.current !== turn) return;
            requestedDetails.current = undefined;
            revealTurn(
              Math.max(0, (turnOffsets.current[turn] ?? 0) + layout.y - 60),
            );
          }}
          style={{
            gap: 4,
            padding: 12,
            borderRadius: 12,
            backgroundColor: p.soft,
          }}
        >
          <Text selectable style={{ color: p.ink, fontWeight: "700" }}>
            {item.name}
          </Text>
          {item.itemid != null && (
            <Text selectable style={{ color: p.ink }}>
              SKU · {item.itemid}
            </Text>
          )}
          {item.selling_price != null && (
            <Text style={{ color: p.ink }}>
              {t("price")} ·{" "}
              {new Intl.NumberFormat(locale, {
                style: "currency",
                currency,
              }).format(item.selling_price)}
            </Text>
          )}
          {item.available_quantity != null && (
            <Text style={{ color: p.ink }}>
              {t("quantity")} · {item.available_quantity}
            </Text>
          )}
          {item.tax != null && (
            <Text style={{ color: p.ink }}>
              {t("tax")} · {item.tax}%
            </Text>
          )}
        </View>
      )}
    </>
  );
  const row = { flexDirection: "row", alignItems: "center" } as const;
  const displayChat = (id: string | undefined, messages: SavedMessage[]) => {
    setShowStarter(false);
    setSupportOpen(false);
    setSupportAttachment(undefined);
    setReference("");
    setIssue("");
    setFile(null);
    setAttachments(false);
    setVotes({});
    setNotes({});
    setConversation(id);
    receiptContext.current = messages.at(-1)?.payload.receipt_context;
    // Resume only the latest bound selection. Never restore a saved approval.
    const last = messages.at(-1);
    const previous = messages.at(-2);
    const payload = last?.payload;
    const resumed: Entry[] = [];
    if (
      id &&
      last?.role === "assistant" &&
      previous?.role === "user" &&
      previous.payload.question &&
      payload?.intent === "sale_return" &&
      payload.receipt_context &&
      payload.refund_turn?.conversation_id === id &&
      payload.refund_request &&
      payload.answer
    ) {
      resumed.push({
        question: previous.payload.question,
        savedFeedback: payload.feedback_state,
        reply: {
          answer: payload.answer,
          intent: payload.intent,
          receipt_context: payload.receipt_context,
          conversation_id: id,
          exchange_id: payload.exchange_id,
          refund_request: payload.refund_request,
          refund_turn: payload.refund_turn,
        },
      });
    }
    setSaved(resumed.length ? messages.slice(0, -2) : messages);
    setSavedItems({});
    setOpenTaxes({});
    setQueue([]);
    setEditing(undefined);
    setPaused(false);
    setCartIndex(undefined);
    revealedTurn.current = -1;
    setEntries(resumed);
    setHistory(null);
    setInput("");
    setChoosing(false);
  };
  const searchHistory = (text: string, before?: string) =>
    void run(async () => {
      const query = text.trim();
      setFailedChat(undefined);
      setHistoryError(undefined);
      if (!before) {
        setHistoryQuery(query);
        setAppliedQuery(query);
        setHistory({ chats: [], next: null });
      }
      try {
        const page = await api.history(before, query);
        if (mounted.current) {
          // A chat can be updated while the previous page is visible.
          const chats = new Map(
            (before ? history?.chats : [])?.map((c) => [c.id, c]),
          );
          for (const chat of page.chats) chats.set(chat.id, chat);
          setHistory({ chats: Array.from(chats.values()), next: page.next });
        }
      } catch (cause) {
        if (mounted.current) {
          setHistoryError(before ? "page" : "search");
          setFailedQuery(query);
        }
        throw cause;
      }
    });
  const openChat = (id?: string) =>
    void run(async () => {
      setHistoryError(undefined);
      setFailedChat(undefined);
      try {
        const messages = id ? await api.messages(id, branchId) : [];
        if (mounted.current) displayChat(id, messages);
      } catch (cause) {
        if (mounted.current) setFailedChat(id);
        throw cause;
      }
    });
  const attachFile = () =>
    void run(async () => {
      setAttachments(false);
      const picked = await pickAssistFile();
      if (picked && mounted.current) {
        attachmentId.current++;
        setFile(
          picked.kind === "text"
            ? {
                name: picked.name,
                document: readOrderDocument(
                  picked.text,
                  picked.pages,
                  "suggestedLines" in picked &&
                    typeof picked.suggestedLines === "string"
                    ? picked.suggestedLines
                    : undefined,
                ),
              }
            : {
                name: picked.name,
                selection:
                  picked.kind === "workbook"
                    ? picked.selection
                    : readAssistCsv(picked.text),
              },
        );
      }
    });
  const attachPhoto = () =>
    void run(async () => {
      setAttachments(false);
      const picked = await pickAssistItemPhoto();
      if (picked && mounted.current)
        setFile({
          name: picked.name,
          photo: { data: picked.data, target: "" },
        });
    });
  function cloudOffer(offer?: "renew" | "signup") {
    if (!offer) return null;
    return (
      <Pressable
        accessibilityRole="link"
        onPress={() =>
          void run(async () => {
            await Linking.openURL(
              offer === "renew"
                ? "https://www.posnic.com/account.html?utm_medium=ai_assist_mobile#subscription"
                : "https://www.posnic.com/signup.html?utm_medium=ai_assist_mobile",
            );
          })
        }
      >
        <Text style={{ color: p.accent, paddingVertical: 8 }}>
          {t(offer === "renew" ? "assistRenew" : "assistSignup")}
        </Text>
      </Pressable>
    );
  }
  function refreshKot(lookup: KotLookup) {
    if (!access?.cloud) return null;
    const question =
      lookup.kind === "table"
        ? "Show table " + lookup.table
        : lookup.kind === "takeaway"
          ? "Show takeaway"
          : lookup.kind === "oldest"
            ? "Which table has waited longest?"
            : "Which tables have open KOTs?";
    return control("refresh-cw", t("refresh"), () =>
      submitQuestion(question, false),
    );
  }
  function ratingControls(
    id: string,
    state?: SavedMessage["payload"]["feedback_state"],
  ) {
    if (state === "unavailable") return null;
    const selected =
      votes[id] ??
      (state === "helpful"
        ? true
        : state === "not_helpful"
          ? false
          : undefined);
    const draft = notes[id];
    const setDraft = (value: string | undefined) =>
      setNotes((all) => ({ ...all, [id]: value }));
    const submit = (positive: boolean) =>
      void run(async () => {
        const value = await api.rate(id, positive, positive ? "" : draft);
        if (mounted.current) {
          setVotes((all) => ({ ...all, [id]: value }));
          setDraft(undefined);
        }
      });
    if (selected !== undefined)
      return (
        <Text style={{ color: p.muted }}>
          {t(selected ? "assistHelpful" : "assistUnhelpful")}
        </Text>
      );
    return (
      <View>
        <View style={row}>
          {control("thumbs-up", t("assistHelpful"), () => submit(true))}
          {control("thumbs-down", t("assistUnhelpful"), () =>
            setDraft(draft === undefined ? "" : undefined),
          )}
        </View>
        {draft !== undefined && (
          <View style={{ gap: 6 }}>
            <TextInput
              accessibilityLabel={t("assistFeedbackNote")}
              placeholder={t("assistFeedbackNote")}
              value={draft}
              editable={!busy}
              maxLength={500}
              multiline
              style={{ padding: 12, color: p.ink, backgroundColor: p.soft }}
              onChangeText={setDraft}
            />
            {control("send", t("assistSend"), () => submit(false))}
          </View>
        )}
      </View>
    );
  }
  const hiddenForExport =
    accessState === "checking" && watch.current?.picking();
  if (accessState !== "ready" && !hiddenForExport) {
    return (
      <View style={{ padding: 20, gap: 16 }}>
        {accessState === "offline" ? (
          <>
            <Text accessibilityRole="alert" style={{ color: p.ink }}>
              {t("networkError")}
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => void watch.current?.resume()}
              style={{ padding: 14, borderRadius: 12, backgroundColor: p.soft }}
            >
              <Text style={{ color: p.ink }}>{t("retry")}</Text>
            </Pressable>
          </>
        ) : (
          <ActivityIndicator color={p.accent} />
        )}
        {control("x", t("close"), close, false)}
      </View>
    );
  }
  const replacementPlan = (
    choices: NonNullable<AssistTurn["replacements"]>,
  ) => {
    const plan = choices.options.filter((option) => option.recommended);
    if (plan.length < 2) return null;
    const swaps = new Map(plan.map((option) => [option.original, option.id]));
    if (swaps.size !== plan.length) return null;
    const title = t("assistCheckReplacements");
    const changes = plan.map(
      (option) => option.qty + " × " + option.from + " → " + option.to,
    );
    const label = [title, ...changes].join(" · ");
    const disabled = busy || queue.length > 0;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        testID="assist-replace-plan"
        disabled={disabled}
        onPress={() => {
          const lines = choices.basket
            .map((row) => row.qty + " x @item:" + (swaps.get(row.id) ?? row.id))
            .join("\n");
          submitQuestion(title, false, {
            label,
            check: { enquiry: "availability", lines },
          });
        }}
        style={({ pressed }) => ({
          minHeight: 48,
          padding: 14,
          gap: 6,
          borderRadius: 12,
          backgroundColor: p.accent,
          opacity: disabled || pressed ? 0.55 : 1,
        })}
      >
        <Text style={{ fontWeight: "700", color: p.onAccent }}>{title}</Text>
        {changes.map((change, index) => (
          <Text key={index} style={{ color: p.onAccent }}>
            {change}
          </Text>
        ))}
      </Pressable>
    );
  };
  if (supportOpen) {
    const toggleAttachment = () => {
      setError("");
      if (supportAttachment) {
        setSupportAttachment(undefined);
        return;
      }
      const source = supportChat?.messages ?? saved;
      const lines = source.flatMap(({ role, payload }) => {
        const text = role === "user" ? payload.question : payload.answer;
        return text
          ? [(role === "user" ? "Operator: " : "AI Assist: ") + text]
          : [];
      });
      let exchange = source
        .map((message) => message.payload.exchange_id)
        .filter(Boolean)
        .pop();
      for (const entry of supportChat ? [] : entries) {
        if (entry.localDocument) continue;
        lines.push(
          "Operator: " + entry.question,
          "AI Assist: " + entry.reply.answer,
        );
        if (entry.result) lines.push("AI Assist: " + entry.result);
        if (entry.reply.exchange_id) exchange = entry.reply.exchange_id;
      }
      const chat = lines.join("\n");
      const text =
        chat.length > 80000
          ? "[Most recent part of the displayed conversation]\n" +
            chat.slice(-79920)
          : chat;
      setSupportAttachment({
        original: text,
        text,
        conversation: supportChat?.id ?? conversation,
        exchange,
      });
    };
    const disableSend =
      busy ||
      (supportAttachment !== undefined && !supportAttachment.text.trim()) ||
      !issue.trim() ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
    const sendTicket = () =>
      void run(async () => {
        // Redacting the attachment also removes links to the original chat.
        const original =
          supportAttachment?.text === supportAttachment?.original
            ? supportAttachment
            : undefined;
        let value: string;
        try {
          value = await api.support(
            email,
            issue,
            original?.conversation,
            original?.exchange,
            supportAttachment?.text,
          );
        } catch (e) {
          if (e instanceof ApiError && e.status >= 400 && e.status < 500)
            throw e;
          if (mounted.current) setError(t("assistSupportUnconfirmed"));
          return;
        }
        if (mounted.current) {
          setSupportAttachment(undefined);
          setReference(value);
          setIssue("");
        }
      });
    return (
      <ScrollView
        ref={scrollRef}
        testID="screen-scroll"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ gap: 14, padding: 18 }}
      >
        <View style={row}>
          {control("arrow-left", t("back"), () => {
            setSupportAttachment(undefined);
            setSupportOpen(false);
            setSupportChat(undefined);
            setError("");
          })}
          <Text
            accessibilityRole="header"
            style={{ color: p.ink, fontSize: 20, fontWeight: "700" }}
          >
            {t("assistSupport")}
          </Text>
        </View>
        {reference ? (
          <Text selectable style={{ color: p.ink }}>
            {t("assistTicket")} · {reference}
          </Text>
        ) : (
          <>
            {supportChat && (
              <Text style={{ color: p.ink }}>{supportChat.title}</Text>
            )}
            <TextInput
              accessibilityLabel={t("assistReplyEmail")}
              placeholder={t("assistReplyEmail")}
              value={email}
              editable={!busy}
              onChangeText={setEmail}
              autoCapitalize="none"
              keyboardType="email-address"
              maxLength={180}
              style={{ padding: 12, color: p.ink, backgroundColor: p.soft }}
            />
            <TextInput
              accessibilityLabel={t("description")}
              placeholder={t("description")}
              value={issue}
              multiline
              editable={!busy}
              onChangeText={setIssue}
              maxLength={6500}
              style={{ padding: 12, color: p.ink, backgroundColor: p.soft }}
            />
            {!!(
              supportChat?.messages.length ||
              saved.length ||
              entries.some((entry) => !entry.localDocument)
            ) && (
              <Pressable
                testID="support-include-chat"
                accessibilityRole="checkbox"
                accessibilityLabel={t("assistSupportIncludes")}
                accessibilityState={{ checked: !!supportAttachment }}
                disabled={busy}
                onPress={toggleAttachment}
                style={[row, { minHeight: 44, gap: 10 }]}
              >
                <Feather
                  name={supportAttachment ? "check-square" : "square"}
                  color={p.accent}
                  size={22}
                />
                <Text style={{ color: p.ink, flex: 1 }}>
                  {t("assistSupportIncludes")}
                </Text>
              </Pressable>
            )}
            {supportAttachment && (
              <View style={{ gap: 6 }}>
                <Text style={{ color: p.ink, fontWeight: "600" }}>
                  {t("inventoryReview")} · conversation.txt
                </Text>
                <TextInput
                  testID="support-transcript"
                  accessibilityLabel="conversation.txt"
                  value={supportAttachment.text}
                  editable={!busy}
                  multiline
                  maxLength={80000}
                  onChangeText={(text) =>
                    setSupportAttachment(
                      (current) => current && { ...current, text },
                    )
                  }
                  style={{
                    padding: 12,
                    color: p.ink,
                    backgroundColor: p.soft,
                    height: 136,
                    textAlignVertical: "top",
                  }}
                />
              </View>
            )}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("assistSend")}
              disabled={disableSend}
              onPress={sendTicket}
              style={{
                minHeight: 46,
                borderRadius: 10,
                justifyContent: "center",
                backgroundColor: disableSend ? p.soft : p.accent,
              }}
            >
              <Text
                style={{
                  textAlign: "center",
                  fontWeight: "700",
                  color: disableSend ? p.muted : p.onAccent,
                }}
              >
                {t("assistSend")}
              </Text>
            </Pressable>
            {!!error && (
              <Text
                accessibilityRole="alert"
                style={{ color: p.danger }}
                onLayout={() =>
                  scrollRef.current?.scrollToEnd({ animated: false })
                }
              >
                {error}
              </Text>
            )}
          </>
        )}
      </ScrollView>
    );
  }
  async function clearRefund(raw: string) {
    await vault.checkoutMarker(checkoutScope, { expected: raw, next: null });
    pendingPayment.current = false;
    setRecovery(undefined);
  }
  function refundPanel(entry: Entry, index: number) {
    const sale = entry.reply.receipt_context;
    if (entry.reply.intent !== "sale_return" || !sale) return null;
    if (entry.refund?.retired) {
      return (
        <Text testID="previous-refund" style={{ color: p.muted }}>
          {t("previous")} · {t("assistRefundReview")}
        </Text>
      );
    }
    const { quote, qty, recorded, uncertain, message, reload } =
      entry.refund ?? {};
    const damaged =
      entry.refund?.damaged ??
      (quote?.damage_requested
        ? quote.available.map((line) => line.key)
        : (quote?.items.flatMap((line) =>
            line.damaged_key ? [line.damaged_key] : [],
          ) ?? []));
    const lines =
      quote && qty ? refundLines(quote.available, qty, damaged) : undefined;
    const selection =
      quote?.damage_requested &&
      !lines?.some((line) => line.condition === "damaged")
        ? undefined
        : lines;
    const compact = transcriptHeight > 0 && transcriptHeight < 360;
    const emptySelection = qty?.every((value) => value === "0");
    const locked = busy || !!queue.length;
    const amount = quote
      ? quote.currency + " " + quote.return_amount.toFixed(quote.currencyDigits)
      : "";
    const action = (
      label: string,
      click: () => void,
      off = false,
      primary = false,
    ) => (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        disabled={locked || off}
        onPress={click}
        style={({ pressed }) => ({
          borderRadius: 11,
          minHeight: 46,
          justifyContent: "center",
          alignItems: "center",
          padding: 12,
          borderWidth: 1,
          borderColor: primary ? p.accent : p.line,
          backgroundColor: primary ? p.accent : pressed ? p.soft : p.paper,
          opacity: locked || off ? 0.48 : 1,
        })}
      >
        <Text
          style={{
            color: primary ? p.onAccent : p.accent,
            fontWeight: "700",
            textAlign: "center",
          }}
        >
          {label}
        </Text>
      </Pressable>
    );
    const failure = (e: unknown) =>
      e instanceof ApiError ? e.detail || t(e.message) : t("networkError");
    const preview = (useSelection = false) =>
      void run(async () => {
        if (uncertain || (useSelection && !selection)) return;
        try {
          // A conflicted receipt must start with no quantities or approval.
          if (!useSelection && reload) {
            const fresh = await api.previewRefund(
              sale,
              undefined,
              undefined,
              true,
              undefined,
              entry.reply.refund_turn,
            );
            update(index, {
              refund: {
                reload: true,
                quote: { ...fresh, review_id: undefined },
                qty: fresh.available.map(() => "0"),
              },
            });
            return;
          }
          if (!useSelection && entry.reply.refund_request) {
            update(index, {
              refund: await api.requestedRefund(
                sale,
                entry.reply.refund_request,
                entry.reply.refund_turn,
              ),
            });
            return;
          }
          const next = await api.previewRefund(
            sale,
            useSelection ? selection : undefined,
            quote?.expected_return_count,
            false,
            quote?.expected_version ??
              entry.reply.refund_request?.expected_version,
            entry.reply.refund_turn,
          );
          const selected =
            useSelection &&
            quote &&
            qty &&
            (!quote.expected_version ||
              next.expected_version === quote.expected_version) &&
            next.receipt === quote.receipt &&
            next.expected_return_count === quote.expected_return_count
              ? remapRefundDraft(quote.available, qty, next.available)
              : undefined;
          if (useSelection && !selected) {
            update(index, {
              refund: { reload: true, message: t("assistRefundRange") },
            });
            return;
          }
          update(index, { refund: { quote: next, selected } });
        } catch (e) {
          const transient =
            e instanceof ApiError && (e.status >= 500 || !e.status);
          // Preserve the edits on a temporary outage. Never let a failed
          // preview restore the previous approval when the editor closes.
          const draft =
            transient && useSelection && quote && qty
              ? { quote: { ...quote, review_id: undefined }, qty, damaged }
              : undefined;
          update(index, {
            refund: {
              ...draft,
              reload: reload || (e instanceof ApiError && e.status === 409),
              message: failure(e),
            },
          });
        }
      });
    const confirm = () =>
      void run(async () => {
        if (!canApplyChanges || !quote?.review_id || qty || recorded) return;
        const raw = JSON.stringify(
          refundMarker.parse({
            kind: "refund",
            sale,
            review_id: quote.review_id,
            return_amount: quote.return_amount,
          }),
        );
        try {
          if (uncertain) {
            if ((await vault.checkoutMarker(checkoutScope)) !== raw)
              throw new Error(t("assistRefundPreviewOnly"));
          } else
            await vault.checkoutMarker(checkoutScope, {
              expected: null,
              next: raw,
            });
        } catch (e) {
          const previous = await vault.checkoutMarker(checkoutScope);
          if (previous && mounted.current) {
            pendingPayment.current = true;
            setRecovery({ raw: previous, state: "unknown" });
          }
          throw e;
        }
        pendingPayment.current = true;
        if (!mounted.current) return;
        try {
          const saved = await api.recordRefund(sale, quote);
          if (!mounted.current) return;
          await clearRefund(raw);
          const refund = { quote, recorded: saved.return_id };
          if (index < 0) showRecordedRefund({ ...entry, refund });
          else update(index, { refund });
        } catch {
          if (!mounted.current) return;
          // A failed response can follow a committed return. Only the
          // read-only status endpoint may resolve an uncertain submission.
          setRecovery({ raw, state: "unknown" });
          await reconcile(raw, false);
        }
      });
    return (
      <View
        testID="assist-refund"
        style={{
          borderWidth: 1,
          borderColor: p.line,
          borderRadius: 14,
          padding: compact ? 6 : 14,
          gap: compact ? 4 : 12,
          backgroundColor: p.paper,
        }}
      >
        <View style={[row, { gap: 8, flexWrap: "wrap" }]}>
          <Feather
            name={recorded ? "check-circle" : "rotate-ccw"}
            size={19}
            color={p.accent}
          />
          <Text
            accessibilityRole="header"
            style={{
              fontSize: 17,
              fontWeight: "700",
              flexShrink: 1,
              color: p.ink,
            }}
          >
            {t(recorded ? "assistRefundSaved" : "assistRefundReview")}
          </Text>
          {compact && quote && (
            <Text
              selectable
              accessibilityLabel={t("receipt") + " · " + quote.receipt}
              style={{ color: p.ink, maxWidth: "100%", marginStart: "auto" }}
            >
              {quote.receipt}
            </Text>
          )}
        </View>
        {quote && (
          <>
            {!compact && (
              <Text selectable style={{ color: p.ink }}>
                {t("receipt")} · {quote.receipt}
              </Text>
            )}
            {entry.reply.receipt_window?.outlet === branchId &&
              entry.reply.receipt_window.receipt ===
                entry.reply.receipt_context && (
                <Text selectable style={{ color: p.muted }}>
                  {entry.reply.receipt_window.label}
                </Text>
              )}
            {qty ? (
              <>
                {quote.available.map((line, i) => (
                  <View
                    key={line.key}
                    style={[
                      row,
                      {
                        gap: 10,
                        borderTopWidth: 1,
                        borderColor: p.line,
                        paddingTop: 10,
                      },
                    ]}
                  >
                    <View style={{ flex: 1, gap: 4 }}>
                      <Text style={{ color: p.ink, fontWeight: "600" }}>
                        {line.name}
                      </Text>
                      <Text style={{ color: p.muted }}>
                        {t("quantity")} · 0–{line.quantity}
                      </Text>
                      {quote.can_mark_damaged && (
                        <Pressable
                          testID={"refund-damage-" + i}
                          accessibilityRole="checkbox"
                          accessibilityLabel={
                            t("assistDamaged") + " · " + line.name
                          }
                          aria-checked={damaged.includes(line.key)}
                          accessibilityState={{
                            checked: damaged.includes(line.key),
                            disabled: locked,
                          }}
                          disabled={locked}
                          onPress={() =>
                            update(index, {
                              refund: {
                                ...entry.refund,
                                damaged: damaged.includes(line.key)
                                  ? damaged.filter((key) => key !== line.key)
                                  : [...damaged, line.key],
                              },
                            })
                          }
                          style={{
                            minHeight: 44,
                            justifyContent: "center",
                            padding: 8,
                            borderRadius: 8,
                            borderWidth: 1,
                            borderColor: damaged.includes(line.key)
                              ? p.accent
                              : p.line,
                          }}
                        >
                          <Text
                            style={{
                              fontWeight: "600",
                              color: damaged.includes(line.key)
                                ? p.accent
                                : p.ink,
                            }}
                          >
                            {damaged.includes(line.key) ? "☑ " : "☐ "}
                            {t("assistDamaged")}
                          </Text>
                        </Pressable>
                      )}
                    </View>
                    <TextInput
                      testID={"refund-qty-" + i}
                      accessibilityLabel={t("quantity") + " · " + line.name}
                      value={qty[i]}
                      selectTextOnFocus
                      style={{
                        borderWidth: 1,
                        borderRadius: 10,
                        borderColor: p.line,
                        color: p.ink,
                        minHeight: 46,
                        width: 88,
                        textAlign: "center",
                        fontSize: 16,
                      }}
                      keyboardType="decimal-pad"
                      editable={!locked}
                      onChangeText={(value) =>
                        update(index, {
                          refund: {
                            ...entry.refund,
                            quote,
                            qty: qty.map((n, j) => (i === j ? value : n)),
                          },
                        })
                      }
                    />
                  </View>
                ))}
                {!selection && (
                  <Text
                    accessibilityRole={emptySelection ? undefined : "alert"}
                    style={{ color: emptySelection ? p.ink : p.danger }}
                  >
                    {lines && quote.damage_requested
                      ? t("assistDamaged")
                      : t("assistRefundRange")}
                  </Text>
                )}
                {!!message && (
                  <Text accessibilityRole="alert" style={{ color: p.danger }}>
                    {message}
                  </Text>
                )}
                {action(
                  message
                    ? t("retry") + " · " + t("assistRefundReview")
                    : t("assistRefundReview"),
                  () => preview(true),
                  !selection,
                  true,
                )}
                {action(t("cancel"), () =>
                  update(index, {
                    refund:
                      reload ||
                      message ||
                      (!quote.review_id &&
                        entry.reply.refund_request?.selection.length === 0)
                        ? { reload }
                        : { quote, selected: entry.refund?.selected },
                  }),
                )}
              </>
            ) : (
              <>
                {quote.items.map((item, i) => (
                  <View
                    key={i}
                    style={[
                      row,
                      {
                        justifyContent: "space-between",
                        gap: 12,
                        borderTopWidth: 1,
                        borderColor: p.line,
                        paddingTop: compact ? 4 : 10,
                      },
                    ]}
                  >
                    <Text
                      style={{ flexShrink: 1, color: p.ink, fontWeight: "600" }}
                    >
                      {item.name}
                      {item.damaged_key && (
                        <Text style={{ color: p.accent }}>
                          {"\n" + t("assistDamaged")}
                        </Text>
                      )}
                    </Text>
                    <Text style={{ color: p.ink, flexShrink: 0 }}>
                      ×{"\u00a0"}
                      {item.quantity}
                    </Text>
                  </View>
                ))}
                <Text
                  accessibilityLiveRegion="polite"
                  style={{ fontSize: 18, fontWeight: "700", color: p.ink }}
                >
                  {t("total")} · {amount}
                </Text>
                {recorded ? (
                  <Text
                    selectable
                    accessibilityLiveRegion="polite"
                    style={{ color: p.accent, fontWeight: "600" }}
                  >
                    {recorded}
                  </Text>
                ) : (
                  <>
                    {!uncertain &&
                      action(t("edit") + " · " + t("quantity"), () =>
                        update(index, {
                          refund: {
                            ...entry.refund,
                            quote,
                            damaged: quote.items.flatMap((item) =>
                              item.damaged_key ? [item.damaged_key] : [],
                            ),
                            qty:
                              entry.refund?.selected ??
                              quote.available.map((l) => String(l.quantity)),
                          },
                        }),
                      )}
                    {canApplyChanges && quote.review_id ? (
                      action(
                        t("assistRefundConfirm") + " · " + amount,
                        confirm,
                        false,
                        true,
                      )
                    ) : (
                      <>
                        <Text style={{ color: p.ink }}>
                          {t(
                            quote.register_required
                              ? "assistRefundTill"
                              : "assistRefundPreviewOnly",
                          )}
                        </Text>
                        {action(t("refresh"), () => preview())}
                      </>
                    )}
                  </>
                )}
              </>
            )}
          </>
        )}
        {!qty && !!message && (
          <Text accessibilityRole="alert" style={{ color: p.danger }}>
            {message}
          </Text>
        )}
        {!quote &&
          action(
            reload
              ? t("refresh") + " · " + t("receipt")
              : t("assistRefundReview"),
            () => preview(),
            false,
            true,
          )}
      </View>
    );
  }
  function receiptItems(summary: AssistTurn["receipt_summary"]) {
    if (!summary?.lines?.length) return null;
    const money = (n: number) =>
      summary.currency + " " + n.toFixed(summary.currencyDigits);
    return (
      <View
        testID="assist-sale-lines"
        style={{
          gap: 8,
          borderTopWidth: 1,
          borderTopColor: p.line,
          paddingTop: 10,
        }}
      >
        {summary.lines.map((line, i) => (
          <View
            key={i}
            style={[
              row,
              { justifyContent: "space-between", gap: 8, flexWrap: "wrap" },
            ]}
          >
            <Text style={{ color: p.ink, fontWeight: "600", flexShrink: 1 }}>
              {line.item_name}
              {line.unit ? " · " + line.unit : ""}
              {line.customer_price ? "\n" + t("assistCustomerPrice") : ""}
            </Text>
            <Text style={{ color: p.ink, fontVariant: ["tabular-nums"] }}>
              {line.qty} × {money(line.unit_price)}
              {line.discount_amount
                ? " · " +
                  t("assistDiscount") +
                  " " +
                  money(line.discount_amount)
                : line.discount_percentage
                  ? " · " +
                    t("assistDiscount") +
                    " " +
                    line.discount_percentage +
                    "%"
                  : ""}
            </Text>
            {line.line_total !== undefined && (
              <Text
                style={{
                  width: "100%",
                  textAlign: "right",
                  color: p.ink,
                  fontWeight: "600",
                }}
              >
                {money(line.line_total)}
              </Text>
            )}
          </View>
        ))}
        {!!summary.line_adjustment && (
          <Text style={{ color: p.ink }}>
            {t("assistLineRounding")} · {money(summary.line_adjustment)}
          </Text>
        )}
        {summary.subtotal !== undefined && (
          <Text style={{ color: p.ink }}>
            {t("assistSubtotal")} · {money(summary.subtotal)}
          </Text>
        )}
        {!!summary.discount_percent && (
          <Text style={{ color: p.ink }}>
            {t("assistDiscount")} · {summary.discount_percent}%
            {summary.discount_value !== undefined
              ? " · −" + money(summary.discount_value)
              : ""}
          </Text>
        )}
        {!!summary.rounding && (
          <Text style={{ color: p.ink }}>
            {t("assistRounding")} · {money(summary.rounding)}
          </Text>
        )}
        {summary.tax !== undefined && (
          <Text style={{ color: p.ink }}>
            {t("tax")} · {money(summary.tax)}
          </Text>
        )}
      </View>
    );
  }
  if (recovery) {
    if (recovery.refund)
      return (
        <ScrollView
          testID="assist-recovery"
          style={{ flex: 1 }}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ gap: 14, padding: 16 }}
        >
          <View style={[row, { justifyContent: "space-between" }]}>
            <Text
              accessibilityRole="header"
              style={{ fontSize: 20, fontWeight: "700", color: p.ink }}
            >
              AI Assist
            </Text>
            {control("x", t("close"), close, busy)}
          </View>
          {refundPanel(recovery.refund, -1)}
          {!!error && (
            <Text accessibilityRole="alert" style={{ color: p.danger }}>
              {error}
            </Text>
          )}
        </ScrollView>
      );
    const returning = pendingRefund(recovery.raw);
    const marker = pendingCheckout(recovery.raw);
    const ready = recovery.state === "ready";
    const bill = recovery.summary ?? marker;
    const guidance = ready
      ? "assistRetrySale"
      : recovery.state === "processing"
        ? "assistSavingSale"
        : recovery.state === "unavailable"
          ? "assistVerifyTill"
          : "assistCheckSale";
    const action = (label: string, callback: () => void, primary = false) => (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        disabled={busy}
        onPress={callback}
        style={({ pressed }) => ({
          padding: 14,
          minHeight: 46,
          borderWidth: 1,
          borderRadius: 12,
          borderColor: primary ? p.accent : p.line,
          backgroundColor: primary ? p.accent : p.paper,
          opacity: pressed || busy ? 0.6 : 1,
          alignItems: "center",
        })}
      >
        <Text
          style={{ color: primary ? p.onAccent : p.ink, fontWeight: "600" }}
        >
          {label}
        </Text>
      </Pressable>
    );
    return (
      <ScrollView
        testID="assist-recovery"
        style={{ flex: 1 }}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ gap: 14, padding: 16 }}
      >
        <View style={[row, { justifyContent: "space-between" }]}>
          <Text
            accessibilityRole="header"
            style={{
              color: p.ink,
              fontSize: 20,
              fontWeight: "700",
              flexShrink: 1,
            }}
          >
            {t(
              returning
                ? "assistRefundReview"
                : marker?.credit
                  ? "assistCreditReview"
                  : "supplierCheckStatus",
            )}
          </Text>
          {control("x", t("close"), close, busy)}
        </View>
        <View
          style={{
            borderWidth: 1,
            borderRadius: 14,
            borderColor: p.line,
            padding: 16,
            gap: 12,
          }}
        >
          <View style={[row, { gap: 8 }]}>
            <Feather name="alert-circle" color={p.accent} size={20} />
            <Text style={{ color: p.ink, fontWeight: "700" }}>
              {t("review")}
            </Text>
          </View>

          {receiptItems(recovery.summary)}
          {bill?.total !== undefined && (
            <Text style={{ fontSize: 19, color: p.ink, fontWeight: "600" }}>
              {t("total")} · {bill.currency}{" "}
              {bill.total.toFixed(bill.currencyDigits)}
            </Text>
          )}
          {recovery.summary?.allocation &&
            Object.entries(recovery.summary.allocation).map(
              ([method, paid]) => (
                <Text key={method} style={{ color: p.ink }}>
                  {paymentLabel(method)} · {recovery.summary?.currency}{" "}
                  {paid.toFixed(recovery.summary?.currencyDigits)}
                </Text>
              ),
            )}
          {marker?.cash_received && (
            <Text style={{ color: p.ink }}>
              {t("cashReceived")} · {marker.currency} {marker.cash_received}
            </Text>
          )}
          <Text
            accessibilityLiveRegion="polite"
            style={{ color: p.ink, lineHeight: 21 }}
          >
            {t(
              busy
                ? "loading"
                : returning
                  ? recovery.state === "processing"
                    ? "availability12"
                    : "assistRefundUnknown"
                  : guidance,
            )}
          </Text>
          {returning && !busy && recovery.refundConflict && (
            <Text
              accessibilityRole="alert"
              style={{ color: p.ink, lineHeight: 21 }}
            >
              {recovery.refundConflict}
            </Text>
          )}
          {recovery.state === "verify_stock" && (
            <Text accessibilityRole="alert" style={{ color: p.danger }}>
              {t("inventory")} · {t("assistVerifyTill")}
            </Text>
          )}
          {marker &&
            recovery.repairBill &&
            canApplyChanges &&
            action(
              t("assistRestoreMovement") + " · " + recovery.repairBill,
              () =>
                void run(() =>
                  repairHistory(recovery.raw, recovery.repairBill!),
                ),
              true,
            )}
          {recovery.state === "payment_required" && (
            <Text accessibilityRole="alert" style={{ color: p.danger }}>
              {t("assistResumePayment")}
            </Text>
          )}
          {!!error && <Text style={{ color: p.danger }}>{error}</Text>}
          {returning &&
            !ready &&
            action(
              t("refresh"),
              () => void run(() => reconcile(recovery.raw, false)),
              true,
            )}
          {marker &&
            action(
              ready && canApplyChanges && recovery.summary?.allocation
                ? t("assistConfirmPayments") + " · " + t("retry")
                : t(ready && canApplyChanges ? "retry" : "refresh"),
              () =>
                void run(() =>
                  reconcile(recovery.raw, ready && canApplyChanges),
                ),
              !recovery.repairBill || !canApplyChanges,
            )}

          {recovery.state === "unavailable" &&
            action(
              t("dismiss"),
              () =>
                void run(async () => {
                  await vault.checkoutMarker(checkoutScope, {
                    expected: recovery.raw,
                    next: null,
                  });
                  pendingPayment.current = false;
                  displayChat(undefined, []);
                  setRecovery(undefined);
                }),
            )}
        </View>
      </ScrollView>
    );
  }
  if (cartIndex !== undefined && !history && !settings) {
    const entry = entries[cartIndex];
    const bill = entry?.reply.receipt_summary;
    if (entry && currentCart(entry) && bill?.lines?.length && canApplyChanges) {
      return (
        <CartEditor
          key={currentCart(entry)}
          review={entry.reply}
          rows={bill.lines.map((l) => ({
            id: l.item_id!,
            name: l.item_name,
            price: l.unit_price,
            qty: String(l.qty),
          }))}
          discount={bill.discount_percent ?? 0}
          method={
            bill.allocation
              ? t("assistSplit")
              : bill.credit
                ? t("assistCreditSale")
                : paymentLabel(bill.payment_method)
          }
          api={api}
          palette={p}
          t={t}
          currency={bill.currency}
          disabled={busy}
          error={error}
          cancel={() => {
            setError("");
            setCartIndex(undefined);
          }}
          save={(draft) =>
            void run(async () => {
              const preview = await api.reviseCart(entry.reply, draft);
              if (!mounted.current) return;
              update(cartIndex, {
                reply: { ...entry.reply, ...preview },
                changedSale: undefined,
                tender: revisedTender(entry.reply, preview, entry.tender),
                waitingForCash: false,
              });
              setCartIndex(undefined);
            })
          }
        />
      );
    }
  }
  if (settings) {
    const loadHistory = (before?: string) =>
      void run(async () => {
        const page = await api.history(before);
        if (mounted.current)
          setManaged((previous) => ({
            chats: before
              ? [...(previous?.chats ?? []), ...page.chats]
              : page.chats,
            next: page.next,
          }));
      });
    return (
      <ScrollView
        ref={scrollRef}
        testID="screen-scroll"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ gap: 12, padding: 22 }}
      >
        <View style={row}>
          {control("arrow-left", t("back"), () => {
            setPendingDelete(undefined);
            setError("");
            if (managed) setManaged(null);
            else if (initialSettings) close();
            else setSettings(false);
          })}
          <Text
            accessibilityRole="header"
            style={{ color: p.ink, fontSize: 20, fontWeight: "700" }}
          >
            {managed ? t("assistHistory") : "AI Assist · " + t("settings")}
          </Text>
        </View>
        {managed ? (
          <>
            {!managed.chats.length && (
              <Text style={{ color: p.muted }}>{t("assistEmpty")}</Text>
            )}
            {managed.chats.map((chat) => (
              <View
                key={chat.id}
                style={[
                  row,
                  { padding: 8, backgroundColor: p.soft, borderRadius: 10 },
                ]}
              >
                <Text style={{ flex: 1, color: p.ink }}>
                  {pendingDelete === chat.id
                    ? t("clear") + " · " + chat.title + "?"
                    : chat.title}
                </Text>
                {pendingDelete !== chat.id &&
                  control(
                    "life-buoy",
                    t("assistSupport") + " · " + chat.title,
                    () =>
                      void run(async () => {
                        const messages = await api.messages(chat.id, branchId);
                        if (!mounted.current) return;
                        setSupportChat({
                          id: chat.id,
                          title: chat.title,
                          messages,
                        });
                        setReference("");
                        setIssue("");
                        setError("");
                        setSupportOpen(true);
                      }),
                  )}
                {pendingDelete === chat.id ? (
                  <>
                    {control("x", t("cancel"), () =>
                      setPendingDelete(undefined),
                    )}
                    {control(
                      "check",
                      t("clear"),
                      () =>
                        void run(async () => {
                          await api.removeChat(chat.id);
                          if (!mounted.current) return;
                          if (conversation === chat.id)
                            displayChat(undefined, []);
                          setHistory(null);
                          setManaged(
                            (previous) =>
                              previous && {
                                ...previous,
                                chats: previous.chats.filter(
                                  (c) => c.id !== chat.id,
                                ),
                              },
                          );
                          setPendingDelete(undefined);
                        }),
                    )}
                  </>
                ) : (
                  control("trash-2", t("clear") + " · " + chat.title, () =>
                    setPendingDelete(chat.id),
                  )
                )}
              </View>
            ))}
            {managed.next && (
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => loadHistory(managed.next!)}
              >
                <Text style={{ padding: 12, color: p.accent }}>
                  {t("more")}
                </Text>
              </Pressable>
            )}
          </>
        ) : (
          <>
            {scheduler && (
              <ScheduleManager
                key={checkoutScope}
                api={api}
                scope={scheduler}
                t={t}
                locale={locale}
                p={p}
                busy={busy || !!queue.length}
                run={run}
              />
            )}
            <Pressable
              accessibilityRole="button"
              disabled={busy || !access}
              onPress={() => loadHistory()}
            >
              <Text style={{ padding: 12, color: p.ink }}>
                {t("assistHistory")}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={busy || !access}
              onPress={() => {
                setReference("");
                setError("");
                setSupportOpen(true);
              }}
            >
              <Text style={{ padding: 12, color: p.ink }}>
                {t("assistSupport")}
              </Text>
            </Pressable>
          </>
        )}
        {!!error && (
          <Text accessibilityRole="alert" style={{ color: p.danger }}>
            {error}
          </Text>
        )}
      </ScrollView>
    );
  }
  return (
    <View
      style={{ flex: 1, opacity: hiddenForExport ? 0 : 1 }}
      pointerEvents={hiddenForExport ? "none" : "auto"}
      accessibilityElementsHidden={!!hiddenForExport}
      importantForAccessibility={
        hiddenForExport ? "no-hide-descendants" : "auto"
      }
    >
      <View
        style={[
          row,
          {
            justifyContent: "space-between",
            paddingHorizontal: 16,
            paddingTop: shortScreen ? 0 : 8,
          },
        ]}
      >
        {control(
          "sidebar",
          t("assistHistory"),
          () => {
            if (history) {
              setHistory(null);
              setHistoryError(undefined);
              setError("");
            } else searchHistory("");
          },
          busy || !access,
        )}
        <Text
          accessibilityRole="header"
          style={{
            color: p.ink,
            fontSize: 20,
            fontWeight: "700",
            flexShrink: 1,
          }}
        >
          AI Assist
        </Text>
        <View style={row}>
          {control("edit", t("assistNew"), () => openChat(), busy || !access)}
          {control("x", t("close"), close, false)}
        </View>
      </View>
      <ScrollView
        ref={scrollRef}
        testID="screen-scroll"
        onLayout={(e) => {
          setTranscriptHeight(e.nativeEvent.layout.height);
          setTranscriptWidth(e.nativeEvent.layout.width);
        }}
        style={{ flex: 1 }}
        keyboardShouldPersistTaps="handled"
        // React Native Web dismisses the focused input on programmatic scroll too.
        keyboardDismissMode={Platform.OS === "web" ? "none" : "on-drag"}
        contentContainerStyle={{
          gap: 14,
          paddingHorizontal: 16,
          paddingVertical: shortScreen ? 4 : 12,
        }}
      >
        {history && (
          <View style={{ gap: 10 }} testID="assist-history">
            <View style={[row, { justifyContent: "space-between" }]}>
              <Text
                accessibilityRole="header"
                style={{ color: p.ink, fontSize: 17, fontWeight: "700" }}
              >
                {t("assistHistory")}
              </Text>
              {control("settings", t("settings"), () => setSettings(true))}
            </View>
            {access?.cloud && (
              <PurchaseHistory
                readOnly={!canApplyChanges}
                key={checkoutScope + ":" + access.mode}
                {...{ api, branchId, t, p, busy, run, currency }}
              />
            )}
            <View
              style={[
                row,
                { borderRadius: 12, borderWidth: 1, borderColor: p.line },
              ]}
            >
              <TextInput
                value={historyQuery}
                onChangeText={setHistoryQuery}
                maxLength={120}
                accessibilityLabel={t("assistSearchHistory")}
                placeholder={t("assistSearchHistory")}
                placeholderTextColor={p.muted}
                style={{
                  flex: 1,
                  minWidth: 0,
                  color: p.ink,
                  padding: 10,
                  minHeight: 44,
                }}
                editable={!busy}
                returnKeyType="search"
                onSubmitEditing={() => searchHistory(historyQuery)}
              />
              {!!(historyQuery || appliedQuery) &&
                control("x", t("clear"), () => searchHistory(""))}
              {control("search", t("assistSearchHistory"), () =>
                searchHistory(historyQuery),
              )}
            </View>
            {historyError === "search" && !!error && (
              <View style={{ gap: 8 }}>
                <Text accessibilityRole="alert" style={{ color: p.danger }}>
                  {error}
                </Text>
                {control("refresh-cw", t("retry"), () =>
                  searchHistory(failedQuery),
                )}
              </View>
            )}
            {history.chats.length === 0 && !busy && !error && (
              <Text
                accessibilityLiveRegion="polite"
                style={{ color: p.muted, paddingVertical: 12 }}
              >
                {t(appliedQuery ? "assistNoChats" : "assistEmpty")}
              </Text>
            )}
            {history.chats.map((chat) => {
              const date = chat.updated ? new Date(chat.updated) : null;
              const stamp =
                date && Number.isFinite(date.getTime())
                  ? date.toLocaleString(locale, {
                      year: "numeric",
                      month: "short",
                      day: "numeric",
                      hour: "numeric",
                      minute: "2-digit",
                    })
                  : "";
              const offset = appliedQuery
                ? chat.title.toLowerCase().indexOf(appliedQuery.toLowerCase())
                : -1;
              const start =
                offset <= 36
                  ? 0
                  : chat.title.lastIndexOf(" ", offset - 18) + 1 || offset;
              const failed = failedChat === chat.id && !!error;
              return (
                <Pressable
                  key={chat.id}
                  testID="assist-history-entry"
                  accessibilityRole="button"
                  accessibilityLabel={
                    failed ? t("retry") + " · " + chat.title : chat.title
                  }
                  accessibilityHint={stamp}
                  accessibilityState={{ selected: conversation === chat.id }}
                  disabled={busy}
                  onPress={() => openChat(chat.id)}
                  style={({ pressed }) => ({
                    padding: 12,
                    gap: 5,
                    minHeight: 48,
                    backgroundColor: p.soft,
                    borderRadius: 12,
                    borderWidth: 1,
                    borderColor:
                      pressed || conversation === chat.id ? p.accent : p.line,
                  })}
                >
                  {failed && (
                    <Text accessibilityRole="alert" style={{ color: p.danger }}>
                      {error} · {t("retry")}
                    </Text>
                  )}
                  {!!stamp && (
                    <Text style={{ fontSize: 12, color: p.muted }}>
                      {stamp}
                    </Text>
                  )}
                  <Text
                    numberOfLines={3}
                    style={{
                      color: p.ink,
                      fontSize: 15,
                      lineHeight: 21,
                      fontWeight: "500",
                    }}
                  >
                    {offset < 0 ? (
                      chat.title
                    ) : (
                      <>
                        {start > 0 ? "…" : ""}
                        {chat.title.slice(start, offset)}
                        <Text
                          style={{
                            fontWeight: "700",
                            textDecorationLine: "underline",
                          }}
                        >
                          {chat.title.slice(
                            offset,
                            offset + appliedQuery.length,
                          )}
                        </Text>
                        {chat.title.slice(offset + appliedQuery.length)}
                      </>
                    )}
                  </Text>
                </Pressable>
              );
            })}
            {historyError === "page" && !!error && (
              <Text accessibilityRole="alert" style={{ color: p.danger }}>
                {error}
              </Text>
            )}
            {history.next && (
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => searchHistory(appliedQuery, history.next!)}
                style={{
                  minHeight: 46,
                  borderColor: p.accent,
                  borderWidth: 1,
                  borderRadius: 12,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Text style={{ fontWeight: "600", color: p.accent }}>
                  {t(historyError === "page" && error ? "retry" : "more")}
                </Text>
              </Pressable>
            )}
          </View>
        )}
        {access &&
          !history &&
          !saved.length &&
          !entries.length &&
          !asking &&
          !queue.length &&
          !file && (
            <View style={{ gap: 4 }}>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: showStarter }}
                onPress={() => setShowStarter((open) => !open)}
                style={{ alignSelf: "flex-start", padding: 8 }}
              >
                <Text style={{ color: p.accent }}>{t("assistStarter")}</Text>
              </Pressable>
              {showStarter && (
                <Text style={{ color: p.ink }}>
                  {t("assistStarterSteps").replace("{mode}", () =>
                    t("assistAsk"),
                  )}
                </Text>
              )}
            </View>
          )}
        {!history &&
          saved.map((message, index) => {
            const user = message.role === "user",
              text = user ? message.payload.question : message.payload.answer;
            const snapshot =
              !user &&
              (message.payload.presentation ||
                message.payload.presentations?.length ||
                message.payload.recent_sales);
            const previous = saved[index - 1];
            const prompt =
              previous?.role === "user"
                ? previous.payload.question?.trim()
                : undefined;
            const locked =
              busy ||
              !!input.length ||
              !!queue.length ||
              editing !== undefined ||
              cartIndex !== undefined;
            return text ? (
              <View key={index}>
                {!!snapshot && (
                  <View
                    testID="assist-snapshot"
                    style={{
                      backgroundColor: p.soft,
                      borderRadius: 12,
                      padding: 12,
                      gap: 8,
                      marginVertical: 10,
                    }}
                  >
                    <View
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 8,
                      }}
                    >
                      <Feather name="clock" size={18} color={p.ink} />
                      <Text
                        style={{
                          color: p.ink,
                          fontWeight: "700",
                          flexShrink: 1,
                        }}
                      >
                        {t("assistSavedReport")}
                      </Text>
                    </View>
                    {message.at && (
                      <Text style={{ color: p.ink }}>
                        {new Date(message.at).toLocaleString(locale, {
                          year: "numeric",
                          month: "short",
                          day: "numeric",
                          hour: "numeric",
                          minute: "2-digit",
                          timeZoneName: "short",
                        })}
                      </Text>
                    )}
                    {prompt && prompt.length <= 1000 && (
                      <Pressable
                        testID="assist-reuse"
                        accessibilityRole="button"
                        accessibilityState={{ disabled: locked }}
                        disabled={locked}
                        onPress={() => {
                          if (locked) return;
                          setInput(prompt);
                          composerRef.current?.focus();
                          revealInput();
                        }}
                        style={({ pressed }) => ({
                          alignSelf: "flex-start",
                          minHeight: 44,
                          justifyContent: "center",
                          backgroundColor: pressed ? p.soft : p.paper,
                          borderRadius: 9,
                          paddingHorizontal: 12,
                          borderWidth: 1,
                          borderColor: locked ? p.line : p.accent,
                        })}
                      >
                        <Text
                          style={{
                            color: locked ? p.muted : p.accent,
                            fontWeight: "600",
                          }}
                        >
                          {t("assistReuseQuestion")}
                        </Text>
                      </Pressable>
                    )}
                  </View>
                )}
                {!user && message.payload.intent === "cancelled_invoices" ? (
                  cancelledList(message.payload, false)
                ) : !user && message.payload.recent_sales ? (
                  <ReceiptList
                    viewport={transcriptHeight}
                    report={message.payload.recent_sales}
                    p={p}
                    t={t}
                  />
                ) : (
                  <Text
                    selectable
                    style={{
                      alignSelf: user ? "flex-end" : "stretch",
                      color: p.ink,
                      padding: user ? 10 : 0,
                      borderRadius: 12,
                      backgroundColor: user ? p.soft : "transparent",
                    }}
                  >
                    {text}
                  </Text>
                )}
                {!user &&
                  access?.cloud &&
                  message.payload.itemId &&
                  itemControl(
                    message.payload.itemId,
                    savedItems[index],
                    (value) =>
                      setSavedItems((previous) => ({
                        ...previous,
                        [index]: value,
                      })),
                  )}
                {!user && !message.payload.recent_sales && (
                  <AssistReport
                    outletZone={message.payload.scope?.timezone}
                    rankingCount={
                      message.payload.ranking_export?.count ??
                      message.payload.ledger_export?.count ??
                      message.payload.scope?.planning_export?.count
                    }
                    beginExport={() => watch.current?.beginExport()}
                    authorizeCsv={exportPermission(message.payload)}
                    fullCatalog={catalogReviews.has(
                      message.payload.intent ?? "",
                    )}
                    checkedCsv={reportExport(message.payload)}
                    presentation={message.payload.presentation}
                    presentations={message.payload.presentations}
                    p={p}
                    t={t}
                  />
                )}
                {!user && taxControl(message.payload.taxId)}
                {!user && cloudOffer(message.payload.cloud_offer)}
                {!user &&
                  message.payload.kot_lookup &&
                  refreshKot(message.payload.kot_lookup)}
                {!user &&
                  message.payload.exchange_id &&
                  ratingControls(
                    message.payload.exchange_id,
                    message.payload.feedback_state,
                  )}
              </View>
            ) : null;
          })}
        {!history &&
          entries.map(
            (
              {
                question,
                reply,
                result,
                savedItemId,
                savedTaxId,
                item,
                canRefreshPrint,
              },
              i,
            ) => (
              <View
                key={i}
                style={{ gap: 10 }}
                testID={
                  i === entries.length - 1 ? "assist-latest-turn" : undefined
                }
                onLayout={(event) => {
                  turnOffsets.current[i] = event.nativeEvent.layout.y;
                  // Reveal the start of a new answer once. Editing fields and
                  // resizing an existing card must leave the reader in place.
                  if (i !== entries.length - 1 || i <= revealedTurn.current)
                    return;
                  revealedTurn.current = i;
                  if (i > 0 || saved.length)
                    revealTurn(event.nativeEvent.layout.y);
                }}
              >
                {!!question && (
                  <Text
                    selectable
                    style={{
                      alignSelf: "flex-end",
                      color: p.ink,
                      backgroundColor: p.soft,
                      padding: 10,
                      borderRadius: 12,
                    }}
                  >
                    {question}
                  </Text>
                )}
                {reply.transfer_review || reply.stock_review ? (
                  stockPanel(i, entries[i]!)
                ) : reply.intent === "purchase_receive" &&
                  !!reply.deliveries?.length &&
                  !!branchId &&
                  reply.scope?.branch_id === branchId &&
                  (entries[i]?.delivery ||
                    (i === entries.length - 1 &&
                      canApplyChanges &&
                      !queue.length)) ? (
                  <AssistDelivery
                    key={checkoutScope + ":" + reply.deliveries[0]?.signature}
                    instruction={reply.answer}
                    outcome={entries[i]?.delivery}
                    record={(delivery) =>
                      setEntries((old) =>
                        old.map((e) =>
                          e.reply === reply ? { ...e, delivery } : e,
                        ),
                      )
                    }
                    choices={reply.deliveries}
                    api={api}
                    p={p}
                    t={t}
                    run={run}
                    busy={busy}
                  />
                ) : reply.purchase_groups && reply.purchase_review ? (
                  <View testID="assist-purchase-review" style={{ gap: 10 }}>
                    <Text
                      style={{ color: p.ink, fontSize: 16, fontWeight: "700" }}
                    >
                      {t(
                        entries[i]?.draftCancelled
                          ? "assistOrderHistory"
                          : result
                            ? "assistPurchaseSaved"
                            : "assistPurchaseReview",
                      )}
                    </Text>
                    {!!entries[i]?.budgetSummary && (
                      <Text style={{ color: p.ink, fontWeight: "700" }}>
                        {t("total")} · {entries[i]?.budgetSummary}
                      </Text>
                    )}
                    {reply.purchase_groups.map((order, n) => (
                      <View
                        key={n}
                        style={{
                          borderRadius: 12,
                          borderWidth: 1,
                          borderColor: p.line,
                          padding: 12,
                          gap: 10,
                        }}
                      >
                        <Text
                          style={{
                            color: p.ink,
                            fontSize: 16,
                            fontWeight: "700",
                          }}
                        >
                          {order.supplier_name}
                        </Text>
                        {order.items.map((item, j) => (
                          <View key={j} style={{ gap: 4 }}>
                            <Text style={{ color: p.ink, fontWeight: "600" }}>
                              {item.item_name}
                            </Text>
                            <View
                              style={{
                                flexDirection: "row",
                                flexWrap: "wrap",
                                justifyContent: "space-between",
                                gap: 6,
                              }}
                            >
                              <Text style={{ color: p.muted }}>
                                {[item.qty_ordered, item.unit]
                                  .filter(Boolean)
                                  .join(" ")}{" "}
                                ×{" "}
                                {item.unit_cost.toLocaleString(locale, {
                                  minimumFractionDigits: 2,
                                  maximumFractionDigits: 8,
                                })}
                              </Text>
                              <Text
                                style={{
                                  color: p.ink,
                                  fontVariant: ["tabular-nums"],
                                }}
                              >
                                {(order.line_totals_cents[j]! / 100).toFixed(2)}
                              </Text>
                            </View>
                          </View>
                        ))}
                        <View
                          style={{
                            flexDirection: "row",
                            flexWrap: "wrap",
                            justifyContent: "space-between",
                            borderTopColor: p.line,
                            borderTopWidth: 1,
                            paddingTop: 8,
                            gap: 6,
                          }}
                        >
                          <Text style={{ color: p.ink, fontWeight: "700" }}>
                            {t("total")}
                          </Text>
                          <Text style={{ color: p.ink, fontWeight: "700" }}>
                            {currency}{" "}
                            {(order.order_total_cents / 100).toFixed(2)}
                          </Text>
                        </View>
                      </View>
                    ))}
                  </View>
                ) : reply.intent === "cancelled_invoices" ? (
                  cancelledList(reply, i === entries.length - 1)
                ) : reply.intent === "quote_invoice_review" ||
                  reply.intent === "order_invoice_review" ? (
                  conversionPanel(i, entries[i]!)
                ) : reply.intent === "invoice_payment_review" ||
                  reply.intent === "invoice_payment_details" ? (
                  collectionPanel(i, entries[i]!)
                ) : reply.intent === "sale_return" && reply.receipt_context ? (
                  refundPanel(entries[i]!, i)
                ) : reply.review_details && validCataloguePreview(reply) ? (
                  recordApproval(i, entries[i]!)
                ) : access?.cloud &&
                  reply.intent === "workflow_history" &&
                  reply.workflow_history?.branch_id === branchId ? (
                  <PurchaseHistory
                    readOnly={!canApplyChanges}
                    key={checkoutScope + ":" + access.mode + ":" + i}
                    initial={reply.workflow_history}
                    {...{ api, branchId, t, p, busy, run, currency }}
                  />
                ) : reply.intent === "schedule_setup" &&
                  scheduler &&
                  reply.schedule_setup &&
                  reply.schedule_request_id &&
                  matchesOwner(scheduler, reply.schedule_setup) &&
                  (i === entries.length - 1 ||
                    entries[i]?.scheduleState?.stage === "saved" ||
                    entries[i]?.scheduleState?.stage === "retry") ? (
                  <SchedulePreview
                    api={api}
                    t={t}
                    locale={locale}
                    p={p}
                    busy={busy || !!queue.length}
                    scope={scheduler}
                    run={run}
                    draft={reply.schedule_setup}
                    preview={reply.schedule_preview}
                    fallback={reply.answer}
                    requestId={reply.schedule_request_id}
                    state={entries[i]?.scheduleState}
                    change={(scheduleState) =>
                      setEntries((old) =>
                        old.map((e) =>
                          e.reply === reply ? { ...e, scheduleState } : e,
                        ),
                      )
                    }
                  />
                ) : reply.quotation_review ||
                  entries[i]?.supplierOutcome ||
                  (result && entries[i]?.settled && reply.receipt_summary) ||
                  (!result &&
                    structuredReview(reply)) ? null : reply.recent_sales ? (
                  <ReceiptList
                    viewport={transcriptHeight}
                    report={reply.recent_sales}
                    p={p}
                    t={t}
                  />
                ) : (
                  <Text
                    selectable
                    style={{ color: p.ink, fontSize: 16, lineHeight: 23 }}
                  >
                    {result && reply.cash_review
                      ? closedReceipt(reply)
                      : reply.answer}
                  </Text>
                )}
                {reply.intent === "help" &&
                  reply.citations?.map((source, index) => (
                    <HelpSource
                      key={[
                        branchId,
                        staffId,
                        index,
                        "source_version" in source
                          ? source.source_version
                          : source.title,
                      ].join(":")}
                      source={source}
                      api={api}
                      p={p}
                      t={t}
                      disabled={busy}
                    />
                  ))}
                {reply.purchase_return_token && reply.presentation && (
                  <View
                    testID="supplier-return-review"
                    style={{
                      gap: 12,
                      padding: 14,
                      borderRadius: 14,
                      borderWidth: 1,
                      borderColor: p.muted,
                    }}
                  >
                    <Text
                      style={{ color: p.ink, fontSize: 17, fontWeight: "700" }}
                    >
                      {reply.presentation.title}
                    </Text>
                    {reply.presentation.rows.map(
                      ([name, qty, amount], index) => (
                        <View key={index} style={{ gap: 4 }}>
                          <Text style={{ color: p.ink, fontWeight: "600" }}>
                            {name}
                          </Text>
                          <Text style={{ color: p.muted }}>
                            {reply.presentation!.columns[1]} · {qty}
                          </Text>
                          <Text style={{ color: p.ink }}>
                            {reply.presentation!.columns[2]} · {amount}
                          </Text>
                        </View>
                      ),
                    )}
                    {reply.presentation.stats?.map(([name, value], index) => (
                      <View
                        key={name}
                        style={{
                          flexDirection: "row",
                          flexWrap: "wrap",
                          justifyContent: "space-between",
                          gap: 6,
                        }}
                      >
                        <Text
                          style={{
                            color: p.ink,
                            fontWeight: index ? "400" : "700",
                          }}
                        >
                          {name}
                        </Text>
                        <Text style={{ color: p.ink, fontWeight: "700" }}>
                          {value}
                        </Text>
                      </View>
                    ))}
                  </View>
                )}
                {reply.quotation_review && (
                  <View
                    testID="quotation-review"
                    style={{
                      gap: 8,
                      padding: 12,
                      borderRadius: 14,
                      borderWidth: 1,
                      borderColor: p.muted,
                    }}
                  >
                    <Text
                      style={{ color: p.ink, fontSize: 17, fontWeight: "700" }}
                    >
                      {!entries[i]?.draftCancelled &&
                        t("assistQuoteReview") + " · "}
                      {reply.quotation_review.payload.customer_name}
                    </Text>
                    {quotationLines(reply.quotation_review.payload).map(
                      ({ item, tax, amount }, index) => (
                        <View key={index} style={{ gap: 4 }}>
                          <Text style={{ color: p.ink, fontWeight: "600" }}>
                            {item.item_name}
                          </Text>
                          <Text style={{ color: p.muted }}>
                            {item.qty} × {item.unit_price}
                            {reply.quotation_review!.payload.lines.length > 1
                              ? " · " + t("tax") + " " + tax.toFixed(2)
                              : ""}{" "}
                            · {currency} {amount.toFixed(2)}
                          </Text>
                        </View>
                      ),
                    )}
                    <Text style={{ color: p.muted }}>
                      {t("tax")} · {currency}{" "}
                      {reply.quotation_review.payload.tax_total.toFixed(2)}
                    </Text>
                    <Text
                      style={{ color: p.ink, fontWeight: "700", fontSize: 18 }}
                    >
                      {t("total")} · {currency}{" "}
                      {reply.quotation_review.payload.total.toFixed(2)}
                    </Text>
                    <Text style={{ color: p.muted }}>
                      {t("assistDraftOnly")}
                    </Text>
                  </View>
                )}
                {reply.intent === "duplicate_products" &&
                  reply.mergeChoices &&
                  canApplyChanges &&
                  reply.catalog_branch === branchId &&
                  reply.conversation_id === conversation &&
                  i === entries.length - 1 && (
                    <View
                      style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}
                    >
                      {reply.mergeChoices.map((label) => {
                        const locked =
                          busy || !!queue.length || !!pendingPayment.current;
                        return (
                          <Pressable
                            key={label}
                            accessibilityRole="button"
                            accessibilityLabel={label}
                            disabled={locked}
                            accessibilityState={{ disabled: locked }}
                            onPress={() =>
                              submitQuestion(label, false, undefined, true)
                            }
                            style={({ pressed }) => ({
                              minHeight: 48,
                              maxWidth: "100%",
                              justifyContent: "center",
                              borderRadius: 12,
                              paddingHorizontal: 14,
                              paddingVertical: 8,
                              borderWidth: 1,
                              borderColor: p.line,
                              backgroundColor: pressed ? p.paper : p.soft,
                              opacity: locked ? 0.55 : 1,
                            })}
                          >
                            <Text style={{ color: p.ink, fontWeight: "600" }}>
                              {label}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  )}
                {(reply.intent === "clarification" ||
                  (reply.intent === "receipt_help" &&
                    reply.receiptDay?.outlet === branchId &&
                    canApplyChanges)) &&
                  reply.periods &&
                  i === entries.length - 1 && (
                    <View
                      testID="report-periods"
                      style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}
                    >
                      {[...new Set(reply.periods)].map((period) => {
                        const label = reply.receiptDay
                          ? receiptDays[reply.receiptDay.locale][
                              period === "today" ? 0 : 1
                            ]
                          : t(periodLabels[period]);
                        const locked =
                          busy || !!queue.length || !!pendingPayment.current;
                        return (
                          <Pressable
                            key={period}
                            accessibilityLabel={label}
                            accessibilityRole="button"
                            disabled={locked}
                            accessibilityState={{ disabled: locked }}
                            onPress={() =>
                              submitQuestion(
                                reply.receiptDay ? label : period,
                                false,
                                undefined,
                                true,
                              )
                            }
                            style={({ pressed }) => ({
                              minHeight: 46,
                              justifyContent: "center",
                              borderRadius: 12,
                              paddingHorizontal: 14,
                              borderWidth: 1,
                              borderColor: p.line,
                              backgroundColor: pressed ? p.paper : p.soft,
                              opacity: locked ? 0.55 : 1,
                            })}
                          >
                            <Text style={{ color: p.ink, fontWeight: "600" }}>
                              {label}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  )}
                {reply.intent === "schedule_management" &&
                  scheduler &&
                  reply.schedule_owner &&
                  matchesOwner(scheduler, reply.schedule_owner) &&
                  i === entries.length - 1 && (
                    <ScheduleManager
                      key={checkoutScope}
                      api={api}
                      scope={scheduler}
                      t={t}
                      locale={locale}
                      p={p}
                      busy={busy || !!queue.length}
                      run={run}
                    />
                  )}
                {!reply.recent_sales &&
                  !reply.transfer_review &&
                  !reply.stock_review &&
                  !reply.invoice_review &&
                  reply.intent !== "invoice_payment_review" &&
                  validCataloguePreview(reply) &&
                  !(
                    reply.catalog_kind === "bundle" &&
                    !result &&
                    reply.proposal
                  ) &&
                  !(
                    reply.availability_review &&
                    !result &&
                    reply.proposal &&
                    (reply.catalog_kind === "restore" ||
                      reply.catalog_kind === "archive")
                  ) &&
                  !(reply.intent === "sale_return" && reply.receipt_context) &&
                  !reply.purchase_return_token &&
                  !reply.purchase_review &&
                  !reply.cash_review &&
                  (reply.intent === "supplier_balances" &&
                  !!branchId &&
                  reply.scope?.branch_id === branchId &&
                  (entries[i]?.supplierOutcome ||
                    (i === entries.length - 1 &&
                      canApplyChanges &&
                      !queue.length &&
                      !!reply.scope.signature)) ? (
                    <AssistSupplierPayment
                      key={checkoutScope + ":" + reply.scope.signature}
                      api={api}
                      reply={reply}
                      p={p}
                      t={t}
                      busy={busy}
                      run={run}
                      outcome={entries[i]?.supplierOutcome}
                      record={(supplierOutcome) =>
                        setEntries((old) =>
                          old.map((e) =>
                            e.reply === reply ? { ...e, supplierOutcome } : e,
                          ),
                        )
                      }
                      refresh={() =>
                        submitQuestion("Show pending supplier payments", false)
                      }
                    />
                  ) : (
                    <AssistReport
                      reviewFilter={
                        reply.proposal && !result
                          ? {
                              value: entries[i]?.reviewFilter ?? "",
                              change: (value) =>
                                update(i, { reviewFilter: value }),
                            }
                          : undefined
                      }
                      outletZone={reply.scope?.timezone}
                      rankingCount={
                        reply.ranking_export?.count ??
                        reply.ledger_export?.count ??
                        reply.scope?.planning_export?.count
                      }
                      beginExport={() => watch.current?.beginExport()}
                      authorizeCsv={exportPermission(reply)}
                      fullCatalog={catalogReviews.has(reply.intent ?? "")}
                      checkedCsv={reportExport(reply)}
                      refreshReport={
                        reply.intent === "no_sale_items" &&
                        reply.period === "all_time" &&
                        branchId &&
                        reply.scope?.branch_id === branchId &&
                        i === entries.length - 1
                          ? {
                              run: () =>
                                submitQuestion(
                                  "Show unsold stock for all time",
                                  false,
                                  undefined,
                                  true,
                                ),
                              disabled:
                                busy ||
                                !!queue.length ||
                                !!pendingPayment.current,
                            }
                          : undefined
                      }
                      presentation={reply.presentation}
                      presentations={reply.presentations}
                      revealRow={(y) =>
                        revealTurn((turnOffsets.current[i] ?? 0) + y)
                      }
                      p={p}
                      t={t}
                    />
                  ))}
                {reply.plan &&
                  reply.plan.scope.branch_id === branchId &&
                  canApplyChanges &&
                  !result &&
                  i === entries.length - 1 &&
                  reply.plan.rows.some((row) => row.enabled) && (
                    <PurchasePlanEditor
                      key={reply.plan.snapshot}
                      plan={reply.plan}
                      p={p}
                      t={t}
                      busy={busy || !!queue.length}
                      review={(values) =>
                        run(async () => {
                          const preview = await api.reviewBudget(
                            reply.plan!,
                            branchId,
                            values,
                          );
                          if (mounted.current)
                            setEntries((all) =>
                              all.at(-1)?.reply === reply
                                ? [
                                    ...all,
                                    {
                                      question: "",
                                      reply: preview,
                                      budgetSummary:
                                        reply.plan!.scope.budget.currency +
                                        " " +
                                        (
                                          selection(reply.plan!, values).total /
                                          100
                                        ).toFixed(2) +
                                        " / " +
                                        (
                                          reply.plan!.scope.budget.limit / 100
                                        ).toFixed(2),
                                    },
                                  ]
                                : all,
                            );
                        })
                      }
                    />
                  )}
                {i === entries.length - 1 &&
                  !result &&
                  branchId &&
                  (reply.reportChoices
                    ? currentReportChoices(reply, conversation, branchId)
                        .length > 0
                    : reply.scope?.branch_id === branchId &&
                      (!!reply.promotion_choices?.length ||
                        !!reply.cashierChoices?.length ||
                        (reply.intent === "stock_movements" &&
                          !!reply.stock_choices?.length))) && (
                    <View
                      style={{
                        flexDirection: "row",
                        flexWrap: "wrap",
                        gap: 8,
                        marginVertical: 8,
                      }}
                    >
                      {reportOptions(reply, branchId, conversation).map(
                        ({ code, question, movementItemId }) => (
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={code}
                            key={movementItemId ?? code}
                            disabled={busy || queue.length > 0}
                            onPress={() =>
                              submitQuestion(
                                question,
                                false,
                                movementItemId ||
                                  reply.cashierChoices ||
                                  reply.reportChoices
                                  ? { label: question, movementItemId }
                                  : undefined,
                              )
                            }
                            style={({ pressed }) => ({
                              borderWidth: 1,
                              borderColor: p.accent,
                              borderRadius: 10,
                              backgroundColor: pressed ? p.accent : p.paper,
                              minHeight: 44,
                              maxWidth: "100%",
                              paddingHorizontal: 14,
                              paddingVertical: 10,
                              justifyContent: "center",
                              opacity: busy || queue.length ? 0.55 : 1,
                            })}
                          >
                            {({ pressed }) => (
                              <Text
                                style={{
                                  fontWeight: "700",
                                  color: pressed ? p.onAccent : p.accent,
                                }}
                              >
                                {code}
                              </Text>
                            )}
                          </Pressable>
                        ),
                      )}
                    </View>
                  )}
                {reply.kot_lookup && refreshKot(reply.kot_lookup)}
                {canRefreshPrint &&
                  control(
                    "refresh-cw",
                    t("refresh") + " · " + reply.receipt_print?.number,
                    () => void run(() => printReceipt(reply, "refresh")),
                  )}
                {reply.receipt_print?.requestId &&
                  !result &&
                  control(
                    "printer",
                    t("print") + " " + reply.receipt_print.number,
                    () => void run(() => printReceipt(reply, true)),
                    busy || !canApplyChanges,
                  )}
                {i === entries.length - 1 &&
                  reply.conversation_id === conversation &&
                  reply.intent === "price_estimate_help" &&
                  reply.basket_picker && (
                    <SaleChoices
                      key={i}
                      enquiryOnly
                      picker={reply.basket_picker}
                      api={api}
                      currency={currency}
                      palette={p}
                      t={t}
                      disabled={busy || queue.length > 0}
                      choose={(item) => {
                        const picker = reply.basket_picker!;
                        const lines = picker.lines
                          .map((text, index) =>
                            index === picker.line
                              ? picker.quantity + " x @item:" + item.id
                              : text,
                          )
                          .join("\n");
                        // Stock checks use one unit internally to resolve the SKU.
                        // That quantity was never requested by the operator.
                        const label =
                          picker.enquiry === "stock"
                            ? [picker.actionLabel, item.name]
                                .filter(Boolean)
                                .join(" · ")
                            : picker.quantity + " × " + item.name;
                        submitQuestion(label, false, {
                          label,
                          check: { enquiry: picker.enquiry, lines },
                        });
                      }}
                    />
                  )}
                {i === entries.length - 1 &&
                  reply.conversation_id === conversation &&
                  reply.scope?.branch_id === branchId &&
                  reply.intent === "item_availability" &&
                  reply.replacements && (
                    <View testID="assist-replacements" style={{ gap: 8 }}>
                      {replacementPlan(reply.replacements)}
                      {reply.replacements.options.map((option, index) => {
                        const details = reply.presentations?.[1]?.rows[index];
                        const terms =
                          details?.length === 4 &&
                          details[0] === option.from &&
                          details[1] === option.to
                            ? t("inventoryOnHand") +
                              " " +
                              details[2] +
                              " · " +
                              reply.presentations![1]!.columns[3] +
                              " " +
                              details[3]
                            : "";
                        const label =
                          option.from + " → " + option.qty + " × " + option.to;
                        const disabled = busy || queue.length > 0;
                        return (
                          <Pressable
                            key={index}
                            accessibilityRole="button"
                            accessibilityLabel={[
                              t("availabilityStock"),
                              label,
                              terms,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                            testID={"assist-replace-" + index}
                            disabled={disabled}
                            onPress={() => {
                              const lines = reply
                                .replacements!.basket.map(
                                  (row) =>
                                    row.qty +
                                    " x @item:" +
                                    (row.id === option.original
                                      ? option.id
                                      : row.id),
                                )
                                .join("\n");
                              submitQuestion(label, false, {
                                label,
                                check: { enquiry: "availability", lines },
                              });
                            }}
                            style={({ pressed }) => ({
                              ...row,
                              gap: 10,
                              padding: 12,
                              minHeight: 48,
                              borderWidth: 1,
                              borderColor: p.line,
                              borderRadius: 12,
                              backgroundColor: p.soft,
                              opacity: disabled || pressed ? 0.55 : 1,
                            })}
                          >
                            <Feather name="repeat" size={18} color={p.accent} />
                            <View style={{ flex: 1, gap: 4 }}>
                              <Text style={{ color: p.muted }}>
                                {option.from} →
                              </Text>
                              <Text style={{ color: p.ink, fontWeight: "700" }}>
                                {option.qty} × {option.to}
                              </Text>
                              {!!terms && (
                                <Text style={{ color: p.muted }}>{terms}</Text>
                              )}
                            </View>
                            <Feather name="search" size={18} color={p.accent} />
                          </Pressable>
                        );
                      })}
                    </View>
                  )}
                {entries[i]?.basket &&
                  i === entries.length - 1 &&
                  canApplyChanges &&
                  (() => {
                    const basket = entries[i]!.basket!;
                    const disabled = busy || queue.length > 0;
                    return (
                      <View
                        testID="assist-basket"
                        style={{
                          gap: 12,
                          padding: 14,
                          borderRadius: 14,
                          borderWidth: 1,
                          borderColor: p.line,
                        }}
                      >
                        {receiptItems(basket)}
                        <View
                          style={[
                            row,
                            {
                              justifyContent: "space-between",
                              flexWrap: "wrap",
                            },
                          ]}
                        >
                          <Text style={{ color: p.muted }}>{t("total")}</Text>
                          <Text
                            style={{
                              color: p.ink,
                              fontSize: 18,
                              fontWeight: "700",
                            }}
                          >
                            {basket.currency}{" "}
                            {basket.total.toFixed(basket.currencyDigits)}
                          </Text>
                        </View>
                        <Pressable
                          testID="assist-basket-cash"
                          accessibilityRole="button"
                          disabled={disabled}
                          onPress={() =>
                            submitQuestion(
                              "Sell " +
                                basket
                                  .lines!.map(
                                    (line) => line.qty + " x " + line.item_id,
                                  )
                                  .join("\n") +
                                " for cash",
                              false,
                              { label: t("assistCashReview") },
                            )
                          }
                          style={({ pressed }) => ({
                            ...row,
                            justifyContent: "center",
                            gap: 8,
                            minHeight: 46,
                            borderRadius: 12,
                            backgroundColor: p.accent,
                            opacity: disabled || pressed ? 0.6 : 1,
                          })}
                        >
                          <Feather
                            name="shopping-cart"
                            size={17}
                            color={p.onAccent}
                          />
                          <Text
                            style={{ fontWeight: "700", color: p.onAccent }}
                          >
                            {t("assistCashReview")}
                          </Text>
                        </Pressable>
                      </View>
                    );
                  })()}
                {reply.cart_item_choice &&
                  i === entries.length - 1 &&
                  entries[i]?.suspendedSale &&
                  !result && (
                    <View testID="assist-cart-choice" style={{ gap: 8 }}>
                      {reply.cart_item_choice.adding ? (
                        <SaleChoices
                          currency={currency}
                          api={api}
                          palette={p}
                          t={t}
                          disabled={
                            busy || queue.length > 0 || !canApplyChanges
                          }
                          picker={{ query: "", choices: [], quantity: 1 }}
                          choose={(item) =>
                            submitQuestion(
                              "Add " + item.id + " to this bill",
                              false,
                              {
                                label: t("add") + " · " + item.name,
                                cart: reply.cart_item_choice!.review,
                              },
                            )
                          }
                        />
                      ) : (
                        reply.cart_item_choice.choices.map((item) => {
                          const label = item.qty + " × " + item.name;
                          const disabled =
                            busy || queue.length > 0 || !canApplyChanges;
                          return (
                            <Pressable
                              key={item.id}
                              accessibilityRole="button"
                              accessibilityLabel={label}
                              disabled={disabled}
                              onPress={() =>
                                submitQuestion(
                                  "Remove " + item.id + " from this bill",
                                  false,
                                  {
                                    label: "− " + label,
                                    cart: reply.cart_item_choice!.review,
                                  },
                                )
                              }
                              style={({ pressed }) => ({
                                ...row,
                                gap: 10,
                                borderRadius: 12,
                                minHeight: 46,
                                padding: 12,
                                backgroundColor: p.soft,
                                borderWidth: 1,
                                borderColor: p.line,
                                opacity: pressed || disabled ? 0.55 : 1,
                              })}
                            >
                              <Feather
                                name="minus-circle"
                                size={18}
                                color={p.danger}
                              />
                              <Text
                                style={{
                                  color: p.ink,
                                  flexShrink: 1,
                                  fontWeight: "600",
                                }}
                              >
                                {label}
                              </Text>
                            </Pressable>
                          );
                        })
                      )}
                    </View>
                  )}
                {reply.item_picker && i === entries.length - 1 && !result && (
                  <>
                    <SaleChoices
                      currency={currency}
                      api={api}
                      palette={p}
                      t={t}
                      disabled={busy || queue.length > 0 || !canApplyChanges}
                      picker={reply.item_picker}
                      choose={(item) => {
                        const pick = reply.item_picker!;
                        submitQuestion(saleSelection(pick, item.id), false, {
                          label: pick.quantity + " × " + item.name,
                          cart: pick.cart_review,
                        });
                      }}
                    />
                    <View style={row}>
                      {checkoutControl(
                        entries[i]?.suspendedSale ? "arrow-left" : "x",
                        entries[i]?.suspendedSale
                          ? t("assistResumeSale")
                          : t("cancel"),
                        () => {
                          if (active.current || queue.length) return;
                          const sale = entries[i]?.suspendedSale;
                          setError("");
                          if (sale) resumeSale(i);
                          else if (reply.item_picker?.newDraft)
                            submitQuestion("Cancel bill setup", false, {
                              label: t("cancel"),
                            });
                          else
                            update(i, {
                              reply: { ...reply, item_picker: undefined },
                              result: t("cancel"),
                            });
                        },
                        busy || queue.length > 0,
                      )}
                    </View>
                  </>
                )}
                {!reply.item_picker &&
                  i === entries.length - 1 &&
                  entries[i]?.suspendedSale && (
                    <View
                      style={{
                        ...row,
                        flexWrap: "wrap",
                        gap: 10,
                        alignItems: "stretch",
                      }}
                      testID="assist-resume-sale"
                    >
                      {checkoutControl(
                        "arrow-left",
                        t("assistResumeSale"),
                        () => resumeSale(i),
                        busy || queue.length > 0,
                      )}
                      {checkoutControl(
                        "x",
                        t("assistCancelSale"),
                        () => cancelPaused(t("assistCancelSale")),
                        busy || queue.length > 0 || !canApplyChanges,
                      )}
                    </View>
                  )}
                {reply.cash_review &&
                  !result &&
                  !entries[i]?.staleSale &&
                  cashField(entries[i]!, i)}
                {reply.cash_review && !result && entries[i]?.changedSale && (
                  <Text
                    accessibilityLiveRegion="polite"
                    testID="assist-sale-change"
                    key={entries[i]?.changedSale}
                    onLayout={({ nativeEvent: { layout } }) => {
                      if (
                        i !== entries.length - 1 ||
                        lastSaleChange.current === reply
                      )
                        return;
                      lastSaleChange.current = reply;
                      requestAnimationFrame(() => {
                        if (mounted.current && lastSaleChange.current === reply)
                          revealTurn(
                            (turnOffsets.current[i] ?? 0) + layout.y - 4,
                          );
                      });
                    }}
                    style={{
                      backgroundColor: p.soft,
                      color: p.ink,
                      borderLeftWidth: 3,
                      borderColor: p.accent,
                      padding: 12,
                      lineHeight: 21,
                      fontWeight: "600",
                    }}
                  >
                    {entries[i]?.changedSale}
                  </Text>
                )}
                {reply.review_details &&
                validCataloguePreview(reply) ? null : result ? (
                  entries[i]?.draftCancelled ? (
                    <View
                      style={{
                        ...row,
                        gap: 8,
                        borderWidth: 1,
                        borderColor: p.line,
                        borderRadius: 10,
                        padding: 12,
                        backgroundColor: p.soft,
                      }}
                    >
                      <Feather name="x-circle" color={p.ink} size={18} />
                      <Text
                        accessibilityLiveRegion="polite"
                        style={{
                          color: p.ink,
                          fontWeight: "700",
                          flexShrink: 1,
                        }}
                      >
                        {t("inventorycancelled")}
                      </Text>
                    </View>
                  ) : entries[i]?.settled && reply.receipt_summary ? (
                    <View
                      style={{
                        gap: 10,
                        padding: 16,
                        borderRadius: 14,
                        borderColor: p.line,
                        borderWidth: 1,
                        backgroundColor: p.paper,
                      }}
                    >
                      <View style={[row, { gap: 8 }]}>
                        <Feather
                          name="check-circle"
                          size={20}
                          color={p.accent}
                        />
                        <Text
                          style={{
                            fontWeight: "700",
                            color: p.ink,
                            fontSize: 17,
                          }}
                        >
                          {t("receipt")}
                        </Text>
                      </View>
                      {receiptItems(reply.receipt_summary)}
                      <Text
                        style={{
                          fontSize: 19,
                          fontWeight: "700",
                          color: p.ink,
                        }}
                      >
                        {t("total")} · {reply.receipt_summary.currency}{" "}
                        {reply.receipt_summary.total.toFixed(
                          reply.receipt_summary.currencyDigits,
                        )}
                      </Text>
                      <Text
                        selectable
                        style={{
                          color: p.ink,
                          lineHeight: 24,
                          borderTopWidth: 1,
                          borderColor: p.line,
                          paddingTop: 10,
                        }}
                      >
                        {result}
                      </Text>
                    </View>
                  ) : (
                    <Text selectable style={{ color: p.accent }}>
                      {result}
                    </Text>
                  )
                ) : reply.proposal ? (
                  catalogDecision(i, entries[i]!)
                ) : (
                  !entries[i]?.splitFields &&
                  !reply.receipt_summary?.split_draft &&
                  (reply.kitchen_review ||
                    reply.cash_review ||
                    reply.sale_review ||
                    reply.purchase_return_token ||
                    (reply.purchase_review &&
                      reply.purchase_groups &&
                      reply.purchase_order_count ===
                        reply.purchase_groups.length) ||
                    reply.setting_review) && (
                    <>
                      {progressPanel(reply)}
                      {!cancellationPending(reply) && (
                        <Pressable
                          testID={
                            reply.purchase_return_token
                              ? "assist-return-confirm"
                              : reply.purchase_review
                                ? "assist-purchase-save"
                                : reply.cash_review
                                  ? "assist-checkout-confirm"
                                  : undefined
                          }
                          accessibilityRole="button"
                          disabled={
                            busy ||
                            !canApplyChanges ||
                            (!!reply.cash_review &&
                              (queue.length > 0 ||
                                !!entries[i]?.tenderError ||
                                !!tenderPreview(
                                  reply.receipt_summary,
                                  entries[i]?.tender,
                                )?.problem))
                          }
                          style={({ pressed }) => ({
                            minHeight: 46,
                            alignItems: "center",
                            justifyContent: "center",
                            borderRadius: 10,
                            backgroundColor:
                              canApplyChanges &&
                              !entries[i]?.tenderError &&
                              !(
                                reply.cash_review &&
                                tenderPreview(
                                  reply.receipt_summary,
                                  entries[i]?.tender,
                                )?.problem
                              )
                                ? p.accent
                                : p.muted,
                            opacity: busy || pressed ? 0.65 : 1,
                          })}
                          onPress={() =>
                            void run(async () => {
                              if (reply.kitchen_review) {
                                const ticket = await api.sendKitchenTicket(
                                  reply.kitchen_review,
                                );
                                update(i, {
                                  result: "KOT · " + ticket.sales_id,
                                });
                                return;
                              }
                              if (entries[i]?.staleSale)
                                return refreshSale(reply, i);
                              const saved = await confirmReview(
                                reply,
                                entries[i]?.tender,
                                i,
                              );
                              if (!saved) return;
                              if (saved.sales_id)
                                receiptContext.current = saved.sales_id;
                              update(i, {
                                settled: !!saved.sales_id,
                                savedItemId: saved.itemId ?? undefined,
                                savedTaxId: saved.taxId ?? undefined,
                                result: reply.purchase_return_token
                                  ? t("done") +
                                    " · " +
                                    reply.presentation!.title
                                  : reply.sale_review
                                    ? t("done") +
                                      " · " +
                                      saved.output!.quotation!.quote_id
                                    : (reply.purchase_review
                                        ? [
                                            t("assistPurchaseSaved"),
                                            ...saved.output!.purchase_orders!.map(
                                              (o) => o.po_id,
                                            ),
                                          ].join(" · ")
                                        : undefined) ||
                                      saved.answer ||
                                      (reply.cash_review
                                        ? checkoutResult(saved, reply)
                                        : t("done")),
                              });
                            })
                          }
                        >
                          {reply.cash_review &&
                            !entries[i]?.staleSale &&
                            reply.receipt_summary?.customer &&
                            reply.receipt_summary.lines?.some(
                              (line) => line.customer_price,
                            ) && (
                              <Text
                                testID="assist-priced-customer"
                                style={{
                                  color: p.onAccent,
                                  paddingHorizontal: 12,
                                  textAlign: "center",
                                }}
                              >
                                {reply.receipt_summary.customer} ·{" "}
                                {reply.receipt_summary.currency}{" "}
                                {reply.receipt_summary.total.toFixed(
                                  reply.receipt_summary.currencyDigits,
                                )}
                              </Text>
                            )}
                          <Text
                            style={{
                              color: p.onAccent,
                              paddingHorizontal: 12,
                              textAlign: "center",
                              paddingVertical: 10,
                              fontWeight: "700",
                            }}
                          >
                            {entries[i]?.staleSale
                              ? t("assistRefreshSale")
                              : reply.receipt_summary?.allocation
                                ? t("assistConfirmPayments") +
                                  " · " +
                                  reply.receipt_summary.currency +
                                  " " +
                                  reply.receipt_summary.total.toFixed(
                                    reply.receipt_summary.currencyDigits,
                                  )
                                : reply.receipt_summary?.credit
                                  ? t("assistCreditSave")
                                  : reply.purchase_return_token
                                    ? checkingDraft(reply)
                                      ? t("refresh")
                                      : t("inventoryApprove") +
                                        " · " +
                                        reply.presentation!.title.replace(
                                          /^Return purchase /,
                                          "",
                                        )
                                    : reply.sale_review
                                      ? t(
                                          checkingDraft(reply)
                                            ? "refresh"
                                            : "save",
                                        )
                                      : reply.purchase_review
                                        ? purchaseLabel(reply)
                                        : reply.kitchen_review
                                          ? t("assistSend") + " KOT"
                                          : reply.receipt_summary
                                                ?.payment_method
                                            ? t("save") +
                                              " · " +
                                              paymentLabel(
                                                reply.receipt_summary
                                                  .payment_method,
                                              ) +
                                              " · " +
                                              reply.receipt_summary.currency +
                                              " " +
                                              reply.receipt_summary.total.toFixed(
                                                reply.receipt_summary
                                                  .currencyDigits,
                                              )
                                            : (cashCopy(reply)?.yes ??
                                              t(
                                                reply.cash_review &&
                                                  !reply.receipt_summary
                                                    ?.credit &&
                                                  !reply.receipt_summary
                                                    ?.allocation
                                                  ? "cashReceived"
                                                  : "save",
                                              ))}
                          </Text>
                        </Pressable>
                      )}
                      {cancelDraftControl(reply, i)}
                    </>
                  )
                )}
                {reply.cash_review && !result && (
                  <>
                    {entries[i]?.waitingForCash && (
                      <Text style={{ color: p.ink }}>
                        {reply.receipt_summary?.allocation
                          ? t("assistNotYet") + " · " + t("assistSplit")
                          : reply.receipt_summary?.credit
                            ? t("assistCreditNotice")
                            : reply.receipt_summary?.payment_method
                              ? t("assistNotYet") +
                                " · " +
                                paymentLabel(
                                  reply.receipt_summary.payment_method,
                                )
                              : checkoutMessage(reply, "assistWaitingCash")}
                      </Text>
                    )}
                    <View style={{ ...row, gap: 10, flexWrap: "wrap" }}>
                      {checkoutControl(
                        "clock",
                        cashCopy(reply)?.no ?? t("assistNotYet"),
                        () => update(i, { waitingForCash: true }),
                        busy,
                      )}
                      {checkoutControl(
                        "x",
                        cashCopy(reply)?.cancel ?? t("cancel"),
                        () =>
                          void run(async () => {
                            await api.cancelCheckout(reply);
                            update(i, {
                              result: checkoutMessage(
                                reply,
                                "assistCheckoutCancelled",
                              ),
                            });
                          }),
                        busy || !canApplyChanges,
                      )}
                    </View>
                  </>
                )}
                {(savedItemId || reply.itemId) &&
                  itemControl(
                    (savedItemId || reply.itemId)!,
                    item,
                    (value) => update(i, { item: value }),
                    i,
                  )}
                {taxControl(savedTaxId || reply.taxId)}
                {cloudOffer(reply.cloud_offer)}
                {reply.exchange_id &&
                  ratingControls(reply.exchange_id, entries[i]?.savedFeedback)}
              </View>
            ),
          )}
        {!!error && !(history && (historyError || failedChat)) && (
          <Text
            accessibilityRole="alert"
            selectable
            style={{
              color: error === t("assistResumePayment") ? p.ink : p.danger,
            }}
          >
            {error}
          </Text>
        )}
        {!access && !busy && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("retry")}
            onPress={() => void openSession()}
            style={({ pressed }) => ({
              alignSelf: "flex-start",
              flexDirection: "row",
              alignItems: "center",
              minHeight: 44,
              gap: 8,
              paddingHorizontal: 18,
              borderRadius: 12,
              backgroundColor: p.accent,
              opacity: pressed ? 0.8 : 1,
            })}
          >
            <Feather name="refresh-cw" color={p.onAccent} size={18} />
            <Text style={{ fontWeight: "700", color: p.onAccent }}>
              {t("retry")}
            </Text>
          </Pressable>
        )}
        {busy && <ActivityIndicator color={p.accent} />}
      </ScrollView>
      {access && !history && (
        <ScrollView
          ref={composerScroll}
          testID="assist-composer"
          onContentSizeChange={() => {
            if (attachments || choosing)
              composerScroll.current?.scrollToEnd({ animated: false });
          }}
          keyboardShouldPersistTaps="handled"
          scrollsToTop={false}
          contentContainerStyle={{
            paddingHorizontal: 10,
            paddingVertical: shortScreen ? 3 : 7,
          }}
          style={{
            flexGrow: 0,
            maxHeight: shortScreen ? "55%" : "50%",
            marginHorizontal: 12,
            marginVertical: shortScreen ? 3 : 8,
            borderColor: p.line,
            borderWidth: 1,
            borderRadius: 16,
            backgroundColor: p.paper,
          }}
        >
          {access.cloud &&
            access.mode !== "read" &&
            !file &&
            !recovery &&
            access.recoverableImports?.map((entry) => (
              <View
                key={entry.review}
                style={{
                  gap: 8,
                  padding: 12,
                  marginBottom: 8,
                  backgroundColor: p.soft,
                  borderRadius: 12,
                }}
              >
                <Text style={{ color: p.ink, fontWeight: "700" }}>
                  {entry.name} · {t("items")} ({entry.count})
                </Text>
                <Text style={{ color: p.muted }}>
                  {entry.audit ? t("synced") : t("productSavePending")}
                </Text>
                <Text style={{ color: p.ink }}>
                  <Feather name="clock" color={p.muted} size={14} />{" "}
                  {new Date(entry.expires).toLocaleTimeString(locale)}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  style={{
                    minHeight: 44,
                    justifyContent: "center",
                    alignItems: "center",
                    borderWidth: 1,
                    borderColor: p.accent,
                    borderRadius: 10,
                    backgroundColor: p.paper,
                  }}
                  onPress={() =>
                    void run(async () => {
                      const result = await api.recoverImport(entry.review);
                      if (!mounted.current) return;
                      if (
                        result.invoice !== entry.invoice ||
                        result.changes.length !== entry.count ||
                        new Set(result.changes.map((r) => r.row)).size !==
                          entry.count
                      ) {
                        setError(t("assistIncompleteReview"));
                        return;
                      }
                      setFile({
                        name: entry.name,
                        answer: result.answer,
                        review: result.review,
                        recovery: result.recovery,
                        spreadsheetRows: result.changes.map((r) => ({
                          ...r,
                          before: r.priceBefore,
                          after: r.priceAfter,
                        })),
                      });
                    })
                  }
                >
                  <Text style={{ color: p.accent, fontWeight: "700" }}>
                    {t("assistCsvItems")}
                  </Text>
                </Pressable>
              </View>
            ))}
          {access.cloud && file && (
            <View style={{ gap: 6, padding: 8 }}>
              <View style={row}>
                <Text style={{ color: p.ink, flex: 1 }}>{file.name}</Text>
                {control(
                  "x",
                  t("cancel"),
                  () => setFile(null),
                  busy && !asking,
                )}
              </View>
              {file.document && (
                <>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() =>
                      submitQuestion(documentReadingPrompt(locale), false)
                    }
                    style={{ alignSelf: "flex-start", paddingVertical: 6 }}
                  >
                    <Text style={{ color: p.accent }}>
                      {documentReadingPrompt(locale)}
                    </Text>
                  </Pressable>
                  <TextInput
                    multiline
                    editable={false}
                    accessibilityLabel={file.name}
                    value={file.document.text}
                    style={{
                      height: 96,
                      color: p.ink,
                      backgroundColor: p.soft,
                      padding: 8,
                    }}
                  />
                  <TextInput
                    multiline
                    editable={
                      !busy && (access.mode !== "read" || !!access.restaurant)
                    }
                    accessibilityLabel={t("items")}
                    placeholder="2 × SKU / 2 × SKU @ 45"
                    value={file.document.lines}
                    style={{
                      minHeight: 48,
                      maxHeight: 128,
                      color: p.ink,
                      padding: 8,
                      borderColor: p.line,
                      borderWidth: 1,
                    }}
                    onChangeText={(lines) =>
                      setFile({
                        name: file.name,
                        document: { ...file.document!, lines },
                      })
                    }
                  />
                  {(["cash", "sale_draft", "kot", "purchase_order"] as const)
                    .filter(
                      (type) =>
                        type === "purchase_order" ||
                        (type === "kot"
                          ? access.restaurant
                          : !access.restaurant),
                    )
                    .map((type) => {
                      const label =
                        type === "kot"
                          ? "KOT · " + t("items")
                          : t(
                              type === "cash"
                                ? "assistCashReview"
                                : type === "sale_draft"
                                  ? "assistQuoteReview"
                                  : "assistPurchaseReview",
                            );
                      return (
                        <Pressable
                          key={type}
                          accessibilityRole="button"
                          disabled={
                            busy ||
                            (access.mode === "read" && type !== "kot") ||
                            !canReviewLines(file.document!.lines)
                          }
                          onPress={() =>
                            void run(async () => {
                              const base = {
                                name: file.name,
                                document: file.document,
                              };
                              setFile(base);
                              const lines = file.document!.lines.trim();
                              if (type === "kot") {
                                const rows =
                                  await api.reviewKitchenLines(lines);
                                const tables =
                                  access.mode === "read"
                                    ? undefined
                                    : await api.kitchenTables();
                                const answer = [
                                  label,
                                  ...rows.map(
                                    (row) => row.qty + " × " + row.item_name,
                                  ),
                                ].join("\n");
                                if (mounted.current)
                                  setFile((current) =>
                                    current === base
                                      ? { ...base, answer, tables }
                                      : current,
                                  );
                              } else if (type === "cash") {
                                const review =
                                  await api.previewCashLines(lines);
                                if (mounted.current)
                                  setFile({
                                    ...base,
                                    documentReview: review,
                                    answer: review.answer,
                                  });
                              } else {
                                const draft = await api.previewDocumentDraft(
                                  type,
                                  lines,
                                );
                                const amount = new Intl.NumberFormat(locale, {
                                  style: "currency",
                                  currency,
                                });
                                const answer = [
                                  label,
                                  ...draft.groups.flatMap((group) =>
                                    [
                                      group.name,
                                      ...group.lines,
                                      draft.quotation &&
                                        t("tax") +
                                          " · " +
                                          amount.format(
                                            draft.quotation.quotation_review
                                              .payload.tax_total,
                                          ),
                                      t("total") +
                                        " · " +
                                        amount.format(group.total),
                                    ].filter(Boolean),
                                  ),
                                ].join("\n");
                                if (mounted.current)
                                  setFile({
                                    ...base,
                                    documentReview: {
                                      ...(draft.purchaseGroups
                                        ? {
                                            purchase_review: draft.token,
                                            purchase_action_id:
                                              draft.purchaseActionId,
                                            purchase_groups:
                                              draft.purchaseGroups,
                                            purchase_order_count:
                                              draft.purchaseGroups.length,
                                          }
                                        : draft.quotation),
                                      answer,
                                    },
                                    answer,
                                  });
                              }
                            })
                          }
                        >
                          <Text style={{ color: p.accent, padding: 8 }}>
                            {label}
                          </Text>
                        </Pressable>
                      );
                    })}
                </>
              )}
              {file.photo && (
                <View style={{ gap: 8 }}>
                  <Image
                    source={{ uri: "data:image/png;base64," + file.photo.data }}
                    style={{ width: 72, height: 72 }}
                    resizeMode="contain"
                  />
                  <TextInput
                    accessibilityLabel={t("assistPhotoTarget")}
                    placeholder={t("assistPhotoTarget")}
                    value={file.photo.target}
                    editable={!busy}
                    maxLength={200}
                    style={{
                      color: p.ink,
                      padding: 10,
                      backgroundColor: p.soft,
                    }}
                    onChangeText={(target) =>
                      setFile({ ...file, photo: { ...file.photo!, target } })
                    }
                  />
                  <Pressable
                    accessibilityRole="button"
                    disabled={
                      busy ||
                      !file.photo.target.trim() ||
                      access.mode === "read"
                    }
                    onPress={() =>
                      void run(async () => {
                        const result = await api.previewItemPhoto(
                          file.photo!.target.trim(),
                          file.photo!.data,
                        );
                        if (mounted.current)
                          setFile({
                            name: file.name,
                            answer: result.answer,
                            review: result.review,
                          });
                      })
                    }
                  >
                    <Text style={{ color: p.accent, padding: 8 }}>
                      {t("assistPhotoReview")}
                    </Text>
                  </Pressable>
                </View>
              )}
              {file.answer && !file.ticket && (
                <Text selectable style={{ color: p.ink }}>
                  {file.answer}
                </Text>
              )}
              {file.spreadsheetRows && (
                <SpreadsheetReview
                  key={file.review}
                  saved={file.recovery === "audit"}
                  rows={file.spreadsheetRows}
                  p={p}
                  t={t}
                />
              )}
              {file.tables && access.mode !== "read" && (
                <View>
                  <Text style={{ color: p.ink }}>
                    {t("assistKitchenDestination")}
                  </Text>
                  <TextInput
                    accessibilityLabel={t("search")}
                    placeholder={t("search")}
                    value={file.tableSearch || ""}
                    editable={!busy}
                    style={{ color: p.ink, padding: 8 }}
                    onChangeText={(tableSearch) =>
                      setFile({ ...file, tableSearch, ticket: undefined })
                    }
                  />
                  {[
                    { id: "takeaway", name: t("assistTakeaway") },
                    ...file.tables,
                  ]
                    .filter((table) =>
                      table.name
                        .toLowerCase()
                        .includes((file.tableSearch || "").toLowerCase()),
                    )
                    .slice(0, 12)
                    .map((table) => (
                      <Pressable
                        key={table.id}
                        accessibilityRole="button"
                        disabled={busy}
                        onPress={() =>
                          void run(async () => {
                            const pending = { ...file, ticket: undefined };
                            setFile(pending);
                            const ticket = await api.prepareKitchenTicket(
                              table.id,
                              file.document!.lines,
                            );
                            if (mounted.current)
                              setFile((current) =>
                                current === pending
                                  ? { ...pending, ticket }
                                  : current,
                              );
                          })
                        }
                      >
                        <Text style={{ color: p.accent, padding: 8 }}>
                          {table.name}
                        </Text>
                      </Pressable>
                    ))}
                  {file.ticket && (
                    <>
                      <Text style={{ color: p.ink }}>
                        {[
                          file.ticket.destination === "takeaway"
                            ? t("assistTakeaway")
                            : file.ticket.table,
                          ...file.ticket.lines.map(
                            (line) => line.qty + " × " + line.item_name,
                          ),
                        ].join("\n")}
                      </Text>
                      <Pressable
                        accessibilityRole="button"
                        disabled={busy}
                        onPress={() =>
                          void run(async () => {
                            const sent = await api.sendKitchenTicket(
                              file.ticket!.review,
                            );
                            if (mounted.current)
                              setFile((current) =>
                                current === file
                                  ? {
                                      name: file.name,
                                      answer: "KOT · " + sent.sales_id,
                                    }
                                  : current,
                              );
                          })
                        }
                      >
                        <Text style={{ color: p.accent, padding: 8 }}>
                          {t("assistSend")} KOT
                        </Text>
                      </Pressable>
                    </>
                  )}
                </View>
              )}
              {!file.review &&
                file.selection?.kinds.map((kind) => (
                  <Pressable
                    key={kind}
                    accessibilityRole="button"
                    disabled={busy}
                    style={({ pressed }) => ({
                      minHeight: 44,
                      justifyContent: "center",
                      borderRadius: 10,
                      borderWidth: 1,
                      borderColor: p.accent,
                      backgroundColor: pressed ? p.soft : p.paper,
                      paddingHorizontal: 6,
                    })}
                    onPress={() =>
                      void run(async () => {
                        const review = await api.previewCsv(
                          kind,
                          file.selection!.encode(kind),
                          file.selection!.rowNumbers,
                        );
                        const spreadsheetRows =
                          kind === "prices"
                            ? review.priceRows
                            : review.changes?.map((r) => ({
                                ...r,
                                before: r.priceBefore,
                                after: r.priceAfter,
                              }));
                        if (
                          !spreadsheetRows ||
                          !file.selection!.matchesReview(
                            spreadsheetRows,
                            file.selection!.rowNumbers,
                          )
                        ) {
                          if (mounted.current)
                            setError(t("assistIncompleteReview"));
                          return;
                        }
                        if (mounted.current)
                          setFile((current) =>
                            current === file
                              ? {
                                  name: file.name,
                                  answer: review.answer.split("\n")[0],
                                  review: review.review,
                                  spreadsheetRows,
                                  selection: file.selection,
                                }
                              : current,
                          );
                      })
                    }
                  >
                    <Text style={{ color: p.accent, padding: 8 }}>
                      {t(
                        kind === "prices"
                          ? "assistCsvReview"
                          : "assistCsvItems",
                      )}{" "}
                      · {file.selection!.count}
                    </Text>
                  </Pressable>
                ))}
              {file.review && (
                <Pressable
                  accessibilityRole="button"
                  style={({ pressed }) => ({
                    minHeight: 46,
                    alignItems: "center",
                    justifyContent: "center",
                    borderRadius: 10,
                    backgroundColor:
                      busy || !access.cloud || access.mode === "read"
                        ? p.soft
                        : p.accent,
                    opacity: pressed ? 0.8 : 1,
                  })}
                  disabled={busy || !access.cloud || access.mode === "read"}
                  onPress={() =>
                    void run(async () => {
                      try {
                        const answer = await api.applyFile(file.review!);
                        if (mounted.current) {
                          setFile({ name: file.name, answer });
                          setAccess(
                            (current) =>
                              current && {
                                ...current,
                                recoverableImports:
                                  current.recoverableImports?.filter(
                                    (r) => r.review !== file.review,
                                  ),
                              },
                          );
                        }
                      } catch (error) {
                        if (mounted.current && error instanceof ApiError) {
                          if (
                            error.code === "import_interrupted" ||
                            error.code === "import_audit_pending"
                          ) {
                            setFile({
                              ...file,
                              selection: undefined,
                              answer: error.detail || t("assistDecisionRetry"),
                              recovery:
                                error.code === "import_audit_pending"
                                  ? "audit"
                                  : "rows",
                            });
                            setAccess(await api.access());
                            return;
                          }
                          if (
                            error.code === "stale_price_review" ||
                            error.code === "stale_catalog_review" ||
                            (file.recovery && error.status === 400)
                          ) {
                            setFile({
                              name: file.name,
                              selection: file.selection,
                            });
                            setAccess(
                              (current) =>
                                current && {
                                  ...current,
                                  recoverableImports:
                                    current.recoverableImports?.filter(
                                      (r) => r.review !== file.review,
                                    ),
                                },
                            );
                          }
                        }
                        throw error;
                      }
                    })
                  }
                >
                  <Text
                    style={{
                      color:
                        busy || !access.cloud || access.mode === "read"
                          ? p.muted
                          : p.onAccent,
                      fontWeight: "700",
                      padding: 8,
                    }}
                  >
                    {file.recovery
                      ? t(
                          file.recovery === "audit"
                            ? "retry"
                            : "scheduleResume",
                        )
                      : t("save")}
                  </Text>
                </Pressable>
              )}
              {file.documentReview && (
                <>
                  {progressPanel(file.documentReview)}
                  {!cancellationPending(file.documentReview) && (
                    <Pressable
                      accessibilityRole="button"
                      disabled={busy || access.mode === "read" || !access.cloud}
                      onPress={() =>
                        void run(async () => {
                          if (file.staleSale)
                            return refreshSale(file.documentReview!);
                          const result = await confirmReview(
                            file.documentReview!,
                          );
                          if (!result) return;
                          if (result.sales_id)
                            receiptContext.current = result.sales_id;
                          if (mounted.current)
                            setFile({
                              name: file.name,
                              answer: [
                                file.documentReview!.purchase_review
                                  ? t("assistPurchaseSaved")
                                  : file.documentReview!.cash_review
                                    ? t("saved")
                                    : t("done"),
                                result.sale_number,
                                result.output?.quotation?.quote_id,
                                ...(result.output?.purchase_orders?.map(
                                  (order) => order.po_id,
                                ) ?? []),
                              ]
                                .filter(Boolean)
                                .join(" · "),
                            });
                        })
                      }
                    >
                      <Text
                        style={{
                          color: p.onAccent,
                          backgroundColor: p.accent,
                          textAlign: "center",
                          fontWeight: "700",
                          padding: 14,
                          borderRadius: 10,
                          opacity:
                            busy || access.mode === "read" || !access.cloud
                              ? 0.55
                              : 1,
                        }}
                      >
                        {file.documentReview.purchase_review
                          ? purchaseLabel(file.documentReview)
                          : t(
                              file.staleSale
                                ? "assistRefreshSale"
                                : checkingDraft(file.documentReview)
                                  ? "refresh"
                                  : file.documentReview.cash_review &&
                                      !file.documentReview.receipt_summary
                                        ?.payment_method
                                    ? "cashReceived"
                                    : "save",
                            )}
                      </Text>
                    </Pressable>
                  )}
                  {cancelDraftControl(file.documentReview)}
                </>
              )}
            </View>
          )}
          {!!asking && (
            <View style={row}>
              <ActivityIndicator size="small" color={p.accent} />
              <Text numberOfLines={2} style={{ flex: 1, color: p.ink }}>
                {asking}
              </Text>
            </View>
          )}
          {queue.map((entry) => (
            <View key={entry.id} style={row}>
              {editing?.id === entry.id ? (
                <>
                  <TextInput
                    accessibilityLabel={t("change")}
                    value={editing.text}
                    maxLength={1000}
                    style={{ flex: 1, color: p.ink }}
                    onChangeText={(text) => setEditing({ id: entry.id, text })}
                  />
                  {control(
                    "check",
                    t("save"),
                    () => {
                      const text = editing.text.trim();
                      setQueue((current) =>
                        current.map((item) =>
                          item.id === entry.id ? { ...item, text } : item,
                        ),
                      );
                      setEditing(undefined);
                    },
                    !editing.text.trim(),
                  )}
                  {control(
                    "x",
                    t("cancel"),
                    () => setEditing(undefined),
                    false,
                  )}
                </>
              ) : (
                <>
                  <Text numberOfLines={2} style={{ flex: 1, color: p.muted }}>
                    {entry.text}
                  </Text>
                  {control(
                    "corner-up-left",
                    t("next") + " · " + entry.text,
                    () => {
                      setQueue((current) => {
                        const index = current.findIndex(
                          (item) => item.id === entry.id,
                        );
                        if (index <= 0) return current;
                        return [
                          current[index]!,
                          ...current.slice(0, index),
                          ...current.slice(index + 1),
                        ];
                      });
                    },
                    queue[0]?.id === entry.id,
                  )}
                  {control(
                    "edit-2",
                    t("change") + " · " + entry.text,
                    () => setEditing({ id: entry.id, text: entry.text }),
                    false,
                  )}
                  {control(
                    "trash-2",
                    t("clear") + " · " + entry.text,
                    () =>
                      setQueue((current) =>
                        current.filter((item) => item.id !== entry.id),
                      ),
                    false,
                  )}
                </>
              )}
            </View>
          ))}
          {paused &&
            queue.length > 0 &&
            control(
              "play",
              t("retry"),
              () => setPaused(false),
              busy || !!editing,
            )}
          <TextInput
            ref={composerRef}
            onFocus={revealInput}
            onLayout={(e) => {
              inputY.current = e.nativeEvent.layout.y;
            }}
            testID="assist-question"
            multiline
            maxLength={Math.max(1000, input.length)}
            editable={!busy || !!asking}
            value={input}
            onChangeText={setInput}
            placeholder={t("assistMessage")}
            accessibilityLabel={t("assistMessage")}
            placeholderTextColor={p.muted}
            style={{
              color: p.ink,
              minHeight: 44,
              maxHeight: shortScreen ? 48 : 112,
              fontSize: 16,
            }}
          />
          {input.length > 1000 && (
            <Text accessibilityLiveRegion="polite" style={{ color: p.danger }}>
              {input.length} / 1000
            </Text>
          )}
          {choice && (models.length > 1 || !!models[0]?.efforts.length) && (
            <ModelPicker
              rows={models}
              choice={choice}
              save={setModel}
              p={p}
              t={t}
              disabled={busy && !asking}
            />
          )}
          <View style={[row, { justifyContent: "space-between" }]}>
            {control(
              "plus",
              t("assistFile") +
                " / " +
                t("photoGallery") +
                (access.cloud ? "" : " · Cloud"),
              () => {
                setChoosing(false);
                setAttachments(!attachments);
              },
              busy || !access.cloud,
            )}
            <Pressable
              disabled={!access.cloud || busy}
              accessibilityRole="button"
              style={{
                flexShrink: 1,
                minHeight: 44,
                justifyContent: "center",
                paddingHorizontal: 2,
              }}
              onPress={() => {
                setAttachments(false);
                setChoosing(!choosing);
              }}
            >
              <Text style={{ color: p.muted, padding: 4 }}>
                {t(modes[access.mode])}
              </Text>
            </Pressable>
            {control(
              recording ? "square" : "mic",
              recording
                ? t("done")
                : t("assistDictate") +
                    (!access.cloud
                      ? " · Cloud"
                      : !access.voice || !canDictate()
                        ? " · " + t("unavailable")
                        : ""),
              dictate,
              !recording &&
                (busy ||
                  input.length > 1000 ||
                  !access.cloud ||
                  !access.voice ||
                  !canDictate()),
            )}
            {control(
              "arrow-up",
              t("assistSend"),
              send,
              (busy && !asking) || !input.trim() || input.length > 1000,
            )}
          </View>
          {attachments && access.cloud && (
            <View style={{ gap: 4 }}>
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={attachFile}
              >
                <Text style={{ padding: 10, color: p.ink }}>
                  {t("assistFile")}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={busy || access.mode === "read"}
                onPress={attachPhoto}
              >
                <Text
                  style={{
                    padding: 10,
                    color: access.mode === "read" ? p.muted : p.ink,
                  }}
                >
                  {t("photoGallery")}
                </Text>
              </Pressable>
            </View>
          )}
          {choosing &&
            access.cloud &&
            Object.entries(modes).map(([key, label]) => (
              <Pressable
                key={key}
                disabled={busy}
                accessibilityRole="button"
                onPress={() =>
                  void run(async () => {
                    const value = await api.setMode(
                      key as AssistAccess["mode"],
                    );
                    setAccess({ ...access, mode: value });
                    if (value === "read" && file?.recovery) setFile(null);
                    if (value !== "read" && access.mode === "read")
                      setAccess(await api.access());
                    setChoosing(false);
                  })
                }
              >
                <Text style={{ padding: 10, color: p.ink }}>{t(label)}</Text>
              </Pressable>
            ))}
        </ScrollView>
      )}
    </View>
  );
}
