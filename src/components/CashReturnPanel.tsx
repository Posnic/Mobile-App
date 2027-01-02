import {
  cashReturnLines,
  validCashSelection,
} from "../services/cashReturnLines";
import { cashPreviewLimit } from "../services/receiptReturns";
import React, { useState } from "react";
import { View, Keyboard } from "react-native";
import { ApiError, PosnicApi, type ServerReceipt } from "../services/api";
import { normalizeDigits, parseQuantity } from "../domain/money";
type Quote = Awaited<ReturnType<PosnicApi["returnPreview"]>>;
type Render = React.ReactNode;
interface Props {
  stockWrite: boolean;
  receipt: ServerReceipt;
  base: string;
  t: (key: string) => string;
  invalidateResults: () => void;
  run: (fn: () => Promise<void>) => Promise<void>;
  money: (n: number) => string;
  help: (text: string) => Render;
  button: (
    label: string,
    onPress: () => void,
    primary?: boolean,
    disabled?: boolean,
    testID?: string,
  ) => Render;
  field: (
    label: string,
    value: string,
    update: (value: string) => void,
    options?: { numeric?: boolean; testID?: string },
  ) => Render;
}
function refundQuantity(value: string, scale = 1) {
  if (!value || /^0+$/.test(value)) return 0;
  if (scale === 1) return /^\d{1,8}$/.test(value) ? Number(value) : NaN;
  try {
    return parseQuantity(value, scale);
  } catch {
    return NaN;
  }
}

