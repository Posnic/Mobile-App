import { detailLabel } from "../domain/display";
import React, { useState } from "react";
import { View, Keyboard } from "react-native";
import { ApiError, PosnicApi, type ServerReceipt } from "../services/api";
import type { Item, Line } from "../domain/types";
import { normalizeDigits, totals } from "../domain/money";
type Quote = Awaited<ReturnType<PosnicApi["returnPreview"]>>;
type Render = React.ReactNode;
interface Props {
  snapshotVersion: string;
  search?: (q: string) => Promise<Item[]>;
  receipt: ServerReceipt;
  invalidateResults: () => void;
  base: string;
  t: (key: string) => string;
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
  invalidateResults,
  search,
  snapshotVersion,
  base,
  t,
  run,
  money,
  help,
  button,
  field,
}: Props) {
  const [exchanging, setExchanging] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Item[]>([]);
  const [basket, setBasket] = useState<Line[]>([]);
  const [searched, setSearched] = useState(false);
  function balance(price: number, cash: number) {
    const due = price - cash;
    return due === 0
      ? t("exchangeEven")
      : (due > 0 ? t("exchangeCollect") + " · " : t("exchangePay") + " · ") +
          money(Math.abs(due));
  }
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<
    Record<string, { value: string; damaged: boolean }>
  >({});
  const [reason, setReason] = useState("");
  const [quote, setQuote] = useState<Quote>();
  const [pin, setPin] = useState("");
  const [exchangeSaved, setExchangeSaved] = useState(false);
  const [done, setDone] = useState("");
  const [uncertain, setUncertain] = useState(false);
  const [pending, setPending] = useState(receipt.pendingRefund);
  const [missingReference, setMissingReference] = useState(false);
  const digital = receipt.method !== "cash";
  if (!receipt.returnJournal || !receipt.returnIds) {
    // A review can outlive return access or a change of gateway. Keep the
    // warning visible without granting any action on the old review.
    if (receipt.pendingRefund)
      return (
        <>
          {receipt.pendingRefund.replacement && help(t("exchangeWait"))}
          {help(t("refundCheckWarning"))}
          {digital && help(t("refundSafety"))}
        </>
      );
    return receipt.method === "cash" || receipt.verifiedUpi
      ? help(t("refundAtTill"))
      : null;
  }
  const labels = {
    start: t(digital ? "returnOriginal" : "cashReturnStart"),
    reason: t("refundReason"),
    preview: t(digital ? "refundReview" : "reviewCash"),
    confirm: t(digital ? "refundConfirm" : "confirmCash"),
    cancel: t("cancel"),
    damaged: t("keepDamaged"),
    restock: t("returnStock"),
    check: t(digital ? "refundSafety" : "refundCheckWarning"),
    saved: t(digital ? "refundSaved" : "cashSaved"),
    retry: t(digital ? "refundCheck" : "refundRetry"),
  };
  // Preserve original receipt quantities for display. Only the scoped till
  // balance can tell us what is still eligible after a previous return.
  const prior = receipt.returnIds.length > 0;
  const lines = receipt.lines.flatMap((line) => {
    if (!line.returnKey || !Number.isSafeInteger(line.quantity)) return [];
    const quantity = line.returnableQuantity ?? (prior ? 0 : line.quantity);
    return quantity > 0 && quantity <= line.quantity
      ? [{ ...line, quantity }]
      : [];
  });
  function accept(
    outcome: Awaited<ReturnType<PosnicApi["returnConfirm"]>>,
    review: {
      replacement?: Quote["replacement"];
      review: string;
      amount: number;
      digital?: number;
      cash?: number;
    },
  ) {
    // A confirm may have posted even when the provider is still settling.
    // Keep the outcome visible but never reopen the stale search result.
    invalidateResults();
    // A payment ID is not a refund receipt. Keep the same review available
    // for status checks without directing staff to pay cash prematurely.
    const unverified =
      outcome.status === "processed" &&
      !!outcome.digital &&
      !/^rfnd_[a-zA-Z0-9]+$/.test(outcome.reference ?? "");
    if (review.replacement || outcome.replacement) {
      if (
        !review.replacement ||
        review.replacement.receipt !== outcome.replacement?.receipt ||
        review.replacement.total !== outcome.replacement.total ||
        outcome.cash !== (review.cash ?? review.amount) ||
        outcome.digital !== (review.digital ?? 0)
      )
        throw Error("invalidServer");
      if (outcome.status === "processed" && !unverified) {
        setPending(undefined);
        setExchangeSaved(true);
        setDone(
          [
            t("exchangeSaved"),
            balance(outcome.replacement.total, outcome.cash!),
            outcome.returnId,
            outcome.replacement.receipt,
            outcome.digital
              ? "UPI · " +
                t("refundSaved") +
                " · " +
                money(outcome.digital) +
                " · " +
                outcome.reference
              : "",
          ]
            .filter(Boolean)
            .join("\n"),
        );
        return;
      }
      if (!digital) throw Error("invalidServer");
    }
    if (digital) {
      if (
        review.digital !== outcome.digital ||
        review.cash !== outcome.cash ||
        !outcome.status
      )
        throw Error("invalidServer");
      if (outcome.status !== "processed" || unverified) {
        setMissingReference(unverified);
        setPending({
          review: review.review,
          replacement: review.replacement,
          amount: review.amount,
          digital: outcome.digital!,
          cash: outcome.cash!,
        });
        setUncertain(outcome.status === "review");
        return;
      }
      setPending(undefined);
      setDone(
        t("refundSaved") +
          " · " +
          outcome.returnId +
          (outcome.digital
            ? " · UPI " + money(outcome.digital) + " · " + outcome.reference
            : "") +
          (outcome.cash
            ? " · " +
              t("returnCashAmount").replace("{amount}", money(outcome.cash))
            : ""),
      );
    } else setDone(outcome.returnId);
  }
  if (pending)
    return (
      <>
        {pending.replacement && help(t("exchangeWait"))}
        {missingReference
          ? help(t("refundCheckWarning"))
          : uncertain
            ? help(t("refundFailed"))
            : !pending.replacement &&
              help(t("refundWait") + " · " + money(pending.digital))}
        {digital && help(t("refundSafety"))}
        {button(
          pending.replacement ? t("exchangeCheck") : t("refundCheck"),
          () =>
            void run(async () =>
              accept(
                await new PosnicApi(base).returnConfirm(
                  pending.review,
                  pending.amount,
                  undefined,
                  digital,
                  pending.replacement?.receipt,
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
  if (done && (digital || exchangeSaved)) return <>{help(done)}</>;
  if (done)
    return (
      <>{help(labels.saved + " · " + money(quote!.amount) + " · " + done)}</>
    );
  const linked = receipt.returnIds.length
    ? help(
        receipt.returnIds
          .map((id) => t("returnAmount") + " · " + id)
          .join("\n"),
      )
    : null;
  if (
    prior &&
    receipt.lines.some((l) => l.returnKey && l.returnableQuantity === undefined)
  )
    return (
      <>
        {linked}
        {help(t("serverUpgrade"))}
      </>
    );
  if (
    !lines.length ||
    new Set(lines.map((l) => l.returnKey)).size !== lines.length
  )
    return <>{linked ?? help(t("refundAtTill"))}</>;
  if (!open)
    return (
      <>
        {linked}
        {button(labels.start, () => setOpen(true), false, false, "return-open")}
        {search &&
          button(
            t("exchangeStart"),
            () => {
              setOpen(true);
              setExchanging(true);
            },
            false,
            false,
            "exchange-open",
          )}
      </>
    );
  const cancel = button(labels.cancel, () => {
    setPin("");
    setQuote(undefined);
    setOpen(false);
    setExchanging(false);
    setBasket([]);
    setQuery("");
    setResults([]);
    setSearched(false);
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
                (i.quickSale
                  ? ""
                  : " · " + (i.damaged ? labels.damaged : labels.restock)),
            )}
          </View>
        ))}
        {digital &&
          help(
            "UPI · " +
              money(quote.digital ?? 0) +
              " · " +
              t("cash") +
              " · " +
              money(quote.cash ?? 0),
          )}
        {quote.replacement && (
          <>
            {help(t("returnAmount") + " · " + money(quote.amount))}
            {help(t("replacement") + " · " + money(quote.replacement.total))}
            {quote.replacement.items.map((i, n) => (
              <View key={n}>{help(i.name + " × " + i.quantity)}</View>
            ))}
            {help(balance(quote.replacement.total, quote.cash ?? quote.amount))}
            {digital && help(t("exchangeDigital"))}
          </>
        )}
        {quote.managerRequired &&
          field(
            t("managerApprovalPin"),
            pin,
            (v) => setPin(normalizeDigits(v).replace(/\D/g, "").slice(0, 8)),
            { secret: true, numeric: true, testID: "refund-pin" },
          )}
        {uncertain &&
          help(quote.replacement ? t("exchangeWait") : labels.check)}
        {button(
          quote.replacement
            ? uncertain
              ? t("exchangeCheck")
              : t("exchangeConfirm")
            : (uncertain ? labels.retry : labels.confirm) +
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
                  quote.replacement?.receipt,
                );
                accept(outcome, quote);
              } catch (error) {
                invalidateResults();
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
              l.name +
                (l.quickSale ? " · " + money(l.price) : "") +
                " (0–" +
                l.quantity +
                ")",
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
              button(current.damaged ? labels.damaged : labels.restock, () =>
                setDraft({
                  ...draft,
                  [key]: { ...current, damaged: !current.damaged },
                }),
              )}
          </View>
        );
      })}
      {exchanging && search && (
        <>
          {field(
            t("replacementFind"),
            query,
            (v) => {
              setQuery(v);
              setResults([]);
              setSearched(false);
            },
            { testID: "exchange-query" },
          )}
          {button(
            t("replacementSearch"),
            () =>
              void run(async () => {
                const found = await search(query.trim());
                setSearched(true);
                setResults(
                  found.filter(
                    (i) =>
                      i.active &&
                      !i.requiresConfiguration &&
                      !i.groups &&
                      i.quantityScale !== 1000 &&
                      i.price > 0,
                  ),
                );
              }),
            false,
            false,
            "exchange-search",
          )}
          {searched && !results.length && help(t("replacementNone"))}
          {results.map((i) => (
            <View key={i.id}>
              {button(
                "+ " + detailLabel(i.name, i.code, money(i.price)),
                () => {
                  setBasket((prev) =>
                    prev.some((l) => l.itemId === i.id)
                      ? prev.map((l) =>
                          l.itemId === i.id
                            ? { ...l, quantity: l.quantity + 1 }
                            : l,
                        )
                      : [
                          ...prev,
                          {
                            id: i.id,
                            itemId: i.id,
                            name: i.name,
                            price: i.price,
                            quantity: 1,
                            taxBps: i.taxBps,
                            taxInclusive: i.taxInclusive,
                          },
                        ],
                  );
                },
                false,
                false,
                "exchange-add-" + i.id,
              )}
            </View>
          ))}
          {basket.map((l) => (
            <View key={l.id}>
              {button("− " + l.name + " × " + l.quantity, () =>
                setBasket((prev) =>
                  prev
                    .map((v) =>
                      v.id === l.id ? { ...v, quantity: v.quantity - 1 } : v,
                    )
                    .filter((v) => v.quantity > 0),
                ),
              )}
            </View>
          ))}
          {!!basket.length &&
            help(t("replacement") + " · " + money(totals(basket).total))}
        </>
      )}
      {field(labels.reason, reason, (value) => setReason(value.slice(0, 160)), {
        testID: "return-reason",
      })}
      {button(
        exchanging ? t("exchangePreview") : labels.preview,
        () =>
          void run(async () => {
            Keyboard.dismiss();
            setQuote(
              await new PosnicApi(base).returnPreview(
                receipt,
                selection,
                reason,
                exchanging
                  ? { snapshotVersion, lines: basket, ...totals(basket) }
                  : undefined,
              ),
            );
          }),
        true,
        !valid || (exchanging && !basket.length),
        "return-preview",
      )}
      {cancel}
    </>
  );
}
