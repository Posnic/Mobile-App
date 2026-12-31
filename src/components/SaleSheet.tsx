import React, { useState } from "react";
import {
  Modal,
  KeyboardAvoidingView,
  Pressable,
  Text,
  TextInput,
  ScrollView,
  View,
  Platform,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { parseMoney } from "../domain/money";
import type { Details, Policy } from "../domain/saleActions";
export type Panel = "discount" | "note" | "more" | "person" | "remove";
export function SaleSheet({
  initial,
  breakdown,
  item,
  details = {},
  policy,
  t,
  palette: p,
  currency,
  onClose,
  onApply,
  actions,
}: {
  initial: Panel;
  breakdown?: [string, string][];
  item?: string;
  details?: Details;
  policy?: Policy;
  t: (s: string) => string;
  palette: Record<
    "paper" | "accent" | "ink" | "muted" | "line" | "danger" | "onAccent",
    string
  >;
  currency: string;
  onClose: () => void;
  onApply: (d: Details) => Promise<void>;
  actions: Partial<
    Record<
      "quantity" | "price" | "remove" | "addCustomer" | "hold" | "held",
      () => void
    >
  >;
}) {
  const insets = useSafeAreaInsets();
  const discountInput = React.useRef<TextInput>(null);
  // On Android the dialog needs its own window focus before requesting the keypad.
  const waitForDialog = Platform.OS === "android" && initial === "discount";
  const [dialogShown, setDialogShown] = useState(false);
  React.useEffect(() => {
    if (!waitForDialog || !dialogShown) return;
    // Android fires onShow before the slide animation has given the IME its window.
    const timer = setTimeout(() => {
      const field = discountInput.current;
      if (field && !field.isFocused()) field.focus();
    }, 350);
    return () => clearTimeout(timer);
  }, [dialogShown, waitForDialog]);
  const [panel, setPanel] = useState(initial),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const [query, setQuery] = useState(""),
    [index, setIndex] = useState(0);
  const [kind, setKind] = useState(details.discount?.kind ?? "fixed"),
    [value, setValue] = useState(
      details.discount ? String(details.discount.value / 100) : "",
    );
  const [receipt, setReceipt] = useState(details.receiptNote ?? ""),
    [staff, setStaff] = useState(details.staffNote ?? "");
  const people = (policy?.people ?? []).filter((a) =>
    a.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
  );
  const list = React.useRef<ScrollView>(null);
  const rowOffsets = React.useRef(new Map<string, number>());
  const viewport = React.useRef(0);
  const activeId = people[index]?.id;
  React.useEffect(() => {
    if (panel !== "person") return;
    const y = activeId ? rowOffsets.current.get(activeId) : undefined;
    list.current?.scrollTo({
      y: index && y != null ? Math.max(0, y - viewport.current / 2) : 0,
      animated: false,
    });
  }, [activeId, index, panel, query]);
  const save = async (d: Details) => {
    if (busy) return;
    setBusy(true);
    try {
      await onApply(d);
      onClose();
    } catch (e) {
      setError(t(e instanceof Error ? e.message : "unknownError"));
      setBusy(false);
    }
  };
  const button = (
    label: string,
    fn: () => void,
    style: "normal" | "primary" | "danger" = "normal",
  ) => (
    <Pressable
      key={label}
      disabled={busy}
      accessibilityRole="button"
      onPress={fn}
      style={{
        minHeight: 48,
        justifyContent: "center",
        borderRadius: 10,
        paddingHorizontal: 12,
        backgroundColor: style === "primary" ? p.accent : undefined,
      }}
    >
      <Text
        style={{
          fontSize: 16,
          fontWeight: "600",
          color:
            style === "primary"
              ? p.onAccent
              : style === "danger"
                ? p.danger
                : p.accent,
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
  const input = {
    minHeight: 48,
    color: p.ink,
    fontSize: 17,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderRadius: 10,
    borderColor: p.line,
  };
  const heading = item
    ? panel === "discount"
      ? "itemDiscount"
      : panel === "note"
        ? "itemNote"
        : "itemActions"
    : panel === "discount"
      ? "saleDiscount"
      : panel === "person"
        ? "salesperson"
        : panel === "note"
          ? "saleNote"
          : "saleOptions";
  return (
    <Modal
      transparent
      animationType="slide"
      visible
      onShow={waitForDialog ? () => setDialogShown(true) : undefined}
      onRequestClose={() => !busy && onClose()}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        style={{
          flex: 1,
          justifyContent: "flex-end",
          backgroundColor: "#0006",
        }}
      >
        <View
          style={{
            maxHeight: "92%",
            backgroundColor: p.paper,
            borderTopLeftRadius: 22,
            borderTopRightRadius: 22,
            paddingHorizontal: 16,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center" }}>
            <Text
              accessibilityRole="header"
              style={{ fontSize: 20, color: p.ink, fontWeight: "700", flex: 1 }}
            >
              {t(heading)}
            </Text>
            {button(t("cancel"), onClose)}
          </View>
          {panel === "person" && (
            <TextInput
              style={input}
              accessibilityLabel={t("salesperson")}
              placeholder={t("salesperson")}
              placeholderTextColor={p.muted}
              value={query}
              onChangeText={(v) => {
                setIndex(0);
                setQuery(v);
              }}
              onKeyPress={({ nativeEvent: { key } }) => {
                if (key === "Escape") onClose();
                if (key === "ArrowDown")
                  setIndex((i) =>
                    Math.min(i + 1, Math.max(0, people.length - 1)),
                  );
                if (key === "ArrowUp") setIndex((i) => Math.max(i - 1, 0));
              }}
              onSubmitEditing={() => {
                if (people[index])
                  void save({ ...details, sellerId: people[index].id });
              }}
            />
          )}
          <ScrollView
            ref={list}
            onLayout={(event) => {
              viewport.current = event.nativeEvent.layout.height;
            }}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{
              gap: 6,
              paddingBottom: Math.max(14, insets.bottom),
            }}
          >
            {item && <Text style={{ fontSize: 17, color: p.ink }}>{item}</Text>}
            {panel === "more" && breakdown && (
              <View
                style={{
                  padding: 12,
                  borderRadius: 14,
                  borderWidth: 1,
                  borderColor: p.line,
                  gap: 8,
                }}
              >
                {breakdown.map(([label, amount]) => (
                  <View key={label} style={{ flexDirection: "row" }}>
                    <Text style={{ flex: 1, color: p.ink }}>{label}</Text>
                    <Text style={{ fontWeight: "700", color: p.ink }}>
                      {amount}
                    </Text>
                  </View>
                ))}
              </View>
            )}
            {panel === "more" && (
              <>
                {!item &&
                  policy?.people &&
                  button(
                    t("salesperson") +
                      " · " +
                      (policy.people.find(
                        (a) => a.id === (details.sellerId ?? policy.defaultId),
                      )?.name ?? t("unassigned")),
                    () => setPanel("person"),
                  )}
                {policy?.discount &&
                  button(t(item ? "itemDiscount" : "saleDiscount"), () =>
                    setPanel("discount"),
                  )}
                {policy &&
                  button(t(item ? "itemNote" : "saleNote"), () =>
                    setPanel("note"),
                  )}
                {(
                  ["quantity", "price", "addCustomer", "hold", "held"] as const
                ).map((k) =>
                  actions[k]
                    ? button(t(k), () => {
                        onClose();
                        actions[k]!();
                      })
                    : null,
                )}
                {actions.remove && (
                  <View style={{ borderTopWidth: 1, borderColor: p.line }}>
                    {button(t("remove"), () => setPanel("remove"), "danger")}
                  </View>
                )}
              </>
            )}
            {panel === "remove" &&
              button(
                t("confirmRemove"),
                () => {
                  onClose();
                  actions.remove?.();
                },
                "danger",
              )}
            {panel === "person" && (
              <>
                {policy?.required && !details.sellerId && (
                  <Text style={{ color: p.ink }}>{t("sellerRequired")}</Text>
                )}
                {!people.length && (
                  <Text style={{ color: p.ink }}>{t("notFound")}</Text>
                )}

                {!policy?.required &&
                  button(
                    t("branchDefault"),
                    () => void save({ ...details, sellerId: undefined }),
                  )}
                {people.map((a, i) => (
                  <View
                    key={a.id}
                    onLayout={(event) => {
                      rowOffsets.current.set(a.id, event.nativeEvent.layout.y);
                    }}

                    style={{
                      borderStartWidth: 3,
                      borderColor: i === index ? p.accent : "transparent",
                    }}
                  >
                    {button(
                      a.name,
                      () => void save({ ...details, sellerId: a.id }),
                    )}
                  </View>
                ))}
              </>
            )}
            {panel === "discount" && !policy && (
              <Text style={{ color: p.ink }}>{t("serverUpgrade")}</Text>
            )}
            {panel === "discount" && policy && (
              <>
                <View style={{ flexDirection: "row", gap: 8 }}>
                  {button(
                    currency,
                    () => setKind("fixed"),
                    kind === "fixed" ? "primary" : "normal",
                  )}
                  {button(
                    "%",
                    () => setKind("percent"),
                    kind === "percent" ? "primary" : "normal",
                  )}
                </View>
                <TextInput
                  style={input}
                  accessibilityLabel={t("discount")}
                  keyboardType="decimal-pad"
                  value={value}
                  onChangeText={setValue}
                  ref={discountInput}
                  autoFocus={!waitForDialog}
                />
                {!policy?.discount && (
                  <Text style={{ color: p.ink }}>{t("discountDenied")}</Text>
                )}
                {policy?.discount &&
                  button(
                    t("apply"),
                    () => {
                      try {
                        void save({
                          ...details,
                          discount: { kind, value: parseMoney(value) },
                        });
                      } catch {
                        setError(t("invalidAmount"));
                      }
                    },
                    "primary",
                  )}
                {details.discount &&
                  button(
                    t("clear"),
                    () => void save({ ...details, discount: undefined }),
                  )}
              </>
            )}
            {!policy && panel === "note" && (
              <Text style={{ color: p.ink }}>{t("serverUpgrade")}</Text>
            )}
            {policy && panel === "note" && (
              <>
                {[
                  { key: "receiptNote", value: receipt, set: setReceipt },
                  { key: "privateNote", value: staff, set: setStaff },
                ].map((a) => (
                  <View key={a.key}>
                    <Text style={{ color: p.ink, fontSize: 16 }}>
                      {t(a.key)}
                    </Text>
                    <TextInput
                      accessibilityLabel={t(a.key)}
                      value={a.value}
                      onChangeText={a.set}
                      style={input}
                      maxLength={240}
                      multiline
                    />
                  </View>
                ))}
                {button(
                  t("apply"),
                  () =>
                    void save({
                      ...details,
                      receiptNote: receipt.trim() || undefined,
                      staffNote: staff.trim() || undefined,
                    }),
                  "primary",
                )}
              </>
            )}
            {!!error && (
              <Text accessibilityRole="alert" style={{ color: p.danger }}>
                {error}
              </Text>
            )}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
