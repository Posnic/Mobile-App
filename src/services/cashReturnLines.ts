type ReturnLine = {
  name: string;
  quantity: number;
  returnKey?: string;
  returnableQuantity?: number;
};

export function cashReturnLines(lines: ReturnLine[]) {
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
    return [{ name: line.name, returnKey: key, quantity }];
  });
}

export function validCashSelection(
  eligible: ReturnType<typeof cashReturnLines>,
  selection: { key: string; quantity: number; damaged: boolean }[],
) {
  const remaining = new Map(eligible.map((l) => [l.returnKey, l.quantity]));
  return (
    selection.length > 0 &&
    selection.every(({ key, quantity, damaged }) => {
      const max = remaining.get(key);
      remaining.delete(key);
      return (
        damaged === false &&
        max !== undefined &&
        Number.isSafeInteger(quantity) &&
        quantity > 0 &&
        quantity <= max
      );
    })
  );
}
