export function detailLabel(...fields: (string | undefined | null)[]) {
  return fields
    .map((value) => value?.trim())
    .filter(Boolean)
    .join(" · ");
}

export function itemGlyph(visual: string) {
  const glyph = visual.trim();
  return glyph === "■" ? "" : glyph;
}
