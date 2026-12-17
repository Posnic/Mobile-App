import { gcm } from "@noble/ciphers/aes.js";

export async function sealAccount(
  key: Uint8Array,
  nonce: Uint8Array,
  data: Uint8Array,
) {
  return gcm(key, nonce).encrypt(data);
}
export async function openAccount(
  key: Uint8Array,
  nonce: Uint8Array,
  data: Uint8Array,
) {
  return gcm(key, nonce).decrypt(data);
}
