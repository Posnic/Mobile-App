import {
  cashReturnLines,
  validCashSelection,
} from "../services/cashReturnLines";
import { cashPreviewLimit } from "../services/receiptReturns";
import React, { useState } from "react";
import { View, Keyboard } from "react-native";
import { PosnicApi, type ServerReceipt } from "../services/api";
import { normalizeDigits } from "../domain/money";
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
  const [draft, setDraft] = useState<
    Record<string, { value: string; damaged: boolean }>
  >({});
  const [reason, setReason] = useState("");
  const [quote, setQuote] = useState<Quote>();
  const [done, setDone] = useState<{ returnId: string; recovered: boolean }>();
  const [uncertain, setUncertain] = useState(false);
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
  if (done)
    return (
      <>
        {help(
          labels.saved + " · " + money(quote!.amount) + " · " + done.returnId,
        )}
        {done.recovered && help(t("cashHandoverCheck"))}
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
  if (quote)
    return (
      <>
        {help(quote.receipt + " · " + quote.reason)}
        {quote.items.map((i, n) => (
          <View key={n}>
            {help(
              i.name +
                " × " +
                i.quantity +
                (i.quickSale
                  ? ""
                  : " · " + (i.damaged ? labels.damaged : labels.restock)),
            )}
          </View>
        ))}
        {uncertain && help(labels.check)}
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
                setDone({ returnId: outcome.returnId, recovered: uncertain });
              } catch (error) {
                // Keep the original review for a retry only after confirmation fails.
                setUncertain(true);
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
  const selection = lines
    .map((l) => ({
      key: l.returnKey!,
      quantity: Number(draft[l.returnKey!]?.value || 0),
      damaged: draft[l.returnKey!]?.damaged ?? false,
    }))
    .filter((s) => s.quantity !== 0);
  const valid =
    validCashSelection(lines, selection, canMarkDamaged) &&
    reason.trim().length > 0;
  return (
    <>
      {lines.map((l, n) => {
        const key = l.returnKey!;
        const current = draft[key] ?? { value: "", damaged: false };
        return (
          <View key={key}>
            {field(
              l.name + " (0–" + l.quantity + ")",
              current.value,
              (value) => {
                const v = normalizeDigits(value);
                if (/^\d{0,8}$/.test(v))
                  setDraft({ ...draft, [key]: { ...current, value: v } });
              },
              { numeric: true, testID: "return-qty-" + n },
            )}
            {!l.quickSale &&
              Number(current.value) > 0 &&
              (canMarkDamaged || current.damaged) && (
                <>
                  {help(current.damaged ? labels.damaged : labels.restock)}
                  {canMarkDamaged
                    ? button(
                        current.damaged ? labels.restock : labels.damaged,
                        () =>
                          setDraft({
                            ...draft,
                            [key]: { ...current, damaged: !current.damaged },
                          }),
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
      {field(labels.reason, reason, (value) => setReason(value.slice(0, 160)), {
        testID: "return-reason",
      })}
      {button(
        labels.preview,
        () =>
          void run(async () => {
            Keyboard.dismiss();
            setQuote(
              await new PosnicApi(base).returnPreview(
                receipt,
                selection,
                reason,
                stockWrite,
              ),
            );
          }),
        true,
        !valid,
        "return-preview",
      )}
      {cancel}
    </>
  );
}
