import { Platform } from "react-native";
import { File, Paths } from "expo-file-system";
import { launchImageLibraryAsync } from "expo-image-picker";
import { manipulateAsync, SaveFormat } from "expo-image-manipulator";

export async function pickAssistItemPhoto() {
  const picked = await launchImageLibraryAsync({
    mediaTypes: ["images"],
    exif: false,
    allowsMultipleSelection: false,
  });
  if (picked.canceled) return null;
  const source = picked.assets[0]!;
  let output: string | undefined;
  try {
    if (
      !source.width ||
      !source.height ||
      (source.fileSize ?? 0) > 5 * 1024 * 1024
    )
      throw Error("photoInvalid");
    const longest = Math.max(source.width, source.height);
    const resize =
      longest > 440
        ? [
            {
              resize:
                source.width >= source.height
                  ? { width: 440 }
                  : { height: 440 },
            },
          ]
        : [];
    const image = await manipulateAsync(source.uri, resize, {
      format: SaveFormat.PNG,
      base64: true,
    });
    output = image.uri;
    if (!image.base64 || image.base64.length > 1024 * 1024)
      throw Error("photoInvalid");
    return { data: image.base64, name: source.fileName || "PNG" };
  } finally {
    // Release temporary copies. The image selected from the gallery belongs to the operator.
    for (const uri of new Set([output, source.uri])) {
      if (Platform.OS === "web" && uri?.startsWith("blob:"))
        URL.revokeObjectURL(uri);
      else if (
        uri &&
        uri === output &&
        uri !== source.uri &&
        Platform.OS !== "web" &&
        uri.startsWith(Paths.cache.uri.replace(/\/$/, "") + "/")
      ) {
        try {
          new File(uri).delete();
        } catch {
          /* OS cache eviction can also release this copy. */
        }
      }
    }
  }
}
