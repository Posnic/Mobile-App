import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ActivityIndicator,
  Linking,
  Image,
  Pressable,
  Text,
  TextInput,
  View,
} from "react-native";
import Feather from "@expo/vector-icons/Feather";
import { ApiError, PosnicApi } from "../services/api";
import {
  MobileAssist,
  type AssistAccess,
  type KotLookup,
  type AssistTurn,
  type AssistItem,
  type AssistTax,
  type HistoryPage,
  type SavedMessage,
} from "../services/mobileAssist";

import { pickAssistItemPhoto } from "../platform/assistItemPhoto";
import { canDictate, startDictation } from "../platform/assistDictation";
import { localPdf, pickAssistFile } from "../platform/assistFilePicker";
import {
  canReviewLines,
  documentExcerpt,
  namedDocumentPrompt,
  readOrderDocument,
} from "../services/assistDocument";
import { cashReply } from "../services/assistCashReply";
import { readAssistCsv } from "../services/assistCsv";
import { documentReadingPrompt } from "../services/assistDocumentPrompts";
type ChatFile = {
  name: string;
  document?: ReturnType<typeof readOrderDocument>;
  documentReview?: AssistTurn;
  photo?: { data: string; target: string };
  selection?: ReturnType<typeof readAssistCsv> & { rowNumbers?: number[] };
  review?: string;
  answer?: string;
  tables?: Awaited<ReturnType<MobileAssist["kitchenTables"]>>;
  tableSearch?: string;
  ticket?: Awaited<ReturnType<MobileAssist["prepareKitchenTicket"]>>;
};
type Entry = {
  canRefreshPrint?: boolean;
  question: string;
  reply: AssistTurn;
  localDocument?: boolean;
  result?: string;
  waitingForCash?: boolean;
  savedItemId?: string;
  savedTaxId?: string;
  item?: AssistItem;
};
type QueuedQuestion = {
  cashReview?: string;
  id: number;
  text: string;
  documentId?: number;
};
type Props = {
  initialSettings?: boolean;
  base: string;
  locale: string;
  currency: string;
  t: (key: string) => string;
  close: () => void;
  palette: Record<
    | "paper"
    | "ink"
    | "muted"
    | "line"
    | "accent"
    | "onAccent"
    | "soft"
    | "danger",
    string
  >;
};
const modes = {
  read: "assistRead",
  ask: "assistAsk",
  auto: "assistAuto",
} as const;

