import { test } from "node:test";
import assert from "node:assert/strict";
import { pdfOrderLines } from "../src/services/assistPdfTable";
import { documentReadingPrompt } from "../src/services/assistDocumentPrompts";
import { languages } from "../src/i18n/registry";
import {
  canReviewLines,
  documentExcerpt,
  documentKind,
  namedDocumentPrompt,
  readOrderDocument,
} from "../src/services/assistDocument";

test("named file questions use only the selected local document", () => {
  assert.deepEqual(
    namedDocumentPrompt('Read "ORDER (2).pdf"', "Order (2).PDF"),
    { prompt: 'Read "this file"' },
  );
  assert.deepEqual(namedDocumentPrompt("Read old-order.txt", "order.txt"), {
    missing: true,
  });
  assert.deepEqual(namedDocumentPrompt("Read order.txt"), { missing: true });
  assert.deepEqual(
    namedDocumentPrompt("order.pdf: பக்கம் ௨ படி", "ORDER.pdf"),
    { prompt: "பக்கம் ௨ படி" },
  );
  assert.deepEqual(
    namedDocumentPrompt("order.pdf: पृष्ठ २ पढ़ें", "another.pdf"),
    { missing: true },
  );
  assert.deepEqual(
    namedDocumentPrompt("Show order.txt and bill.pdf", "order.txt"),
    { missing: true },
  );
  assert.equal(
    namedDocumentPrompt("How do I import items?", "order.txt"),
    undefined,
  );
});

test("PDF columns preserve barcode zeros and decimal costs, and withhold partial orders", () => {
  const cells = [
    ["Rate", "Quantity", "Barcode", "Amount"],
    ["12.50", "1.5", "000007", "18.75"],
    ["pending", "2", "UNKNOWN", "25"],
    ["Total", "", "", "18.75"],
    ["10", "1", "footer", ""],
  ].flatMap((row, i) =>
    row.map((value, j) => ({ x: j * 100, y: 100 - i * 10, value })),
  );
  assert.equal(pdfOrderLines(cells), undefined);
  assert.deepEqual(
    pdfOrderLines(cells.reverse().filter((cell) => cell.y !== 80)),
    ["1.5 x 000007 @ 12.50"],
  );
});

test("local order documents keep source text and preselect only explicit item lines", () => {
  const source = "Delivery reference: W-91\r\n2 × 0007\r\nPhone: 555-0100";
  const doc = readOrderDocument(source);
  assert.equal(doc.text, source);
  assert.equal(doc.lines, "2 × 0007");
  assert.equal(
    documentExcerpt("What is the reference in the file?", source),
    "Delivery reference: W-91",
  );
  assert.equal(documentExcerpt("Which invoice in the file?", source), "");
  assert.equal(
    documentExcerpt("How much did we sell today?", source),
    undefined,
  );
  assert.equal(canReviewLines(source), false);
  assert.equal(canReviewLines(doc.lines), true);
  for (const bad of [
    "",
    "0 x Tea",
    "100001 x Tea",
    Array(31).fill("1 x Tea").join("\n"),
  ])
    assert.equal(canReviewLines(bad), false);
  assert.throws(
    () => readOrderDocument("PDF\u0000Binary"),
    /assistFileInvalid/,
  );
});

test("PDF excerpts cite actual pages and preserve duplicate references on separate pages", () => {
  const pages = [
    "Cover\nOrder reference: ALPHA",
    "Delivery reference: WEST\n2 x COLA",
  ];
  const doc = readOrderDocument(pages.join("\n"), pages);
  assert.equal(doc.lines, "2 x COLA");
  assert.equal(
    documentExcerpt("What reference is in the PDF?", doc.text, doc.pages),
    "Page 1\nOrder reference: ALPHA\nPage 2\nDelivery reference: WEST",
  );
  assert.equal(
    documentExcerpt("Read page 2", doc.text, doc.pages),
    "Page 2\nDelivery reference: WEST\n2 x COLA",
  );
  assert.equal(
    documentExcerpt("Which delivery is on page 1?", doc.text, doc.pages),
    "",
  );
  assert.equal(documentExcerpt("Read page 3", doc.text, doc.pages), "");
  assert.equal(documentExcerpt("Read page 2", doc.text), "");
});

