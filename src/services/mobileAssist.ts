import {
  citations,
  citationPath,
  readCitation,
  type DocumentCitation,
} from "./assistCitation";
import {
  transferId,
  transferSnapshot,
  stockReview,
  stockSnapshot,
  stockResult,
  stockId,
  transferReview,
  transferResult,
} from "./assistTransfer";
import { catalogCsv } from "./assistCatalogCsv";
import { reportChoices } from "./assistReportChoices";
import {
  purchasePage,
  readProgress,
  readReview,
  recheckReview,
  type SavedProgress,
  type FreshReview,
} from "./purchaseHistory";
import {
  budgetRequest,
  matchDraft,
  purchasePlan,
  type Plan,
} from "./assistBudget";
import { draftEnvelope as budgetEnvelope } from "./assistDraft";
import {
  verifySupplierReturn,
  savedSupplierReturn,
} from "./assistPurchaseReturn";
import {
  quotationReview,
  quotationLines,
  verifyQuotation,
  savedQuotation,
} from "./assistQuotation";
import {
  deliveryChoices,
  pendingDelivery,
  reviewedDelivery,
  deliveryResult,
  type DeliveryLine,
  type DeliveryChoice,
  type DeliveryPreview,
} from "./assistDelivery";
import {
  paymentInput,
  supplierPreview,
  verifiedSupplierPayment,
  type SupplierInvoice,
  type SupplierReview,
} from "./assistSupplierPayment";
import { checkoutMarker, type CheckoutMarker } from "./assistCheckoutMarker";
export type { CheckoutMarker } from "./assistCheckoutMarker";
import { balancedAllocation, type Parts } from "./assistSplit";
import { tenderPreview } from "./assistTender";
import type { CsvKind } from "./assistCsv";
import { z } from "zod";
import {
  scheduleDraft,
  schedulePreview,
  scheduleRecord,
  ownerScope,
  matchesOwner,
  verifySaved,
  validRecipient,
  recipientFor,
  allowedScheduleActions,
  type ScheduleDraft,
  type OwnerScope,
  type ScheduleRecord,
  type ScheduleAction,
} from "./assistSchedule";
import { bundleApproval, verifiedBundle } from "./assistBundle";
import { mergeApproval, mergeChoices, verifiedMerge } from "./assistMerge";
import { healthTicket, verifiedHealthCsv } from "./assistHealthCsv";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { reportCsv, reportFields, checkReportReply } from "./assistReport";
import {
  documentOrders,
  purchaseGroups,
  savedPurchase,
  partialPurchase,
  checkRemaining,
  type PurchaseProgress,
  verifyPurchase,
} from "./assistPurchase";
import { Platform } from "react-native";
import { ApiError, PosnicApi } from "./api";
import { vault } from "../platform/vault";

const id = z.string().regex(/^[a-f\d]{24}$/i);
const printState = z.enum([
  "queued",
  "printing",
  "done",
  "failed",
  "needs_attention",
]);
const kotLookup = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("floor") }),
  z.object({ kind: z.literal("oldest") }),
  z.object({ kind: z.literal("takeaway") }),
  z.object({
    kind: z.literal("table"),
    table: z.string().regex(/^[\p{L}\p{M}\p{N}_ -]{1,120}$/u),
  }),
]);
export type KotLookup = z.infer<typeof kotLookup>;
const lineValue = z.union([z.string(), z.number().finite()]).nullish();
// Keep the server's plain answer if a newer receipt format arrives first.
const recentSales = z
  .object({
    heading: z.string().min(1),
    entries: z
      .array(
        z.object({
          id,
          receipt: z.string().min(1),
          date: z.string(),
          amount: z.string().min(1),
          customer: z.string(),
          payment: z.string(),
          balance: z.string().optional(),
          currency: z.string(),
          currencyDigits: z.number().int().min(0).max(4),
          lines: z
            .array(
              z.object({
                name: z.string().nullish(),
                qty: lineValue,
                price: lineValue,
              }),
            )
            .optional(),
        }),
      )
      .min(1)
      .max(50),
  })
  .optional()
  .catch(undefined);
const choices = z.array(
  z.object({
    id,
    name: z.string().min(1),
    code: z.string().optional(),
    unit: z.string().optional(),
    selling_price: z.number().positive().optional(),
  }),
);
const amount = z.string().regex(/^\d+(?:\.\d{1,4})?$/);
const payment = z.object({ amount, rupees: z.boolean() });
const picker = z
  .object({
    query: z.string(),
    choices,
    line: z.number().int().nonnegative(),
    lines: z.array(z.string()),
    newDraft: z.boolean().optional(),
    quantity: z.number().positive().max(100000),
    cart_review: z
      .string()
      .regex(/^[a-f\d]{24}:\d+$/i)
      .optional(),
    quoted: amount.nullish(),
    discountPercent: z.number().min(0).max(100).optional(),
    tender: z
      .union([
        payment.strict(),
        z
          .object({
            even: z.literal(true),
            split: z
              .array(
                z
                  .object({ method: z.string().regex(/^[\p{L}][\p{L} -]*$/u) })
                  .strict(),
              )
              .min(2),
          })
          .strict(),
        z.object({ method: z.enum(["Card", "Upi"]) }).strict(),
        z.object({ creditCustomer: id }).strict(),
        z
          .object({
            split: z
              .array(
                payment.extend({ method: z.string().regex(/^[\p{L} -]+$/u) }),
              )
              .min(2),
          })
          .strict(),
      ])
      .optional(),
  })
  // The new-bill picker has a single slot, replaced with the selected SKU.
  // Never allow a blank line in a populated basket or a resumed checkout.
  .refine((p) =>
    p.newDraft
      ? p.line === 0 &&
        p.lines.length === 1 &&
        p.lines[0] === "" &&
        p.quantity === 1 &&
        !p.cart_review &&
        p.quoted == null &&
        p.query === "" &&
        p.choices.length === 0
      : p.line < p.lines.length && p.lines.every((line) => line.length > 0),
  );
export type SalePicker = z.infer<typeof picker>;
export function saleSelection(p: SalePicker, selected: string) {
  const lines = p.lines.slice();
  lines[p.line] = p.quantity + " x " + id.parse(selected);
  const quote = p.quoted ? " at INR " + p.quoted + " each" : "";
  if (p.cart_review) return "Add " + lines.join("\n") + " to this bill" + quote;
  const t = p.tender;
  const money = (v: z.infer<typeof payment>) =>
    (v.rupees ? "INR " : "") + v.amount;
  const pay = !t
    ? " for cash"
    : "method" in t
      ? " by " + t.method
      : "creditCustomer" in t
        ? " on credit to customer #" + t.creditCustomer
        : "even" in t
          ? " split evenly between " +
            t.split.map((v) => v.method).join(" and ")
          : "split" in t
            ? " split " +
              t.split.map((v) => money(v) + " " + v.method).join(" and ")
            : " and receive " + money(t) + " cash";
  return (
    "Sell " +
    lines.join("\n") +
    quote +
    (p.discountPercent ? " with " + p.discountPercent + "% off" : "") +
    pay
  );
}
const splitName = z
  .string()
  .trim()
  .min(1)
  .refine((name) => !/^(?:mixed|__proto__|constructor|prototype)$/i.test(name));
const shares = z.record(splitName, z.number().finite().positive());
import { reconcilesPricing } from "./assistPricing";
// Display-only copy. Never use remote labels to interpret typed consent.
const cashLabel = z.string().trim().min(1).max(160);
const cashLabels = z.object({
  yes: cashLabel,
  no: cashLabel,
  cancel: cashLabel,
  received: cashLabel,
  exact: cashLabel,
  due: cashLabel,
  change: cashLabel,
});
const checkoutSummary = z
  .object({
    review_language: z
      .enum(["ta", "hi", "te", "kn", "ml", "ar", "fr", "es", "en"])
      .optional()
      .catch(undefined),
    payment_question: z
      .string()
      .trim()
      .min(1)
      .max(1024)
      .optional()
      .catch(undefined),
    cash_labels: cashLabels.optional().catch(undefined),
    pricing_version: z.literal(1).optional(),
    rounding: z.number().finite().optional(),
    line_adjustment: z.number().finite().optional(),
    customer_id: id.optional(),
    customer: z.string().optional(),
    bundle_offer: z.boolean().optional(),
    currency: z.string(),
    currencyDigits: z.number().int().min(0).max(4),
    total: z.number().finite().nonnegative(),
    proposed_cash: z.union([z.string(), z.number().finite()]).optional(),
    lines: z
      .array(
        z.object({
          item_id: id.optional(),
          unit: z.string().nullish(),
          line_total: z.number().finite().optional(),
          line_tax: z.number().finite().optional(),
          customer_price: z.boolean().optional(),
          discount_amount: z.number().nullish(),
          discount_percentage: z.number().nullish(),
          item_name: z.string(),
          qty: z.number().finite(),
          unit_price: z.number().finite(),
        }),
      )
      .optional(),
    tax: z.number().finite().optional(),
    discount_percent: z.number().finite().optional(),
    subtotal: z.number().finite().optional(),
    discount_value: z.number().finite().optional(),
    credit: z.boolean().optional(),
    allocation: shares.optional(),
    split_draft: shares.optional(),
    split_choices: z.array(splitName).optional(),
    payment_method: z.enum(["Card", "Upi"]).optional(),
    payment_choices: z.array(z.enum(["Cash", "Card", "Upi"])).optional(),
  })
  .refine(reconcilesPricing)
  .refine((bill) => {
    if (!bill.allocation && !bill.split_draft) return true;
    if (bill.credit || bill.payment_method || bill.proposed_cash !== undefined)
      return false;
    return bill.allocation
      ? !bill.split_draft && balancedAllocation(bill)
      : !!bill.split_choices?.length;
  });
import { type RefundMarker, refundMarker, damageMatches } from "./assistRefund";
const refundQuote = z.object({
  receipt: z.string().min(1),
  currency: z.string(),
  currencyDigits: z.number().int().min(0).max(4).default(2),
  return_amount: z.number().finite().nonnegative(),
  expected_return_count: z.number().int().nonnegative(),
  expected_version: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  review_id: id.optional(),
  register_required: z.boolean().optional(),
  can_mark_damaged: z.boolean().optional(),
  damage_requested: z.boolean().optional(),
  available: z
    .array(
      z.object({
        key: z.string().min(1),
        name: z.string(),
        quantity: z.number().positive().finite(),
      }),
    )
    .min(1),
  items: z
    .array(
      z.object({
        name: z.string(),
        quantity: z.number().positive().finite(),
        damaged_key: z.string().min(1).optional(),
      }),
    )
    .min(1),
});
export type RefundQuote = z.infer<typeof refundQuote>;
const reviewText = z.string().trim().min(1);
const reviewAmount = z.number().finite().nonnegative();
const recordReview = z.object({
  version: z.literal(1),
  name: reviewText,
  outlet: reviewText,
});
const singleReview = z.union([
  recordReview.extend({ phone: reviewText }).strict(),
  recordReview.extend({ discount: z.literal(0) }).strict(),
  recordReview
    .extend({
      sku: reviewText.optional(),
      currency: reviewText,
      amount: reviewAmount,
      previous: reviewAmount.nullable(),
    })
    .strict(),
  recordReview
    .extend({
      stock: z.literal(0),
      currency: reviewText,
      amount: reviewAmount,
      includedTax: reviewText.optional(),
    })
    .strict(),
]);

