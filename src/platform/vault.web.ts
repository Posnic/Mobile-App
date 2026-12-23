import { SessionVault } from "../services/sessionVault";
// Browser is a UX preview; account/password/PIN secrets never persist to web storage.
const records = new Map<string, string>();
export const vault = new SessionVault(
  {
    // The public device identifier must outlive a reload with a pending checkout.
    get: async (key) =>
      key === "posnic.device"
        ? localStorage.getItem(key)
        : (records.get(key) ?? null),
    set: async (key, value) => {
      if (key === "posnic.device") localStorage.setItem(key, value);
      else records.set(key, value);
    },
    remove: async (key) => {
      if (key === "posnic.device") localStorage.removeItem(key);
      else records.delete(key);
    },
  },
  (length) => crypto.getRandomValues(new Uint8Array(length)),
);
