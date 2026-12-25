export function cashReply(
  text: string,
  t: (key: string) => string,
  method?: string,
  credit = false,
) {
  const normalize = (value: string) =>
    value
      .normalize("NFC")
      .trim()
      .toLowerCase()
      .replace(/[.!।。！]+$/u, "")
      .trim()
      .replace(/^हाँ$/u, "हां");
  const value = normalize(text);
  if (!value) return undefined;
  const aliases = {
    yes: credit
      ? ["yes", t("yes"), "record credit sale", t("assistCreditSave")]
      : method
        ? [
            "yes",
            t("yes"),
            method + " received",
            "confirm " + method + " received",
          ]
        : [
            "yes",
            "cash received",
            "yes, cash received",
            t("yes"),
            t("cashReceived"),
          ],
    no: ["no", "not yet", t("no"), t("assistNotYet")],
    cancel: ["cancel", t("cancel")],
  };
  const matches = Object.entries(aliases).filter(([, words]) =>
    words.some((word) => normalize(word) === value),
  );
  return matches.length === 1 ? matches[0]?.[0] : undefined;
}