const invoiceConversion = z
  .object({
    kind: z.enum(["order", "quote"]),
    source_id: id,
    branch_id: id,
    number: z.string().min(1).max(150),
    total: z.number().finite().nonnegative(),
    tax: z.number().finite().nonnegative(),
    rows: z
      .array(
        z.tuple([
          z.string().min(1).max(500),
          z.number().finite().positive(),
          z.number().finite().nonnegative(),
        ]),
      )
      .min(1),
  })
  .strict();
const invoiceMethod = z.enum([
  "Cash",
  "Card",
  "UPI",
  "Cheque",
  "Bank transfer",
]);
const cents = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const invoiceCollection = z
  .object({
    request_id: id,
    invoice_id: id,
    branch_id: id,
    number: z.string().trim().min(1).max(100),
    currency: z.string().regex(/^[A-Z]{3}$/),
    method: invoiceMethod,
    amount: cents,
    due: cents,
  })
  .strict()
  .refine((c) => c.amount <= c.due);

// A page link may request only the adjacent page of the original report.
const cancelledInvoices = z
  .object({
    window: z
      .string()
      .regex(/^(?:today|yesterday|(?:last|this) (?:week|month|year))?$/)
      .optional(),
    page: z.number().int().positive().max(999999),
    pages: z.number().int().positive(),
    total: z.number().int().nonnegative(),
    entries: z
      .array(
        z.object({
          id,
          number: z.string().trim().min(1),
          customer: z.string(),
          cancelled: z.string(),
          reason: z.string(),
        }),
      )
      .max(10),
    previous: z.string().optional(),
    next: z.string().optional(),
  })
  .refine(({ page, pages, total, entries, previous, next, window }) => {
    if (
      pages !== Math.max(1, Math.ceil(total / 10)) ||
      entries.length !== Math.max(0, Math.min(10, total - (page - 1) * 10)) ||
      new Set(entries.map((row) => row.id.toLowerCase())).size !==
        entries.length
    )
      return false;
    const pattern =
      /^Show cancelled invoices( today| yesterday| (?:last|this) (?:week|month|year))? page ([1-9]\d{0,5})$/;
    const before = previous?.match(pattern),
      after = next?.match(pattern);
    if (
      window !== undefined &&
      [before, after].some((link) => link && (link[1]?.trim() ?? "") !== window)
    )
      return false;
    return (
      (page > 1
        ? Number(before?.[2]) === Math.min(pages, page - 1)
        : previous === undefined) &&
      (page < pages ? Number(after?.[2]) === page + 1 : next === undefined) &&
      (!before || !after || before[1] === after[1])
    );
  })
  .optional()
  .catch(undefined);

// Send the original, allowlisted report request irrespective of the display language.
export const periodLabels = {
  "Show unsold stock for all time": "assistAllTime",
  today: "assistToday",
  yesterday: "assistYesterday",
  "this week": "assistThisWeek",
  "last week": "assistLastWeek",
  "this month": "assistThisMonth",
  "last month": "assistLastMonth",
  "this year": "assistThisYear",
  "last year": "assistLastYear",
} as const;
type ReportPeriod = keyof typeof periodLabels;
const periodChoices = z
  .array(z.enum(Object.keys(periodLabels) as [ReportPeriod, ...ReportPeriod[]]))
  .min(1)
  .max(8);

const receiptClock = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
const receiptWindow = z
  .object({
    outlet: id,
    zone: z.string().min(1).max(100),
    start: receiptClock,
    end: receiptClock,
    locale: z.enum(["en", "es", "pt"]),
  })
  .refine((value) => value.start < value.end);
export const receiptDays = {
  en: ["Today", "Yesterday"],
  es: ["Hoy", "Ayer"],
  pt: ["Hoje", "Ontem"],
} as const;

const cashierPicker = z
  .object({
    intent: z.literal("employee_sales"),
    conversation_id: id,
    scope: z.object({ branch_id: id, to: z.string().min(1) }),
    employee_options: z
      .array(
        z.object({
          id,
          name: z
            .string()
            .max(100)
            .regex(/^[\p{L}\p{M}\p{N}._+’-]+@[\p{L}\p{M}\p{N}.-]+$/u),
        }),
      )
      .min(2)
      .max(3),
    suggestions: z.array(z.string()).min(2).max(3),
  })
  .refine(
    ({ employee_options: options, suggestions }) =>
      options.length === suggestions.length &&
      options.every((option, i) => option.name === suggestions[i]) &&
      new Set(options.map((option) => option.id)).size === options.length &&
      new Set(suggestions.map((name) => name.toLowerCase())).size ===
        suggestions.length,
  );

function checkTurn(raw: unknown) {
  const reply = checkReportReply(raw);
  if (!reply || typeof reply !== "object") return reply;
  const data = reply as Record<string, unknown>;
  if (
    ((data.stock_review != null || data.stock_snapshot != null) &&
      !stockReview(data)) ||
    ((data.transfer_review != null || data.transfer_snapshot != null) &&
      !transferReview(data))
  )
    throw new ApiError("assistUnverifiedDraft", 409);
  const plan =
    data.intent === "purchase_budget" && data.budget_review ? data : undefined;
  if (
    plan &&
    Object.keys(data).some(
      (key) =>
        (key.endsWith("_review") && key !== "budget_review") ||
        [
          "action",
          "proposal",
          "receipt_summary",
          "presentations",
          "purchase_return_token",
        ].includes(key),
    )
  )
    throw new ApiError("assistUnverifiedDraft", 409);
  const pending =
    data.intent === "receipt_help" &&
    data.mode === "clarification" &&
    id.safeParse(data.conversation_id).success &&
    !data.receipt_context &&
    !data.refund_request
      ? receiptWindow.safeParse(data.pending_receipt_window)
      : undefined;
  const suggestions = data.suggestions;
  const days = pending?.success ? receiptDays[pending.data.locale] : undefined;
  const receiptDay =
    pending?.success &&
    days &&
    Array.isArray(suggestions) &&
    suggestions.length === days.length &&
    days.every((day, i) => suggestions[i] === day)
      ? pending.data
      : undefined;
  const picker =
    data.intent === "employee_sales" && data.employee_options
      ? cashierPicker.safeParse(data)
      : undefined;
  return {
    ...data,
    plan,
    receiptDay,
    reportChoices: reportChoices(data),
    cashierChoices: picker?.success ? picker.data.suggestions : undefined,
    mergeChoices:
      data.intent === "duplicate_products" ? mergeChoices(data) : undefined,
    periods:
      data.intent === "clarification" && data.period_selection === true
        ? suggestions
        : receiptDay
          ? ["today", "yesterday"]
          : undefined,
  };
}

const enquiry = z.enum(["stock", "availability", "alternatives", "price"]);
export type BasketCheck = { enquiry: z.infer<typeof enquiry>; lines: string };

