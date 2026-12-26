import { requirePhotoCamera } from "./cameraSettings";
import * as Picker from "expo-image-picker";
import { manipulateAsync, SaveFormat } from "expo-image-manipulator";
import { File } from "expo-file-system";

export async function itemLabel(
  source: "camera" | "gallery",
  t: (key: string) => string,
) {
  if (source === "camera") await requirePhotoCamera(t);
  const choose =
    source === "camera"
      ? Picker.launchCameraAsync
      : Picker.launchImageLibraryAsync;
  const picked = await choose({
    mediaTypes: ["images"],
    quality: 0.8,
    exif: false,
  });
  if (picked.canceled) return null;
  const a = picked.assets[0];
  if (!a) throw Error("photoInvalid");
  const converted = await manipulateAsync(
    a.uri,
    [{ resize: a.width > a.height ? { width: 1200 } : { height: 1200 } }],
    { base64: true, compress: 0.65, format: SaveFormat.JPEG },
  );
  try {
    if (!converted.base64 || converted.base64.length > 1400000)
      throw Error("photoInvalid");
    return "data:image/jpeg;base64," + converted.base64;
  } finally {
    if (converted.uri !== a.uri)
      try {
        new File(converted.uri).delete();
      } catch {}
  }
}
