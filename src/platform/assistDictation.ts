import { requireOptionalNativeModule } from "expo";
import { AppState, PermissionsAndroid, Platform } from "react-native";

const recognition = requireOptionalNativeModule<{
  captureSpeech?(session: string): Promise<string>;
  endSpeech?(session: string, discard: boolean): Promise<void>;
}>("PosnicRecognition");

export const canDictate = () =>
  (Platform.OS === "android" || Platform.OS === "ios") &&
  typeof recognition?.captureSpeech === "function" &&
  typeof recognition?.endSpeech === "function";
let nextSession = 0;

export function startDictation(): {
  result: Promise<string>;
  finish(): void;
  abort(): void;
} {
  if (!canDictate()) throw Error("assistMicUnavailable");
  const session = String(++nextSession);
  let ended = false,
    discard = false,
    started = false;
  const end = (cancel: boolean) => {
    ended = true;
    discard ||= cancel;
    if (started) void recognition!.endSpeech!(session, discard).catch(() => {});
  };
  const result = (async () => {
    if (Platform.OS === "android") {
      const permission = await PermissionsAndroid.request(
        PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
      );
      if (!ended && permission !== PermissionsAndroid.RESULTS.GRANTED)
        throw Error("assistMicUnavailable");
    }
    if (ended) return "";
    if (AppState.currentState !== "active") throw Error("assistMicUnavailable");
    started = true;
    const clip = await recognition!.captureSpeech!(session);
    return discard || AppState.currentState !== "active" ? "" : clip;
  })();
  return { result, finish: () => end(false), abort: () => end(true) };
}
