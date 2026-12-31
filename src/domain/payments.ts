import type { Shop, UpiAccount } from "./types";
const validVpa = /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z][a-zA-Z0-9.-]{1,64}$/;
export function upiUri(
  account: UpiAccount,
  amount: number,
  currency: string,
  reference: string,
): string {
  if (
    !account.active ||
    currency !== "INR" ||
    !Number.isSafeInteger(amount) ||
    amount <= 0 ||
    !validVpa.test(account.vpa)
  )
    throw new Error("upiUnavailable");
  const fields = {
    pa: account.vpa,
    pn: account.name,
    am: (amount / 100).toFixed(2),
    cu: "INR",
    tn: reference,
  };
  return (
    "upi://pay?" +
    Object.entries(fields)
      .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
      .join("&")
  );
}
export function mobileUpiAccounts(shop: Shop): UpiAccount[] {
  if (
    shop.mode !== "live" ||
    shop.countryCode !== "IN" ||
    shop.currency !== "INR" ||
    !shop.permissions.sell ||
    !shop.permissions.manualUpi ||
    !shop.paymentMethods?.includes("upi")
  )
    return [];
  return shop.upiAccounts.filter(
    (a) =>
      a.active === true && a.verification === "manual" && validVpa.test(a.vpa),
  );
}

export function selectedAccount(shop: Shop, id?: string): UpiAccount | null {
  const eligible = mobileUpiAccounts(shop);
  if (id) return eligible.find((a) => a.id === id) ?? null;
  return (
    eligible.find((a) => a.id === shop.defaultUpiAccountId) ??
    eligible[0] ??
    null
  );
}
