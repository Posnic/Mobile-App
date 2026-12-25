import { z } from "zod";

const effort = z.enum(["low", "medium", "high"]);
const levels = z.array(effort).catch([]);
const model = z.object({
  id: z.string(),
  label: z.string().trim().min(1),
  provider: z.string(),
  efforts: levels,
  visible: z.boolean().optional(),
});
const list = z
  .array(z.unknown())
  .catch([])
  .transform((rows) =>
    rows.flatMap((row) => {
      const parsed = model.safeParse(row);
      return parsed.success && parsed.data.visible !== false
        ? [parsed.data]
        : [];
    }),
  );

// Only the public, selectable catalog belongs in the chat. In particular,
// configured entries and connection settings can include hidden models.
export const modelCatalog = z
  .object({
    standardLabel: z.string().trim().min(1).catch("Standard"),
    standardEfforts: levels,
    defaultModel: z.string().optional(),
    assigned: list,
    shop: list,
    premium: z.boolean().catch(false),
    premiumLabel: z.string().trim().min(1).catch("Advanced"),
  })
  .optional()
  .catch(undefined);

export type ModelChoice = { id: string; effort?: z.infer<typeof effort> };
export type ChatModel = {
  id: string;
  label: string;
  account: "Posnic" | "shop";
  provider: string;
  efforts: z.infer<typeof effort>[];
};

// Search only visible fields. Keep version dots significant and avoid
// joining a model suffix to an account or provider prefix.
export function modelSearch(query: string) {
  const normalize = (text: string) =>
    text
      .normalize("NFKC")
      .toLowerCase()
      .replace(/[-_/\u00b7\u2013\u2014\s]+/g, " ")
      .trim();
  const words = normalize(query).split(" ").filter(Boolean);
  return (fields: string[]) => {
    if (!words.length) return true;
    const compact = fields.map((field) => normalize(field).replace(/ /g, ""));
    return words.every((word) => compact.some((field) => field.includes(word)));
  };
}

export function chatModels(access?: {
  cloud: boolean;
  models?: z.infer<typeof modelCatalog>;
}) {
  const data = access?.models;
  if (!access?.cloud || !data) return [];
  const rows: ChatModel[] = [
    {
      id: "standard",
      label: data.standardLabel,
      provider: "",
      account: "Posnic",
      efforts: data.standardEfforts,
    },
  ];
  const seen = new Set<string>();
  for (const account of ["Posnic", "shop"] as const) {
    const shop = account === "shop";
    for (const m of shop ? data.shop : data.assigned) {
      if (
        !(shop ? /^shop-[a-f0-9]{32}$/ : /^[a-f0-9]{32}$/).test(m.id) ||
        seen.has(m.id)
      )
        continue;
      seen.add(m.id);
      rows.push({
        id: m.id,
        label: m.label,
        provider: m.provider,
        account,
        efforts: shop ? [] : [...new Set(m.efforts)],
      });
    }
  }
  if (data.premium)
    rows.push({
      id: "premium",
      provider: "",
      account: "Posnic",
      label: data.premiumLabel,
      efforts: [],
    });
  return rows;
}

export function selectedModel(
  rows: ChatModel[],
  choice?: ModelChoice,
  preferred?: string,
) {
  const row = rows.find((m) => m.id === (choice?.id ?? preferred)) ?? rows[0];
  if (!row) return;
  const level = choice?.id === row.id ? choice.effort : undefined;
  return {
    id: row.id,
    effort: level && row.efforts.includes(level) ? level : undefined,
  };
}

export function modelFields(choice?: ModelChoice) {
  if (!choice) return {};
  return {
    assist_model: choice.id,
    ...(choice.effort ? { assist_effort: choice.effort } : {}),
  };
}
