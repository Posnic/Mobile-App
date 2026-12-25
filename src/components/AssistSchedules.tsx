import React, { useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import type { AssistReport } from "./AssistReport";
import { ApiError } from "../services/api";
import type { MobileAssist } from "../services/mobileAssist";
import {
  allowedScheduleActions,
  validRecipient,
  recipientFor,
  type ScheduleDraft,
  type ScheduleRecord,
  type ScheduleAction,
  type OwnerScope,
} from "../services/assistSchedule";

type Props = {
  p: React.ComponentProps<typeof AssistReport>["p"];
  api: MobileAssist;
  busy: boolean;
  scope: OwnerScope;
  locale: string;
  t: (k: string) => string;
  run: (fn: () => Promise<void>) => Promise<void>;
};
export type ScheduleState = {
  input: string;
  stage: "edit" | "review" | "retry" | "saved";
  saved?: ScheduleRecord;
};
function controls({ p, busy, t, locale }: Props) {
  const button = (
    id: string,
    label: string,
    press: () => void,
    primary = false,
    block = false,
  ) => (
    <Pressable
      key={id}
      testID={"schedule-" + id}
      accessibilityRole="button"
      accessibilityState={{ disabled: busy || block }}
      disabled={busy || block}
      onPress={press}
      style={({ pressed }) => ({
        minHeight: 44,
        borderRadius: 10,
        paddingHorizontal: 14,
        paddingVertical: 10,
        justifyContent: "center",
        borderWidth: 1,
        borderColor: primary ? p.accent : p.line,
        backgroundColor: primary ? p.accent : pressed ? p.soft : p.paper,
        opacity: busy || block ? 0.6 : 1,
      })}
    >
      <Text
        style={{
          color: primary ? p.onAccent : id === "delete" ? p.danger : p.accent,
          textAlign: "center",
          fontWeight: "700",
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
  const caption = { color: p.muted, lineHeight: 20 };
  const group = {
    flexDirection: "row" as const,
    flexWrap: "wrap" as const,
    gap: 8,
  };
  const card = {
    borderColor: p.line,
    borderWidth: 1,
    borderRadius: 14,
    backgroundColor: p.paper,
    padding: 12,
    gap: 10,
  };
  const time = (value: string) =>
    new Date(value).toLocaleString(locale, {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZoneName: "short",
    });
  const summary = (d: ScheduleDraft, title?: string) => {
    const day = new Date(Date.UTC(2023, 0, 1 + d.weekday)).toLocaleDateString(
      locale,
      { timeZone: "UTC", weekday: "long" },
    );
    const clock = [d.hour, d.minute]
      .map((n) => String(n).padStart(2, "0"))
      .join(":");
    const cadence =
      d.frequency === "weekly"
        ? day
        : d.frequency === "monthly"
          ? t("scheduleMonthly")
          : t("scheduleDaily");
    return (
      <View style={{ gap: 4 }}>
        <Text
          accessibilityRole="header"
          style={{ color: p.ink, fontSize: 17, fontWeight: "700" }}
        >
          {title ??
            d.report.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase())}
        </Text>
        <Text style={{ color: p.ink, lineHeight: 21 }}>
          {d.frequency === "watch"
            ? t("scheduleWatch")
            : cadence + " · " + clock}{" "}
          · {d.timezone}
        </Text>
        {!!d.proposal_limit && <Text style={caption}>{d.proposal_limit}</Text>}
        {d.decline_percent !== undefined && (
          <Text style={caption}>≥ {d.decline_percent}%</Text>
        )}
        {d.exceptions_only && (
          <Text style={caption}>{t("scheduleExceptions")}</Text>
        )}
        {d.stock_alert && (
          <Text style={caption}>{t("scheduleStockChanges")}</Text>
        )}
        {d.expiry_days !== undefined && (
          <Text style={caption}>
            {t("scheduleDays")} · {d.expiry_days}
            {d.expiry_alert && " · " + t("scheduleExpiryChanges")}
          </Text>
        )}
      </View>
    );
  };
  return { button, caption, group, card, time, summary };
}
export function SchedulePreview(
  props: Props & {
    draft: ScheduleDraft;
    preview?: { title: string; description: string };
    fallback: string;
    requestId: string;
    state?: ScheduleState;
    change: (v: ScheduleState) => void;
  },
) {
  const { draft: d, requestId, api, scope, t, p, run, change } = props;
  const { button, caption, group, card, summary, time } = controls(props);
  const { input, stage, saved } = props.state ?? { input: "", stage: "edit" };
  const [expanded, setExpanded] = useState(false);
  const destination = recipientFor(d, input) ?? t("scheduleOwnerEmail");
  const save = () =>
    void run(async () => {
      try {
        const record = await api.createSchedule(scope, d, input, requestId);
        change({ input, stage: "saved", saved: record });
      } catch (e) {
        if (
          stage !== "retry" &&
          e instanceof ApiError &&
          [400, 403, 422].includes(e.status)
        ) {
          change({ input, stage: "edit" });
          throw e;
        }
        change({ input, stage: "retry" });
      }
    });
  return (
    <View style={card} testID="schedule-preview">
      {summary(d, props.preview?.title)}
      {stage === "edit" && (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          testID="schedule-details"
          onPress={() => setExpanded((v) => !v)}
          style={{
            minHeight: 44,
            justifyContent: "center",
            alignSelf: "flex-start",
            paddingHorizontal: 8,
          }}
        >
          <Text style={{ color: p.accent, fontWeight: "600" }}>
            {expanded ? t("close") : t("more")} {expanded ? "−" : "+"}
          </Text>
        </Pressable>
      )}
      {(stage === "review" || (stage === "edit" && expanded)) && (
        <Text
          selectable
          testID="schedule-description"
          style={{ color: p.ink, lineHeight: 21 }}
        >
          {props.preview?.description ?? props.fallback}
        </Text>
      )}
      <Text style={caption}>
        {d.channel === "email"
          ? "Email"
          : d.channel === "sms"
            ? "SMS"
            : "WhatsApp"}
      </Text>
      {stage === "edit" && !d.account_email_only ? (
        <TextInput
          testID="schedule-recipient"
          accessibilityLabel={t("scheduleRecipient")}
          placeholder={t("scheduleRecipient")}
          autoCapitalize="none"
          autoCorrect={false}
          editable={!props.busy}
          maxLength={254}
          keyboardType={d.channel === "email" ? "email-address" : "phone-pad"}
          value={input}
          onChangeText={(v) => change({ stage: "edit", input: v })}
          placeholderTextColor={p.muted}
          style={{
            minHeight: 46,
            paddingHorizontal: 12,
            color: p.ink,
            borderWidth: 1,
            borderColor: p.line,
            borderRadius: 9,
          }}
        />
      ) : (
        <Text selectable style={{ color: p.ink, fontWeight: "600" }}>
          {saved?.destination ?? destination}
        </Text>
      )}
      {stage === "edit" &&
        button(
          "review",
          t("scheduleReview"),
          () => change({ input, stage: "review" }),
          true,
          !validRecipient(d, input),
        )}
      {stage === "review" && (
        <View style={group}>
          {button("approve", t("scheduleSave"), save, true)}
          {button("cancel", t("cancel"), () =>
            change({ input, stage: "edit" }),
          )}
        </View>
      )}
      {stage === "retry" && (
        <>
          <Text accessibilityRole="alert" style={{ color: p.danger }}>
            {t("scheduleUnknown")}
          </Text>
          {button("retry", t("retry"), save, true)}
        </>
      )}
      {stage === "saved" && saved && (
        <Text
          testID="schedule-saved"
          accessibilityLiveRegion="polite"
          style={{ color: p.ink }}
        >
          {t("scheduleSaved")} · {time(saved.next_run_at)}
        </Text>
      )}
    </View>
  );
}
const names = {
  pause: "schedulePause",
  resume: "scheduleResume",
  run: "scheduleRun",
  delete: "scheduleDelete",
};
function displayStatus(value: string) {
  return value.replaceAll("_", " ").replace(/^./, (s) => s.toUpperCase());
}
export function ScheduleManager(props: Props) {
  const { api, scope, t, p, run } = props;
  const { button, caption, group, card, summary, time } = controls(props);
  const [rows, setRows] = useState<ScheduleRecord[]>();
  const [limit, setLimit] = useState(5);
  const [pending, setPending] = useState<{
    row: ScheduleRecord;
    action: ScheduleAction;
  }>();
  const [unknown, setUnknown] = useState(false);
  const load = () =>
    void run(async () => {
      setPending(undefined);
      setRows(undefined);
      const data = await api.schedules(scope);
      setRows(data);
      setLimit(5);
      setUnknown(false);
    });
  const confirm = () =>
    void run(async () => {
      if (!pending) return;
      setPending(undefined);
      try {
        setRows(await api.changeSchedule(scope, pending.row, pending.action));
      } catch (e) {
        setRows(undefined);
        setUnknown(true);
        throw e;
      }
    });
  return (
    <View style={{ gap: 10 }}>
      {button(
        "list",
        t("scheduleList") + (rows ? " · " + t("refresh") : ""),
        load,
      )}
      {unknown && (
        <Text accessibilityRole="alert" style={{ color: p.danger }}>
          {t("scheduleRefresh")}
        </Text>
      )}
      {rows?.length === 0 && (
        <Text testID="schedule-empty" style={caption}>
          {t("scheduleEmpty")}
        </Text>
      )}
      {rows?.slice(0, limit).map((r) => (
        <View key={r._id} style={card}>
          {summary(r)}
          <Text selectable style={{ color: p.ink }}>
            {r.channel === "email"
              ? "Email"
              : r.channel === "sms"
                ? "SMS"
                : "WhatsApp"}{" "}
            · {r.destination}
          </Text>
          <Text
            testID={"schedule-" + (r.last_status ?? "active")}
            style={{
              color: p.ink,
              fontWeight: "600",
              backgroundColor: p.soft,
              padding: 10,
              borderRadius: 8,
            }}
          >
            {r.running_at && r.last_status !== "needs_review"
              ? t("loading")
              : r.last_status
                ? displayStatus(r.last_status)
                : t("scheduleActive")}
          </Text>
          {r.enabled && !r.running_at && r.last_status !== "requested" && (
            <Text style={caption}>
              {t("next")} · {time(r.next_run_at)}
            </Text>
          )}
          {!!r.last_error && (
            <Text style={{ color: p.danger }}>{r.last_error}</Text>
          )}
          {r.activity
            ?.slice(-3)
            .reverse()
            .map((a, i) => (
              <Text key={i} style={caption}>
                {displayStatus(a.status)} · {time(a.at)}
              </Text>
            ))}
          {pending?.row === r ? (
            <View style={group}>
              <Text style={{ color: p.ink, width: "100%", fontWeight: "600" }}>
                {t(names[pending.action])} · {r.destination}?
              </Text>
              {button(
                "confirm",
                t("yes") + " · " + t(names[pending.action]),
                confirm,
                pending.action !== "delete",
              )}
              {button("cancel", t("cancel"), () => setPending(undefined))}
            </View>
          ) : (
            <View style={group}>
              {allowedScheduleActions(r).map((action) =>
                button(
                  action,
                  t(names[action]),
                  () => setPending({ row: r, action }),
                  false,
                  !!pending,
                ),
              )}
            </View>
          )}
        </View>
      ))}
      {!!rows &&
        rows.length > limit &&
        button("more", t("more"), () => setLimit(limit + 5))}
    </View>
  );
}
