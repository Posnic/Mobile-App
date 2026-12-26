import { BarcodeDetector, prepareZXingModule } from "barcode-detector/ponyfill";

// Expo uses the platform detector where available. Keep its fallback local.
if (typeof window !== "undefined" && !("BarcodeDetector" in window)) {
  // Avoid Expo fetching a separate JavaScript chunk on the first offline frame.
  let configured = false;
  class LocalDetector extends BarcodeDetector {
    constructor(...args: ConstructorParameters<typeof BarcodeDetector>) {
      if (!configured) {
        prepareZXingModule({
          overrides: {
            wasmBinary: Uint8Array.from(
              atob(require("./barcode-reader.generated.js")),
              (c) => c.charCodeAt(0),
            ),
          },
        });
        configured = true;
      }
      super(...args);
    }
  }
  Object.assign(window, { BarcodeDetector: LocalDetector });
}

export { useScanPermission } from "./useScanAccess";
