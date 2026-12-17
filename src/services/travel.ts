import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import type { Shop } from "../domain/types";
import type { CloudAuthorization } from "./cloudGrant";
import type { RememberedAccount } from "./sessionVault";
import { isLocalServer, privateIpv4 } from "./serverAddress";

export type Mode = "ask" | "auto" | "manual";
export type Proof = { handle: string; secret: string; expires: string };
export type Visit = {
  server: string;
  shopId: string;
  staffId: string;
  branchId: string;
  name: string;
  username: string;
  token: string;
  proof?: Proof;
  cloud?: CloudAuthorization;
};
export type Travel = { mode: Mode; visits: Visit[] };

export function sameOwner(v: Visit, shop: Shop) {
  return v.shopId === shop.id && v.staffId === shop.staffId;
}
export function visitFor(
  shop: Shop,
  account: RememberedAccount,
  proof?: Proof,
): Visit {
  return {
    server: account.server,
    shopId: shop.id,
    branchId: shop.branchId,
    staffId: shop.staffId,
    name: shop.branchName || shop.name,
    username: account.username,
    token: account.token,
    ...(proof ? { proof } : {}),
    ...(!isLocalServer(account.server) && account.cloudAuthorization
      ? { cloud: account.cloudAuthorization }
      : {}),
  };
}
export function rememberVisit(
  previous: Travel | undefined,
  shop: Shop,
  v: Visit,
): Travel {
  const keep = (previous?.visits ?? []).filter(
    (x) =>
      sameOwner(x, shop) &&
      !(x.branchId === v.branchId && x.server === v.server) &&
      !(v.proof && x.proof?.handle === v.proof.handle),
  );
  return {
    mode: previous?.mode ?? "ask",
    visits: (v.proof || v.cloud ? [v, ...keep] : keep).slice(0, 24),
  };
}
export function validProof(value: unknown, shop: Shop): Proof | undefined {
  const p = value as Partial<Visit & Proof> | null;
  if (
    !p ||
    p.shopId !== shop.id ||
    p.branchId !== shop.branchId ||
    p.staffId !== shop.staffId ||
    !p.handle ||
    !/^[a-f0-9]{32}$/.test(p.handle) ||
    !p.secret ||
    !/^[a-f0-9]{64}$/.test(p.secret) ||
    !p.expires ||
    !(Date.parse(p.expires) > Date.now())
  )
    return;
  return { handle: p.handle, secret: p.secret, expires: p.expires };
}
export async function verifyTill(
  v: Visit,
  address: string,
  nonce: string,
  signal?: AbortSignal,
  fetcher: typeof fetch = fetch,
) {
  const p = v.proof;
  if (!p || !(Date.parse(p.expires) > Date.now()))
    throw Error("authorizationExpired");
  if (
    signal?.aborted ||
    !isLocalServer(address) ||
    !/^[a-f0-9]{64}$/.test(nonce)
  )
    throw Error("invalidServer");
  const c = new AbortController(),
    stop = () => c.abort();
  signal?.addEventListener("abort", stop, { once: true });
  const timer = setTimeout(stop, 2300);
  try {
    const r = await fetcher(
      address + "/mobile/v1/till-proof?handle=" + p.handle + "&nonce=" + nonce,
      { credentials: "omit", redirect: "error", signal: c.signal },
    );
    if (r.status === 429 || r.status >= 500) throw Error("networkError");
    if (!r.ok) throw Error("tillUnknown");
    const data = await r.json().catch(() => null);
    const status = data?.status;
    if (status !== "active" && status !== "denied") throw Error("tillUnknown");
    const mac = bytesToHex(
      hmac(
        sha256,
        hexToBytes(p.secret),
        utf8ToBytes(
          [
            "posnic-till-v1",
            p.handle,
            nonce,
            v.shopId,
            v.branchId,
            v.staffId,
            status,
          ].join(":"),
        ),
      ),
    );
    if (mac !== data.proof) throw Error("tillUnknown");
    if (status === "denied") throw Error("mobileAccessDenied");
    if (signal?.aborted) throw Error("authorizationCancelled");
  } catch (e) {
    if (
      e instanceof Error &&
      ["tillUnknown", "mobileAccessDenied", "authorizationCancelled"].includes(
        e.message,
      )
    )
      throw e;
    throw Error("networkError");
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
  }
}
export async function freshProof(
  v: Visit,
  address: string,
  signal?: AbortSignal,
) {
  const { getRandomBytesAsync } = await import("expo-crypto");
  return verifyTill(
    v,
    address,
    bytesToHex(await getRandomBytesAsync(32)),
    signal,
  );
}
export async function verifiedToken(
  account: RememberedAccount | null,
  server: string,
) {
  if (!account) return null;
  if (account.proof) {
    const v = account.travel?.visits.find(
      (x) =>
        x.proof?.handle === account.proof?.handle &&
        x.token === account.token &&
        x.server === server,
    );
    if (!v) throw Error("tillUnknown");
    await freshProof(v, server);
  }
  return account.token;
}
export async function nearby(
  visits: Visit[],
  shop: Shop,
  ip: string,
  signal: AbortSignal,
  explicit?: string[],
  check = freshProof,
) {
  const prefix = ip.slice(0, ip.lastIndexOf(".") + 1);
  if (!explicit && !privateIpv4(ip)) return [];
  const found: Visit[] = [];
  const candidates = visits.filter(
    (v) => v.proof && sameOwner(v, shop) && isLocalServer(v.server),
  );
  const jobs = candidates.flatMap((v) => {
    const u = new URL(v.server);
    if (!privateIpv4(u.hostname)) return [];
    const host = u.hostname;
    if (!explicit) u.hostname = prefix + host.split(".").pop();
    return (explicit ?? [u.href]).map((server) => ({ v, server }));
  });
  let i = 0,
    reason = "";
  await Promise.all(
    Array.from({ length: Math.min(4, jobs.length) }, async () => {
      while (!signal.aborted && i < jobs.length) {
        const { v, server } = jobs[i++]!;
        try {
          await check(v, server, signal);
          if (!signal.aborted) found.push({ ...v, server });
        } catch (e) {
          if (e instanceof Error && e.message === "mobileAccessDenied")
            reason = e.message;
          else if (!reason && e instanceof Error) reason = e.message;
        }
      }
    }),
  );
  if (explicit && !found.length && jobs.length)
    throw Error(reason || "tillUnknown");
  return found;
}
export function decision(
  mode: Mode,
  targets: Visit[],
  shop: Shop,
  idle: boolean,
) {
  if (mode === "manual" || !targets.length || !idle) return "stay";
  if (
    targets.length === 1 &&
    targets[0]!.server === shop.baseUrl &&
    targets[0]!.branchId === shop.branchId
  )
    return "stay";
  return mode === "auto" && targets.length === 1 ? "auto" : "ask";
}
