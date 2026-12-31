import type { Cart, Line, Shop } from "./types";
export type Discount = { kind: "percent" | "fixed"; value: number };
export type Details = {
  discount?: Discount;
  receiptNote?: string;
  staffNote?: string;
  sellerId?: string;
};
export type Policy = {
  discount: boolean;
  people?: { id: string; name: string }[];
  defaultId?: string;
  required?: boolean;
};
function reduction(d: Discount | undefined, base: number) {
  if (!d) return 0;
  if (
    !Number.isSafeInteger(d.value) ||
    d.value <= 0 ||
    !["fixed", "percent"].includes(d.kind) ||
    (d.kind === "percent" && d.value > 10000)
  )
    throw Error("invalidAmount");
  const n =
    d.kind === "fixed"
      ? d.value
      : Number((BigInt(base) * BigInt(d.value) + 5000n) / 10000n);
  if (n <= 0 || n > base) throw Error("invalidAmount");
  return n;
}
// Allocate by cumulative rounded shares. The final share absorbs the exact
// remainder, including for weighed items and baskets with mixed tax rates.
export function reprice(cart: Cart, shop?: Shop, checkout = false) {
  if (!cart.lines.length) {
    delete cart.details;
    return;
  }
  const details = cart.details;
  const policy = shop?.saleActions;
  if (shop) {
    if ((details || cart.lines.some((l) => l.details)) && !policy)
      throw Error("serverUpgrade");
    if (
      details?.sellerId &&
      !policy?.people?.some((p) => p.id === details.sellerId)
    )
      throw Error("sellerUnavailable");
    if (checkout && policy?.required && !details?.sellerId && !policy.defaultId)
      throw Error("sellerRequired");
  }
  const parts = cart.lines.map((l: Line) => {
    const scale = l.quantityScale === 1000 ? 1000 : 1;
    const base = Number(
      (BigInt(l.price) * BigInt(Math.round(l.quantity * scale)) +
        BigInt(Math.floor(scale / 2))) /
        BigInt(scale),
    );
    const item = reduction(l.details?.discount, base);
    if (
      (l.details?.discount || details?.discount) &&
      (l.adjustment || l.cataloguePriced)
    )
      throw Error("discountConflict");
    return { base, item, net: base - item };
  });
  const subtotal = parts.reduce((s, p) => s + p.net, 0);
  const amount = reduction(details?.discount, subtotal);
  let cumulative = 0,
    used = 0;
  cart.lines.forEach((l, i) => {
    const { item, net, base } = parts[i]!;
    cumulative += net;
    const upto = amount
      ? Number(
          (BigInt(amount) * BigInt(cumulative) * 2n + BigInt(subtotal)) /
            (2n * BigInt(subtotal)),
        )
      : 0;
    const sale = upto - used;
    used = upto;
    if (item + sale) {
      if (
        shop &&
        (!policy?.discount ||
          shop.discountLimit == null ||
          shop.discountLimit < 0 ||
          (shop.discountLimit > 0 &&
            (item + sale) * 100 > base * shop.discountLimit))
      )
        throw Error("discountDenied");
      l.savings = { item, sale };
    } else delete l.savings;
  });
}
