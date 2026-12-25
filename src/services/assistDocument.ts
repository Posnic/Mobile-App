// Unknown Android provider names can still represent a CSV. The CSV reader
// verifies the header and every row before the app offers any import action.
export function documentKind(
  name: string,
  mime: string,
  size: number,
): "text" | "csv" {
  const text =
    /\.(txt|md)$/i.test(name) ||
    (!/\.csv$/i.test(name) &&
      /^(text\/plain|text\/markdown)$/.test(mime) &&
      !/\.[a-z0-9]+$/i.test(name));
  if (size <= 0 || size > (text ? 64 : 768) * 1024)
    throw Error("assistFileInvalid");
  return text ? "text" : "csv";
}

const itemLine = /^(\d+(?:\.\d{1,3})?)\s*[x×]\s+.{1,200}$/i;

export function canReviewLines(text: string) {
  const lines = text
    .trim()
    .split(/\r?\n/)
    .filter((line) => line.trim());
  return (
    lines.length > 0 &&
    lines.length <= 30 &&
    lines.every((line) => {
      const qty = Number(itemLine.exec(line.trim())?.[1]);
      return qty > 0 && qty <= 100000;
    })
  );
}

export function readOrderDocument(
  text: string,
  pages?: string[],
  suggestedLines?: string,
) {
  if (!text.trim() || /[\u0000-\u0008\u000e-\u001f\ufffd]/.test(text))
    throw Error("assistFileInvalid");
  const lines = text
    .split(/\r\n|\r|\n/)
    .map((line) => line.trim())
    .filter((line) => itemLine.test(line));
  return { text, pages, lines: suggestedLines ?? lines.join("\n") };
}

// A named reading request belongs to the device even when the named file
// was removed or the chat was reopened. Other POS requests use the usual API.
export function namedDocumentPrompt(question: string, name?: string) {
  const extension = /\.(?:pdf|txt|md)\b/i;
  const labelled = /^\s*(.+?\.(?:pdf|txt|md))\s*[:：]\s*(.+)$/iu.exec(question);
  if (labelled?.[1] && labelled[2] && localReading(labelled[2])) {
    return labelled[1].normalize("NFC").toLowerCase() ===
      name?.normalize("NFC").toLowerCase()
      ? ({ prompt: labelled[2] } as const)
      : ({ missing: true } as const);
  }
  if (
    !extension.test(question) ||
    !/\b(?:read|summari[sz]e|what|which|who|where|how much|how many|tell|find|show)\b/i.test(
      question,
    ) ||
    /\b(?:import|upload|save|print|convert|create)\b/i.test(question)
  )
    return;
  if (!name) return { missing: true } as const;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(
    "(^|[^\\p{L}\\p{N}_./-])" + escaped + "(?![\\p{L}\\p{N}_-])",
    "iu",
  );
  const prompt = question.replace(pattern, "$1this file");
  if (prompt === question || extension.test(prompt))
    return { missing: true } as const;
  return { prompt } as const;
}

export function documentExcerpt(
  question: string,
  text: string,
  pages?: string[],
  hasDocumentContext = true,
) {
  const reading = localReading(question);
  // Numbered POS result pages are separate from pages of a local document.
  // Keep file references and standalone page requests on the device.
  if (
    !reading &&
    !hasDocumentContext &&
    /\b(?:invoices?|sales|quotes|quotations|purchases|customers|suppliers|items|products|orders|transactions|receipts|reports|employees)\b.*\bpage\s+\d+[.!?]?\s*$/i.test(
      question,
    ) &&
    !/\b(?:uploaded|attached|file|attachment|document|note|pdf|this|that|above|my)\b/i.test(
      question,
    )
  )
    return;
  if (
    !hasDocumentContext &&
    !reading &&
    !/\b(?:this|that|above|attached|uploaded|my)\s+(?:supplier\s+)?(?:file|attachment|document|note|pdf|invoice|bill|receipt|order|quotation)\b|\bpage\s+\d+\b/i.test(
      question,
    )
  )
    return;
  const request = reading
    ? reading.page
      ? "read page " + reading.page
      : "read this file"
    : question;
  const prompt = request
    .trim()
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/\bwhat's\b/g, "what is")
    .replace(
      /\b(?:attached|uploaded)\s+(?:supplier\s+)?(?:invoice|bill|receipt|order|quotation)\b/g,
      "file",
    )
    .replace(/^(?:please\s+)?(?:(?:can|could|would) you\s+)?(?:please\s+)?/, "")
    .replace(/[?!.]+$/, "")
    .trim();
  const implicit =
    /^(?:summari[sz]e|read|show me) (?:it|this)(?: please)?$|^(?:tell me )?what is (?:inside|in (?:it|this))$/.test(
      prompt,
    );
  const pageRef = prompt.match(/\bpage\s+(\d+)\b/i);
  if (
    (!/\b(file|attachment|document|note|pdf)\b/i.test(prompt) &&
      !pageRef &&
      !implicit) ||
    !/^(what|which|who|where|how much|how many|tell|read|summari[sz]e|find|show)\b/i.test(
      prompt,
    )
  )
    return;
  const stop = new Set(
    "what whats which who where tell read summarize summarise find show me is are was the this that my in on of from and does it say says inside about above attached attachment document file note pdf contains contain written please".split(
      " ",
    ),
  );
  if (
    pageRef &&
    (!pages || Number(pageRef[1]) < 1 || Number(pageRef[1]) > pages.length)
  )
    return "";
  const query = pageRef ? prompt.replace(pageRef[0], "") : prompt;
  const terms = (
    query
      .replace(/\bhow (?:many|much)\b/g, "")
      .normalize("NFC")
      .toLowerCase()
      .match(/[\p{L}\p{M}\p{N}]+/gu) || []
  ).filter((term) => !stop.has(term));
  const rows = (pages ?? [text]).flatMap((part, index) =>
    !pageRef || Number(pageRef[1]) === index + 1
      ? part
          .split(/\r\n|\r|\n/)
          .map((line) => ({ line: line.trim(), page: index + 1 }))
          .filter((row) => row.line)
      : [],
  );
  const ranked = rows
    .map(({ line, page }, index) => ({
      line,
      page,
      index,
      score: terms.filter((word) =>
        line.normalize("NFC").toLowerCase().includes(word),
      ).length,
    }))
    .filter((row) => !terms.length || row.score)
    .sort((a, b) => b.score - a.score || a.index - b.index);
  if (!ranked.length) return "";
  return ranked
    .slice(0, 6)
    .sort((a, b) => a.index - b.index)
    .map(
      (row, i, all) =>
        (pages && row.page !== all[i - 1]?.page
          ? (reading?.label || "Page") + " " + row.page + "\n"
          : "") + row.line,
    )
    .join("\n")
    .slice(0, 1500);
}
import { localReading } from "./assistDocumentPrompts";