test("polite follow-ups use the active attachment while POS requests keep their normal route", () => {
  const source = "WEST-15\n2 x COLA";
  assert.equal(
    documentExcerpt(
      "How many crates in the attached supplier invoice?",
      "Dispatch\nCrates: 12",
    ),
    "Crates: 12",
  );
  assert.deepEqual(
    namedDocumentPrompt("How much tax in bill.pdf?", "bill.pdf"),
    { prompt: "How much tax in this file?" },
  );
  assert.equal(documentExcerpt("How many sales today?", source), undefined);
  for (const question of [
    "Please summarize it.",
    "What's inside?",
    "What’s in this?",
    "Could you please read the attached file?",
    "Tell me whats inside above file",
  ]) {
    assert.equal(documentExcerpt(question, source), source, question);
  }
  for (const question of [
    "What is inside my inventory?",
    "Please summarize today's sales",
    "How do I import a file?",
    "Show me this week's sales",
  ]) {
    assert.equal(documentExcerpt(question, source), undefined, question);
  }
});

test("text and catalog attachments enforce their respective local size limits", () => {
  assert.equal(documentKind("bill.md", "text/plain", 65536), "text");
  assert.throws(
    () => documentKind("bill.txt", "text/plain", 65537),
    /assistFileInvalid/,
  );
  assert.equal(documentKind("items.csv", "text/plain", 768 * 1024), "csv");
  assert.throws(
    () => documentKind("items.csv", "text/csv", 768 * 1024 + 1),
    /assistFileInvalid/,
  );
});

test("report page numbers do not start a local document read", () => {
  for (const prompt of [
    "Show cancelled invoices page 2",
    "Find sales yesterday page 3",
    "Show open orders page 2",
  ]) {
    assert.equal(documentExcerpt(prompt, "", undefined, false), undefined);
  }
  for (const prompt of [
    "Read page 2",
    "Show attached invoice page 2",
    "Show invoices in the PDF page 2",
  ]) {
    assert.equal(documentExcerpt(prompt, "", undefined, false), "");
  }
  assert.notEqual(
    documentExcerpt("Show invoices page 2", "test", ["one", "invoices"], true),
    undefined,
  );
});

test("local reading requests preserve the requested PDF page across handset languages", () => {
  for (const { code } of languages) {
    const prompt = documentReadingPrompt(code);
    if (code !== "en") assert.notEqual(prompt, "Read this file", code);
    assert.equal(documentExcerpt(prompt, "WEST-15"), "WEST-15", code);
  }
  const pages = ["WEST-15", "2 x COLA"];
  for (const [question, label] of [
    ["பக்கம் ௨ படி", "பக்கம்"],
    ["पृष्ठ २ पढ़ें।", "पृष्ठ"],
    ["പേജ് ൨ വായിക്കുക", "പേജ്"],
    ["ಪುಟ ೨ ಓದಿ", "ಪುಟ"],
    ["పేజీ ౨ చదవండి", "పేజీ"],
    ["2 පිටුව කියවන්න", "පිටුව"],
    ["पृष्ठ २ पढ्नुहोस्", "पृष्ठ"],
    ["اقرأ الصفحة ٢؟", "الصفحة"],
    ["Lis la page 2", "Page"],
    ["Lee la página 2", "Página"],
    ["Leia a página 2", "Página"],
    ["Baca halaman 2", "Halaman"],
    ["อ่านหน้า๒", "หน้า"],
    ["Lies Seite 2", "Seite"],
    ["Soma ukurasa wa 2", "Ukurasa"],
    ["Lees pagina 2", "Pagina"],
    ["Leggi pagina 2", "Pagina"],
  ]) {
    assert.equal(
      documentExcerpt(question!, pages.join("\n"), pages),
      label + " 2\n2 x COLA",
      question,
    );
  }
  assert.equal(
    documentExcerpt("¿Qué contiene este archivo?", "Factura 004"),
    "Factura 004",
  );
  assert.equal(
    documentExcerpt("इस फाइल में क्या है?", "बिक्री रसीद"),
    "बिक्री रसीद",
  );
  assert.equal(documentExcerpt("पेज ३ पढ़ें", "WEST-15", pages), "");
  assert.equal(
    documentExcerpt("इस फाइल से बिक्री बनाएं", "WEST-15", pages),
    undefined,
  );
});
