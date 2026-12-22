type Pricing = {
  pricing_version?: number;
  currencyDigits: number;
  total: number;
  tax?: number;
  line_adjustment?: number;
  rounding?: number;
  subtotal?: number;
  discount_percent?: number;
  discount_value?: number;
  lines?: {
    qty: number;
    unit_price: number;
    line_total?: number;
    line_tax?: number;
  }[];
};

// Check the display contract in minor units. Tax is already included in
// line totals. Line rounding is separate from the final whole-unit policy.
export function reconcilesPricing(bill: Pricing) {
  if (bill.pricing_version === undefined)
    return (
      bill.rounding === undefined &&
      bill.line_adjustment === undefined &&
      !bill.lines?.some(
        (line) => line.line_total !== undefined || line.line_tax !== undefined,
      )
    );
  if (
    bill.pricing_version !== 1 ||
    !bill.lines?.length ||
    !Number.isInteger(bill.currencyDigits) ||
    bill.currencyDigits < 0 ||
    bill.currencyDigits > 4
  )
    return false;
  const factor = 10 ** bill.currencyDigits;
  function minor(n?: number) {
    if (n === undefined) return NaN;
    const scaled = n * factor;
    const units = Math.round(scaled);
    return Number.isSafeInteger(units) && Math.abs(scaled - units) < 1e-6
      ? units
      : NaN;
  }
  const adjustment = minor(bill.line_adjustment);
  const rounding = minor(bill.rounding);
  const tax = minor(bill.tax);
  const total = minor(bill.total);
  const discount = minor(bill.discount_value ?? 0);
  const tolerance = Math.floor(bill.lines.length / 2);
  if (
    ![adjustment, rounding, tax, total, discount].every(Number.isFinite) ||
    Math.abs(adjustment) > tolerance ||
    Math.abs(rounding) > factor / 2 ||
    tax < 0 ||
    total < 0 ||
    discount < 0
  )
    return false;
  let subtotal = 0,
    taxes = 0;
  for (const line of bill.lines) {
    const value = minor(line.line_total);
    const vat = minor(line.line_tax);
    if (!(
      line.qty > 0 &&
      Number.isFinite(line.qty) &&
      line.unit_price >= 0 &&
      Number.isFinite(line.unit_price) &&
      vat >= 0 &&
      vat <= value
    ))
      return false;
    subtotal += value;
    taxes += vat;
    if (!Number.isSafeInteger(subtotal)) return false;
  }
  subtotal += adjustment;
  if (
    !Number.isSafeInteger(subtotal) ||
    discount > subtotal ||
    Math.abs(taxes - tax) > tolerance ||
    (bill.subtotal !== undefined && minor(bill.subtotal) !== subtotal)
  )
    return false;
  const rate = bill.discount_percent ?? 0;
  if (!(rate >= 0 && rate <= 100)) return false;
  if (
    rate
      ? bill.subtotal === undefined ||
        bill.discount_value === undefined ||
        Math.abs(subtotal * (rate / 100) - discount) > 1.000001
      : discount !== 0
  )
    return false;
  const due = subtotal - discount;
  return (
    due + rounding === total &&
    (!rounding || Math.round(due / factor) * factor === total)
  );
}