const turn = z.object({
  citations,
  stock_review: stockId.optional(),
  stock_snapshot: stockSnapshot.optional(),
  manager: z.boolean().optional(),
  transfer_review: transferId.optional(),
  transfer_snapshot: transferSnapshot.optional(),
  workflow_history: purchasePage.optional().catch(undefined),
  plan: z.unknown().transform(purchasePlan).optional(),
  basket_picker: z
    .object({
      enquiry,
      choices,
      query: z.string(),
      actionLabel: z
        .string()
        .trim()
        .min(1)
        .max(160)
        .optional()
        .catch(undefined),
      lines: z.array(z.string()),
      line: z.number().int().nonnegative(),
      quantity: z.number().finite().positive(),
    })
    .refine((p) => p.line < p.lines.length)
    .optional(),
  replacements: z
    .object({
      basket: z
        .array(z.object({ id, qty: z.number().finite().positive() }))
        .min(1),
      options: z
        .array(
          z.object({
            original: id,
            id,
            from: z.string().min(1),
            to: z.string().min(1),
            recommended: z.boolean().optional(),
            qty: z.number().finite().positive(),
          }),
        )
        .min(1),
    })
    .refine(
      ({ basket, options }) =>
        new Set(basket.map((row) => row.id)).size === basket.length &&
        options.every(
          (o) =>
            o.original !== o.id &&
            basket.some((row) => row.id === o.original && row.qty === o.qty),
        ),
    )
    .optional(),
  action: z
    .object({
      type: z.literal("sale_checkout"),
      lines_text: z.string().trim().min(1),
    })
    .optional()
    .catch(undefined),
  receiptDay: receiptWindow.optional(),
  reportChoices: z.array(z.string()).optional(),
  cashierChoices: z.array(z.string()).optional(),
  mergeChoices: z.array(z.string()).optional(),
  receipt_window: z
    .object({
      outlet: id,
      receipt: id,
      label: z
        .string()
        .max(110)
        // The POS API sends a spaced hyphen. Older saved replies use an en dash.
        .regex(
          /^\d{4}-\d\d-\d\d · \d\d:\d\d(?: - |–)\d\d:\d\d \([a-zA-Z0-9_+./-]+\)$/,
        ),
    })
    .optional()
    .catch(undefined),
  periods: periodChoices.optional().catch(undefined),
  invoice_list: cancelledInvoices,
  invoice_review: z.string().min(1).max(16384).optional(),
  conversion: invoiceConversion.optional().catch(undefined),
  invoice_payment_review: z.string().min(1).max(16384).optional(),
  invoice_payment_language: z.enum(["hi", "ta"]).optional().catch(undefined),
  invoice_id: id.optional().catch(undefined),
  collection: invoiceCollection.optional().catch(undefined),
  suggestions: z.array(invoiceMethod).max(5).optional().catch(undefined),
  schedule_owner: ownerScope.optional().catch(undefined),
  schedule_setup: scheduleDraft.optional().catch(undefined),
  schedule_preview: schedulePreview,
  schedule_request_id: z.string().uuid().optional().catch(undefined),
  deliveries: deliveryChoices.optional(),
  scope: z
    .object({
      branch_id: id,
      from: z.string().nullable().optional().catch(undefined),
      to: z.string().optional().catch(undefined),
      timezone: z.string().optional().catch(undefined),
      signature: z.string().optional(),
      lookback_days: z
        .number()
        .int()
        .positive()
        .max(90)
        .optional()
        .catch(undefined),
      coverage_days: z
        .number()
        .int()
        .positive()
        .max(90)
        .optional()
        .catch(undefined),
      within_horizon: z.boolean().optional().catch(undefined),
      product_count: z.number().int().nonnegative().optional().catch(undefined),
      planning_export: z
        .object({
          count: z.number().int().positive().max(5000),
          check: z.string().regex(/^[a-f0-9]{64}$/),
          digest: z.string().regex(/^[a-f0-9]{64}$/),
        })
        .optional()
        .catch(undefined),
      selected: id.optional(),
    })
    .optional()
    .catch(undefined),
  ...reportFields,
  employee_ids: z.array(id).min(1).max(500).optional().catch(undefined),
  employee_revision: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional()
    .catch(undefined),
  intent: z.string().optional(),
  period: z.string().optional().catch(undefined),
  complete: z.boolean().optional().catch(undefined),
  health_export: healthTicket.optional().catch(undefined),
  tax_export: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional()
    .catch(undefined),
  promotion_choices: z
    .array(z.string().regex(/^[A-Z0-9_-]{2,32}$/))
    .max(4)
    .optional()
    .catch(undefined),
  cart_item_choice: z
    .object({
      review: z.string().regex(/^[a-f\d]{24}:\d+$/i),
      adding: z.boolean(),
      choices: z.array(
        z.object({
          id,
          name: z.string().min(1),
          qty: z.number().finite().positive(),
        }),
      ),
    })
    .optional(),
  split_amounts: z
    .object({
      review: z.string().regex(/^[a-f\d]{24}:\d+$/i),
      methods: z.array(splitName).min(2),
      total: z.number().finite().positive(),
      currency: z.string().min(1),
      digits: z.number().int().min(0).max(4),
    })
    .optional(),
  item_picker: picker.optional(),
  recent_sales: recentSales,
  receipt_context: id.optional(),
  refund_turn: z
    .object({ conversation_id: id, nonce: z.string().uuid() })
    .optional(),
  refund_request: z
    .object({
      damage: z.boolean().optional(),
      expected_return_count: z.number().int().nonnegative(),
      expected_version: z
        .string()
        .regex(/^[a-f0-9]{64}$/)
        .optional(),
      selection: z.array(
        z.object({
          key: z.string().min(1),
          quantity: z.number().finite().positive(),
        }),
      ),
    })
    .optional(),
  receipt_print: z
    .object({
      id,
      number: z.string(),
      auto: z.boolean(),
      requestId: id.optional(),
    })
    .optional(),
  kot_lookup: kotLookup.optional(),
  answer: z.string().min(1),
  itemId: id.nullish(),
  taxId: id.nullish(),
  conversation_id: id.optional(),
  exchange_id: z.string().uuid().optional(),
  cash_review: id.optional(),
  checkout_draft_active: z.literal(true).optional(),
  revision: z.number().int().nonnegative().safe().optional(),
  receipt_summary: checkoutSummary.optional(),
  kitchen_review: id.optional(),
  proposal: id.optional(),
  catalog_kind: z.string().optional(),
  availability_review: z
    .object({
      version: z.literal(1),
      itemId: id,
      name: z.string().min(1),
      sku: z.string().nullable(),
      outlet: z.string().min(1),
      bundles: z.number().int().safe().nonnegative(),
      from: z.boolean(),
      to: z.boolean(),
    })
    .optional(),
  // Preserve cancellation on a malformed review, while refusing to submit it.
  review_details: singleReview.nullable().catch(null).optional(),
  assignmentCount: z.number().int().nonnegative().optional(),
  batch_size: z.number().int().positive().optional(),
  ranking_category: z.string().min(1).max(160).optional(),
  ranking_product: z.string().min(1).max(320).optional(),
  stock_choices: z
    .array(
      z.object({
        item_id: id,
        label: z.string().trim().min(1).max(512),
        prompt: z
          .string()
          .trim()
          .max(1000)
          .regex(
            /^Show (?:(?:(?:incoming|outgoing) )?stock transfers|stock movements|unusual stock adjustments) for [^\r\n]+$/i,
          ),
      }),
    )
    .min(1)
    .max(5)
    .optional()
    .catch(undefined),
  stock_direction: z
    .enum(["incoming", "outgoing", "both", "outliers"])
    .optional()
    .catch(undefined),
  ledger_export: z
    .object({
      when: z.string().min(1).max(40),
      item: id.nullable(),
      direction: z.enum(["incoming", "outgoing", "both"]).nullable(),
      count: z.number().int().positive().max(1000),
      check: z.string().regex(/^[a-f0-9]{64}$/),
      digest: z.string().regex(/^[a-f0-9]{64}$/),
    })
    .optional()
    .catch(undefined),
  ranking_export: z
    .object({
      count: z.number().int().positive(),
      check: z.string().regex(/^[a-f0-9]{64}$/),
      digest: z.string().regex(/^[a-f0-9]{64}$/),
    })
    .optional()
    .catch(undefined),
  pageHashes: z
    .array(z.string().regex(/^[a-f0-9]{64}$/))
    .optional()
    .catch(undefined),
  catalog_branch: id.optional(),
  gaps: z.unknown().optional(),
  checks_purchase_cost: z.boolean().optional(),
  purchase_review: z
    .string()
    .min(1)
    .max(2 * 1024 * 1024)
    .optional(),
  purchase_groups: purchaseGroups.optional(),
  purchase_action_id: id.optional(),
  purchase_return_token: z.string().min(1).max(2097152).optional(),
  link: z.string().optional().catch(undefined),
  purchase_order_count: z.number().int().positive().optional(),
  quotation_review: quotationReview.optional(),
  quotation_draft_id: id.optional(),
  sale_review: z.string().min(1).max(16384).optional(),
  setting_review: z
    .discriminatedUnion("route", [
      z.object({
        route: z.literal("receipt-footer"),
        payload: z.object({
          footer: z.string().min(1).max(120),
        }),
      }),
      z.object({
        route: z.literal("response-language"),
        payload: z.object({
          language: z.string().regex(/^(?:auto|[a-z]{2})$/),
        }),
      }),
    ])
    .optional(),
  cloud_offer: z.enum(["signup", "renew"]).optional(),
});
export type AssistTurn = z.infer<typeof turn>;

export function conversionPreview(reply: AssistTurn, branch?: string) {
  const c = reply.conversion;
  if (
    !c ||
    !reply.invoice_review ||
    branch !== c.branch_id ||
    reply.intent !== c.kind + "_invoice_review" ||
    reply.proposal ||
    reply.cash_review ||
    reply.setting_review ||
    reply.purchase_review ||
    reply.sale_review ||
    reply.kitchen_review ||
    reply.invoice_payment_review
  )
    return;
  return c;
}

export function verifiedCollection(reply: AssistTurn, branch?: string) {
  const c = reply.collection;
  if (
    !c ||
    reply.intent !== "invoice_payment_review" ||
    !reply.invoice_payment_review ||
    reply.invoice_id !== c.invoice_id ||
    branch !== c.branch_id ||
    reply.cash_review ||
    reply.proposal ||
    reply.setting_review ||
    reply.purchase_review ||
    reply.sale_review ||
    reply.kitchen_review ||
    reply.presentations
  )
    return;
  const money = (n: number) => c.currency + " " + (n / 100).toFixed(2);
  if (
    reply.presentation?.title !== "Invoice " + c.number ||
    JSON.stringify(reply.presentation.rows) !==
      JSON.stringify([[c.method, money(c.amount), money(c.due - c.amount)]])
  )
    return;
  return c;
}

export function promotionOptions(reply: AssistTurn) {
  if (
    !reply.promotion_choices ||
    (reply.intent !== "promotion_margin" &&
      reply.intent !== "promotion_windows")
  )
    return [];
  const period = reply.period;
  if (
    period &&
    (!/^(today|yesterday|(?:last_)?(?:week|month|year))$/.test(period) ||
      reply.intent === "promotion_windows")
  )
    return [];
  const when = !period
    ? ""
    : " " +
      (["week", "month", "year"].includes(period)
        ? "this " + period
        : period.replace("_", " "));
  return [...new Set(reply.promotion_choices)].map((code) => ({
    code,
    question:
      reply.intent === "promotion_windows"
        ? `Compare sales before and after coupon code "${code}"`
        : `Was coupon code "${code}" profitable${when}?`,
  }));
}

export function validCataloguePreview(reply: AssistTurn) {
  if (reply.catalog_kind === "bundle") return !!bundleApproval(reply);
  if (reply.catalog_kind === "merge_items") return !!mergeApproval(reply);
  if (reply.catalog_kind === "restore" || reply.catalog_kind === "archive") {
    const view = reply.presentation;
    const rows = view?.rows;
    const change = reply.availability_review;
    return !!(
      change &&
      change.from === (reply.catalog_kind === "archive") &&
      change.to === (reply.catalog_kind === "restore") &&
      view?.title === change.name &&
      rows?.[0]?.[1] === (change.sku || "Unassigned") &&
      rows?.[1]?.[1] === change.bundles &&
      reply.intent === "catalog_review" &&
      reply.proposal &&
      reply.catalog_branch &&
      !reply.presentations &&
      !reply.batch_size &&
      reply.review_details === undefined &&
      !reply.invoice_payment_review &&
      !reply.sale_review &&
      !reply.cash_review &&
      !reply.purchase_review &&
      !reply.setting_review &&
      !reply.kitchen_review &&
      view?.title?.trim() &&
      JSON.stringify(view.columns) === '["Detail","At review"]' &&
      rows?.length === 2 &&
      rows[0]?.length === 2 &&
      rows[0][0] === "SKU" &&
      typeof rows[0][1] === "string" &&
      rows[0][1].trim() &&
      rows[1]?.length === 2 &&
      rows[1][0] === "Used in bundles" &&
      typeof rows[1][1] === "number" &&
      Number.isSafeInteger(rows[1][1]) &&
      rows[1][1] >= 0
    );
  }
  const details = reply.review_details;
  if (details !== undefined) {
    if (
      !details ||
      !reply.proposal ||
      !reply.catalog_branch ||
      reply.intent !== "catalog_review" ||
      reply.batch_size !== undefined ||
      reply.presentation ||
      reply.presentations
    )
      return false;
    if ("phone" in details) return reply.catalog_kind === "customer";
    if ("discount" in details) return reply.catalog_kind === "category";
    if ("previous" in details) return reply.catalog_kind === "price";
    return reply.catalog_kind === "create";
  }
  if (
    !reply.proposal ||
    ![
      "categorise",
      "barcodes",
      "category_prices",
      "cost_prices",
      "margin_prices",
    ].includes(reply.catalog_kind ?? "")
  )
    return true;
  const view = reply.presentation;
  return (
    !!reply.catalog_branch &&
    !reply.presentations &&
    !!view &&
    view.rows.length > 0 &&
    (reply.batch_size === undefined || view.rows.length === reply.batch_size) &&
    (reply.catalog_kind !== "categorise" ||
      (!!reply.assignmentCount && reply.assignmentCount <= view.rows.length)) &&
    view.columns.length >= (reply.catalog_kind === "barcodes" ? 3 : 4) &&
    view.rows.every((row) => {
      if (typeof row[0] !== "string" || !row[0].trim()) return false;
      if (
        reply.catalog_kind === "barcodes" ||
        reply.catalog_kind === "categorise"
      )
        return typeof row[2] === "string" && !!row[2].trim();
      return [row[2], row[3]].every(
        (amount) =>
          typeof amount === "string" && /^\d+(?:\.\d+)?$/.test(amount),
      );
    })
  );
}
const decimal = z.union([
  z.number().finite(),
  z
    .string()
    .regex(/^-?\d+(\.\d+)?$/)
    .transform(Number),
]);
const optionalItemNumber = decimal.nullish().catch(undefined);
const taxDetails = z.object({
  _id: id,
  name: z.string(),
  rate: decimal,
  branch_name: z.string().nullish(),
});
export type AssistTax = z.infer<typeof taxDetails>;
const itemDetails = z.object({
  _id: id,
  name: z.string(),
  itemid: z.union([z.string(), z.number()]).nullish(),
  selling_price: optionalItemNumber,
  available_quantity: optionalItemNumber,
  tax: optionalItemNumber,
});
export type AssistItem = z.infer<typeof itemDetails>;
export const mode = z.enum(["read", "ask", "auto"]);
export type AssistMode = z.infer<typeof mode>;
import { modelCatalog, modelFields, type ModelChoice } from "./assistModels";
const importRows = z
  .array(
    z.object({
      row: z.number().int().positive(),
      sku: z.string().min(1),
      name: z.string(),
      action: z.enum(["create", "update"]),
      priceBefore: z.number().finite().nullable(),
      priceAfter: z.number().finite(),
      stockBefore: z.number().finite().nullable(),
      stockAfter: z.number().finite(),
    }),
  )
  .min(1)
  .max(500);
