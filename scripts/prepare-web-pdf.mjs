import { createHash } from "node:crypto";
import { ZXING_WASM_SHA256 } from "barcode-detector/ponyfill";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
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

// Include the matching reader in the web bundle. A first scan must work
// without a network connection or a third-party runtime download.
const reader = await readFile(
  require.resolve("zxing-wasm/reader/zxing_reader.wasm"),
);
if (createHash("sha256").update(reader).digest("hex") !== ZXING_WASM_SHA256)
  throw new Error("Barcode reader does not match the installed detector");
await writeFile(
  new URL("../src/platform/barcode-reader.generated.js", import.meta.url),
  `module.exports = "${reader.toString("base64")}";`,
);

for (const name of ["barcode-detector", "zxing-wasm"]) {
  await copyFile(
    path.join(import.meta.dirname, "../node_modules", name, "LICENSE"),
    new URL(name + "-LICENSE", target),
  );
}
