import { DOMParser } from "@xmldom/xmldom";
import { Unzip, UnzipInflate, strFromU8 } from "fflate";
import { readAssistCsv, itemFields } from "./assistCsv";

export const workbookLimit = 4 * 1024 * 1024;
const xmlLimit = 4 * 1024 * 1024;

function invalid(): never {
  throw Error("assistWorkbookInvalid");
}

// Inflate only workbook metadata, shared strings and the single worksheet.
// Enforce the limit on actual output, including archives with no size header.
function workbookParts(bytes: Uint8Array) {
  if (!bytes.length || bytes.length > workbookLimit) invalid();
  const parts = new Map<string, string>();
  const seen = new Set<string>();
  let expanded = 0;
  const unzip = new Unzip((entry) => {
    if (seen.has(entry.name) || seen.size >= 2000) invalid();
    seen.add(entry.name);
    if (
      !/^xl\/(?:workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml)$/.test(
        entry.name,
      )
    )
      return;
    const chunks: Uint8Array[] = [];
    let length = 0;
    entry.ondata = (error, chunk, final) => {
      if (error) invalid();
      expanded += chunk.length;
      if (expanded > xmlLimit) invalid();
      chunks.push(chunk);
      length += chunk.length;
      if (final) {
        const data = new Uint8Array(length);
        let offset = 0;
        for (const part of chunks) {
          data.set(part, offset);
          offset += part.length;
        }
        parts.set(entry.name, strFromU8(data));
      }
    };
    entry.start();
  });
  unzip.register(UnzipInflate);
  for (let i = 0; i < bytes.length; i += 2048)
    unzip.push(bytes.subarray(i, i + 2048), i + 2048 >= bytes.length);
  return parts;
}

export function readAssistWorkbook(bytes: Uint8Array) {
  try {
    const parts = workbookParts(bytes);
    function xml(path: string) {
      const text = parts.get(path);
      if (!text || /<!DOCTYPE/i.test(text)) invalid();
      return new DOMParser({ onError: invalid }).parseFromString(
        text,
        "application/xml",
      );
    }
    const sheets = xml("xl/workbook.xml").getElementsByTagNameNS("*", "sheet");
    if (sheets.length !== 1) invalid();
    const id = sheets[0]!.getAttributeNS(
      "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
      "id",
    );
    const rel = Array.from(
      xml("xl/_rels/workbook.xml.rels").getElementsByTagNameNS(
        "*",
        "Relationship",
      ),
    ).filter(
      (r) =>
        id &&
        r.getAttribute("Id") === id &&
        r.getAttribute("Type")?.endsWith("/worksheet") &&
        !r.hasAttribute("TargetMode"),
    );
    if (rel.length !== 1) invalid();
    const target = rel[0]!.getAttribute("Target") || "";
    const path = target.startsWith("/") ? target.slice(1) : "xl/" + target;
    if (!/^xl\/worksheets\/[^/]+\.xml$/.test(path)) invalid();
    const strings = parts.has("xl/sharedStrings.xml")
      ? Array.from(
          xml("xl/sharedStrings.xml").getElementsByTagNameNS("*", "si"),
          (s) => s.textContent || "",
        )
      : [];
    const rows = Array.from(xml(path).getElementsByTagNameNS("*", "row"));
    if (rows.length < 2 || rows.length > 501) invalid();
    const selected = new Map<number, string>();
    const supported = new Set(itemFields);
    const unusable = new Set<string>();
    let characters = 0;
    const rowNumbers: number[] = [];
    const matrix = rows.map((row, index) => {
      const cells = Array.from(row.getElementsByTagNameNS("*", "c"));
      const number = Number(
        row.getAttribute("r") ||
          cells[0]?.getAttribute("r")?.match(/\d+$/)?.[0] ||
          (rowNumbers.at(-1) || 0) + 1,
      );
      if (
        !Number.isInteger(number) ||
        number <= (rowNumbers.at(-1) || 0) ||
        number > 1048576
      )
        invalid();
      rowNumbers.push(number);
      const values = new Map<number, string>();
      for (const cell of cells) {
        const address = /^([A-Z]{1,3})[1-9]\d*$/.exec(
          cell.getAttribute("r") || "",
        );
        if (!address) invalid();
        let column = 0;
        for (const char of address[1]!)
          column = column * 26 + char.charCodeAt(0) - 64;
        if (index && !selected.has(column)) continue;
        const type = cell.getAttribute("t") || "n";
        const raw = cell.getElementsByTagNameNS("*", "v")[0]?.textContent || "";
        const value =
          type === "s"
            ? /^\d+$/.test(raw)
              ? strings[Number(raw)]
              : undefined
            : type === "inlineStr"
              ? cell.textContent
              : raw;
        if (!index && !supported.has((value || "").trim().toLowerCase()))
          continue;
        if (values.has(column)) invalid();
        if (!index) selected.set(column, (value || "").trim().toLowerCase());
        const field = selected.get(column)!;
        if (
          value == null ||
          cell.getElementsByTagNameNS("*", "f").length ||
          !["n", "s", "inlineStr", "str"].includes(type) ||
          (type === "n" &&
            Number(cell.getAttribute("s")) &&
            ["itemid", "barcode_id", "hsncode"].includes(field))
        )
          unusable.add(field);
        characters += (value || "").length;
        if (characters > 768 * 1024) invalid();
        values.set(column, value || "");
      }
      return Array.from(
        selected.keys(),
        (col) => '"' + (values.get(col) || "").replace(/"/g, '""') + '"',
      ).join(",");
    });
    const selection = readAssistCsv(matrix.join("\r\n"));
    const kinds = selection.kinds.filter(
      (kind) =>
        !(kind === "prices" ? ["itemid", "selling_price"] : itemFields).some(
          (f) => unusable.has(f),
        ),
    );
    if (!kinds.length) invalid();
    return {
      count: selection.count,
      rowNumbers: rowNumbers.some((n, i) => n !== i + 1)
        ? rowNumbers.slice(1)
        : undefined,
      kinds,
      encode(kind: (typeof kinds)[number]) {
        if (!kinds.includes(kind)) invalid();
        return selection.encode(kind);
      },
    };
  } catch {
    return invalid();
  }
}