const revision = z.string().regex(/^[a-f0-9]{64}$/);
const access = z.object({
  accessRevision: revision.optional(),
  recoverableImports: z
    .array(
      z.object({
        review: id,
        invoice: z.boolean(),
        audit: z.boolean(),
        name: z.string(),
        count: z.number().int().positive().max(500),
        expires: z.string().datetime(),
      }),
    )
    .max(10)
    .optional()
    .catch(undefined),
  scheduleOwner: ownerScope.optional().catch(undefined),
  models: modelCatalog,
  cloud: z.boolean(),
  state: z.enum(["active", "community", "expired", "unknown"]).optional(),
  voice: z.boolean().optional(),
  mode,
  restaurant: z.boolean().optional(),
});
export type AssistAccess = z.infer<typeof access>;
// Earlier servers return a bare ObjectId. Updated ordering adds the timestamp
// to break ties without losing conversations between pages.
const historyCursor = z.string().regex(/^[a-f\d]{24}(?::\d{0,15})?$/i);
const historyPage = z.object({
  chats: z.array(
    z.object({ id, title: z.string(), updated: z.string().nullish() }),
  ),
  next: historyCursor.nullable(),
});
export type HistoryPage = z.infer<typeof historyPage>;
const savedMessage = z.object({
  at: z.string().datetime({ offset: true }).optional().catch(undefined),
  role: z.enum(["user", "assistant"]),
  payload: z.preprocess(
    checkReportReply,
    z.object({
      ...reportFields,
      recent_sales: recentSales,
      invoice_list: cancelledInvoices,
      itemId: id.nullish(),
      taxId: id.nullish(),
      receipt_context: id.optional(),
      citations,
      intent: turn.shape.intent,
      employee_ids: turn.shape.employee_ids,
      employee_revision: turn.shape.employee_revision,
      scope: turn.shape.scope,
      period: turn.shape.period,
      complete: turn.shape.complete,
      health_export: turn.shape.health_export,
      catalog_branch: turn.shape.catalog_branch,
      gaps: turn.shape.gaps,
      checks_purchase_cost: turn.shape.checks_purchase_cost,
      ranking_category: turn.shape.ranking_category,
      ranking_product: turn.shape.ranking_product,
      stock_choices: turn.shape.stock_choices,
      stock_direction: turn.shape.stock_direction,
      ledger_export: turn.shape.ledger_export,
      ranking_export: turn.shape.ranking_export,
      pageHashes: turn.shape.pageHashes,
      tax_export: turn.shape.tax_export,
      refund_turn: turn.shape.refund_turn,
      refund_request: turn.shape.refund_request,
      cloud_offer: z.enum(["signup", "renew"]).optional(),
      kot_lookup: kotLookup.optional(),
      question: z.string().optional(),
      answer: z.string().optional(),
      exchange_id: z.string().uuid().optional(),
      feedback_state: z
        .enum(["helpful", "not_helpful", "unrated", "unavailable"])
        .optional(),
    }),
  ),
});
export type SavedMessage = z.infer<typeof savedMessage>;

export function checkoutSnapshot(reply: AssistTurn, tender?: string) {
  const bill = reply.receipt_summary;
  if (bill?.split_draft) throw new ApiError("assistResumePayment");
  const cash = tenderPreview(bill, tender);
  if (cash?.problem) throw new Error(cash.problem);
  return checkoutMarker.parse({
    cash_review: reply.cash_review,
    revision: reply.revision ?? 0,
    cash_received: cash?.amount,
    ...(bill?.credit ? { credit: true } : {}),
    currency: bill?.currency,
    currencyDigits: bill?.currencyDigits,
    total: bill?.total,
  });
}
const recoveredReceipt = z.object({
  sales_id: id,
  sale_number: z.union([z.string(), z.number()]),
  cash_received: z.number().finite().optional(),
  change_due: z.number().finite().optional(),
});
export class MobileAssist {
  constructor(
    private api: PosnicApi,
    private tokenForServer = async (server: string) => {
      const active = await vault.account();
      return active?.server === server ? active.token : null;
    },
  ) {}
  private async request(
    path: string,
    body?: unknown,
    method?: "PUT" | "PATCH" | "DELETE",
  ) {
    const token = await this.tokenForServer(this.api.base);
    if (!token) throw new ApiError("signInFailed", 401);
    return this.api.request("/ask-posnic" + path, body, token, method);
  }
  async openCitation(input: DocumentCitation) {
    return readCitation(input, await this.request(citationPath(input)));
  }
  async healthCsv(
    report: Pick<
      Partial<AssistTurn>,
      | "scope"
      | "health_export"
      | "complete"
      | "period"
      | "presentations"
      | "intent"
    >,
    branch: string,
  ) {
    const { scope, health_export: ticket, period, presentations } = report;
    if (
      report.intent !== "business_health" ||
      !report.complete ||
      !ticket ||
      !period ||
      !presentations?.length ||
      !branch ||
      scope?.branch_id !== branch
    )
      throw new ApiError("invalidServer");
    const result = await this.request("/reports/business-health", {
      report_branch: branch,
      period,
      at: ticket.at,
      check: ticket.check,
    });
    return verifiedHealthCsv(result, ticket.check, presentations);
  }

  async rankingCsv(
    report: Pick<
      Partial<AssistTurn>,
      | "ranking_export"
      | "ranking_category"
      | "ranking_product"
      | "scope"
      | "intent"
      | "period"
    >,
    branch: string,
  ) {
    const { ranking_export: ticket, scope, intent } = report;
    const changed = () => new ApiError("assistReportChanged", 409);
    const allStock =
      intent === "no_sale_items" &&
      report.period === "all_time" &&
      scope?.from === null;
    if (
      !ticket ||
      !intent ||
      scope?.branch_id !== branch ||
      (!scope.from && !allStock) ||
      !scope.to
    )
      throw changed();
    const result = await this.request("/reports/product-ranking", {
      ...(report.ranking_category ? { category: report.ranking_category } : {}),
      ...(report.ranking_product ? { product: report.ranking_product } : {}),
      intent,
      report_branch: branch,
      from: scope.from,
      to: scope.to,
      check: ticket.check,
    });
    return this.verifiedCsv(
      result,
      ticket,
      intent === "category_performance" || intent === "payment_mix",
    );
  }

  async ledgerCsv(
    report: AssistTurn | SavedMessage["payload"],
    branch: string,
    expected: string,
  ) {
    const ticket = report.ledger_export;
    if (
      !ticket ||
      report.intent !== "stock_movements" ||
      report.scope?.branch_id !== branch
    )
      throw new ApiError("assistReportChanged", 409);
    const result = await this.request("/reports/stock-movements/verify", {
      report_branch: branch,
      ledger_export: ticket,
    });
    const { data } = z
      .object({ data: z.object({ branch_id: id, accessRevision: revision }) })
      .parse(result);
    if (data.branch_id !== branch || data.accessRevision !== expected)
      throw new ApiError("permissionDenied", 403);
    return this.verifiedCsv(result, ticket, false);
  }

  async planningCsv(
    report: AssistTurn | SavedMessage["payload"],
    branch: string,
  ) {
    const { scope, intent, presentation } = report;
    const ticket = scope?.planning_export;
    if (
      !ticket ||
      !intent ||
      !scope?.from ||
      !scope.to ||
      scope.branch_id !== branch ||
      !scope.lookback_days ||
      !scope.coverage_days ||
      ticket.count !== scope.product_count ||
      presentation?.layout !== "stockPlanning" ||
      presentation.rows.length !== Math.min(ticket.count, 500)
    )
      throw new ApiError("assistReportChanged", 409);
    const result = await this.request("/reports/stock-planning", {
      intent,
      report_branch: branch,
      from: scope.from,
      to: scope.to,
      planning_export: ticket,
      lookback_days: scope.lookback_days,
      coverage_days: scope.coverage_days,
      within_horizon: scope.within_horizon === true,
    });
    return this.verifiedCsv(result, ticket, false, {
      branch,
      preview: presentation,
    });
  }

