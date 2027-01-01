type ReturnLine = {
  name: string;
  quickSale?: boolean;
  quantity: number;
  returnKey?: string;
  returnableQuantity?: number;
};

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
      quantity === undefined ||
      !Number.isSafeInteger(quantity) ||
      !Number.isSafeInteger(line.quantity) ||
      quantity <= 0 ||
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
        Number.isSafeInteger(quantity) &&
        quantity > 0 &&
        quantity <= line.quantity
      );
    })
  );
}
