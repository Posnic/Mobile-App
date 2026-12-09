import { copyFile, mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(import.meta.url);
const source = path.dirname(require.resolve("pdfjs-dist/package.json"));
const target = new URL("../public/assist-pdf/", import.meta.url);
await mkdir(target, { recursive: true });
for (const [from, to] of [
  ["build/pdf.min.mjs", "reader.js"],
  ["build/pdf.worker.min.mjs", "worker.js"],
  ["LICENSE", "LICENSE"],
]) {
  await copyFile(path.join(source, from), new URL(to, target));
}
