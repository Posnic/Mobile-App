import React, { useState } from "react";
import { View, Keyboard } from "react-native";
import { ApiError, PosnicApi, type ServerReceipt } from "../services/api";
import { normalizeDigits } from "../domain/money";
type Quote = Awaited<ReturnType<PosnicApi["returnPreview"]>>;
type Render = React.ReactNode;
interface Props {
  receipt: ServerReceipt;
  base: string;
  locale: string;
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
    options?: { numeric?: boolean; secret?: boolean; testID?: string },
  ) => Render;
}
export function CashReturnPanel({
  receipt,
  base,
  locale,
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
  const [pin, setPin] = useState("");
  const [done, setDone] = useState("");
  const [uncertain, setUncertain] = useState(false);
  const [pending, setPending] = useState(receipt.pendingRefund);
  const digital = receipt.method !== "cash";
  if (!receipt.returnJournal || !receipt.returnIds) return null;
  const labels =
    locale === "ta"
      ? {
          start: "பணத்தைத் திருப்பிக் கொடுக்க",
          reason: "காரணம்",
          preview: "தொகையைச் சரிபார்",
          confirm: "பணத்தைத் திருப்பிக் கொடுப்பதைப் பதிவு செய்",
          cancel: "ரத்து",
          damaged: "சேதம் · இருப்பில் சேர்க்க வேண்டாம்",
          restock: "மீண்டும் இருப்பில் சேர்",
          check:
            "பணம் கொடுக்கும் முன் கடையில் திருப்பிய ரசீதைச் சரிபார்க்கவும்.",
          saved: "பதிவானது",
          retry: "அதே பதிவை மீண்டும் முயற்சி செய்",
        }
      : {
          start: "Return items for cash",
          reason: "Reason for return",
          preview: "Review cash refund",
          confirm: "Record cash refund",
          cancel: "Cancel",
          damaged: "Damaged · keep out of stock",
          restock: "Return to stock",
          check:
            "Confirmation uncertain. Check refund history at the till before handing over cash.",
          saved: "Cash refund recorded",
          retry: "Retry this same refund",
        };
  if (digital)
    Object.assign(labels, {
      start: "Return to original payment",
      preview: "Review refund",
      confirm: "Confirm refund",
      check: "Check the same refund again. Do not return money twice.",
      saved: "Refund processed",
      retry: "Check refund",
    });
  const lines = receipt.lines.filter(
    (l) => l.returnKey && Number.isInteger(l.quantity),
  );
  function accept(
    outcome: Awaited<ReturnType<PosnicApi["returnConfirm"]>>,
    review: { review: string; amount: number; digital?: number; cash?: number },
  ) {
    if (digital) {
      if (
        review.digital !== outcome.digital ||
        review.cash !== outcome.cash ||
        !outcome.status
      )
        throw Error("invalidServer");
      if (outcome.status !== "processed") {
        setPending({
          review: review.review,
          amount: review.amount,
          digital: outcome.digital!,
          cash: outcome.cash!,
        });
        setUncertain(outcome.status === "review");
        return;
      }
      setPending(undefined);
      setDone(
        "Refund processed · " +
          outcome.returnId +
          (outcome.digital
            ? " · UPI " + money(outcome.digital) + " · " + outcome.reference
            : "") +
          (outcome.cash ? " · Return " + money(outcome.cash) + " in cash" : ""),
      );
    } else setDone(outcome.returnId);
  }
  if (pending)
    return (
      <>
        {help(
          uncertain
            ? "Razorpay could not process the refund. Review at the till."
            : "UPI refund pending · " + money(pending.digital),
        )}
        {help("Do not pay the UPI portion in cash or submit a new refund.")}
        {button(
          "Check refund",
          () =>
            void run(async () =>
              accept(
                await new PosnicApi(base).returnConfirm(
                  pending.review,
                  pending.amount,
                  undefined,
                  true,
                ),
                pending,
              ),
            ),
          true,
          false,
          "refund-status",
        )}
      </>
    );
  if (done && digital) return <>{help(done)}</>;
  if (done)
    return (
      <>{help(labels.saved + " · " + money(quote!.amount) + " · " + done)}</>
    );
  const linked = receipt.returnIds.length
    ? help(receipt.returnIds.join(" · "))
    : null;
  if (
    !lines.length ||
    new Set(lines.map((l) => l.returnKey)).size !== lines.length
  )
    return <>{linked}</>;
  if (!open)
    return (
      <>
        {linked}
        {button(labels.start, () => setOpen(true), false, false, "return-open")}
      </>
    );
  const cancel = button(labels.cancel, () => {
    setPin("");
    setQuote(undefined);
    setOpen(false);
    setDraft({});
    setReason("");
  });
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
                " · " +
                (i.damaged ? labels.damaged : labels.restock),
            )}
          </View>
        ))}
        {digital &&
          help(
            "UPI · " +
              money(quote.digital ?? 0) +
              " · Cash · " +
              money(quote.cash ?? 0),
          )}
        {quote.managerRequired &&
          field(
            locale === "ta" ? "மேலாளர் PIN" : "Manager PIN",
            pin,
            (v) => setPin(normalizeDigits(v).replace(/\D/g, "").slice(0, 8)),
            { secret: true, numeric: true, testID: "refund-pin" },
          )}
        {uncertain && help(labels.check)}
        {button(
          (uncertain ? labels.retry : labels.confirm) +
            " · " +
            money(quote.amount),
          () =>
            void run(async () => {
              setPin("");
              try {
                const outcome = await new PosnicApi(base).returnConfirm(
                  quote.review,
                  quote.amount,
                  quote.managerRequired ? pin : undefined,
                  digital,
                );
                accept(outcome, quote);
              } catch (error) {
                setUncertain(
                  !(
                    error instanceof ApiError &&
                    [403, 429].includes(error.status)
                  ),
                );
                throw error;
              }
            }),
          true,
          !!quote.managerRequired && !uncertain && pin.length < 4,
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
    selection.length > 0 &&
    selection.every(
      (s) =>
        Number.isSafeInteger(s.quantity) &&
        s.quantity > 0 &&
        s.quantity <= lines.find((l) => l.returnKey === s.key)!.quantity,
    ) &&
    reason.trim().length > 0;
  return (
    <>
      {linked}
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
            {Number(current.value) > 0 &&
              button(current.damaged ? labels.damaged : labels.restock, () =>
                setDraft({
                  ...draft,
                  [key]: { ...current, damaged: !current.damaged },
                }),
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
