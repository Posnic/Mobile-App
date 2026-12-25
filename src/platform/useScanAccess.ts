import { useCameraPermissions } from "expo-camera";
import { useEffect, useState } from "react";
import { AppState, Platform } from "react-native";
import { showCameraSettings } from "./cameraSettings";

export function useScanPermission(t: (key: string) => string) {
  const [permission, request, read] = useCameraPermissions({ get: false });
  const [failed, setFailed] = useState(false);
  // Android can keep reporting canAskAgain=false after the user switches
  // to Ask every time. Allow one explicit attempt after opening Settings.
  const [retryAfterSettings, setRetryAfterSettings] = useState(false);
  const web = Platform.OS === "web";
  const blocked =
    !retryAfterSettings &&
    !permission?.granted &&
    (failed ||
      permission?.canAskAgain === false ||
      (web && permission?.status === "denied"));
  useEffect(() => {
    // A status read must never prompt. Some browsers reject the camera query.
    const refresh = () => {
      void read().catch(() => undefined);
    };
    refresh();
    const listener = AppState.addEventListener("change", (state) => {
      if (state === "active") refresh();
    });
    return () => listener.remove();
  }, [read]);
  const ask = async (settingsButton = false) => {
    if (!web && blocked) {
      showCameraSettings(t, settingsButton, () => {
        if (Platform.OS === "android") setRetryAfterSettings(true);
      });
      return { granted: false, blocked: true };
    }
    setRetryAfterSettings(false);
    try {
      const result = await request();
      setFailed(false);
      return {
        granted: result.granted,
        blocked:
          !result.granted &&
          (!result.canAskAgain || (web && result.status === "denied")),
      };
    } catch {
      setFailed(true);
      return { granted: false, blocked: true };
    }
  };
  return [
    permission,
    ask,
    blocked ? (web ? "retry" : "settings") : null,
  ] as const;
}
