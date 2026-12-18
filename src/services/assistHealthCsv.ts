import { z } from "zod";
import { reportFields, type ReportView } from "./assistReport";

export const healthTicket = z.object({
  at: z.string().datetime(),
  check: z.string().regex(/^[a-f0-9]{64}$/),
});

export function verifiedHealthCsv(
  raw: unknown,
  check: string,
  views: ReportView[],
) {
  const response = z
    .object({
      data: z.object({
        check: z.literal(check),
        checkedAt: z.string().datetime(),
        tables: reportFields.presentations,
      }),
    })
    .parse(raw);
  const { checkedAt, tables } = response.data;
  // Recomputed sections omit display-only charts and replace snapshot times.
  const shown = views
    .filter((v) => !v.waterfall)
    .map(({ snapshot_at, ...table }) => table);
  if (!tables || JSON.stringify(shown) !== JSON.stringify(tables))
    throw Error("Report changed");
  const lines: unknown[][] = [
    [
      "Section",
      "Coverage",
      "Currency",
      "Measure",
      "Previous",
      "Current",
      "Change",
      "Note",
    ],
  ];
  for (const v of tables) {
    const comparison = v.layout === "performanceReview";
    const coverage = comparison ? v.note : checkedAt;
    for (const row of v.rows) {
      if (comparison)
        lines.push([
          v.title,
          coverage,
          v.currency,
          row[0],
          ...row.slice(1),
          v.warning,
        ]);
      else if (v.columns[1] === "Currency") {
        for (let i = 2; i < v.columns.length; i++)
          lines.push([
            v.title,
            coverage,
            row[1],
            row[0] + " · " + v.columns[i],
            "",
            row[i],
            "",
            v.note,
          ]);
      } else
        lines.push([v.title, coverage, "", row[0], "", row[1], "", v.note]);
    }
    if (!v.rows.length)
      lines.push([
        v.title,
        coverage,
        "",
        "No open balances",
        "",
        "",
        "",
        v.note,
      ]);
  }
  const cell = (value: unknown) => {
    const text = String(value ?? "");
    const guard =
      /^[\s\u0000-\u001f]*[=+@-]/.test(text) && !/^[+-]\d+(\.\d+)?$/.test(text);
    return '"' + (guard ? "'" : "") + text.replace(/"/g, '""') + '"';
  };
  return (
    "\uFEFF" + lines.map((row) => row.map(cell).join(",")).join("\r\n") + "\r\n"
  );
}