export function CashReturnPanel({
  stockWrite,
  receipt,
  base,
  t,
  invalidateResults,
  run,
  money,
  help,
  button,
  field,
}: Props) {
  const [open, setOpen] = useState(false);
  // A cashier can keep typing while a slow preview is in flight.
  const revision = React.useRef(0);
  const [draft, setDraft] = useState<
    Record<string, { value: string; damaged: boolean }>
  >({});
  const [reason, setReason] = useState("");
  const [quote, setQuote] = useState<Quote>();
  const [done, setDone] = useState<{ returnId: string; recovered: boolean }>();
  const [uncertain, setUncertain] = useState(false);
  const [closed, setClosed] = useState(false);
  if (receipt.method !== "cash" || !receipt.returnJournal || !receipt.returnIds)
    return null;
  if (receipt.pendingRefund) return null;
  const canMarkDamaged = stockWrite && receipt.canMarkDamaged === true;
  const labels = {
    damaged: t("keepDamaged"),
    start: t("cashReturnStart"),
    reason: t("refundReason"),
    preview: t("reviewCash"),
    confirm: t("confirmCash"),
    cancel: t("cancel"),
    restock: t("returnStock"),
    check: t("refundCheckWarning"),
    saved: t("cashSaved"),
    retry: t("refundRetry"),
  };
  const lines = cashReturnLines(receipt.lines);
  if (closed)
    return (
      <View accessibilityRole="alert" testID="return-closed">
        {help(t("cashReviewClosed"))}
      </View>
    );
  if (done)
    return (
      <>
        {help(
          labels.saved + " · " + money(quote!.amount) + " · " + done.returnId,
        )}
        {done.recovered &&
          !receipt.recordedCash?.length &&
          help(t("cashHandoverCheck"))}
      </>
    );
  if (!lines.length || (!uncertain && cashPreviewLimit(receipt) <= 0))
    return null;
  if (!open)
    return (
      <>
        {button(labels.start, () => setOpen(true), false, false, "return-open")}
      </>
    );
  const cancel = button(labels.cancel, () => {
    revision.current++;
    setQuote(undefined);
    setOpen(false);
    setDraft({});
    setReason("");
  });
  if (
    quote &&
    !uncertain &&
    !canMarkDamaged &&
    quote.items.some((i) => i.damaged)
  )
    return (
      <>
        {help(labels.damaged + " · " + t("permissionDenied"))}
        {cancel}
      </>
    );
  const selection = lines
    .map((l) => ({
      key: l.returnKey!,
      quantity: refundQuantity(
        draft[l.returnKey!]?.value || "",
        l.quantityScale,
      ),
      damaged: draft[l.returnKey!]?.damaged ?? false,
    }))
    .filter((s) => s.quantity !== 0);
  const byKey = new Map(lines.map((l) => [l.returnKey, l]));
  if (quote)
    return (
      <>
        {help(quote.receipt + " · " + quote.reason)}
        {quote.items.map((i, n) => {
          const line = byKey.get(selection[n]?.key ?? "");
          return (
            <View key={n}>
              {help(
                i.name +
                  (line?.quickSale ? " · " + money(line.price) : "") +
                  " × " +
                  i.quantity +
                  (line?.unit ? " " + line.unit : "") +
                  (i.quickSale
                    ? ""
                    : " · " + (i.damaged ? labels.damaged : labels.restock)),
              )}
            </View>
          );
        })}
        {uncertain && (
          <View accessibilityRole="alert">{help(labels.check)}</View>
        )}
        {button(
          (uncertain ? labels.retry : labels.confirm) +
            " · " +
            money(quote.amount),
          () =>
            void run(async () => {
              invalidateResults();
              try {
                const outcome = await new PosnicApi(base).returnConfirm(
                  quote.review,
                  quote.amount,
                );
                // An older posting cannot acknowledge this handover.
                if (receipt.returnIds?.includes(outcome.returnId)) {
                  setUncertain(true);
                  return;
                }
                setDone({ returnId: outcome.returnId, recovered: uncertain });
              } catch (error) {
                if (
                  error instanceof ApiError &&
                  error.code === "cash_review_closed"
                ) {
                  setClosed(true);
                  return;
                }
                // Keep the original review on incomplete or ambiguous replies.
                setUncertain(true);
                if (
                  error instanceof ApiError &&
                  error.status >= 500 &&
                  error.status < 600
                )
                  return;
                throw error;
              }
            }),
          true,
          false,
          "return-confirm",
        )}
        {!uncertain && cancel}
      </>
    );
  const valid =
    validCashSelection(lines, selection, canMarkDamaged) &&
    reason.trim().length > 0;
  return (
    <>
      {lines.map((l, n) => {
        const key = l.returnKey!;
        const current = draft[key] ?? { value: "", damaged: false };
        const quantity = refundQuantity(current.value, l.quantityScale);
        return (
          <View key={key}>
            {field(
              l.name +
                (l.quickSale ? " · " + money(l.price) : "") +
                " (0–" +
                l.quantity +
                (l.quantityScale && l.unit ? " " + l.unit : "") +
                ")",
              current.value,
              (value) => {
                const v = normalizeDigits(value).replace(/[,\u066b]/g, ".");
                revision.current++;
                setDraft({ ...draft, [key]: { ...current, value: v } });
              },
              { numeric: true, testID: "return-qty-" + n },
            )}
            {(!Number.isFinite(quantity) || quantity > l.quantity) &&
              help(t("invalidQuantity"))}
            {!l.quickSale &&
              quantity > 0 &&
              (canMarkDamaged || current.damaged) && (
                <>
                  {help(current.damaged ? labels.damaged : labels.restock)}
                  {canMarkDamaged
                    ? button(
                        current.damaged ? labels.restock : labels.damaged,
                        () => {
                          revision.current++;
                          setDraft({
                            ...draft,
                            [key]: { ...current, damaged: !current.damaged },
                          });
                        },
                        false,
                        false,
                        "return-condition-" + n,
                      )
                    : help(t("permissionDenied"))}
                </>
              )}
          </View>
        );
      })}
      {field(
        labels.reason,
        reason,
        (value) => {
          revision.current++;
          setReason(value.slice(0, 160));
        },
        {
          testID: "return-reason",
        },
      )}
      {button(
        labels.preview,
        () =>
          void run(async () => {
            Keyboard.dismiss();
            const requested = ++revision.current;
            const preview = await new PosnicApi(base).returnPreview(
              receipt,
              selection,
              reason,
              stockWrite,
            );
            if (requested === revision.current) setQuote(preview);
          }),
        true,
        !valid,
        "return-preview",
      )}
      {cancel}
    </>
  );
}
