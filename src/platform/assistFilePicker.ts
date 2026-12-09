import { File } from "expo-file-system";
import { requireOptionalNativeModule } from "expo";
import { documentKind } from "../services/assistDocument";

const recognition = requireOptionalNativeModule<{
  readPdf?(base64: string): Promise<string>;
  readPdfPages?(base64: string): Promise<string[]>;
}>("PosnicRecognition");
export const localPdf = typeof recognition?.readPdf === "function";

export async function pickAssistFile() {
  const selection = await File.pickFileAsync({
    mimeTypes: [
      ...(localPdf ? ["application/pdf"] : []),
      "text/csv",
      "text/plain",
      "text/markdown",
      "application/vnd.ms-excel",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "text/comma-separated-values",
    ],
  });
  if (selection.canceled) return null;
  const file = selection.result;
  if (
    /\.xlsx$/i.test(file.name) ||
    file.type ===
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  ) {
    const { readAssistWorkbook, workbookLimit } =
      await import("../services/assistWorkbook");
    if (file.size <= 0 || file.size > workbookLimit)
      throw Error("assistWorkbookInvalid");
    return {
      kind: "workbook" as const,
      name: file.name,
      selection: readAssistWorkbook(await file.bytes()),
    };
  }
  if (/\.pdf$/i.test(file.name) || file.type === "application/pdf") {
    if (!recognition?.readPdf || file.size <= 0 || file.size > 6 * 1024 * 1024)
      throw Error("assistPdfInvalid");
    try {
      const encoded = await file.base64();
      if (recognition.readPdfPages) {
        const pages = await recognition.readPdfPages(encoded);
        return {
          kind: "text" as const,
          name: file.name,
          text: pages.join("\n"),
          pages,
        };
      }
      const text = await recognition.readPdf(encoded);
      return { kind: "text" as const, name: file.name, text };
    } catch {
      throw Error("assistPdfInvalid");
    }
  }
  // Some Android providers expose only an opaque document ID and report CSV as
  // text/plain. Check the header before applying the smaller text-note limit.
  if (
    !/\.(csv|md|txt)$/i.test(file.name) &&
    file.size > 0 &&
    file.size <= 768 * 1024
  ) {
    const text = await file.text();
    const header = (text.split(/[\r\n]/, 1)[0] || "")
      .replace(/^\uFEFF/, "")
      .split(",")
      .map((cell) => cell.trim().replace(/^"|"$/g, "").toLowerCase());
    if (header.includes("itemid") && header.includes("selling_price"))
      return { kind: "csv" as const, name: file.name, text };
    if (
      file.size <= 64 * 1024 &&
      /^(text\/plain|text\/markdown)$/.test(file.type)
    )
      return { kind: "text" as const, name: file.name, text };
    throw Error("assistFileInvalid");
  }
  const kind = documentKind(file.name, file.type, file.size);
  return { kind, name: file.name, text: await file.text() } as const;
}
