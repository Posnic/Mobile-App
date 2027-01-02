import { useCameraPermissions } from "expo-camera";
import { useEffect } from "react";
import { BarcodeDetector, prepareZXingModule } from "barcode-detector/ponyfill";

// Expo uses the platform detector where available. Keep its fallback local.
if (
  typeof window !== "undefined" &&
  typeof (window as { BarcodeDetector?: unknown }).BarcodeDetector ===
    "undefined"
) {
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

// WebKit may expose Permissions but reject the camera query. Reading status
// must never request access or interrupt an unrelated sale.
export function useScanPermission() {
  const [permission, request, read] = useCameraPermissions({ get: false });
  useEffect(() => {
    void read().catch(() => undefined);
  }, [read]);
  return [
    permission,
    async () => {
      try {
        return await request();
      } catch {
        return { granted: false };
      }
    },
  ] as const;
}
