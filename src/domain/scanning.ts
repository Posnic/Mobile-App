import type { BarcodeType } from "expo-camera";
import type { Item } from "./types";

// Accept the same item labels at checkout, creation and stock entry.
export const itemBarcodeTypes: BarcodeType[] = [
  "qr",
  "ean13",
  "ean8",
  "code128",
  "code39",
  "upc_a",
  "upc_e",
  "itf14",
  "datamatrix",
];

// Some camera decoders report UPC-A as EAN-13 with one extra zero.
// Only consider the equivalent scan for these symbologies, never typed codes.
export function cameraAlternate(code: string, format?: string) {
  if (format !== "ean13" && format !== "upc_a") return "";
  if (!/^(?:0\d{12}|\d{12})$/.test(code)) return "";
  const ean = code.length === 12 ? "0" + code : code;
  const sum = [...ean].reduce(
    (total, digit, i) => total + Number(digit) * (i % 2 ? 3 : 1),
    0,
  );
  if (sum % 10) return "";
  return code.length === 12 ? ean : code.slice(1);
}

export function combineScans<T extends { id: string }>(
  first: T[],
  second: T[],
) {
  const seen = new Set(first.map((row) => row.id));
  return [...first, ...second.filter((row) => !seen.has(row.id))];
}

/** Product data stays opaque: preserve leading zeroes; never navigate scanned URLs. */
export function isItemScan(input: string, maxLength = 512): boolean {
  const code = input.trim();
  return (
    !!code &&
    input.length <= maxLength &&
    !/[\x00-\x1f\x7f]/.test(input) &&
    !/^(?:upi:|https?:|posnic:|%B|;\d{12,19}=)/i.test(code)
  );
}

export function resolveProductScan(
  items: Item[],
  input: string,
  format?: string,
): Item {
  const code = input.replace(/[\r\n]+$/, "");
  if (!isItemScan(code)) throw new Error("invalidScan");
  const alternate = cameraAlternate(code, format);
  const codes = alternate ? [code, alternate] : [code];
  const matches = items.filter(
    (item) =>
      item.active &&
      codes.some(
        (value) => item.barcode === value || item.barcodes?.includes(value),
      ),
  );
  if (matches.length !== 1)
    throw new Error(matches.length ? "multipleMatches" : "noMatch");
  return matches[0]!;
}
