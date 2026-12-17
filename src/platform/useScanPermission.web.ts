import { useCameraPermissions } from "expo-camera";
import { useEffect } from "react";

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