export function AssistChat({
  base,
  initialSettings = false,
  palette: p,
  locale,
  currency,
  t,
  close,
}: Props) {
  const api = useMemo(
    () => new MobileAssist(new PosnicApi(base, fetch, 60000)),
    [base],
  );
  const [access, setAccess] = useState<AssistAccess>();
  const [entries, setEntries] = useState<Entry[]>([]);
  const [votes, setVotes] = useState<Record<string, boolean>>({});
  const [notes, setNotes] = useState<Record<string, string | undefined>>({});
  const [conversation, setConversation] = useState<string>();
  const receiptContext = useRef<string | undefined>(undefined);
  const [savedItems, setSavedItems] = useState<
    Record<number, AssistItem | undefined>
  >({});
  const [openTaxes, setOpenTaxes] = useState<
    Record<string, AssistTax | undefined>
  >({});
  const [saved, setSaved] = useState<SavedMessage[]>([]);
  const [history, setHistory] = useState<HistoryPage | null>(null);
  const [historyQuery, setHistoryQuery] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [input, setInput] = useState("");
  const [showStarter, setShowStarter] = useState(false);
  const [queue, setQueue] = useState<QueuedQuestion[]>([]);
  const nextQuestion = useRef(0);
  const attachmentId = useRef(0);
  const [editing, setEditing] = useState<{ id: number; text: string }>();
  const [asking, setAsking] = useState("");
  const [paused, setPaused] = useState(false);
  const [settings, setSettings] = useState(initialSettings);
  const [managed, setManaged] = useState<HistoryPage | null>(null);
  const [pendingDelete, setPendingDelete] = useState<string>();
  const [supportOpen, setSupportOpen] = useState(false);
  const [supportChat, setSupportChat] = useState<{
    id: string;
    title: string;
    messages: SavedMessage[];
  }>();
  const [email, setEmail] = useState("");
  const [issue, setIssue] = useState("");
  const [reference, setReference] = useState("");
  const [attachments, setAttachments] = useState(false);
  const [file, setFile] = useState<ChatFile | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const capture = useRef<ReturnType<typeof startDictation> | null>(null);
  const [recording, setRecording] = useState(false);
  const active = useRef(false),
    mounted = useRef(true);
  const run = useCallback(
    async (work: () => Promise<void>) => {
      if (active.current) return;
      active.current = true;
      setBusy(true);
      setError("");
      try {
        await work();
      } catch (e) {
        if (mounted.current)
          setError(
            e instanceof ApiError
              ? e.detail || t(e.message)
              : e instanceof Error &&
                  [
                    "assistCsvInvalid",
                    "assistWorkbookInvalid",
                    "assistFileInvalid",
                    "assistPdfInvalid",
                    "photoInvalid",
                    "assistMicUnavailable",
                  ].includes(e.message)
                ? t(e.message)
                : t("networkError"),
          );
      } finally {
        active.current = false;
        if (mounted.current) setBusy(false);
      }
    },
    [t],
  );
  useEffect(() => {
    mounted.current = true;
    void run(async () => {
      const value = await api.access();
      if (mounted.current) setAccess(value);
    });
    return () => {
      mounted.current = false;
      capture.current?.abort();
      capture.current = null;
    };
  }, [api, run]);
  function dictate() {
    if (capture.current) {
      capture.current.finish();
      return;
    }
    if (!access?.cloud || !access.voice || !canDictate()) return;
    void run(async () => {
      const session = startDictation();
      capture.current = session;
      setRecording(true);
      try {
        const pcm = await session.result.catch(() => {
          throw Error("assistMicUnavailable");
        });
        if (!mounted.current || capture.current !== session) return;
        setRecording(false);
        const text = pcm ? (await api.dictate(pcm)).trim() : "";
        if (!mounted.current || capture.current !== session) return;
        if (!text) {
          setError(t("assistNoSpeech"));
          return;
        }
        setInput((previous) =>
          [previous.trimEnd(), text].filter(Boolean).join(" "),
        );
      } finally {
        if (capture.current === session) {
          capture.current = null;
          if (mounted.current) setRecording(false);
        }
      }
    });
  }
  const update = (index: number, patch: Partial<Entry>) => {
    if (mounted.current)
      setEntries((all) =>
        all.map((entry, i) => (i === index ? { ...entry, ...patch } : entry)),
      );
  };
  const submitQuestion = (text: string, clearInput: boolean) => {
    if (!text || !access) return;
    const entry = {
      id: ++nextQuestion.current,
      cashReview: entries.at(-1)?.reply.cash_review,
      text,
      documentId: file?.document ? attachmentId.current : undefined,
    };
    if (!queue.length) setPaused(false);
    setQueue((current) => [...current, entry]);
    if (clearInput) setInput("");
  };
  useEffect(() => {
    const entry = queue[0];
    if (
      !entry ||
      active.current ||
      busy ||
      editing ||
      paused ||
      settings ||
      history ||
      !access
    )
      return;
    const question = entry.text;
    void run(async () => {
      setAsking(question);
      setQueue((current) => current.filter((row) => row.id !== entry.id));
      let answered = false;
      try {
        const attached =
          entry.documentId === attachmentId.current ? file : null;
        const named = namedDocumentPrompt(
          question,
          attached?.document ? attached.name : undefined,
        );
        const excerpt = documentExcerpt(
          named?.prompt ?? question,
          access.cloud ? (attached?.document?.text ?? "") : "",
          access.cloud ? attached?.document?.pages : undefined,
          entry.documentId !== undefined,
        );
        if (
          named?.missing ||
          excerpt !== undefined ||
          (named && !access.cloud)
        ) {
          setEntries((all) => [
            ...all,
            {
              question,
              localDocument: true,
              reply: {
                answer: !access.cloud
                  ? t("assistFileRequiresCloud")
                  : named?.missing || !attached?.document
                    ? t("assistAttachNamed")
                    : excerpt || t("assistTextNoMatch"),
                cloud_offer:
                  !access.cloud && access.state === "expired"
                    ? "renew"
                    : !access.cloud && access.state === "community"
                      ? "signup"
                      : undefined,
              },
            },
          ]);
          return;
        }
        const pendingIndex = entries.length - 1;
        const pending = entries[pendingIndex];
        const choice = pending?.reply.cash_review
          ? cashReply(question, t)
          : undefined;
        if (
          pending?.reply.cash_review &&
          entry.cashReview === pending.reply.cash_review &&
          !pending.result &&
          choice
        ) {
          if (choice === "yes") {
            if (!canApplyChanges) throw new Error(t("assistRead"));
            const sale = await api.confirm(pending.reply);
            if (mounted.current) {
              receiptContext.current = sale.sales_id ?? undefined;
              update(pendingIndex, {
                result: [t("saved"), sale.sale_number]
                  .filter(Boolean)
                  .join(" · "),
              });
            }
          } else if (choice === "cancel") {
            update(pendingIndex, { result: t("assistCheckoutCancelled") });
          } else {
            update(pendingIndex, { waitingForCash: true });
          }
          return;
        }
        const reply = await api.ask(
          question,
          locale,
          conversation,
          localPdf,
          receiptContext.current,
        );
        if (mounted.current) {
          answered = true;
          receiptContext.current =
            reply.receipt_print?.id ?? reply.receipt_context;
          setEntries((all) => [...all, { question, reply }]);
          if (reply.conversation_id) setConversation(reply.conversation_id);
          if (
            access.cloud &&
            access.mode === "auto" &&
            reply.receipt_print?.auto &&
            reply.receipt_print.requestId
          )
            await printReceipt(reply, false);
        }
      } catch (error) {
        if (mounted.current) {
          setPaused(true);
          if (!answered) {
            receiptContext.current = undefined;
            setQueue((current) => [entry, ...current]);
            if (error instanceof ApiError && error.status === 400) {
              setEditing(
                (current) => current ?? { id: entry.id, text: entry.text },
              );
            }
          }
        }
        throw error;
      } finally {
        if (mounted.current) setAsking("");
      }
    });
  });
  const send = () => {
    if (input.length <= 1000) submitQuestion(input.trim(), true);
  };
  async function printReceipt(
    reply: AssistTurn,
    confirmed: boolean | "refresh",
  ) {
    if (!reply.receipt_print) return;
    const status =
      confirmed === "refresh"
        ? await api.printStatus(reply.receipt_print)
        : await api.printReceipt(reply.receipt_print, confirmed);
    if (!status || !mounted.current) return;
    const result = t(
      status === "queued"
        ? "printWaiting"
        : status === "printing"
          ? "printWorking"
          : status === "done"
            ? "printReportedDone"
            : "printCheckPaper",
    );
    setEntries((all) =>
      all.map((entry) =>
        entry.reply === reply
          ? { ...entry, result, canRefreshPrint: status !== "done" }
          : entry,
      ),
    );
  }
  const canApplyChanges = !!access?.cloud && access.mode !== "read";
  const control = (
    name: React.ComponentProps<typeof Feather>["name"],
    label: string,
    action: () => void,
    disabled = busy,
  ) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={action}
      style={{ padding: 10, opacity: disabled ? 0.45 : 1 }}
    >
      <Feather name={name} color={p.accent} size={20} />
    </Pressable>
  );
  const taxControl = (id?: string | null) => {
    if (!access?.cloud || !id) return null;
    const tax = openTaxes[id];
    return (
      <View>
        <Pressable
          accessibilityRole="button"
          disabled={busy}
          onPress={() =>
            void run(async () => {
              const value = tax ? undefined : await api.tax(id);
              if (mounted.current)
                setOpenTaxes((previous) => ({ ...previous, [id]: value }));
            })
          }
        >
          <Text style={{ color: p.accent, paddingVertical: 10 }}>
            {tax ? t("close") + " · " + tax.name : t("assistViewTaxRate")}
          </Text>
        </Pressable>
        {tax && (
          <Text selectable style={{ color: p.ink }}>
            {[
              tax.name,
              new Intl.NumberFormat(locale, {
                style: "percent",
                maximumFractionDigits: 2,
              }).format(tax.rate / 100),
              tax.branch_name,
            ]
              .filter(Boolean)
              .join(" · ")}
          </Text>
        )}
      </View>
    );
  };
  const itemControl = (
    id: string,
    item: AssistItem | undefined,
    show: (value: AssistItem | undefined) => void,
  ) => (
    <>
      <Pressable
        accessibilityRole="button"
        disabled={busy}
        onPress={() =>
          void run(async () => {
            const value = item ? undefined : await api.item(id);
            if (mounted.current) show(value);
          })
        }
      >
        <Text style={{ color: p.accent, paddingVertical: 10 }}>
          {item ? t("close") + " · " + item.name : t("assistViewItem")}
        </Text>
      </Pressable>
      {item && (
        <View
          style={{
            gap: 4,
            padding: 12,
            borderRadius: 12,
            backgroundColor: p.soft,
          }}
        >
          <Text selectable style={{ color: p.ink, fontWeight: "700" }}>
            {item.name}
          </Text>
          {item.itemid != null && (
            <Text selectable style={{ color: p.ink }}>
              SKU · {item.itemid}
            </Text>
          )}
          {item.selling_price != null && (
            <Text style={{ color: p.ink }}>
              {t("price")} ·{" "}
              {new Intl.NumberFormat(locale, {
                style: "currency",
                currency,
              }).format(item.selling_price)}
            </Text>
          )}
          {item.available_quantity != null && (
            <Text style={{ color: p.ink }}>
              {t("quantity")} · {item.available_quantity}
            </Text>
          )}
          {item.tax != null && (
            <Text style={{ color: p.ink }}>
              {t("tax")} · {item.tax}%
            </Text>
          )}
        </View>
      )}
    </>
  );
  const row = { flexDirection: "row", alignItems: "center" } as const;
  const displayChat = (id: string | undefined, messages: SavedMessage[]) => {
    setShowStarter(false);
    setSupportOpen(false);
    setReference("");
    setIssue("");
    setFile(null);
    setAttachments(false);
    setVotes({});
    setNotes({});
    setConversation(id);
    receiptContext.current = messages.at(-1)?.payload.receipt_context;
    setSaved(messages);
    setSavedItems({});
    setOpenTaxes({});
    setQueue([]);
    setEditing(undefined);
    setPaused(false);
    setEntries([]);
    setHistory(null);
    setInput("");
    setChoosing(false);
  };
  const searchHistory = (query: string) =>
    void run(async () => {
      const page = await api.history(undefined, query);
      if (mounted.current) {
        setHistoryQuery(query);
        setAppliedQuery(query);
        setHistory(page);
      }
    });
  const openChat = (id?: string) =>
    void run(async () => {
      const messages = id ? await api.messages(id) : [];
      if (mounted.current) displayChat(id, messages);
    });
  const attachFile = () =>
    void run(async () => {
      setAttachments(false);
      const picked = await pickAssistFile();
      if (picked && mounted.current) {
        attachmentId.current++;
        setFile(
          picked.kind === "text"
            ? {
                name: picked.name,
                document: readOrderDocument(
                  picked.text,
                  picked.pages,
                  "suggestedLines" in picked &&
                    typeof picked.suggestedLines === "string"
                    ? picked.suggestedLines
                    : undefined,
                ),
              }
            : {
                name: picked.name,
                selection:
                  picked.kind === "workbook"
                    ? picked.selection
                    : readAssistCsv(picked.text),
              },
        );
      }
    });
  const attachPhoto = () =>
    void run(async () => {
      setAttachments(false);
      const picked = await pickAssistItemPhoto();
      if (picked && mounted.current)
        setFile({
          name: picked.name,
          photo: { data: picked.data, target: "" },
        });
    });
  function cloudOffer(offer?: "renew" | "signup") {
    if (!offer) return null;
    return (
      <Pressable
        accessibilityRole="link"
        onPress={() =>
          void run(async () => {
            await Linking.openURL(
              offer === "renew"
                ? "https://www.posnic.com/account.html?utm_medium=ai_assist_mobile#subscription"
                : "https://www.posnic.com/signup.html?utm_medium=ai_assist_mobile",
            );
          })
        }
      >
        <Text style={{ color: p.accent, paddingVertical: 8 }}>
          {t(offer === "renew" ? "assistRenew" : "assistSignup")}
        </Text>
      </Pressable>
    );
  }
  function refreshKot(lookup: KotLookup) {
    if (!access?.cloud) return null;
    const question =
      lookup.kind === "table"
        ? "Show table " + lookup.table
        : lookup.kind === "takeaway"
          ? "Show takeaway"
          : lookup.kind === "oldest"
            ? "Which table has waited longest?"
            : "Which tables have open KOTs?";
    return control("refresh-cw", t("refresh"), () =>
      submitQuestion(question, false),
    );
  }
  function ratingControls(
    id: string,
    state?: SavedMessage["payload"]["feedback_state"],
  ) {
    if (state === "unavailable") return null;
    const selected =
      votes[id] ??
      (state === "helpful"
        ? true
        : state === "not_helpful"
          ? false
          : undefined);
    const draft = notes[id];
    const setDraft = (value: string | undefined) =>
      setNotes((all) => ({ ...all, [id]: value }));
    const submit = (positive: boolean) =>
      void run(async () => {
        const value = await api.rate(id, positive, positive ? "" : draft);
        if (mounted.current) {
          setVotes((all) => ({ ...all, [id]: value }));
          setDraft(undefined);
        }
      });
    if (selected !== undefined)
      return (
        <Text style={{ color: p.muted }}>
          {t(selected ? "assistHelpful" : "assistUnhelpful")}
        </Text>
      );
    return (
      <View>
        <View style={row}>
          {control("thumbs-up", t("assistHelpful"), () => submit(true))}
          {control("thumbs-down", t("assistUnhelpful"), () =>
            setDraft(draft === undefined ? "" : undefined),
          )}
        </View>
        {draft !== undefined && (
          <View style={{ gap: 6 }}>
            <TextInput
              accessibilityLabel={t("assistFeedbackNote")}
              placeholder={t("assistFeedbackNote")}
              value={draft}
              editable={!busy}
              maxLength={500}
              multiline
              style={{ padding: 12, color: p.ink, backgroundColor: p.soft }}
              onChangeText={setDraft}
            />
            {control("send", t("assistSend"), () => submit(false))}
          </View>
        )}
      </View>
    );
  }
  if (supportOpen) {
    const sendTicket = () =>
      void run(async () => {
        const source = supportChat?.messages ?? saved;
        const lines = source.flatMap(({ role, payload }) => {
          const text = role === "user" ? payload.question : payload.answer;
          return text
            ? [(role === "user" ? "Operator: " : "AI Assist: ") + text]
            : [];
        });
        let exchange = source
          .map((message) => message.payload.exchange_id)
          .filter(Boolean)
          .pop();
        for (const entry of supportChat ? [] : entries) {
          if (entry.localDocument) continue;
          lines.push(
            "Operator: " + entry.question,
            "AI Assist: " + entry.reply.answer,
          );
          if (entry.result) lines.push("AI Assist: " + entry.result);
          if (entry.reply.exchange_id) exchange = entry.reply.exchange_id;
        }
        const value = await api.support(
          email,
          issue,
          supportChat?.id ?? conversation,
          exchange,
          lines,
        );
        if (mounted.current) {
          setReference(value);
          setIssue("");
        }
      });
    return (
      <View style={{ gap: 14 }}>
        <View style={row}>
          {control("arrow-left", t("back"), () => {
            setSupportOpen(false);
            setSupportChat(undefined);
            setError("");
          })}
          <Text
            accessibilityRole="header"
            style={{ color: p.ink, fontSize: 20, fontWeight: "700" }}
          >
            {t("assistSupport")}
          </Text>
        </View>
        {reference ? (
          <Text selectable style={{ color: p.ink }}>
            {t("assistTicket")} · {reference}
          </Text>
        ) : (
          <>
            <Text style={{ color: p.muted }}>{t("assistSupportIncludes")}</Text>
            {supportChat && (
              <Text style={{ color: p.ink }}>{supportChat.title}</Text>
            )}
            <TextInput
              accessibilityLabel={t("assistReplyEmail")}
              placeholder={t("assistReplyEmail")}
              value={email}
              editable={!busy}
              onChangeText={setEmail}
              autoCapitalize="none"
              keyboardType="email-address"
              maxLength={180}
              style={{ padding: 12, color: p.ink, backgroundColor: p.soft }}
            />
            <TextInput
              accessibilityLabel={t("description")}
              placeholder={t("description")}
              value={issue}
              multiline
              editable={!busy}
              onChangeText={setIssue}
              maxLength={6500}
              style={{ padding: 12, color: p.ink, backgroundColor: p.soft }}
            />
            {control(
              "send",
              t("assistSend"),
              sendTicket,
              busy ||
                !issue.trim() ||
                !/^\S+@[^\s@]+\.[^\s@]+$/.test(email.trim()),
            )}
            {!!error && (
              <Text accessibilityRole="alert" style={{ color: p.danger }}>
                {error}
              </Text>
            )}
          </>
        )}
      </View>
    );
  }
  if (settings) {
    const loadHistory = (before?: string) =>
      void run(async () => {
        const page = await api.history(before);
        if (mounted.current)
          setManaged((previous) => ({
            chats: before
              ? [...(previous?.chats ?? []), ...page.chats]
              : page.chats,
            next: page.next,
          }));
      });
    return (
      <View style={{ gap: 12 }}>
        <View style={row}>
          {control("arrow-left", t("back"), () => {
            setPendingDelete(undefined);
            setError("");
            if (managed) setManaged(null);
            else if (initialSettings) close();
            else setSettings(false);
          })}
          <Text
            accessibilityRole="header"
            style={{ color: p.ink, fontSize: 20, fontWeight: "700" }}
          >
            {managed ? t("assistHistory") : "AI Assist · " + t("settings")}
          </Text>
        </View>
        {managed ? (
          <>
            {!managed.chats.length && (
              <Text style={{ color: p.muted }}>{t("assistEmpty")}</Text>
            )}
            {managed.chats.map((chat) => (
              <View
                key={chat.id}
                style={[
                  row,
                  { padding: 8, backgroundColor: p.soft, borderRadius: 10 },
                ]}
              >
                <Text style={{ flex: 1, color: p.ink }}>
                  {pendingDelete === chat.id
                    ? t("clear") + " · " + chat.title + "?"
                    : chat.title}
                </Text>
                {pendingDelete !== chat.id &&
                  control(
                    "life-buoy",
                    t("assistSupport") + " · " + chat.title,
                    () =>
                      void run(async () => {
                        const messages = await api.messages(chat.id);
                        if (!mounted.current) return;
                        setSupportChat({
                          id: chat.id,
                          title: chat.title,
                          messages,
                        });
                        setReference("");
                        setIssue("");
                        setError("");
                        setSupportOpen(true);
                      }),
                  )}
                {pendingDelete === chat.id ? (
                  <>
                    {control("x", t("cancel"), () =>
                      setPendingDelete(undefined),
                    )}
                    {control(
                      "check",
                      t("clear"),
                      () =>
                        void run(async () => {
                          await api.removeChat(chat.id);
                          if (!mounted.current) return;
                          if (conversation === chat.id)
                            displayChat(undefined, []);
                          setHistory(null);
                          setManaged(
                            (previous) =>
                              previous && {
                                ...previous,
                                chats: previous.chats.filter(
                                  (c) => c.id !== chat.id,
                                ),
                              },
                          );
                          setPendingDelete(undefined);
                        }),
                    )}
                  </>
                ) : (
                  control("trash-2", t("clear") + " · " + chat.title, () =>
                    setPendingDelete(chat.id),
                  )
                )}
              </View>
            ))}
            {managed.next && (
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => loadHistory(managed.next!)}
              >
                <Text style={{ padding: 12, color: p.accent }}>
                  {t("more")}
                </Text>
              </Pressable>
            )}
          </>
        ) : (
          <>
            <Pressable
              accessibilityRole="button"
              disabled={busy || !access}
              onPress={() => loadHistory()}
            >
              <Text style={{ padding: 12, color: p.ink }}>
                {t("assistHistory")}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={busy || !access}
              onPress={() => {
                setReference("");
                setError("");
                setSupportOpen(true);
              }}
            >
              <Text style={{ padding: 12, color: p.ink }}>
                {t("assistSupport")}
              </Text>
            </Pressable>
          </>
        )}
        {!!error && (
          <Text accessibilityRole="alert" style={{ color: p.danger }}>
            {error}
          </Text>
        )}
      </View>
    );
  }
  return (
    <View style={{ gap: 14 }}>
      <View style={[row, { justifyContent: "space-between" }]}>
        {control(
          "sidebar",
          t("assistHistory"),
          () => {
            if (history) setHistory(null);
            else searchHistory("");
          },
          busy || !access,
        )}
        <Text
          accessibilityRole="header"
          style={{ color: p.ink, fontSize: 20, fontWeight: "700" }}
        >
          AI Assist
        </Text>
        <View style={row}>
          {control("edit", t("assistNew"), () => openChat(), busy || !access)}
          {control("x", t("close"), close, false)}
        </View>
      </View>
      {history && (
        <View style={{ gap: 6 }}>
          {control("settings", t("settings"), () => setSettings(true))}
          <View style={row}>
            <TextInput
              value={historyQuery}
              onChangeText={setHistoryQuery}
              maxLength={120}
              accessibilityLabel={t("assistSearchHistory")}
              placeholder={t("assistSearchHistory")}
              placeholderTextColor={p.muted}
              style={{ flex: 1, color: p.ink, padding: 10 }}
              editable={!busy}
              returnKeyType="search"
              onSubmitEditing={() => searchHistory(historyQuery)}
            />
            {control(
              "search",
              t("assistSearchHistory"),
              () => searchHistory(historyQuery),
              busy,
            )}
          </View>
          {history.chats.length === 0 && (
            <Text style={{ color: p.muted }}>{t("assistEmpty")}</Text>
          )}
          {history.chats.map((chat) => (
            <Pressable
              key={chat.id}
              accessibilityRole="button"
              disabled={busy}
              onPress={() => openChat(chat.id)}
              style={{ padding: 12, backgroundColor: p.soft, borderRadius: 10 }}
            >
              <Text numberOfLines={2} style={{ color: p.ink }}>
                {chat.title}
              </Text>
            </Pressable>
          ))}
          {history.next && (
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() =>
                void run(async () => {
                  const next = await api.history(history.next!, appliedQuery);
                  if (mounted.current)
                    setHistory({
                      chats: [...history.chats, ...next.chats],
                      next: next.next,
                    });
                })
              }
            >
              <Text style={{ padding: 12, color: p.accent }}>{t("more")}</Text>
            </Pressable>
          )}
        </View>
      )}
      {!history &&
        !saved.length &&
        !entries.length &&
        !asking &&
        !queue.length &&
        !file && (
          <View style={{ gap: 4 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: showStarter }}
              onPress={() => setShowStarter((open) => !open)}
              style={{ alignSelf: "flex-start", padding: 8 }}
            >
              <Text style={{ color: p.accent }}>{t("assistStarter")}</Text>
            </Pressable>
            {showStarter && (
              <Text style={{ color: p.ink }}>
                {t("assistStarterSteps").replace("{mode}", () =>
                  t("assistAsk"),
                )}
              </Text>
            )}
          </View>
        )}
      {!history &&
        saved.map((message, index) => {
          const user = message.role === "user",
            text = user ? message.payload.question : message.payload.answer;
          return text ? (
            <View key={index}>
              <Text
                selectable
                style={{
                  alignSelf: user ? "flex-end" : "stretch",
                  color: p.ink,
                  padding: user ? 10 : 0,
                  borderRadius: 12,
                  backgroundColor: user ? p.soft : "transparent",
                }}
              >
                {text}
              </Text>
              {!user &&
                access?.cloud &&
                message.payload.itemId &&
                itemControl(
                  message.payload.itemId,
                  savedItems[index],
                  (value) =>
                    setSavedItems((previous) => ({
                      ...previous,
                      [index]: value,
                    })),
                )}
              {!user && taxControl(message.payload.taxId)}
              {!user && cloudOffer(message.payload.cloud_offer)}
              {!user &&
                message.payload.kot_lookup &&
                refreshKot(message.payload.kot_lookup)}
              {!user &&
                message.payload.exchange_id &&
                ratingControls(
                  message.payload.exchange_id,
                  message.payload.feedback_state,
                )}
            </View>
          ) : null;
        })}
      {!history &&
        entries.map(
          (
            {
              question,
              reply,
              result,
              savedItemId,
              savedTaxId,
              item,
              canRefreshPrint,
            },
            i,
          ) => (
            <View key={i} style={{ gap: 10 }}>
              <Text
                selectable
                style={{
                  alignSelf: "flex-end",
                  color: p.ink,
                  backgroundColor: p.soft,
                  padding: 10,
                  borderRadius: 12,
                }}
              >
                {question}
              </Text>
              <Text
                selectable
                style={{ color: p.ink, fontSize: 16, lineHeight: 23 }}
              >
                {reply.answer}
              </Text>
              {reply.kot_lookup && refreshKot(reply.kot_lookup)}
              {canRefreshPrint &&
                control(
                  "refresh-cw",
                  t("refresh") + " · " + reply.receipt_print?.number,
                  () => void run(() => printReceipt(reply, "refresh")),
                )}
              {reply.receipt_print?.requestId &&
                !result &&
                control(
                  "printer",
                  t("print") + " " + reply.receipt_print.number,
                  () => void run(() => printReceipt(reply, true)),
                  busy || !canApplyChanges,
                )}
              {result ? (
                <Text selectable style={{ color: p.accent }}>
                  {result}
                </Text>
              ) : (
                (reply.kitchen_review ||
                  reply.cash_review ||
                  reply.proposal ||
                  reply.sale_review ||
                  reply.setting_review) && (
                  <Pressable
                    accessibilityRole="button"
                    disabled={busy || !canApplyChanges}
                    onPress={() =>
                      void run(async () => {
                        if (reply.kitchen_review) {
                          const ticket = await api.sendKitchenTicket(
                            reply.kitchen_review,
                          );
                          update(i, { result: "KOT · " + ticket.sales_id });
                          return;
                        }
                        const saved = await api.confirm(reply);
                        if (saved.sales_id)
                          receiptContext.current = saved.sales_id;
                        update(i, {
                          savedItemId: saved.itemId ?? undefined,
                          savedTaxId: saved.taxId ?? undefined,
                          result:
                            saved.answer ||
                            (reply.cash_review
                              ? [t("saved"), saved.sale_number]
                                  .filter(Boolean)
                                  .join(" · ")
                              : t("done")),
                        });
                      })
                    }
                  >
                    <Text
                      style={{
                        color: canApplyChanges ? p.accent : p.muted,
                        paddingVertical: 10,
                        fontWeight: "700",
                      }}
                    >
                      {reply.kitchen_review
                        ? t("assistSend") + " KOT"
                        : t(reply.cash_review ? "cashReceived" : "save")}
                    </Text>
                  </Pressable>
                )
              )}
              {reply.cash_review && !result && (
                <>
                  {entries[i]?.waitingForCash && (
                    <Text style={{ color: p.ink }}>
                      {t("assistWaitingCash")}
                    </Text>
                  )}
                  {control(
                    "clock",
                    t("assistNotYet"),
                    () => update(i, { waitingForCash: true }),
                    busy,
                  )}
                  {control(
                    "x",
                    t("cancel"),
                    () => update(i, { result: t("assistCheckoutCancelled") }),
                    busy,
                  )}
                </>
              )}
              {(savedItemId || reply.itemId) &&
                itemControl((savedItemId || reply.itemId)!, item, (value) =>
                  update(i, { item: value }),
                )}
              {taxControl(savedTaxId || reply.taxId)}
              {cloudOffer(reply.cloud_offer)}
              {reply.exchange_id && ratingControls(reply.exchange_id)}
            </View>
          ),
        )}
      {!!error && (
        <Text accessibilityRole="alert" selectable style={{ color: p.danger }}>
          {error}
        </Text>
      )}
      {!access &&
        !busy &&
        control(
          "refresh-cw",
          t("retry"),
          () => void run(async () => setAccess(await api.access())),
        )}
      {busy && <ActivityIndicator color={p.accent} />}
      {access && !history && (
        <View
          style={{
            borderColor: p.line,
            borderWidth: 1,
            borderRadius: 16,
            padding: 10,
            backgroundColor: p.paper,
          }}
        >
          {access.cloud && file && (
            <View style={{ gap: 6, padding: 8 }}>
              <View style={row}>
                <Text style={{ color: p.ink, flex: 1 }}>{file.name}</Text>
                {control(
                  "x",
                  t("cancel"),
                  () => setFile(null),
                  busy && !asking,
                )}
              </View>
              {file.document && (
                <>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() =>
                      submitQuestion(documentReadingPrompt(locale), false)
                    }
                    style={{ alignSelf: "flex-start", paddingVertical: 6 }}
                  >
                    <Text style={{ color: p.accent }}>
                      {documentReadingPrompt(locale)}
                    </Text>
                  </Pressable>
                  <TextInput
                    multiline
                    editable={false}
                    accessibilityLabel={file.name}
                    value={file.document.text}
                    style={{
                      height: 96,
                      color: p.ink,
                      backgroundColor: p.soft,
                      padding: 8,
                    }}
                  />
                  <TextInput
                    multiline
                    editable={
                      !busy && (access.mode !== "read" || !!access.restaurant)
                    }
                    accessibilityLabel={t("items")}
                    placeholder="2 × SKU / 2 × SKU @ 45"
                    value={file.document.lines}
                    style={{
                      minHeight: 48,
                      maxHeight: 128,
                      color: p.ink,
                      padding: 8,
                      borderColor: p.line,
                      borderWidth: 1,
                    }}
                    onChangeText={(lines) =>
                      setFile({
                        name: file.name,
                        document: { ...file.document!, lines },
                      })
                    }
                  />
                  {(["cash", "sale_draft", "kot", "purchase_order"] as const)
                    .filter(
                      (type) =>
                        type === "purchase_order" ||
                        (type === "kot"
                          ? access.restaurant
                          : !access.restaurant),
                    )
                    .map((type) => {
                      const label =
                        type === "kot"
                          ? "KOT · " + t("items")
                          : t(
                              type === "cash"
                                ? "assistCashReview"
                                : type === "sale_draft"
                                  ? "assistQuoteReview"
                                  : "assistPurchaseReview",
                            );
                      return (
                        <Pressable
                          key={type}
                          accessibilityRole="button"
                          disabled={
                            busy ||
                            (access.mode === "read" && type !== "kot") ||
                            !canReviewLines(file.document!.lines)
                          }
                          onPress={() =>
                            void run(async () => {
                              const base = {
                                name: file.name,
                                document: file.document,
                              };
                              setFile(base);
                              const lines = file.document!.lines.trim();
                              if (type === "kot") {
                                const rows =
                                  await api.reviewKitchenLines(lines);
                                const tables =
                                  access.mode === "read"
                                    ? undefined
                                    : await api.kitchenTables();
                                const answer = [
                                  label,
                                  ...rows.map(
                                    (row) => row.qty + " × " + row.item_name,
                                  ),
                                ].join("\n");
                                if (mounted.current)
                                  setFile((current) =>
                                    current === base
                                      ? { ...base, answer, tables }
                                      : current,
                                  );
                              } else if (type === "cash") {
                                const review =
                                  await api.previewCashLines(lines);
                                if (mounted.current)
                                  setFile({
                                    ...base,
                                    documentReview: review,
                                    answer: review.answer,
                                  });
                              } else {
                                const draft = await api.previewDocumentDraft(
                                  type,
                                  lines,
                                );
                                const amount = new Intl.NumberFormat(locale, {
                                  style: "currency",
                                  currency,
                                });
                                const answer = [
                                  label,
                                  ...draft.groups.flatMap((group) =>
                                    [
                                      group.name,
                                      ...group.lines,
                                      t("total") +
                                        " · " +
                                        amount.format(group.total),
                                    ].filter(Boolean),
                                  ),
                                ].join("\n");
                                if (mounted.current)
                                  setFile({
                                    ...base,
                                    documentReview: {
                                      sale_review: draft.token,
                                      answer,
                                    },
                                    answer,
                                  });
                              }
                            })
                          }
                        >
                          <Text style={{ color: p.accent, padding: 8 }}>
                            {label}
                          </Text>
                        </Pressable>
                      );
                    })}
                </>
              )}
              {file.photo && (
                <View style={{ gap: 8 }}>
                  <Image
                    source={{ uri: "data:image/png;base64," + file.photo.data }}
                    style={{ width: 72, height: 72 }}
                    resizeMode="contain"
                  />
                  <TextInput
                    accessibilityLabel={t("assistPhotoTarget")}
                    placeholder={t("assistPhotoTarget")}
                    value={file.photo.target}
                    editable={!busy}
                    maxLength={200}
                    style={{
                      color: p.ink,
                      padding: 10,
                      backgroundColor: p.soft,
                    }}
                    onChangeText={(target) =>
                      setFile({ ...file, photo: { ...file.photo!, target } })
                    }
                  />
                  <Pressable
                    accessibilityRole="button"
                    disabled={
                      busy ||
                      !file.photo.target.trim() ||
                      access.mode === "read"
                    }
                    onPress={() =>
                      void run(async () => {
                        const result = await api.previewItemPhoto(
                          file.photo!.target.trim(),
                          file.photo!.data,
                        );
                        if (mounted.current)
                          setFile({
                            name: file.name,
                            answer: result.answer,
                            review: result.review,
                          });
                      })
                    }
                  >
                    <Text style={{ color: p.accent, padding: 8 }}>
                      {t("assistPhotoReview")}
                    </Text>
                  </Pressable>
                </View>
              )}
              {file.answer && !file.ticket && (
                <Text selectable style={{ color: p.ink }}>
                  {file.answer}
                </Text>
              )}
              {file.tables && access.mode !== "read" && (
                <View>
                  <Text style={{ color: p.ink }}>
                    {t("assistKitchenDestination")}
                  </Text>
                  <TextInput
                    accessibilityLabel={t("search")}
                    placeholder={t("search")}
                    value={file.tableSearch || ""}
                    editable={!busy}
                    style={{ color: p.ink, padding: 8 }}
                    onChangeText={(tableSearch) =>
                      setFile({ ...file, tableSearch, ticket: undefined })
                    }
                  />
                  {[
                    { id: "takeaway", name: t("assistTakeaway") },
                    ...file.tables,
                  ]
                    .filter((table) =>
                      table.name
                        .toLowerCase()
                        .includes((file.tableSearch || "").toLowerCase()),
                    )
                    .slice(0, 12)
                    .map((table) => (
                      <Pressable
                        key={table.id}
                        accessibilityRole="button"
                        disabled={busy}
                        onPress={() =>
                          void run(async () => {
                            const pending = { ...file, ticket: undefined };
                            setFile(pending);
                            const ticket = await api.prepareKitchenTicket(
                              table.id,
                              file.document!.lines,
                            );
                            if (mounted.current)
                              setFile((current) =>
                                current === pending
                                  ? { ...pending, ticket }
                                  : current,
                              );
                          })
                        }
                      >
                        <Text style={{ color: p.accent, padding: 8 }}>
                          {table.name}
                        </Text>
                      </Pressable>
                    ))}
                  {file.ticket && (
                    <>
                      <Text style={{ color: p.ink }}>
                        {[
                          file.ticket.destination === "takeaway"
                            ? t("assistTakeaway")
                            : file.ticket.table,
                          ...file.ticket.lines.map(
                            (line) => line.qty + " × " + line.item_name,
                          ),
                        ].join("\n")}
                      </Text>
                      <Pressable
                        accessibilityRole="button"
                        disabled={busy}
                        onPress={() =>
                          void run(async () => {
                            const sent = await api.sendKitchenTicket(
                              file.ticket!.review,
                            );
                            if (mounted.current)
                              setFile((current) =>
                                current === file
                                  ? {
                                      name: file.name,
                                      answer: "KOT · " + sent.sales_id,
                                    }
                                  : current,
                              );
                          })
                        }
                      >
                        <Text style={{ color: p.accent, padding: 8 }}>
                          {t("assistSend")} KOT
                        </Text>
                      </Pressable>
                    </>
                  )}
                </View>
              )}
              {!file.review &&
                file.selection?.kinds.map((kind) => (
                  <Pressable
                    key={kind}
                    accessibilityRole="button"
                    disabled={busy}
                    onPress={() =>
                      void run(async () => {
                        const review = await api.previewCsv(
                          kind,
                          file.selection!.encode(kind),
                          file.selection!.rowNumbers,
                        );
                        if (mounted.current)
                          setFile({
                            name: file.name,
                            answer: review.answer,
                            review: review.review,
                            selection:
                              kind === "prices" ? file.selection : undefined,
                          });
                      })
                    }
                  >
                    <Text style={{ color: p.accent, padding: 8 }}>
                      {t(
                        kind === "prices"
                          ? "assistCsvReview"
                          : "assistCsvItems",
                      )}{" "}
                      · {file.selection!.count}
                    </Text>
                  </Pressable>
                ))}
              {file.review && (
                <Pressable
                  accessibilityRole="button"
                  disabled={busy || !access.cloud || access.mode === "read"}
                  onPress={() =>
                    void run(async () => {
                      try {
                        const answer = await api.applyFile(file.review!);
                        if (mounted.current)
                          setFile({ name: file.name, answer });
                      } catch (error) {
                        if (
                          mounted.current &&
                          file.selection &&
                          error instanceof ApiError &&
                          error.code === "stale_price_review"
                        )
                          setFile({
                            name: file.name,
                            selection: file.selection,
                          });
                        throw error;
                      }
                    })
                  }
                >
                  <Text
                    style={{
                      color: access.mode === "read" ? p.muted : p.accent,
                      padding: 8,
                    }}
                  >
                    {t("save")}
                  </Text>
                </Pressable>
              )}
              {file.documentReview && (
                <Pressable
                  accessibilityRole="button"
                  disabled={busy || access.mode === "read" || !access.cloud}
                  onPress={() =>
                    void run(async () => {
                      const result = await api.confirm(file.documentReview!);
                      if (result.sales_id)
                        receiptContext.current = result.sales_id;
                      if (mounted.current)
                        setFile({
                          name: file.name,
                          answer: [
                            file.documentReview!.cash_review
                              ? t("saved")
                              : t("done"),
                            result.sale_number,
                            result.output?.quotation?.quote_id,
                            ...(result.output?.purchase_orders?.map(
                              (order) => order.po_id,
                            ) ?? []),
                          ]
                            .filter(Boolean)
                            .join(" · "),
                        });
                    })
                  }
                >
                  <Text style={{ color: p.accent, padding: 8 }}>
                    {t(
                      file.documentReview.cash_review ? "cashReceived" : "save",
                    )}
                  </Text>
                </Pressable>
              )}
            </View>
          )}
          {!!asking && (
            <View style={row}>
              <ActivityIndicator size="small" color={p.accent} />
              <Text numberOfLines={2} style={{ flex: 1, color: p.ink }}>
                {asking}
              </Text>
            </View>
          )}
          {queue.map((entry) => (
            <View key={entry.id} style={row}>
              {editing?.id === entry.id ? (
                <>
                  <TextInput
                    accessibilityLabel={t("change")}
                    value={editing.text}
                    maxLength={1000}
                    style={{ flex: 1, color: p.ink }}
                    onChangeText={(text) => setEditing({ id: entry.id, text })}
                  />
                  {control(
                    "check",
                    t("save"),
                    () => {
                      const text = editing.text.trim();
                      setQueue((current) =>
                        current.map((item) =>
                          item.id === entry.id ? { ...item, text } : item,
                        ),
                      );
                      setEditing(undefined);
                    },
                    !editing.text.trim(),
                  )}
                  {control(
                    "x",
                    t("cancel"),
                    () => setEditing(undefined),
                    false,
                  )}
                </>
              ) : (
                <>
                  <Text numberOfLines={2} style={{ flex: 1, color: p.muted }}>
                    {entry.text}
                  </Text>
                  {control(
                    "corner-up-left",
                    t("next") + " · " + entry.text,
                    () => {
                      setQueue((current) => {
                        const index = current.findIndex(
                          (item) => item.id === entry.id,
                        );
                        if (index <= 0) return current;
                        return [
                          current[index]!,
                          ...current.slice(0, index),
                          ...current.slice(index + 1),
                        ];
                      });
                    },
                    queue[0]?.id === entry.id,
                  )}
                  {control(
                    "edit-2",
                    t("change") + " · " + entry.text,
                    () => setEditing({ id: entry.id, text: entry.text }),
                    false,
                  )}
                  {control(
                    "trash-2",
                    t("clear") + " · " + entry.text,
                    () =>
                      setQueue((current) =>
                        current.filter((item) => item.id !== entry.id),
                      ),
                    false,
                  )}
                </>
              )}
            </View>
          ))}
          {paused &&
            queue.length > 0 &&
            control(
              "play",
              t("retry"),
              () => setPaused(false),
              busy || !!editing,
            )}
          <TextInput
            testID="assist-question"
            multiline
            maxLength={Math.max(1000, input.length)}
            editable={!busy || !!asking}
            value={input}
            onChangeText={setInput}
            placeholder={t("assistMessage")}
            accessibilityLabel={t("assistMessage")}
            placeholderTextColor={p.muted}
            style={{ color: p.ink, minHeight: 48, fontSize: 16 }}
          />
          {input.length > 1000 && (
            <Text accessibilityLiveRegion="polite" style={{ color: p.danger }}>
              {input.length} / 1000
            </Text>
          )}
          <View style={[row, { justifyContent: "space-between" }]}>
            {control(
              "plus",
              t("assistFile") +
                " / " +
                t("photoGallery") +
                (access.cloud ? "" : " · Cloud"),
              () => {
                setChoosing(false);
                setAttachments(!attachments);
              },
              busy || !access.cloud,
            )}
            <Pressable
              disabled={!access.cloud || busy}
              accessibilityRole="button"
              onPress={() => {
                setAttachments(false);
                setChoosing(!choosing);
              }}
            >
              <Text style={{ color: p.muted, padding: 6 }}>
                {t(modes[access.mode])}
              </Text>
            </Pressable>
            {control(
              recording ? "square" : "mic",
              recording
                ? t("done")
                : t("assistDictate") +
                    (!access.cloud
                      ? " · Cloud"
                      : !access.voice || !canDictate()
                        ? " · " + t("unavailable")
                        : ""),
              dictate,
              !recording &&
                (busy ||
                  input.length > 1000 ||
                  !access.cloud ||
                  !access.voice ||
                  !canDictate()),
            )}
            {control(
              "arrow-up",
              t("assistSend"),
              send,
              (busy && !asking) || !input.trim() || input.length > 1000,
            )}
          </View>
          {attachments && access.cloud && (
            <View style={{ gap: 4 }}>
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={attachFile}
              >
                <Text style={{ padding: 10, color: p.ink }}>
                  {t("assistFile")}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={busy || access.mode === "read"}
                onPress={attachPhoto}
              >
                <Text
                  style={{
                    padding: 10,
                    color: access.mode === "read" ? p.muted : p.ink,
                  }}
                >
                  {t("photoGallery")}
                </Text>
              </Pressable>
            </View>
          )}
          {choosing &&
            access.cloud &&
            Object.entries(modes).map(([key, label]) => (
              <Pressable
                key={key}
                disabled={busy}
                accessibilityRole="button"
                onPress={() =>
                  void run(async () => {
                    const value = await api.setMode(
                      key as AssistAccess["mode"],
                    );
                    setAccess({ ...access, mode: value });
                    setChoosing(false);
                  })
                }
              >
                <Text style={{ padding: 10, color: p.ink }}>{t(label)}</Text>
              </Pressable>
            ))}
        </View>
      )}
    </View>
  );
}
