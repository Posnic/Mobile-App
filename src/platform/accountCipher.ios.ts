import {
  AESEncryptionKey,
  AESSealedData,
  aesEncryptAsync,
  aesDecryptAsync,
} from "expo-crypto";

// Keep the existing record format: separate 12-byte nonce and ciphertext || 16-byte tag.
export async function sealAccount(
  key: Uint8Array,
  nonce: Uint8Array,
  data: Uint8Array,
) {
  const nativeKey = await AESEncryptionKey.import(key);
  const sealed = await aesEncryptAsync(data, nativeKey, {
    nonce: { bytes: nonce },
  });
  return sealed.ciphertext({ includeTag: true });
}
export async function openAccount(
  key: Uint8Array,
  nonce: Uint8Array,
  data: Uint8Array,
) {
  if (nonce.length !== 12 || data.length < 16) throw Error("invalidRecord");
  const nativeKey = await AESEncryptionKey.import(key);
  return aesDecryptAsync(AESSealedData.fromParts(nonce, data, 16), nativeKey);
}
