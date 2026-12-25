import { Alert, Linking, Platform } from "react-native";
import { requestCameraPermissionsAsync } from "expo-image-picker";

type Translate = (key: string) => string;

export function showCameraSettings(
  t: Translate,
  explicit = false,
  opened?: () => void,
) {
  if (Platform.OS === "web") return;
  const open = () => {
    void Linking.openSettings()
      .then(() => opened?.())
      .catch(() => Alert.alert(t("allowCamera"), t("cameraSettings")));
  };
  if (explicit) open();
  else
    Alert.alert(t("allowCamera"), t("cameraSettings"), [
      { text: t("cancel"), style: "cancel" },
      { text: t("settings"), onPress: open },
    ]);
}

export async function requirePhotoCamera(t: Translate) {
  const permission = await requestCameraPermissionsAsync().catch(() => null);
  if (permission?.granted) return;
  if (permission?.canAskAgain === false) showCameraSettings(t);
  throw Error("cameraSettings");
}
