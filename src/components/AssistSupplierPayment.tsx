import React, { useRef, useState } from "react";
import { View, Text, TextInput, Pressable } from "react-native";
import { AssistReport } from "./AssistReport";
import { ApiError } from "../services/api";
import type { MobileAssist, AssistTurn } from "../services/mobileAssist";
import {
  supplierInvoice,
  paymentInput,
  type SupplierInvoice,
  type SupplierOutcome,
  type SupplierReview,
} from "../services/assistSupplierPayment";

type Props = {
  reply: AssistTurn;
  api: MobileAssist;
  busy: boolean;
  t: (key: string) => string;
  p: React.ComponentProps<typeof AssistReport>["p"];
  run: (fn: () => Promise<void>) => Promise<void>;
  outcome?: SupplierOutcome;
  record: (o: SupplierOutcome) => void;
  refresh: () => void;
};
export function AssistSupplierPayment({
  reply,
  api,
  busy,
  p,
  t,
  run,
  record,
  outcome,
  refresh,
}: Props) {
  const view = reply.presentations?.[0] ?? reply.presentation;
  const signature = reply.scope?.signature;
  const [selected, select] = useState<SupplierInvoice | undefined>(() =>
    view?.openPayment &&
    view.rows.length === 1 &&
    reply.scope?.selected === view.orderIds?.[0]
      ? supplierInvoice(view, 0, signature, reply.scope?.selected)
      : undefined,
  );
  const [amount, setAmount] = useState(selected?.initial ?? "");
  const [reference, setReference] = useState(selected?.initialReference ?? "");
  const [preview, setPreview] = useState<SupplierReview>();
  const [error, setError] = useState("");
  const submitted = useRef(false);
  // Only this mounted outlet and turn may recheck an unresolved approval.
  const [pending, setPending] = useState<SupplierReview>();
  const [checked, setChecked] = useState(false);
  const action = (
    id: string,
    label: string,
    press: () => void,
    primary = false,
    disabled = false,
  ) => (
    <Pressable
      testID={"supplier-" + id}
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={busy || disabled}
      onPress={press}
      style={({ pressed }) => ({
        minHeight: 46,
        justifyContent: "center",
        padding: 11,
        borderWidth: 1,
        borderRadius: 12,
        borderColor: primary ? p.accent : p.line,
        backgroundColor: primary ? p.accent : p.paper,
        opacity: busy || disabled ? 0.5 : pressed ? 0.75 : 1,
      })}
    >
      <Text
        style={{
          textAlign: "center",
          color: primary ? p.onAccent : p.ink,
          fontWeight: "600",
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
  const open = (invoice?: SupplierInvoice) => {
    select(invoice);
    setReference(invoice?.initialReference ?? "");
    setAmount(invoice?.initial ?? "");
    setError("");
    setPreview(undefined);
  };
  const review = () => {
    if (!selected) return;
    void run(async () => {
      setError("");
      try {
        setPreview(
          await api.reviewSupplierPayment(selected, amount, reference),
        );
      } catch (e) {
        setError(
          e instanceof ApiError && e.detail
            ? e.detail
            : t("supplierReviewMismatch"),
        );
      }
    });
  };
  const confirm = () => {
    if (!preview || submitted.current) return;
    void run(async () => {
      submitted.current = true;
      const { token: discard, ...summary } = preview;
      const result = await api.confirmSupplierPayment(preview);
      setPending(result === "unknown" ? preview : undefined);
      setPreview(undefined);
      record({ verified: result === "verified", summary });
    });
  };
  const recheck = () => {
    const original = pending;
    if (!original || !outcome || outcome.verified) return;
    void run(async () => {
      const result = await api.checkSupplierPayment(original);
      if (result !== "unknown") setPending(undefined);
      setChecked(true);
      record({ verified: result === "verified", summary: outcome.summary });
    });
  };
  const summary = outcome?.summary ?? preview;
  const invoice = summary ?? selected;
  if (!invoice)
    return (
      <AssistReport
        p={p}
        t={t}
        presentation={reply.presentation}
        presentations={reply.presentations}
        rowAction={(v, i) => {
          if (v !== view) return null;
          const choice = supplierInvoice(v, i, signature);
          return choice
            ? action(
                "open-" + choice.id,
                t("supplierRecord"),
                () => open(choice),
                true,
              )
            : null;
        }}
      />
    );
  const pair = (label: string, value: string, strong = false) => (
    <View
      style={{
        flexDirection: "row",
        flexWrap: "wrap",
        justifyContent: "space-between",
        gap: 6,
      }}
    >
      <Text style={{ color: p.muted }}>{t(label)}</Text>
      <Text
        selectable
        style={{
          maxWidth: "100%",
          fontWeight: strong ? "700" : "500",
          color: p.ink,
        }}
      >
        {value}
      </Text>
    </View>
  );
  const field = {
    minHeight: 48,
    fontSize: 16,
    borderWidth: 1,
    borderRadius: 10,
    borderColor: p.line,
    paddingHorizontal: 12,
    color: p.ink,
    backgroundColor: p.paper,
  };
  const money = (v: string) => invoice.currency + " " + v;
  return (
    <View
      testID="supplier-payment"
      style={{
        padding: 14,
        borderRadius: 16,
        borderWidth: 1,
        borderColor: p.line,
        gap: 12,
        backgroundColor: p.paper,
      }}
    >
      <Text style={{ color: p.ink, fontWeight: "700", fontSize: 17 }}>
        {invoice.supplier} · {invoice.invoice}
      </Text>
      {summary ? (
        <>
          {pair("reference", summary.reference)}
          {pair("amount", money(summary.amount), true)}
          {outcome?.verified === false ? null : (
            <>
              {pair("supplierPrevious", money(summary.previous))}
              {summary.credit &&
                pair("supplierReturnCredit", money(summary.credit))}
              {pair("paid", money(summary.paid))}
              <View
                style={{
                  borderTopWidth: 1,
                  borderColor: p.line,
                  paddingTop: 10,
                }}
              >
                {pair("supplierDue", money(summary.due), true)}
              </View>
            </>
          )}
          {outcome ? (
            <>
              <Text
                testID="supplier-result"
                accessibilityRole="alert"
                style={{
                  color: outcome.verified ? p.ink : p.danger,
                  fontWeight: "600",
                }}
              >
                {t(
                  outcome.verified
                    ? "supplierRecorded"
                    : checked
                      ? "supplierStillUnknown"
                      : "supplierUnknown",
                )}
              </Text>
              {!outcome.verified &&
                pending &&
                action("recheck", t("supplierCheckStatus"), recheck, true)}
              {action("refresh", t("refresh"), refresh)}
            </>
          ) : (
            <>
              <Text style={{ color: p.muted, lineHeight: 20 }}>
                {t("supplierNotice")}
              </Text>
              {action(
                "confirm",
                t("supplierRecord") +
                  "\n" +
                  summary.invoice +
                  " · " +
                  money(summary.amount),
                confirm,
                true,
              )}
              {action("edit", t("edit"), () => setPreview(undefined))}
            </>
          )}
        </>
      ) : selected ? (
        <>
          {Number(selected.credit) > 0 &&
            pair("supplierReturnCredit", money(selected.credit))}
          {pair("supplierDue", money(selected.due), true)}
          <Text style={{ color: p.muted, lineHeight: 20 }}>
            {t("supplierNotice")}
          </Text>
          <Text style={{ color: p.ink }}>
            {t("amount")} · {selected.currency}
          </Text>
          <TextInput
            testID="supplier-amount"
            accessibilityLabel={t("amount")}
            editable={!busy}
            keyboardType="decimal-pad"
            style={field}
            value={amount}
            onChangeText={(v) => {
              setAmount(v);
              setError("");
            }}
          />
          <Text style={{ color: p.ink }}>{t("reference")}</Text>
          <TextInput
            testID="supplier-reference"
            accessibilityLabel={t("reference")}
            editable={!busy}
            autoCorrect={false}
            autoCapitalize="none"
            style={field}
            value={reference}
            onChangeText={(v) => {
              setReference(v);
              setError("");
            }}
          />
          {!!error && (
            <Text accessibilityRole="alert" style={{ color: p.danger }}>
              {error}
            </Text>
          )}
          {action(
            "review",
            t("inventoryReview"),
            review,
            true,
            !paymentInput(selected, amount, reference),
          )}
        </>
      ) : null}
      {!outcome && action("cancel", t("cancel"), () => open())}
    </View>
  );
}
