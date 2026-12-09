import { pdfOrderLines } from "../services/assistPdfTable";

type PdfReader = typeof import("pdfjs-dist");
let pending: Promise<PdfReader> | undefined;

function loadReader() {
  if (!pending) {
    pending = new Promise<PdfReader>((resolve, reject) => {
      const script = document.createElement("script");
      script.type = "module";
      script.src = new URL("assist-pdf/reader.js", document.baseURI).href;
      script.onload = () => {
        const reader = (
          globalThis as typeof globalThis & { pdfjsLib?: PdfReader }
        ).pdfjsLib;
        if (!reader) return reject(Error("assistPdfInvalid"));
        reader.GlobalWorkerOptions.workerSrc = new URL(
          "worker.js",
          script.src,
        ).href;
        resolve(reader);
      };
      script.onerror = () => reject(Error("assistPdfInvalid"));
      document.head.appendChild(script);
    }).catch((error) => {
      pending = undefined;
      throw error;
    });
  }
  return pending;
}

export async function readWebPdf(file: File) {
  if (!file.size || file.size > 6 * 1024 * 1024)
    throw Error("assistPdfInvalid");
  try {
    const reader = await loadReader();
    const task = reader.getDocument({
      data: await file.arrayBuffer(),
      isEvalSupported: false,
      useWorkerFetch: false,
      stopAtErrors: true,
    });
    try {
      const pdf = await task.promise;
      if (pdf.numPages > 12) throw Error("assistPdfInvalid");
      const pages: string[] = [];
      const suggestions: string[] = [];
      let complete = true;
      let count = 0;
      for (let n = 1; n <= pdf.numPages; n++) {
        const page = await pdf.getPage(n);
        const content = await page.getTextContent();
        const parts: string[] = [];
        const cells = [];
        for (const item of content.items) {
          if (!("str" in item)) continue;
          count += item.str.length + 1;
          if (count > 65536) throw Error("assistPdfInvalid");
          parts.push(item.str, item.hasEOL ? "\n" : " ");
          cells.push({
            x: item.transform[4],
            y: item.transform[5],
            value: item.str,
          });
        }
        const text = parts.join("").trim();
        if (!text) throw Error("assistPdfInvalid");
        pages.push(text);
        const lines = pdfOrderLines(cells);
        if (lines) suggestions.push(...lines);
        else complete = false;
        page.cleanup();
      }
      return {
        kind: "text" as const,
        name: file.name,
        pages,
        suggestedLines: complete ? suggestions.join("\n") : "",
        text: pages.join("\n"),
      };
    } finally {
      await task.destroy();
    }
  } catch {
    throw Error("assistPdfInvalid");
  }
}
