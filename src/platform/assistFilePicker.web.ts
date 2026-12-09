import { documentKind } from "../services/assistDocument";
import { readWebPdf } from "./assistPdf.web";
export const localPdf = true;

export async function pickAssistFile() {
  const input = document.createElement("input");
  input.type = "file";
  input.accept =
    ".pdf,.xlsx,.csv,.txt,.md,application/pdf,text/csv,text/plain,text/markdown";
  const file = await new Promise<File | null>((resolve) => {
    input.onchange = () => resolve(input.files?.[0] || null);
    input.oncancel = () => resolve(null);
    input.click();
  });
  if (!file) return null;
  if (
    /\.xlsx$/i.test(file.name) ||
    file.type ===
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  ) {
    const { readAssistWorkbook, workbookLimit } =
      await import("../services/assistWorkbook");
    if (!file.size || file.size > workbookLimit)
      throw Error("assistWorkbookInvalid");
    return {
      kind: "workbook" as const,
      name: file.name,
      selection: readAssistWorkbook(new Uint8Array(await file.arrayBuffer())),
    };
  }
  if (/\.pdf$/i.test(file.name) || file.type === "application/pdf")
    return readWebPdf(file);
  if (!/\.(csv|md|txt)$/i.test(file.name)) throw Error("assistFileInvalid");
  const kind = documentKind(file.name, file.type, file.size);
  return { kind, name: file.name, text: await file.text() } as const;
}
