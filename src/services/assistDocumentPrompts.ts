// Match complete reading requests so an attachment cannot capture a POS action.
// The # placeholder is a page number written with Latin or local digits.
const readings = {
  ta: [
    "பக்கம்",
    [
      "இந்த கோப்பில் என்ன இருக்கிறது",
      "இந்தக் கோப்பில் என்ன இருக்கிறது",
      "இந்த ஆவணத்தைப் படி",
      "இதில் என்ன இருக்கிறது",
    ],
    ["பக்கம் # படி", "பக்கம் # ஐப் படி", "# ஆம் பக்கத்தைப் படி"],
  ],
  hi: [
    "पृष्ठ",
    [
      "इस फ़ाइल में क्या है",
      "इस फाइल में क्या है",
      "इस दस्तावेज़ को पढ़ें",
      "इसे पढ़ें",
    ],
    ["पृष्ठ # पढ़ें", "पेज # पढ़ो", "पेज # पढ़ें"],
  ],
  ml: [
    "പേജ്",
    ["ഈ ഫയലിൽ എന്താണ് ഉള്ളത്", "ഈ ഫയൽ വായിക്കുക"],
    ["പേജ് # വായിക്കുക"],
  ],
  kn: [
    "ಪುಟ",
    ["ಈ ಫೈಲ್‌ನಲ್ಲಿ ಏನಿದೆ", "ಈ ಕಡತದಲ್ಲಿ ಏನಿದೆ", "ಈ ಕಡತವನ್ನು ಓದಿ"],
    ["ಪುಟ # ಓದಿ"],
  ],
  te: ["పేజీ", ["ఈ ఫైల్‌లో ఏముంది", "ఈ ఫైలు చదవండి"], ["పేజీ # చదవండి"]],
  si: ["පිටුව", ["මෙම ගොනුව කියවන්න"], ["# පිටුව කියවන්න"]],
  ne: ["पृष्ठ", ["यो फाइलमा के छ", "यो फाइल पढ्नुहोस्"], ["पृष्ठ # पढ्नुहोस्"]],
  ar: [
    "الصفحة",
    ["ماذا يوجد في هذا الملف", "اقرأ هذا الملف", "لخص هذا المستند"],
    ["اقرأ الصفحة #"],
  ],
  fr: [
    "Page",
    ["que contient ce fichier", "lis ce document", "résume ce document"],
    ["lis la page #", "lire la page #"],
  ],
  es: [
    "Página",
    ["qué contiene este archivo", "lee este archivo", "resume este documento"],
    ["lee la página #", "leer la página #"],
  ],
  pt: [
    "Página",
    ["o que tem neste arquivo", "leia este documento", "resuma este documento"],
    ["leia a página #"],
  ],
  id: ["Halaman", ["apa isi file ini", "baca dokumen ini"], ["baca halaman #"]],
  th: [
    "หน้า",
    ["อ่านไฟล์นี้", "ไฟล์นี้มีอะไรบ้าง"],
    ["อ่านหน้า #", "อ่านหน้า#"],
  ],
  de: [
    "Seite",
    ["was steht in dieser datei", "lies dieses dokument"],
    ["lies seite #"],
  ],
  sw: ["Ukurasa", ["soma faili hili"], ["soma ukurasa wa #", "soma ukurasa #"]],
  nl: [
    "Pagina",
    ["wat staat er in dit bestand", "lees dit document"],
    ["lees pagina #"],
  ],
  it: [
    "Pagina",
    ["cosa contiene questo file", "leggi questo documento"],
    ["leggi pagina #"],
  ],
} as const;

const digitZeros = "٠۰०০੦૦୦௦౦೦൦෦๐";
export function documentReadingPrompt(locale: string) {
  const code = locale.toLowerCase().split(/[-_]/)[0] || "en";
  if (!Object.hasOwn(readings, code)) return "Read this file";
  const phrase = readings[code as keyof typeof readings][1][0];
  return phrase.charAt(0).toLocaleUpperCase(code) + phrase.slice(1);
}
function normalizeDigit(digit: string) {
  for (const zero of digitZeros) {
    const value = digit.charCodeAt(0) - zero.charCodeAt(0);
    if (value >= 0 && value <= 9) return String(value);
  }
  return digit;
}

export function localReading(question: string) {
  const prompt = question
    .normalize("NFC")
    .trim()
    .toLowerCase()
    .replace(/^[¿¡]|[?!؟।.!]+$/gu, "")
    .trim()
    .replace(/\s+/gu, " ")
    .replace(/\p{Nd}/gu, normalizeDigit);
  const number = prompt.match(/\d+/)?.[0];
  for (const [label, documents, pages] of Object.values(readings)) {
    if (documents.some((phrase) => phrase.normalize("NFC") === prompt))
      return { label };
    if (
      number &&
      pages.some(
        (phrase) => phrase.normalize("NFC").replace("#", number) === prompt,
      )
    )
      return { label, page: number };
  }
}
