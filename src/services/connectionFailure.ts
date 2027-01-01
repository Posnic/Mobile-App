// Map only known responses. Never display arbitrary text supplied by a LAN host.
export function responseReason(
  path: string,
  status: number,
  code: unknown,
  message: unknown,
  authenticated: boolean,
): string {
  const msg = typeof message === "string" ? message : "";
  if (
    status === 409 &&
    path === "/mobile/v1/sales/authorize-cash" &&
    msg === "Check this payment at the till."
  )
    return "cashAtTill";
  if (
    status === 409 &&
    path === "/mobile/v1/sales" &&
    msg === "Check this payment at the till."
  )
    return "paymentReview";
  if (status === 403) {
    if (code === "DEVICE_REVOKED") return "phoneDisabled";
    if (msg.startsWith("Enable Mobile POS")) return "mobileDisabled";
    if (
      msg === "This account cannot use Mobile POS." ||
      msg === "This account cannot sell."
    )
      return "mobileAccessDenied";
    if (msg === "Item management permission is required.")
      return "itemAccessDenied";
    if (
      msg === "Update the mobile app and sign in again to register this device."
    )
      return "serverSignIn";
    if (
      msg === "Branch access was removed." ||
      msg === "Branch not found." ||
      msg.startsWith("Choose a branch")
    )
      return "connectionWrongShop";
    if (msg === "This account cannot connect.") return "pairDenied";
    if (msg.startsWith("Your session security token")) return "signInFailed";
    return "permissionDenied";
  }
  if (status === 401) {
    if (path === "/mobile/v1/pair") return "pairInvalid";
    return authenticated ? "serverSignIn" : "signInFailed";
  }
  if (path.startsWith("/mobile/v1/inventory/")) {
    if (status === 409) return "inventoryConflict";
    if (status === 400) return "inventoryInvalid";
  }
  if (status === 404 && path === "/runtime-info") return "invalidServer";
  if (status === 404 && path.startsWith("/mobile/v1/")) return "serverUpgrade";
  return "httpError:" + status;
}
export function isUnreachable(reason: string) {
  return reason === "networkError" || reason === "connectionTimeout";
}
export function describeConnection(
  t: (s: string) => string,
  reason: string,
  base?: string,
) {
  if (!isUnreachable(reason) || !base) return t(reason);
  try {
    const u = new URL(base);
    if (!["http:", "https:"].includes(u.protocol) || !u.host) return t(reason);
    return t(reason) + " · " + t("server") + " " + u.host;
  } catch {
    return t(reason);
  }
}
