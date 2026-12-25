export type CsvKind = "prices" | "import";
const priceFields = ["itemid", "selling_price"];
export const itemFields =
  "name itemid barcode_id category_name supplier_name discount_amount discount_percentage hsncode hsndescription tax_name tax tax_type mrp_price company_price selling_price available_quantity unit sort_order".split(
    " ",
  );

export function readAssistCsv(text: string) {
  const rows: string[][] = [];
  let row: string[] = [],
    value = "",
    quoted = false,
    closed = false;
  const invalid = () => {
    throw new Error("assistCsvInvalid");
  };
  const cell = () => {
    row.push(value);
    value = "";
    closed = false;
  };
  const end = () => {
    cell();
    rows.push(row);
    row = [];
    if (rows.length > 501) invalid();
  };
  text = text.replace(/^\uFEFF/, "");
  const directive = text.match(/^sep=([,;])\r?\n/i);
  if (directive) text = text.slice(directive[0].length);
  const header = (text.split(/[\r\n]/, 1)[0] ?? "").replace(
    /"(?:[^"]|"")*"/g,
    "",
  );
  const delimiter =
    directive?.[1] ??
    (!header.includes(",") && header.includes(";") ? ";" : ",");
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') value += ch;
      else if (text[i + 1] === '"') {
        value += '"';
        i++;
      } else {
        quoted = false;
        closed = true;
      }
    } else if (ch === delimiter) cell();
    else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      end();
    } else if (!closed && !value && ch === '"') quoted = true;
    else if (closed || ch === '"') invalid();
    else value += ch;
  }
  if (quoted) invalid();
  if (value || closed || row.length) end();
  if (rows.length < 2) invalid();
  const headers = rows[0]!.map((h) => h.trim().toLowerCase());
  if (rows.slice(1).some((r) => r.length !== headers.length)) invalid();
  const matches = (fields: string[]) =>
    fields.every(
      (f) =>
        headers.includes(f) && headers.indexOf(f) === headers.lastIndexOf(f),
    );
  if (!matches(priceFields)) invalid();
  if (delimiter === ";") {
    const column = headers.indexOf("selling_price");
    for (const r of rows.slice(1)) {
      const price = r[column]!.trim();
      if (!price.includes(",")) continue;
      if (!/^\d+,\d{1,2}$/.test(price)) invalid();
      r[column] = price.replace(",", ".");
    }
  }
  const kinds: CsvKind[] = matches(itemFields)
    ? ["prices", "import"]
    : ["prices"];
  function encode(kind: CsvKind) {
    if (!kinds.includes(kind)) invalid();
    const fields = kind === "prices" ? priceFields : itemFields;
    const columns = fields.map((f) => headers.indexOf(f));
    const lines = rows
      .slice(1)
      .map((r) =>
        columns.map((c) => '"' + r[c]!.replace(/"/g, '""') + '"').join(","),
      );
    const bytes = new TextEncoder().encode(
      [fields.join(","), ...lines].join("\r\n"),
    );
    if (bytes.length > 768 * 1024) invalid();
    let raw = "";
    for (let i = 0; i < bytes.length; i += 4096)
      raw += String.fromCharCode(...bytes.subarray(i, i + 4096));
    return btoa(raw);
  }
  function matchesReview(
    changes: { row: number; sku: string; after: number; stockAfter?: number }[],
    rowNumbers?: number[],
  ) {
    return (
      changes.length === rows.length - 1 &&
      changes.every((change, i) => {
        const source = rows[i + 1]!;
        const sku = source[headers.indexOf("itemid")]!.trim();
        const price = source[headers.indexOf("selling_price")]!.trim();
        return (
          change.row === (rowNumbers?.[i] ?? i + 2) &&
          (!sku || change.sku === sku) &&
          price !== "" &&
          change.after === Number(price) &&
          (change.stockAfter === undefined ||
            change.stockAfter ===
              Number(source[headers.indexOf("available_quantity")]))
        );
      })
    );
  }
  return { count: rows.length - 1, kinds, encode, matchesReview };
}
