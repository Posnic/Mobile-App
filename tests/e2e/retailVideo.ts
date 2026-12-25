import type { Page } from "@playwright/test";
// Synthetic black modules for each label, with no quiet zone. Feed video
// frames to the real Expo decoder, including a blank interval before the scan.
export const labels = [
  {
    name: "UPC-A",
    barcode: "012345678905",
    rows: [
      "10100011010011001001001101111010100011011000101010101000010001001001000111010011100101001110101",
    ],
  },
  {
    name: "ITF-14",
    barcode: "10012345000017",
    rows: [
      "101011101010001000111010001011101110100010001110001010111010001011100010111010101110001110001010101110001110001011101010100011100011101",
    ],
  },
  {
    name: "Data Matrix",
    barcode: "000413",
    rows: [
      "1010101010",
      "1101111111",
      "1000001110",
      "1110101101",
      "1001000000",
      "1010101011",
      "1111010110",
      "1111000111",
      "1010011000",
      "1111111111",
    ],
  },
];
export async function installRetailVideo(page: Page, modules: string[]) {
  await page.evaluate((rows) => {
    navigator.mediaDevices.getUserMedia = async () => {
      const canvas = document.createElement("canvas");
      canvas.width = 640;
      canvas.height = 360;
      const ctx = canvas.getContext("2d")!,
        stream = canvas.captureStream(15);
      const width = Math.min(24, Math.floor(540 / rows[0]!.length)),
        height = 240 / rows.length;
      const left = Math.floor((640 - width * rows[0]!.length) / 2);
      const paint = () => {
        if (!stream.active) return;
        ctx.fillStyle = "white";
        ctx.fillRect(0, 0, 640, 360);
        if (document.body.dataset.showBarcode) {
          ctx.fillStyle = "black";
          rows.forEach((row, y) =>
            [...row].forEach((bit, x) => {
              if (bit === "1")
                ctx.fillRect(left + x * width, 60 + y * height, width, height);
            }),
          );
        }
        requestAnimationFrame(paint);
      };
      paint();
      return stream;
    };
  }, modules);
}
