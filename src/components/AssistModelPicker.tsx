import React, { useState } from "react";
import {
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  useWindowDimensions,
  Text,
  TextInput,
  View,
} from "react-native";
import Feather from "@expo/vector-icons/Feather";
import type { ChatModel, ModelChoice } from "../services/assistModels";

const reasoning = {
  low: "assistLow",
  medium: "assistMedium",
  high: "assistHigh",
} as const;
export function ModelPicker({
  rows,
  choice,
  save,
  p,
  t,
  disabled,
}: {
  rows: ChatModel[];
  choice: ModelChoice;
  save: (choice: ModelChoice) => void;
  p: Record<
    "paper" | "ink" | "muted" | "accent" | "soft" | "line" | "onAccent",
    string
  >;
  t: (key: string) => string;
  disabled: boolean;
}) {
  const { height, fontScale } = useWindowDimensions();
  const compact = height < 460 * fontScale;
  const Body = compact ? ScrollView : View;
  const List = compact ? View : ScrollView;
  const [draft, setDraft] = useState<ModelChoice>();
  const [query, setQuery] = useState("");
  const current = rows.find((r) => r.id === choice.id);
  const trigger = React.useRef<View>(null);
  const open = !!draft && !!current;
  React.useLayoutEffect(() => {
    if (!open || Platform.OS !== "web") return;
    // React Native Web portals the picker into a separate body child.
    // Its focus trap alone leaves the underlying shop in the accessibility tree.
    const button = trigger.current as unknown as HTMLElement | null;
    const shop = button?.closest("body > *");
    if (!(shop instanceof HTMLElement) || shop.inert) return;
    shop.inert = true;
    return () => {
      shop.inert = false;
      if (button?.isConnected) button.focus({ preventScroll: true });
    };
  }, [open]);
  if (!current) return null;
  const account = (r: ChatModel) =>
    r.account === "shop" ? t("assistShopAccount") : "Posnic";
  const info = (r: ChatModel) =>
    [
      account(r),
      (
        {
          bedrock: "AWS Bedrock",
          openai: "OpenAI",
          anthropic: "Anthropic",
          openrouter: "OpenRouter",
        } as Record<string, string>
      )[r.provider] || r.provider,
    ]
      .filter(Boolean)
      .join(" · ");
  const active = rows.find((r) => r.id === draft?.id);
  const caption = [
    rows.some(
      (r) =>
        r.id !== current.id &&
        r.label.toLowerCase() === current.label.toLowerCase(),
    )
      ? account(current)
      : "",
    current.label,
    choice.effort ? t(reasoning[choice.effort]) : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const words = query.trim().toLowerCase().split(/\s+/);
  const options = rows
    .filter((r) =>
      words.every((w) => (r.label + " " + info(r)).toLowerCase().includes(w)),
    )
    .sort((a, b) => Number(b.id === active?.id) - Number(a.id === active?.id));
  const effortControls = draft && !!active?.efforts.length && (
    <View
      style={{
        flexDirection: compact ? "row" : "column",
        alignItems: compact ? "center" : "stretch",
        flexWrap: "wrap",
        gap: 8,
      }}
    >
      <Text style={{ color: p.ink, fontWeight: "600" }}>
        {t("assistReasoning")}
      </Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        {[undefined, ...active.efforts].map((level) => (
          <Pressable
            key={level ?? "default"}
            accessibilityRole="radio"
            aria-checked={draft.effort === level}
            accessibilityState={{
              checked: draft.effort === level,
            }}
            onPress={() => setDraft({ ...draft, effort: level })}
            style={{
              minHeight: 40,
              justifyContent: "center",
              borderRadius: 10,
              borderWidth: 1,
              paddingHorizontal: 8,
              borderColor: draft.effort === level ? p.accent : p.line,
              backgroundColor: draft.effort === level ? p.soft : p.paper,
            }}
          >
            <Text
              style={{
                color: draft.effort === level ? p.accent : p.ink,
              }}
            >
              {t(level ? reasoning[level] : "default")}
            </Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
  const close = () => {
    setDraft(undefined);
    setQuery("");
  };
  return (
    <>
      <Pressable
        ref={trigger}
        testID="assist-model"
        accessibilityRole="button"
        accessibilityLabel={t("assistModel") + " · " + caption}
        disabled={disabled}
        onPress={() => setDraft(choice)}
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          alignSelf: "flex-start",
          maxWidth: "100%",
          minHeight: 40,
          borderRadius: 14,
          paddingHorizontal: 10,
          backgroundColor: p.soft,
        }}
      >
        <Feather name="cpu" size={15} color={p.accent} />
        <Text
          numberOfLines={1}
          style={{ color: p.ink, fontWeight: "600", flexShrink: 1 }}
        >
          {caption}
        </Text>
        <Feather name="chevron-down" size={16} color={p.muted} />
      </Pressable>
      {!!draft && (
        <Modal
          visible
          accessibilityLabel={t("assistModel")}
          transparent
          animationType={Platform.OS === "web" ? "none" : "fade"}
          onRequestClose={close}
        >
          <KeyboardAvoidingView
            behavior={Platform.OS === "ios" ? "padding" : undefined}
            style={{
              flex: 1,
              justifyContent: "center",
              alignItems: "center",
              backgroundColor: "#09172380",
              padding: 12,
            }}
          >
            <View
              accessibilityViewIsModal
              style={{
                width: "100%",
                maxWidth: compact ? 600 : 460,
                maxHeight: compact ? "100%" : "92%",
                backgroundColor: p.paper,
                borderRadius: 20,
                padding: compact ? 10 : 16,
                gap: compact ? 6 : 10,
              }}
            >
              <View
                style={{ flexDirection: "row", alignItems: "center", gap: 8 }}
              >
                <Text
                  accessibilityRole="header"
                  style={{
                    flex: 1,
                    color: p.ink,
                    fontSize: 19,
                    fontWeight: "700",
                  }}
                >
                  {t("assistModel")}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("close")}
                  onPress={close}
                  style={{ padding: 10 }}
                >
                  <Feather name="x" size={21} color={p.ink} />
                </Pressable>
              </View>
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 8,
                  paddingHorizontal: 10,
                  borderWidth: 1,
                  borderColor: p.line,
                  borderRadius: 12,
                }}
              >
                <Feather name="search" size={17} color={p.muted} />
                <TextInput
                  testID="assist-model-search"
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoFocus
                  accessibilityLabel={t("assistModelSearch")}
                  placeholder={t("assistModelSearch")}
                  placeholderTextColor={p.muted}
                  value={query}
                  onChangeText={setQuery}
                  style={{ flex: 1, minHeight: 44, fontSize: 16, color: p.ink }}
                />
                {!!query && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t("clear")}
                    onPress={() => setQuery("")}
                    style={{ padding: 8 }}
                  >
                    <Feather name="x" color={p.ink} size={16} />
                  </Pressable>
                )}
              </View>
              <Body
                style={{ flexShrink: 1, gap: compact ? 4 : 10 }}
                {...(compact
                  ? { keyboardShouldPersistTaps: "handled" as const }
                  : {})}
              >
                {compact && effortControls}
                <List
                  {...(!compact
                    ? { keyboardShouldPersistTaps: "handled" as const }
                    : {})}
                  style={{ flexShrink: compact ? 0 : 1 }}
                >
                  {!options.length && (
                    <Text
                      accessibilityLiveRegion="polite"
                      style={{ color: p.muted, padding: 12 }}
                    >
                      {t("assistModelEmpty")}
                    </Text>
                  )}
                  {options.map((r) => (
                    <Pressable
                      key={r.id}
                      accessibilityRole="radio"
                      aria-checked={active?.id === r.id}
                      accessibilityLabel={r.label + " · " + info(r)}
                      accessibilityState={{ checked: active?.id === r.id }}
                      onPress={() => {
                        Keyboard.dismiss();
                        if (r.id !== draft.id) setDraft({ id: r.id });
                        setQuery("");
                      }}
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 10,
                        padding: 12,
                        borderRadius: 12,
                        backgroundColor: r.id === draft.id ? p.soft : p.paper,
                      }}
                    >
                      <View style={{ flex: 1, gap: 3 }}>
                        <Text
                          style={{
                            color: p.ink,
                            fontWeight: "600",
                            fontSize: 16,
                          }}
                        >
                          {r.label}
                        </Text>
                        <Text style={{ color: p.muted, fontSize: 13 }}>
                          {info(r)}
                        </Text>
                      </View>
                      {r.id === draft.id && (
                        <Feather name="check" size={20} color={p.accent} />
                      )}
                    </Pressable>
                  ))}
                </List>
                {!compact && effortControls}
              </Body>
              <Pressable
                accessibilityRole="button"
                disabled={!active || disabled}
                onPress={() => {
                  save(draft);
                  close();
                }}
                style={{
                  minHeight: 46,
                  alignItems: "center",
                  justifyContent: "center",
                  borderRadius: 12,
                  backgroundColor: p.accent,
                }}
              >
                <Text style={{ color: p.onAccent, fontWeight: "700" }}>
                  {t("done")}
                </Text>
              </Pressable>
            </View>
          </KeyboardAvoidingView>
        </Modal>
      )}
    </>
  );
}
