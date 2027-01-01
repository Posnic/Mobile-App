type ReturnLine = {
  name: string;
  quickSale?: boolean;
  quantity: number;
  quantityScale?: number;
  returnKey?: string;
  returnableQuantity?: number;
};

function validUnits(
  line: ReturnLine,
  quantity: number | undefined,
): quantity is number {
  const scale = line.quantityScale ?? 1;
  if (
    quantity === undefined ||
    (scale !== 1 && scale !== 1000) ||
    (line.quickSale && scale !== 1)
  )
    return false;
  const units = Math.round(quantity * scale);
  return Number.isSafeInteger(units) && units > 0 && units / scale === quantity;
}

export function cashReturnLines<T extends ReturnLine>(lines: T[]) {
  const keys = lines.flatMap((line) =>
    line.returnKey ? [line.returnKey] : [],
  );
  if (new Set(keys).size !== keys.length) return [];
  return lines.flatMap((line) => {
    const key = line.returnKey;
    const quantity = line.returnableQuantity;
    if (
      !key ||
      !validUnits(line, quantity) ||
      !validUnits(line, line.quantity) ||
      quantity > line.quantity
    )
      return [];
    return [{ ...line, returnKey: key, quantity }];
  });
}

export function validCashSelection(
  eligible: ReturnType<typeof cashReturnLines>,
  selection: { key: string; quantity: number; damaged: boolean }[],
  allowDamage = false,
) {
  const remaining = new Map(eligible.map((l) => [l.returnKey, l]));
  return (
    selection.length > 0 &&
    selection.every(({ key, quantity, damaged }) => {
      const line = remaining.get(key);
      remaining.delete(key);
      return (
        line !== undefined &&
        (damaged === false ||
          (allowDamage && damaged === true && !line.quickSale)) &&
        validUnits(line, quantity) &&
        quantity <= line.quantity
      );
    })
  );
}
