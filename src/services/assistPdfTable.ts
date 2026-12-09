type Cell = { x: number; y: number; value: string };

// Keep the original excerpt separate. These suggestions go in the editable order form.
export function pdfOrderLines(cells: Cell[]) {
  const ordered = cells
    .filter((cell) => cell.value.trim())
    .sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: Cell[][] = [];
  for (const cell of ordered) {
    const last = rows.at(-1);
    if (last && Math.abs(last[0]!.y - cell.y) <= 2) last.push(cell);
    else rows.push([cell]);
  }
  const result: string[] = [];
  let columns:
    { headers: Cell[]; sku: number; qty: number; cost: number } | undefined;
  for (const row of rows) {
    row.sort((a, b) => a.x - b.x);
    const labels = row.map(({ value }) => value.trim().toLowerCase());
    const sku = labels.findIndex((value) =>
      /^(sku|item code|barcode)$/.test(value),
    );
    const qty = labels.findIndex((value) => /^(qty\.?|quantity)$/.test(value));
    if (sku >= 0 && qty >= 0) {
      if (row.length > 50) {
        columns = undefined;
        continue;
      }
      columns = {
        headers: row,
        sku,
        qty,
        cost: labels.findIndex((value) =>
          /^(unit cost|unit price|rate)$/.test(value),
        ),
      };
      continue;
    }
    const plain = row.map((cell) => cell.value.trim()).join(" ");
    if (/^\d+(?:\.\d{1,3})?\s*[x×]\s+\S/i.test(plain)) {
      result.push(plain);
      continue;
    }
    if (!columns) continue;
    if (
      /^(?:sub\s*total|grand total|total|tax total|amount due)\b/i.test(plain)
    ) {
      columns = undefined;
      continue;
    }
    const { headers } = columns;
    const values: string[][] = headers.map(() => []);
    for (const cell of row) {
      const index = headers.reduce(
        (best, header, i) =>
          Math.abs(header.x - cell.x) < Math.abs(headers[best]!.x - cell.x)
            ? i
            : best,
        0,
      );
      values[index]!.push(cell.value.trim());
    }
    const code = values[columns.sku]!.join(" ");
    const quantity = values[columns.qty]!.join(" ");
    if (!quantity && !code) continue;
    if (!code) return;
    if (
      !/^\d+(?:\.\d{1,3})?$/.test(quantity) ||
      Number(quantity) <= 0 ||
      Number(quantity) > 100000
    )
      return;
    const cost = values[columns.cost]?.join(" ") || "";
    if (columns.cost >= 0 && !/^\d+(?:\.\d{1,2})?$/.test(cost)) return;
    result.push(quantity + " x " + code + (cost ? " @ " + cost : ""));
  }
  return result;
}
