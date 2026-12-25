import { useState, useRef, useEffect } from "react";
import { View, Text, Pressable } from "react-native";
import type { MobileAssist } from "../services/mobileAssist";
import type {
  FreshReview,
  PurchasePage,
  SavedProgress,
} from "../services/purchaseHistory";

type Props = {
  api: MobileAssist;
  branchId: string;
  currency: string;
  initial?: PurchasePage;
  t: (key: string) => string;
  p: Record<
    "paper" | "ink" | "muted" | "line" | "accent" | "onAccent" | "soft",
    string
  >;
  busy: boolean;
  readOnly: boolean;
  run: (work: () => Promise<void>) => Promise<void>;
};
export function PurchaseHistory({
  api,
  branchId,
  t,
  p,
  busy,
  readOnly,
  run,
  currency,
  initial,
}: Props) {
  const [page, setPage] = useState(initial);
  const [selected, setSelected] = useState<string>();
  const [status, setStatus] = useState<SavedProgress>();
  // Retain confirmed receipts across read failures and list refreshes in this
  // scoped history only. Never use cached progress to enable an approval.
  const [confirmed, setConfirmed] = useState(new Map<string, SavedProgress>());
  const [conflict, setConflict] = useState(false);
  const [review, setReview] = useState<FreshReview>();
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const button = (
    id: string,
    label: string,
    work: () => Promise<void>,
    primary = false,
  ) => (
    <Pressable
      testID={"assist-orders-" + id}
      accessibilityRole="button"
      disabled={busy}
      onPress={() => void run(work)}
      style={({ pressed }) => ({
        borderRadius: 12,
        borderWidth: 1,
        borderColor: primary ? p.accent : p.line,
        backgroundColor: primary ? p.accent : p.paper,
        minHeight: 46,
        justifyContent: "center",
        padding: 11,
        opacity: pressed || busy ? 0.65 : 1,
      })}
    >
      <Text
        style={{
          textAlign: "center",
          fontWeight: "700",
          color: primary ? p.onAccent : p.accent,
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
  async function list(before?: string) {
    const result = await api.purchaseHistory(
      branchId,
      before,
      initial?.unfinished ?? true,
    );
    if (!mounted.current) return;
    setPage({
      ...result,
      entries:
        before && page
          ? [
              ...page.entries,
              ...result.entries.filter(
                (r) => !page.entries.some((o) => o.id === r.id),
              ),
            ]
          : result.entries,
    });
    setSelected(undefined);
    setReview(undefined);
    setStatus(undefined);
  }
  async function inspect(action: string) {
    const previous = confirmed.get(action);
    setSelected(action);
    setConflict(false);
    setStatus(undefined);
    setReview(undefined);
    const current = await api.orderProgress(action);
    if (
      previous &&
      (current.expected !== previous.expected ||
        previous.saved.some(
          (row) =>
            !current.saved.some(
              (n) =>
                n.id === row.id && n.po_id === row.po_id && n.step === row.step,
            ),
        ))
    ) {
      if (mounted.current) setConflict(true);
      return;
    }
    if (!mounted.current) return;
    setConfirmed((known) => new Map(known).set(action, current));
    setStatus(current);
  }
  if (!page) return button("open", t("assistOpenOrders"), () => list());
  return (
    <View
      style={{
        gap: 12,
        padding: 12,
        backgroundColor: p.soft,
        borderRadius: 14,
      }}
      testID="assist-orders-list"
    >
      <Text
        accessibilityRole="header"
        style={{ color: p.ink, fontSize: 16, fontWeight: "700" }}
      >
        {t("assistOrderHistory")}
      </Text>
      {!page.entries.length && (
        <Text style={{ color: p.muted }}>{t("noItems")}</Text>
      )}
      {page.entries.map((entry, i) => {
        const focused = entry.id === selected;
        const current = focused ? status : undefined;
        const receipts = confirmed.get(entry.id);
        const cancelled =
          entry.status === "cancelled" || receipts?.status === "cancelled";
        const done = cancelled || receipts?.status === "completed";
        const expired =
          !done &&
          (entry.status === "expired" ||
            receipts?.review_blocked === "expired");
        const restricted = readOnly || current?.review_blocked === "read_only";
        return (
          <View
            key={entry.id}
            style={{
              gap: 10,
              backgroundColor: p.paper,
              padding: 12,
              borderRadius: 12,
              borderColor: p.line,
              borderWidth: 1,
            }}
          >
            <Text style={{ color: p.ink, fontWeight: "600" }}>
              {new Date(entry.created_at).toLocaleString()} · #
              {entry.id.slice(-6)}
            </Text>
            {!!receipts?.saved.length && (
              <Text
                style={{ color: p.accent, fontWeight: "700" }}
                accessibilityLiveRegion="polite"
              >
                {t("assistPurchaseSaved")} · {receipts.saved.length}/
                {receipts.expected}
                {"\n"}
                {receipts.saved.map((r) => r.po_id).join(" · ")}
              </Text>
            )}
            {focused &&
              !done &&
              !expired &&
              !busy &&
              (current &&
              (current.review_blocked === "read_only" ||
                (readOnly && current.reviewable)) ? (
                <Text accessibilityLiveRegion="polite" style={{ color: p.ink }}>
                  {t("assistRead")} · {t("assistRemaining")} ·{" "}
                  {current.remaining}
                </Text>
              ) : !current?.reviewable ? (
                <Text accessibilityRole="alert" style={{ color: p.ink }}>
                  {t(conflict ? "scheduleUnknown" : "inventoryUncertain")}
                </Text>
              ) : null)}
            {cancelled && (
              <Text accessibilityLiveRegion="polite" style={{ color: p.ink }}>
                {t("inventorycancelled")}
              </Text>
            )}
            {expired && (
              <Text accessibilityLiveRegion="polite" style={{ color: p.muted }}>
                {t("assistOrderExpired")}
              </Text>
            )}
            {!done &&
              !expired &&
              (restricted || !current?.reviewable ? (
                button(
                  "check-" + i,
                  focused || restricted
                    ? t("refresh") + " · #" + entry.id.slice(-6)
                    : entry.status === "completed"
                      ? t("assistPurchaseSaved")
                      : t("assistPurchaseReview"),
                  () => inspect(entry.id),
                )
              ) : !review ? (
                button(
                  "prepare",
                  t("assistReviewRemaining") + " · " + current.remaining,
                  async () => {
                    const next = await api.prepareOrderHistory(current);
                    if (mounted.current) setReview(next);
                  },
                )
              ) : (
                <>
                  {review.orders.map((order, n) => (
                    <View
                      key={n}
                      style={{
                        gap: 6,
                        borderTopWidth: 1,
                        borderColor: p.line,
                        paddingTop: 10,
                      }}
                    >
                      <Text style={{ color: p.ink, fontWeight: "700" }}>
                        {order.supplier_name}
                      </Text>
                      {order.items.map((line, j) => (
                        <Text key={j} style={{ color: p.ink }}>
                          {line.item_name} · {line.qty_ordered} {line.unit} ×{" "}
                          {line.unit_cost} · {currency}{" "}
                          {(order.line_totals_cents[j]! / 100).toFixed(2)}
                        </Text>
                      ))}
                      <Text style={{ color: p.ink, fontWeight: "700" }}>
                        {t("total")} · {currency}{" "}
                        {(order.order_total_cents / 100).toFixed(2)}
                      </Text>
                    </View>
                  ))}
                  {button(
                    "approve",
                    t("assistSavePurchaseDrafts") + " · " + current.remaining,
                    async () => {
                      setReview(undefined);
                      setStatus(undefined);
                      try {
                        await api.saveOrderHistory(current, review);
                      } catch {
                        /* A lost response is reconciled with a read, never another approval. */
                      }
                      if (mounted.current) await inspect(entry.id);
                    },
                    true,
                  )}
                  {button("cancel", t("cancel"), async () => {
                    setReview(undefined);
                    setSelected(undefined);
                    setStatus(undefined);
                  })}
                </>
              ))}
          </View>
        );
      })}
      {page.next && button("next", t("loadMore"), () => list(page.next!))}
      {button("reload", t("refresh") + " · " + t("assistOrderHistory"), () =>
        list(),
      )}
    </View>
  );
}