  private verifiedCsv(
    result: unknown,
    ticket: { count: number; check: string; digest: string },
    breakdown: boolean,
    plan?: { branch: string; preview: NonNullable<AssistTurn["presentation"]> },
  ) {
    const { data } = z
      .object({
        data: z.object({
          check: z.string().optional(),
          report_branch: id.optional(),
          columns: z.array(z.string()).min(2),
          rows: z.array(z.array(z.union([z.string(), z.number().finite()]))),
        }),
      })
      .parse(result);
    const matches = plan
      ? data.report_branch === plan.branch &&
        JSON.stringify(data.columns) === JSON.stringify(plan.preview.columns) &&
        JSON.stringify(data.rows.slice(0, 500)) ===
          JSON.stringify(plan.preview.rows)
      : data.check === ticket.check;
    if (
      !matches ||
      data.rows.length !== ticket.count ||
      data.rows.some((row) => row.length !== data.columns.length) ||
      bytesToHex(
        sha256(utf8ToBytes(JSON.stringify([data.columns, data.rows]))),
      ) !== ticket.digest
    )
      throw new ApiError("assistReportChanged", 409);
    const cell = (value: string | number, column: number) => {
      const loss =
        breakdown && column === 2 && /^-\d+(?:\.\d{1,4})?$/.test(String(value));
      const prefix =
        !loss &&
        typeof value === "string" &&
        /^\s*[=+\-@]|^[\t\r\n]/.test(value)
          ? "'"
          : "";
      return '"' + prefix + String(value).replace(/"/g, '""') + '"';
    };
    return (
      "\ufeff" +
      [data.columns, ...data.rows]
        .map((row) => row.map(cell).join(","))
        .join("\r\n")
    );
  }

  catalogCsv(report: Parameters<typeof catalogCsv>[0], branch: string) {
    return catalogCsv(report, branch, (body) =>
      this.request("/reports/catalog", body),
    );
  }

  async stockCsv(
    report: Pick<
      Partial<AssistTurn>,
      "catalog_branch" | "presentation" | "intent" | "pageHashes"
    >,
    branch: string,
  ) {
    const { presentation: view, intent, pageHashes } = report;
    const count = view?.stockCount;
    const changed = () => new ApiError("assistReportChanged", 409);
    if (
      !view ||
      !count ||
      !intent ||
      !["out_of_stock", "negative_stock", "zero_stock"].includes(intent) ||
      report.catalog_branch !== branch ||
      pageHashes?.length !== Math.ceil(count / 200) ||
      view.rows.length !== Math.min(50, count) ||
      view.itemIds?.length !== view.rows.length
    )
      throw changed();
    const preview = new Map(
      view.itemIds.map((key, i) => [key, JSON.stringify(view.rows[i])]),
    );
    const rows: typeof view.rows = [];
    let after: string | null = null;
    let previous = "";
    for (const expected of pageHashes) {
      const { data } = z
        .object({
          data: z.object({
            columns: z.array(z.string()).length(3),
            itemIds: z.array(id).max(200),
            rows: z
              .array(z.tuple([z.string(), z.string(), z.number().finite()]))
              .max(200),
            pageHash: z.string(),
            after: id.nullable(),
          }),
        })
        .parse(
          await this.request("/reports/catalog", {
            intent,
            report_branch: branch,
            after,
          }),
        );
      if (
        data.pageHash !== expected ||
        JSON.stringify(data.columns) !== JSON.stringify(view.columns) ||
        data.rows.length !== Math.min(200, count - rows.length) ||
        data.itemIds.length !== data.rows.length
      )
        throw changed();
      const pairs = data.rows.map((row, index) => {
        const key = data.itemIds[index]!;
        if (
          key <= previous ||
          row[2] > 0 ||
          (intent === "zero_stock" && row[2] !== 0) ||
          (intent === "negative_stock" && row[2] === 0) ||
          (preview.has(key) && preview.get(key) !== JSON.stringify(row))
        )
          throw changed();
        previous = key;
        preview.delete(key);
        return [key, row];
      });
      if (
        bytesToHex(
          sha256(utf8ToBytes(JSON.stringify([data.columns, pairs]))),
        ) !== expected
      )
        throw changed();
      rows.push(...data.rows);
      after = data.after;
      if (after !== (rows.length < count ? previous : null)) throw changed();
    }
    if (preview.size || rows.length !== count) throw changed();
    return reportCsv(view, rows, "");
  }

  async taxCsv(
    report: Pick<
      Partial<AssistTurn>,
      "scope" | "tax_export" | "period" | "presentation" | "intent"
    >,
    branch: string,
  ) {
    const { scope, tax_export: check, period, presentation } = report;
    if (
      report.intent !== "tax_payable" ||
      !check ||
      !period ||
      !presentation?.rows.length ||
      !scope?.from ||
      !scope.to ||
      !scope.timezone ||
      scope.branch_id !== branch
    )
      throw new ApiError("invalidServer");
    const { from, to, timezone } = scope;
    const { data } = z
      .object({
        data: z.object({
          check: z.literal(check),
          scope: z.object({
            branch_id: z.literal(branch),
            from: z.literal(from),
            to: z.literal(to),
            timezone: z.literal(timezone),
          }),
          view: reportFields.presentation,
        }),
      })
      .parse(
        await this.request("/reports/tax", {
          report_branch: branch,
          from,
          to,
          period,
          check,
        }),
      );
    const view = data.view;
    if (
      !view?.stats?.length ||
      !view.currency ||
      JSON.stringify(view) !== JSON.stringify(presentation)
    )
      throw new ApiError("invalidServer");
    const table = [
      [...view.columns, "Currency", "From UTC", "To UTC", "Outlet time zone"],
      ...view.rows.map((row) => [...row, view.currency, from, to, timezone]),
      [],
      ["Report total", "Amount", "Currency"],
      ...view.stats.map(([label, amount]) => [label, amount, view.currency]),
      [view.note],
    ];
    return (
      "\uFEFF" +
      table
        .map((row) =>
          row
            .map((cell) => {
              const text = String(cell ?? "");
              const escape = /^[\s\u0000-\u001f]*[=+@-]/.test(text) ? "'" : "";
              return '"' + escape + text.replace(/"/g, '""') + '"';
            })
            .join(","),
        )
        .join("\r\n") +
      "\r\n"
    );
  }

  async convertInvoice(reply: AssistTurn, branch: string) {
    const conversion = conversionPreview(turn.parse(reply), branch);
    if (!conversion) throw new ApiError("supplierReviewMismatch", 409);
    const { data } = z
      .object({
        data: z.object({
          id,
          invoice_id: z.string().trim().min(1),
          existing: z.boolean().optional(),
          conversion_receipt: z.object({
            id,
            source_id: id,
            branch_id: id,
            kind: z.enum(["order", "quote"]),
            total: z.number().finite(),
            tax: z.number().finite(),
            status: z.string().min(1),
          }),
        }),
      })
      .parse(
        await this.request("/quotes/invoice", {
          token: reply.invoice_review,
          conversion,
        }),
      );
    const receipt = data.conversion_receipt;
    if (
      receipt.id !== data.id ||
      receipt.source_id !== conversion.source_id ||
      receipt.branch_id !== branch ||
      receipt.kind !== conversion.kind ||
      receipt.total !== conversion.total ||
      receipt.tax !== conversion.tax ||
      receipt.status === "cancelled"
    )
      throw new ApiError("supplierReviewMismatch");
    return data;
  }
  async decideStock(reply: AssistTurn, branch: string, cancel: boolean) {
    const review = branch && stockReview(reply, branch);
    if (!review || (!cancel && review.manager))
      throw new ApiError("assistUnverifiedDraft", 409);
    const raw = await this.request(
      "/physical-stock/" + review.id + (cancel ? "/cancel" : "/confirm"),
      cancel ? {} : { stock_snapshot: review.snapshot },
    );
    const state = stockResult(raw, review, cancel);
    if (!state) throw new ApiError("inventoryUncertain");
    return state;
  }
  async decideTransfer(reply: AssistTurn, branch: string, cancel: boolean) {
    const review = branch && transferReview(reply, branch);
    if (!review) throw new ApiError("assistUnverifiedDraft", 409);
    const raw = await this.request(
      "/transfers/" + review.id + (cancel ? "/cancel" : "/confirm"),
      cancel ? {} : { transfer_snapshot: review.snapshot },
    );
    const state = transferResult(raw, review, cancel);
    if (!state) throw new ApiError("inventoryUncertain");
    return state;
  }
  async collectInvoice(reply: AssistTurn, branch: string) {
    const c = verifiedCollection(turn.parse(reply), branch);
    if (!c) throw new ApiError("supplierReviewMismatch", 409);
    const result = z
      .object({
        data: z.object({
          payment_receipt: z.object({
            request_id: id,
            invoice_id: id,
            branch_id: id,
          }),
          amount: z.number().finite(),
          balance: z.number().finite(),
          already: z.boolean().optional(),
        }),
      })
      .parse(
        await this.request("/invoices/payment", {
          token: reply.invoice_payment_review,
          collection: c,
        }),
      ).data;
    const receipt = result.payment_receipt;
    if (
      receipt.request_id !== c.request_id ||
      receipt.invoice_id !== c.invoice_id ||
      receipt.branch_id !== branch ||
      result.amount !== c.amount / 100 ||
      result.balance !== (c.due - c.amount) / 100
    )
      throw new ApiError("supplierReviewMismatch");
    return result;
  }
  async schedules(scope: OwnerScope) {
    const rows = z
      .object({ data: z.array(scheduleRecord) })
      .parse(await this.request("/schedules?mine=1")).data;
    if (!rows.every((row) => matchesOwner(scope, row)))
      throw new ApiError("connectionWrongShop");
    return rows;
  }
  async createSchedule(
    scope: OwnerScope,
    draft: ScheduleDraft,
    input: string,
    requestId: string,
  ) {
    const d = scheduleDraft.parse(draft);
    if (!matchesOwner(scope, d) || !validRecipient(d, input))
      throw new ApiError("connectionWrongShop");
    const destination = recipientFor(d, input);
    const saved = z.object({ data: scheduleRecord }).parse(
      await this.request("/schedules", {
        ...d,
        destination,
        review_scope: { outlet: scope.branch_id, operator: scope.user_id },
        request_id: z.string().uuid().parse(requestId),
      }),
    ).data;
    if (!verifySaved(saved, d, destination)) throw new ApiError("networkError");
    const persisted = (await this.schedules(scope)).find(
      (r) => r._id === saved._id,
    );
    if (
      !persisted ||
      persisted.updated_at !== saved.updated_at ||
      persisted.destination !== saved.destination ||
      !verifySaved(persisted, d, destination)
    )
      throw new ApiError("networkError");
    return persisted;
  }
  async changeSchedule(
    scope: OwnerScope,
    row: ScheduleRecord,
    action: ScheduleAction,
  ) {
    const checked = scheduleRecord.parse(row);
    if (
      !matchesOwner(scope, checked) ||
      !allowedScheduleActions(checked).includes(action)
    )
      throw new ApiError("connectionWrongShop");
    const path = "/schedules/" + checked._id;
    const body = { revision: checked.updated_at };
    if (action === "delete") await this.request(path, body, "DELETE");
    else await this.request(path + "/" + action, body);
    return this.schedules(scope);
  }
  async authorizeStockExport(
    branch: string,
    expected: string,
    report: AssistTurn | SavedMessage["payload"],
  ) {
    const result =
      report.intent === "stock_movements"
        ? await this.request("/reports/stock-movements/verify", {
            report_branch: branch,
            employee_ids: report.employee_ids,
            employee_revision: report.employee_revision,
          })
        : await this.request(
            "/access?check=stock-ageing&branch=" + encodeURIComponent(branch),
          );
    const { data } = z
      .object({
        data: z.object({ branch_id: z.string(), accessRevision: revision }),
      })
      .parse(result);
    if (data.branch_id !== branch || data.accessRevision !== expected)
      throw Object.assign(new Error("Access changed"), { status: 403 });
  }
  async accessRevision() {
    return z
      .object({ data: z.object({ accessRevision: revision }) })
      .parse(await this.request("/access?check=revision")).data.accessRevision;
  }
  async access() {
    return z.object({ data: access }).parse(await this.request("/access")).data;
  }
  async dictate(pcm: string) {
    const result = await this.request("/dictate", { pcm });
    return z
      .object({ data: z.object({ text: z.string().max(8000) }) })
      .parse(result).data.text;
  }
  async history(before?: string, question?: string) {
    const params = ["order=updated"];
    if (before)
      params.push("before=" + encodeURIComponent(historyCursor.parse(before)));
    if (question?.trim())
      params.push("q=" + encodeURIComponent(question.trim()));
    const cursor = params.length ? "?" + params.join("&") : "";
    return z
      .object({ data: historyPage })
      .parse(await this.request("/history/manage" + cursor)).data;
  }
  async removeChat(chatId: string) {
    await this.request("/history/" + id.parse(chatId), undefined, "DELETE");
  }
  async reportAccess(chatId: string) {
    const row = z
      .object({
        data: z.object({
          _id: id,
          exchanges: z.array(z.string().uuid()).max(100),
        }),
      })
      .parse(
        await this.request(
          "/history/" + id.parse(chatId) + "?view=report_access",
        ),
      ).data;
    if (row._id !== chatId) throw new ApiError("invalidServer");
    return new Set(row.exchanges);
  }
  async messages(chatId: string, branchId: string) {
    const row = z
      .object({ data: z.object({ _id: id, messages: z.array(savedMessage) }) })
      .parse(await this.request("/history/" + id.parse(chatId))).data;
    if (row._id !== chatId) throw new ApiError("invalidServer");
    if (
      row.messages.some(
        ({ payload }) =>
          payload.intent === "business_health" &&
          (!branchId || payload.scope?.branch_id !== branchId),
      )
    )
      throw new ApiError("connectionWrongShop", 403);
    return row.messages;
  }
  async setMode(value: AssistMode) {
    return z
      .object({ data: z.object({ mode }) })
      .parse(await this.request("/access", { mode: value }, "PUT")).data.mode;
  }
  async requestedRefund(
    receipt: string,
    draft: AssistTurn["refund_request"],
    turn?: AssistTurn["refund_turn"],
  ) {
    const choose = draft?.selection.length === 0;
    const quote = await this.previewRefund(
      receipt,
      choose ? undefined : draft?.selection,
      draft?.expected_return_count,
      choose,
      draft?.expected_version,
      turn,
    );
    if (!draft) return { quote };
    if (draft.damage && (!quote.damage_requested || !quote.can_mark_damaged))
      throw new ApiError("assistUnverifiedDraft", 409);
    const selected = quote.available.map((line) =>
      String(draft.selection.find((s) => s.key === line.key)?.quantity ?? 0),
    );
    return choose ? { quote, qty: selected } : { quote, selected };
  }
  async previewRefund(
    receipt: string,
    selection?: { key: string; quantity: number; condition?: "damaged" }[],
    count?: number,
    chooseOnly = false,
    expectedVersion?: string,
    turn?: AssistTurn["refund_turn"],
  ) {
    const quote = z.object({ data: refundQuote }).parse(
      await this.request("/receipts/" + id.parse(receipt) + "/refund-preview", {
        client: { surface: "mobile", refund_conditions: true },
        ...(chooseOnly ? { choose_only: true } : {}),
        selection,
        expected_return_count: count,
        expected_version: expectedVersion,
        refund_turn: turn,
      }),
    ).data;
    if (!damageMatches(selection ?? [], quote.items))
      throw new ApiError("assistUnverifiedDraft", 409);
    return quote;
  }
  async refundStatus(input: RefundMarker) {
    const marker = refundMarker.parse(input);
    const amount = z.literal(marker.return_amount);
    const summary = refundQuote
      .pick({
        receipt: true,
        currency: true,
        currencyDigits: true,
        items: true,
      })
      .extend({ return_amount: amount });
    const result = z.object({
      sale_id: id,
      return_id: z.string().min(1),
      return_amount: amount,
    });
    return z
      .object({
        data: z.discriminatedUnion("state", [
          z.object({ state: z.literal("recorded"), summary, result }),
          z.object({ state: z.literal("ready"), summary }),
          z.object({ state: z.literal("processing"), summary }),
        ]),
      })
      .parse(
        await this.request("/receipts/" + marker.sale + "/refund-status", {
          review_id: marker.review_id,
        }),
      ).data;
  }
  async recordRefund(receipt: string, quote: RefundQuote) {
    return z
      .object({
        data: z.object({
          sale_id: id,
          return_id: z.string().min(1),
          return_amount: z.literal(quote.return_amount),
        }),
      })
      .parse(
        await this.request(
          "/receipts/" + id.parse(receipt) + "/refund-confirm",
          { review_id: id.parse(quote.review_id) },
        ),
      ).data;
  }
  async checkoutStatus(marker: CheckoutMarker) {
    const { cash_review, revision } = checkoutMarker.parse(marker);
    return z
      .object({
        data: z.discriminatedUnion("state", [
          z.object({
            state: z.literal("recorded"),
            receipt_summary: checkoutSummary.optional(),
            receipt: recoveredReceipt,
          }),
          z.object({
            state: z.literal("processing"),
            receipt_summary: checkoutSummary.optional(),
          }),
          z.object({
            state: z.literal("verify_stock"),
            can_repair_stock: z.boolean().optional(),
            review_number: z.string().trim().min(1).max(128).optional(),
            receipt_summary: checkoutSummary.optional(),
          }),
          z.object({
            state: z.literal("payment_required"),
            receipt_summary: checkoutSummary.optional(),
          }),
          z.object({
            state: z.literal("ready"),
            receipt_summary: checkoutSummary.optional(),
          }),
        ]),
      })
      .parse(
        await this.request("/cash-sales/" + cash_review + "/status", {
          revision,
        }),
      ).data;
  }
  async repairCheckoutStock(marker: CheckoutMarker) {
    const { cash_review, revision } = checkoutMarker.parse(marker);
    return z.object({ data: recoveredReceipt }).parse(
      await this.request("/cash-sales/" + cash_review + "/repair-stock", {
        revision,
      }),
    ).data;
  }
  async retryCheckout(marker: CheckoutMarker) {
    const { cash_review, revision, cash_received } =
      checkoutMarker.parse(marker);
    return z.object({ data: recoveredReceipt }).parse(
      await this.request("/cash-sales/" + cash_review + "/confirm", {
        revision,
        cash_received,
      }),
    ).data;
  }
  async calculateCart(
    review: AssistTurn,
    draft: { lines_text: string; discount_percent: number },
  ) {
    const summary = checkoutSummary.parse(review.receipt_summary);
    const revision = review.revision ?? 0;
    const result = await this.request("/cash-sales/calculate", {
      review_id: id.parse(review.cash_review),
      revision,
      lines_text: draft.lines_text,
      discount_percent: draft.discount_percent,
    });
    return z
      .object({
        data: z.object({
          revision: z.literal(revision),
          currency: z.literal(summary.currency),
          currencyDigits: z.literal(summary.currencyDigits),
          total: z.number().finite().nonnegative(),
        }),
      })
      .parse(result).data.total;
  }
  async reviseCart(
    review: AssistTurn,
    draft:
      | { refresh: true }
      | { lines_text: string; discount_percent: number }
      | { split_payments: Parts }
      | { payment_method: "Cash" | "Card" | "Upi" },
  ) {
    const review_id = id.parse(review.cash_review),
      revision = review.revision ?? 0;
    const data = z
      .object({
        data: turn.extend({
          cash_review: z.literal(review_id),
          revision: z.literal(revision + 1),
          receipt_summary: checkoutSummary,
        }),
      })
      .parse(
        await this.request("/cash-sales/preview", {
          review_id,
          revision,
          ...("refresh" in draft
            ? {}
            : "split_payments" in draft
              ? { split_payments: draft.split_payments }
              : "payment_method" in draft
                ? { payment_method: draft.payment_method }
                : {
                    lines_text: draft.lines_text,
                    discount_percent: draft.discount_percent,
                  }),
        }),
      ).data;
    if (
      "payment_method" in draft &&
      (data.receipt_summary.payment_method ?? "Cash") !== draft.payment_method
    )
      throw new Error("Payment method changed. Review the current bill.");
    if ("split_payments" in draft) {
      const { allocation, currency, currencyDigits, total } =
        data.receipt_summary;
      if (
        !allocation ||
        currency !== review.receipt_summary?.currency ||
        currencyDigits !== review.receipt_summary.currencyDigits ||
        total !== review.receipt_summary.total ||
        Object.keys(allocation).length !== draft.split_payments.length ||
        draft.split_payments.some(
          (p) => allocation[p.method] !== Number(p.amount),
        )
      )
        throw new ApiError("assistChangedSale");
    }
    return data;
  }
  async searchSaleItems(query: string, enquiryOnly = false) {
    return z
      .object({ data: z.object({ choices }) })
      .parse(
        await this.request(
          enquiryOnly ? "/reports/item-options" : "/cash-sales/search",
          { query },
        ),
      ).data.choices;
  }
  async reviewSupplierPayment(
    invoice: SupplierInvoice,
    amount: string,
    reference: string,
  ) {
    const body = paymentInput(invoice, amount, reference);
    if (!body) throw Error("supplierReviewMismatch");
    return supplierPreview(
      invoice,
      body.amount,
      body.reference,
      await this.request("/supplier-payments/review", body),
    );
  }
  async confirmSupplierPayment(
    review: SupplierReview,
  ): Promise<"verified" | "unknown" | "closed"> {
    const body = { token: review.token };
    try {
      if (
        verifiedSupplierPayment(
          review,
          await this.request("/supplier-payments/confirm", body),
        )
      )
        return "verified";
    } catch (e) {
      if (
        e instanceof ApiError &&
        e.status >= 400 &&
        e.status < 500 &&
        e.status !== 408
      )
        return "closed";
    }
    return this.checkSupplierPayment(review);
  }
  async checkSupplierPayment(
    review: SupplierReview,
  ): Promise<"verified" | "unknown" | "closed"> {
    try {
      const response = await this.request("/supplier-payments/status", {
        token: review.token,
      });
      return verifiedSupplierPayment(review, response, true)
        ? "verified"
        : "unknown";
    } catch (e) {
      if (e instanceof ApiError && [400, 401, 403, 404, 410].includes(e.status))
        return "closed";
      return "unknown";
    }
  }
  async pendingDelivery(choice: DeliveryChoice) {
    return pendingDelivery(
      choice,
      await this.request("/deliveries/review", {
        id: choice.id,
        signature: choice.signature,
      }),
    );
  }
  async reviewDelivery(
    choice: DeliveryChoice,
    lines: (DeliveryLine & { qty: string })[],
  ) {
    return reviewedDelivery(
      choice,
      lines,
      await this.request("/deliveries/review", {
        id: choice.id,
        signature: choice.signature,
        lines: lines.map(({ item_id, qty }) => ({ item_id, qty })),
      }),
    );
  }
  async confirmDelivery(pending: DeliveryLine[], review: DeliveryPreview) {
    const body = { token: review.token };
    try {
      await this.request("/deliveries/confirm", body);
    } catch (error) {
      // A timeout can happen after the stock movement settled. Never resend it.
      if (
        error instanceof ApiError &&
        error.status &&
        error.status >= 400 &&
        error.status < 500 &&
        error.status !== 408
      )
        throw error;
    }
    // The write response alone cannot attest to the persisted stock movements.
    const status = await this.request("/deliveries/status", body);
    return deliveryResult(pending, review, status);
  }
  async checkoutBasket(lines_text: string) {
    const { data } = z
      .object({
        data: z.object({
          scope: z.object({ branch_id: id, user_id: id }),
          receipt_summary: checkoutSummary.refine(
            (bill) =>
              bill.pricing_version === 1 &&
              !!bill.lines?.every((line) => line.item_id && line.item_name),
          ),
        }),
      })
      .parse(await this.request("/checkout/preview", { lines_text }));
    if (!this.api.matchesOperator(data.scope.branch_id, data.scope.user_id))
      throw new Error("Checkout scope mismatch");
    return data.receipt_summary;
  }

  async ask(
    question: string,
    locale: string,
    conversation?: string,
    localPdf = false,
    receiptContext?: string,
    cartReview?: string,
    model?: ModelChoice,
    check?: BasketCheck,
    movementItemId?: string,
    checkoutDraft?: { branch_id: string; lines_text: string },
  ) {
    const reply = z.object({ data: z.preprocess(checkTurn, turn) }).parse(
      await this.request("/ask", {
        question,
        conversation_id: conversation,
        receipt_context: receiptContext,
        cart_review: check || movementItemId ? undefined : cartReview,
        checkout_draft:
          check || movementItemId || cartReview ? undefined : checkoutDraft,
        movement_item_id: movementItemId,
        basket_selection: check,
        ...modelFields(model),
        client: {
          surface: "mobile",
          platform: Platform.OS,
          ...(Platform.OS === "android" || Platform.OS === "ios"
            ? { platformVersion: String(Platform.Version) }
            : {}),
          local_pdf: localPdf,
          local_xlsx: true,
          refund_conditions: true,
          locale,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        },
      }).catch((error) => {
        if (error instanceof ApiError && error.salePicker && error.detail) {
          return {
            data: {
              answer: error.detail,
              conversation_id: conversation,
              item_picker: error.salePicker,
            },
          };
        }
        throw error;
      }),
    ).data;
    const follow = reply.cart_item_choice ?? reply.split_amounts;
    if (
      follow &&
      (!cartReview ||
        follow.review !== cartReview ||
        !conversation ||
        reply.conversation_id !== conversation ||
        reply.cash_review ||
        (reply.cart_item_choice && reply.split_amounts) ||
        reply.intent !==
          (reply.cart_item_choice
            ? "cart_item_choice"
            : "split_payment_amounts"))
    )
      throw new ApiError("assistChangedSale", 409);
    if (
      reply.sale_review ||
      reply.quotation_review ||
      reply.intent === "sale_draft_action"
    )
      this.checkedQuote(reply);
    if (reply.purchase_return_token) this.checkedSupplierReturn(reply);
    if (reply.purchase_review) this.checkedPurchase(reply);
    return reply;
  }
  private checkedQuote(reply: AssistTurn, recovery = false) {
    try {
      return verifyQuotation(
        reply,
        (branch, user) => this.api.matchesOperator(branch, user),
        recovery,
      );
    } catch {
      throw new ApiError("assistUnverifiedDraft", 409);
    }
  }
  async recoverQuotation(
    reply: AssistTurn,
  ): Promise<Awaited<ReturnType<MobileAssist["confirm"]>>> {
    const review = this.checkedQuote(turn.parse(reply), true);
    return savedQuotation(
      await this.request("/actions/" + review.id),
      review.id,
      true,
    );
  }
  async printReceipt(
    receipt: NonNullable<AssistTurn["receipt_print"]>,
    confirmed: boolean,
  ) {
    if (!receipt.requestId) throw new ApiError("invalidServer");
    const data = z
      .object({
        data: z.object({
          id,
          confirmationRequired: z.boolean(),
          status: printState.optional(),
        }),
      })
      .parse(
        await this.request("/receipts/" + id.parse(receipt.id) + "/print", {
          destination: "till",
          requestId: id.parse(receipt.requestId),
          confirmed,
        }),
      ).data;
    if (data.id !== receipt.id || (!data.confirmationRequired && !data.status))
      throw new ApiError("invalidServer");
    return data.status;
  }
  async printStatus(receipt: NonNullable<AssistTurn["receipt_print"]>) {
    const path =
      "/receipts/" +
      id.parse(receipt.id) +
      "/print/" +
      id.parse(receipt.requestId);
    const { data } = z
      .object({ data: z.object({ id, status: printState }) })
      .parse(await this.request(path));
    if (data.id !== receipt.id) throw new ApiError("invalidServer");
    return data.status;
  }
  async cancelCheckout(reply: AssistTurn) {
    const checked = turn.parse(reply);
    const data = await this.request(
      "/cash-sales/" + id.parse(checked.cash_review) + "/cancel",
      { revision: checked.revision ?? 0 },
    );
    z.object({ data: z.object({ cancelled: z.literal(true) }) }).parse(data);
  }
  private checkedSupplierReturn(reply: AssistTurn, recovery = false) {
    try {
      return verifySupplierReturn(
        reply,
        (branch, user) => this.api.matchesOperator(branch, user),
        recovery,
      );
    } catch {
      throw new ApiError("assistUnverifiedDraft", 409);
    }
  }
  async recoverSupplierReturn(
    reply: AssistTurn,
  ): Promise<Awaited<ReturnType<MobileAssist["confirm"]>>> {
    const expected = this.checkedSupplierReturn(turn.parse(reply), true);
    return savedSupplierReturn(
      await this.request("/actions/" + expected.action),
      expected,
      true,
    );
  }
  async reviewBudget(
    plan: Plan,
    branch: string,
    values: string[],
  ): Promise<AssistTurn> {
    const selection = [...values];
    const response = await this.request(
      "/actions/draft",
      budgetRequest(plan, branch, selection),
    );
    try {
      const { data } = z
        .object({
          data: z.object({
            token: z.string(),
            id,
            payload: z.unknown(),
          }),
        })
        .parse(response);
      const signed = budgetEnvelope(
        data.token,
        "purchase_order",
        data.id,
        (outlet, user) =>
          outlet === branch && this.api.matchesOperator(outlet, user),
        false,
      );
      if (JSON.stringify(signed.payload) !== JSON.stringify(data.payload))
        throw Error("invalidServer");
      const orders = matchDraft(plan, selection, signed.payload);
      const preview = turn.parse({
        answer: orders.map((o) => o.supplier_name).join(", "),
        purchase_action_id: data.id,
        purchase_review: data.token,
        purchase_groups: orders,
        purchase_order_count: orders.length,
      });
      this.checkedPurchase(preview);
      return preview;
    } catch {
      throw new ApiError("assistUnverifiedDraft", 409);
    }
  }
  private checkedPurchase(reply: AssistTurn, recovery = false) {
    try {
      return verifyPurchase(
        reply,
        (branch, user) => this.api.matchesOperator(branch, user),
        recovery,
      );
    } catch {
      throw new ApiError("assistUnverifiedDraft", 409);
    }
  }
  async cancelReview(reply: AssistTurn, checkOnly = false) {
    const checked = turn.parse(reply);
    const purchase = !!checked.purchase_review;
    const action = purchase
      ? this.checkedPurchase(checked, checkOnly)
      : this.checkedQuote(checked, checkOnly).id;
    const path = "/actions/" + action;
    const identity = z.object({
      id: z.literal(action),
      type: z.literal(purchase ? "purchase_order" : "sale_draft"),
      status: z.literal("cancelled"),
    });
    if (!checkOnly) {
      const token = purchase ? checked.purchase_review : checked.sale_review;
      try {
        const result = await this.request(path + "/cancel", { token });
        z.object({ data: identity.strict() }).parse(result);
        return;
      } catch (error) {
        if (error instanceof ApiError && [401, 403].includes(error.status))
          throw error;
      }
    }
    // A lost reply is not evidence of cancellation. Require every step
    // to remain unsaved and the review to be permanently closed.
    const count = purchase ? checked.purchase_order_count! : 1;
    const result = await this.request(path);
    z.object({
      data: identity.extend({
        expected: z.literal(count),
        remaining: z.literal(count),
        saved: z.tuple([]),
        resumable: z.literal(false),
        reopenable: z.literal(false).optional(),
      }),
    }).parse(result);
  }
  async purchaseHistory(branch: string, before?: string, unfinished = true) {
    const cursor = before ? "&before=" + id.parse(before) : "";
    const result = await this.request(
      "/actions?type=purchase_order&unfinished=" +
        (unfinished ? "1" : "0") +
        cursor,
    );
    const page = z
      .object({ data: z.object({ workflow_history: purchasePage }) })
      .parse(result).data.workflow_history;
    if (page.branch_id !== branch || page.unfinished !== unfinished)
      throw new ApiError("invalidServer");
    return page;
  }
  async orderProgress(action: string) {
    return readProgress(
      await this.request("/actions/" + id.parse(action)),
      action,
    );
  }
  async prepareOrderHistory(state: SavedProgress) {
    if (!state.reviewable) throw new ApiError("assistUnverifiedDraft");
    const response = await this.request(
      "/actions/" + id.parse(state.id) + "/resume",
      { reopen: state.reopen },
    );
    return readReview(response, state, (branch, user) =>
      this.api.matchesOperator(branch, user),
    );
  }
  async saveOrderHistory(state: SavedProgress, review: FreshReview) {
    recheckReview(state, review, (branch, user) =>
      this.api.matchesOperator(branch, user),
    );
    await this.request("/actions/confirm", { token: review.token });
  }
  async purchaseProgress(reply: AssistTurn) {
    const action = this.checkedPurchase(turn.parse(reply), true);
    const response = await this.request("/actions/" + action);
    const count = reply.purchase_order_count!;
    const state = z
      .object({ data: z.object({ status: z.string() }) })
      .parse(response);
    if (state.data.status === "completed")
      return { complete: savedPurchase(response, action, count, true) };
    return { partial: partialPurchase(response, action, count) };
  }
  async reviewRemaining(reply: AssistTurn, progress: PurchaseProgress) {
    const action = this.checkedPurchase(turn.parse(reply), true);
    const response = await this.request("/actions/" + action + "/resume", {
      reopen: false,
    });
    const { data } = z
      .object({ data: z.object({ token: z.string() }) })
      .parse(response);
    checkRemaining(
      reply.purchase_review!,
      action,
      progress,
      data.token,
      (branch, user) => this.api.matchesOperator(branch, user),
    );
    return data.token;
  }
  async approveRemaining(reply: AssistTurn, progress: PurchaseProgress) {
    const action = this.checkedPurchase(turn.parse(reply), true);
    checkRemaining(
      reply.purchase_review!,
      action,
      progress,
      progress.token!,
      (branch, user) => this.api.matchesOperator(branch, user),
    );
    await this.request("/actions/confirm", { token: progress.token });
  }
  async recoverPurchase(
    reply: AssistTurn,
  ): Promise<Awaited<ReturnType<MobileAssist["confirm"]>>> {
    const action = this.checkedPurchase(turn.parse(reply), true);
    return savedPurchase(
      await this.request("/actions/" + action),
      action,
      reply.purchase_order_count!,
      true,
    );
  }
  async cancelProposal(reply: AssistTurn) {
    const checked = turn.parse(reply);
    if (
      !checked.proposal ||
      checked.purchase_return_token ||
      checked.purchase_review ||
      checked.cash_review ||
      checked.sale_review ||
      checked.setting_review ||
      checked.kitchen_review
    )
      throw new ApiError("invalidServer");
    const response = await this.request(
      "/reviews/" + checked.proposal + "/cancel",
      {},
    );
    return z
      .object({
        data: z.object({
          state: z.literal("cancelled"),
          answer: z.string().trim().min(1),
        }),
      })
      .parse(response).data;
  }
  async confirm(reply: AssistTurn, tender?: string) {
    const checked = turn.parse(reply);
    if (
      checked.sale_review ||
      checked.quotation_review ||
      checked.intent === "sale_draft_action"
    )
      this.checkedQuote(checked);
    if (!validCataloguePreview(checked)) throw new ApiError("invalidServer");
    let path: string;
    let body = {};
    let method: "PATCH" | undefined;
    if (
      checked.proposal &&
      (checked.cash_review ||
        checked.sale_review ||
        checked.setting_review ||
        checked.kitchen_review ||
        checked.purchase_review)
    )
      throw new ApiError("invalidServer");
    const supplierReturn = checked.purchase_return_token
      ? this.checkedSupplierReturn(checked)
      : undefined;
    if (supplierReturn) {
      path = "/actions/confirm";
      body = { token: checked.purchase_return_token };
    } else if (checked.purchase_review) {
      this.checkedPurchase(checked);
      path = "/actions/confirm";
      body = { token: checked.purchase_review };
    } else if (checked.cash_review) {
      path = "/cash-sales/" + checked.cash_review + "/confirm";
      if (checked.receipt_summary?.split_draft)
        throw new ApiError("assistResumePayment");
      const preview = tenderPreview(checked.receipt_summary, tender);
      if (preview?.problem) throw new Error(preview.problem);
      body = {
        revision: checked.revision ?? 0,
        ...(preview ? { cash_received: preview.amount } : {}),
      };
    } else if (checked.proposal) {
      path = "/reviews/" + checked.proposal + "/confirm";
      if (checked.catalog_kind === "bundle") {
        const approval = bundleApproval(checked);
        if (!approval) throw new ApiError("invalidServer");
        body = approval;
      } else if (checked.catalog_kind === "merge_items") {
        const approval = mergeApproval(checked);
        if (!approval) throw new ApiError("invalidServer");
        body = approval;
      } else if (
        checked.catalog_kind === "restore" ||
        checked.catalog_kind === "archive"
      ) {
        body = {
          review_id: checked.proposal,
          catalog_branch: checked.catalog_branch,
          availability_review: checked.availability_review,
        };
      } else if (checked.review_details) body = { review_id: checked.proposal };
    } else if (checked.sale_review) {
      path = "/actions/confirm";
      body = { token: checked.sale_review };
    } else if (checked.setting_review) {
      path = "/" + checked.setting_review.route;
      body = checked.setting_review.payload;
      method = "PATCH";
    } else throw new Error("invalidServer");
    const response = await this.request(path, body, method);
    const saved = z
      .object({
        data: z.object({
          answer: z.string().optional(),
          intent: z.string().optional(),
          catalog_branch: id.optional(),
          confirmed_review: id.optional(),
          outcome: z.unknown().optional(),
          available_for_sale: z.boolean().optional(),
          catalog_kind: z.string().optional(),
          categoryId: id.optional(),
          ...reportFields,
          itemId: id.nullish(),
          taxId: id.nullish(),
          sales_id: id.optional(),
          sale_number: z.union([z.string(), z.number()]).optional(),
          cash_received: z.number().finite().optional(),
          change_due: z.number().finite().optional(),
          output: z
            .object({
              purchase_id: id.optional(),
              return_id: id.optional(),
              quotation: z
                .object({ quote_id: z.union([z.string(), z.number()]) })
                .optional(),
              purchase_orders: z
                .array(z.object({ po_id: z.union([z.string(), z.number()]) }))
                .optional(),
            })
            .optional(),
        }),
      })
      .parse(
        supplierReturn
          ? { data: savedSupplierReturn(response, supplierReturn) }
          : checked.sale_review
            ? { data: savedQuotation(response, checked.quotation_draft_id!) }
            : checked.purchase_review
              ? {
                  data: savedPurchase(
                    response,
                    checked.purchase_action_id!,
                    checked.purchase_order_count!,
                  ),
                }
              : response,
      ).data;
    if (
      (checked.catalog_kind === "restore" ||
        checked.catalog_kind === "archive") &&
      (saved.confirmed_review !== checked.proposal ||
        saved.catalog_branch !== checked.catalog_branch ||
        saved.intent !== "catalog_saved" ||
        !saved.answer?.trim() ||
        saved.catalog_kind !== checked.catalog_kind ||
        saved.itemId !== checked.availability_review?.itemId ||
        saved.available_for_sale !== (checked.catalog_kind === "restore"))
    )
      throw new ApiError("invalidServer");
    if (checked.catalog_kind === "bundle" && !verifiedBundle(checked, saved))
      throw new ApiError("invalidServer");
    if (
      checked.catalog_kind === "merge_items" &&
      !verifiedMerge(checked, saved)
    )
      throw new ApiError("invalidServer");
    if (
      checked.proposal &&
      saved.catalog_branch &&
      saved.catalog_branch !== checked.catalog_branch
    )
      throw new ApiError("invalidServer");
    if (checked.review_details) {
      const kind = checked.catalog_kind;
      // A concurrent item creation can return the existing item instead.
      const existing =
        kind === "create" &&
        saved.intent === "catalog_existing" &&
        (!saved.catalog_kind || saved.catalog_kind === kind);
      const applied =
        saved.catalog_kind === kind && saved.intent === "catalog_saved";
      if (!existing && !applied) throw new ApiError("invalidServer");
      if ((kind === "price" || kind === "create") && !saved.itemId)
        throw new ApiError("invalidServer");
      if (kind === "category" && !saved.categoryId)
        throw new ApiError("invalidServer");
      if (
        saved.confirmed_review !== checked.proposal ||
        saved.catalog_branch !== checked.catalog_branch
      )
        throw new ApiError("invalidServer");
    }
    if (checked.proposal && !saved.answer?.trim())
      throw new ApiError("invalidServer");
    if (checked.cash_review && !saved.sales_id)
      throw new ApiError("invalidServer");
    return saved;
  }
  async tax(idToRead: string) {
    const tax = z
      .object({ data: taxDetails })
      .parse(await this.request("/tax-rates/" + id.parse(idToRead))).data;
    if (tax._id !== idToRead) throw new ApiError("invalidServer");
    return tax;
  }
  async item(idToRead: string) {
    const item = z
      .object({ data: itemDetails })
      .parse(await this.request("/catalog/" + id.parse(idToRead))).data;
    if (item._id !== idToRead) throw new ApiError("invalidServer");
    return item;
  }
  async previewCsv(kind: CsvKind, data: string, rowNumbers?: number[]) {
    return z
      .object({
        data: z.object({
          review: id,
          kind: z.literal(kind),
          answer: z.string(),
          priceRows: z
            .array(
              z.object({
                row: z.number().int().positive(),
                sku: z.string().min(1),
                name: z.string(),
                before: z.number().finite().nullable(),
                after: z.number().finite(),
              }),
            )
            .min(1)
            .max(500)
            .optional(),
          changes: importRows.optional(),
        }),
      })
      .parse(
        await this.request("/files/preview", {
          extension: "csv",
          data,
          rowNumbers,
        }),
      ).data;
  }
  async previewCashLines(lines: string) {
    return z
      .object({
        data: z.object({ answer: z.string().min(1), cash_review: id }),
      })
      .parse(await this.request("/cash-sales/preview", { lines_text: lines }))
      .data;
  }
  async reviewKitchenLines(lines: string) {
    const row = z.object({
      item_name: z.string().min(1),
      qty: z.number().positive(),
    });
    return z
      .object({ data: z.object({ lines: z.array(row).min(1).max(30) }) })
      .parse(
        await this.request("/restaurant/review-lines", { lines_text: lines }),
      ).data.lines;
  }
  async kitchenTables() {
    return z
      .object({
        data: z.object({
          tables: z.array(z.object({ id, name: z.string().min(1) })),
        }),
      })
      .parse(await this.request("/restaurant/tables")).data.tables;
  }
  async prepareKitchenTicket(destination: string, lines: string) {
    return z
      .object({
        data: z.object({
          review: id,
          destination: z.string(),
          table: z.string(),
          lines: z
            .array(
              z.object({ item_name: z.string(), qty: z.number().positive() }),
            )
            .min(1),
        }),
      })
      .parse(
        await this.request("/restaurant/tickets/preview", {
          destination,
          lines_text: lines,
        }),
      ).data;
  }
  async sendKitchenTicket(review: string) {
    return z
      .object({ data: z.object({ sale_id: id, sales_id: z.string() }) })
      .parse(
        await this.request(
          "/restaurant/tickets/" + id.parse(review) + "/confirm",
          {},
        ),
      ).data;
  }
  async previewDocumentDraft(
    type: "purchase_order" | "sale_draft",
    lines: string,
  ) {
    const result = z
      .object({
        data: z.object({
          token: z
            .string()
            .min(1)
            .max(type === "purchase_order" ? 2 * 1024 * 1024 : 16384),
          id: id.optional(),
          type: z.string().optional(),
          expires_at: z.string().optional(),
          payload: z.unknown(),
        }),
      })
      .parse(
        await this.request("/actions/draft", {
          type,
          payload: { source: "document", lines_text: lines },
        }),
      ).data;
    if (type === "purchase_order") {
      const orders = documentOrders(
        z.object({ orders: z.unknown() }).parse(result.payload).orders,
      );
      this.checkedPurchase({
        answer: "",
        purchase_action_id: result.id,
        purchase_review: result.token,
        purchase_groups: orders,
        purchase_order_count: orders.length,
      });
      return {
        token: result.token,
        purchaseGroups: orders,
        purchaseActionId: result.id,
        groups: orders.map((order) => ({
          name: order.supplier_name,
          lines: order.items.map(
            (row, index) =>
              row.qty_ordered +
              " × " +
              row.item_name +
              " @ " +
              row.unit_cost +
              " = " +
              (order.line_totals_cents[index]! / 100).toFixed(2),
          ),
          total: order.order_total_cents / 100,
        })),
      };
    }
    const review = quotationReview.parse(result);
    const quotation = {
      intent: "sale_draft_action",
      quotation_draft_id: review.id,
      quotation_review: review,
      sale_review: result.token,
    };
    this.checkedQuote({ ...quotation, answer: "" });
    const quote = review.payload;
    return {
      quotation,
      token: result.token,
      groups: [
        {
          name: quote.customer_name,
          lines: quotationLines(quote).map(
            ({ item, amount }) =>
              item.qty +
              " × " +
              item.item_name +
              " @ " +
              item.unit_price +
              " = " +
              amount.toFixed(2),
          ),
          total: quote.total,
        },
      ],
    };
  }
  async previewItemPhoto(target: string, data: string) {
    return z
      .object({
        data: z.object({
          kind: z.literal("photo"),
          review: id,
          answer: z.string(),
        }),
      })
      .parse(
        await this.request("/files/preview", {
          extension: "png",
          target,
          data,
        }),
      ).data;
  }
  async recoverImport(review: string) {
    return z
      .object({
        data: z.object({
          review: z.literal(id.parse(review)),
          kind: z.literal("import"),
          invoice: z.boolean(),
          changes: importRows,
          answer: z.string().min(1),
          recovery: z.enum(["rows", "audit"]),
        }),
      })
      .parse(await this.request("/files/" + review + "/recovery")).data;
  }
  async applyFile(review: string) {
    return z
      .object({ data: z.object({ answer: z.string() }) })
      .parse(await this.request("/files/" + id.parse(review) + "/confirm", {}))
      .data.answer;
  }
  async support(
    email: string,
    detail: string,
    conversation: string | undefined,
    exchange: string | undefined,
    transcript?: string,
  ) {
    return z
      .object({
        data: z.object({ reference: z.string().regex(/^[A-Z0-9-]{1,32}$/i) }),
      })
      .parse(
        await this.request("/support", {
          email: email.trim(),
          detail: detail.trim(),
          ...(transcript === undefined
            ? { include_chat: false }
            : {
                conversation_id: conversation,
                exchange_id: exchange,
                transcript,
              }),
        }),
      ).data.reference;
  }
  async rate(exchange: string, helpful: boolean, note = "") {
    const response = await this.request(
      "/exchanges/" + z.string().uuid().parse(exchange) + "/rating",
      {
        rating: helpful ? "helpful" : "not_helpful",
        note: helpful ? "" : note.trim(),
      },
    );
    return (
      z
        .object({
          data: z.object({ rating: z.enum(["helpful", "not_helpful"]) }),
        })
        .parse(response).data.rating === "helpful"
    );
  }
}
