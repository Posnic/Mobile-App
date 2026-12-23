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
  search,
  snapshotVersion,
  base,
  locale,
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
      ? "Even exchange"
      : (due > 0 ? "Collect cash · " : "Return cash · ") + money(Math.abs(due));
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
    review: {
      replacement?: Quote["replacement"];
      review: string;
      amount: number;
      digital?: number;
      cash?: number;
    },
  ) {
    if (review.replacement || outcome.replacement) {
      if (
        !review.replacement ||
        review.replacement.receipt !== outcome.replacement?.receipt ||
        review.replacement.total !== outcome.replacement.total ||
        outcome.cash !== (review.cash ?? review.amount) ||
        outcome.digital !== (review.digital ?? 0)
      )
        throw Error("invalidServer");
      if (outcome.status === "processed") {
        setPending(undefined);
        if (outcome.digital && !outcome.reference) throw Error("invalidServer");
        setExchangeSaved(true);
        setDone(
          [
            "Exchange recorded",
            balance(outcome.replacement.total, outcome.cash!),
            outcome.returnId,
            outcome.replacement.receipt,
            outcome.digital
              ? "UPI refund · " +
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
      if (outcome.status !== "processed") {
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
          pending.replacement
            ? "Check the exchange before handing over cash or goods."
            : uncertain
              ? "Razorpay could not process the refund. Review at the till."
              : "UPI refund pending · " + money(pending.digital),
        )}
        {digital &&
          help("Do not pay the UPI portion in cash or submit a new refund.")}
        {button(
          pending.replacement ? "Check exchange" : "Check refund",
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
        {search &&
          button(
            "Exchange items",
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
        {quote.replacement && (
          <>
            {help("Return · " + money(quote.amount))}
            {help("Replacement · " + money(quote.replacement.total))}
            {quote.replacement.items.map((i, n) => (
              <View key={n}>{help(i.name + " × " + i.quantity)}</View>
            ))}
            {help(balance(quote.replacement.total, quote.cash ?? quote.amount))}
            {digital &&
              help(
                "The UPI portion goes back to the original payment. Take cash for the replacement.",
              )}
          </>
        )}
        {quote.managerRequired &&
          field(
            locale === "ta" ? "மேலாளர் PIN" : "Manager PIN",
            pin,
            (v) => setPin(normalizeDigits(v).replace(/\D/g, "").slice(0, 8)),
            { secret: true, numeric: true, testID: "refund-pin" },
          )}
        {uncertain &&
          help(
            quote.replacement
              ? "Check the exchange before handing over cash or goods."
              : labels.check,
          )}
        {button(
          quote.replacement
            ? uncertain
              ? "Check exchange"
              : "Confirm exchange"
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
      {exchanging && search && (
        <>
          {field(
            "Find replacement",
            query,
            (v) => {
              setQuery(v);
              setResults([]);
              setSearched(false);
            },
            { testID: "exchange-query" },
          )}
          {button(
            "Search products",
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
          {searched &&
            !results.length &&
            help(
              "No matching standard products. Try another name or use the till for custom options and weighed items.",
            )}
          {results.map((i) => (
            <View key={i.id}>
              {button(
                "+ " + i.name + " · " + i.code + " · " + money(i.price),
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
            help("Replacement · " + money(totals(basket).total))}
        </>
      )}
      {field(labels.reason, reason, (value) => setReason(value.slice(0, 160)), {
        testID: "return-reason",
      })}
      {button(
        exchanging ? "Review exchange" : labels.preview,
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
