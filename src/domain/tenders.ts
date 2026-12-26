/** A method ID is supplied by the branch, never inferred from its display label. */
export type TenderMethod = {
  id: string;
  kind: "cash" | "card" | "transfer" | "upi";
  label: string;
};
export type TenderRow = {
  id: string;
  methodId: string;
  received: number;
  confirmation?: { reference: string; applied: number; change: number };
};
export type TenderPlan = {
  cartId: string;
  shopId: string;
  branchId: string;
  staffId: string;
  currency: string;
  total: number;
  rows: TenderRow[];
};
export function tenderBalance(plan: TenderPlan) {
  if (!Number.isSafeInteger(plan.total) || plan.total <= 0)
    throw Error("invalidAmount");
  let remaining = plan.total,
    change = 0;
  const ids = new Set<string>();
  for (const row of plan.rows) {
    if (
      !row.id ||
      ids.has(row.id) ||
      !row.methodId ||
      !Number.isSafeInteger(row.received) ||
      row.received <= 0
    )
      throw Error("invalidAmount");
    ids.add(row.id);
    const proof = row.confirmation;
    if (!proof) continue;
    if (
      !Number.isSafeInteger(proof.applied) ||
      proof.applied <= 0 ||
      proof.applied > remaining ||
      proof.applied > row.received ||
      proof.change !== row.received - proof.applied ||
      !Number.isSafeInteger(change + proof.change)
    )
      throw Error("invalidAmount");
    remaining -= proof.applied;
    change += proof.change;
  }
  return {
    remaining,
    change,
    complete: remaining === 0 && plan.rows.every((row) => !!row.confirmation),
  };
}
export function editTender(
  plan: TenderPlan,
  id: string,
  method: TenderMethod,
  received = tenderBalance(plan).remaining,
): TenderPlan {
  const old = plan.rows.find((row) => row.id === id);
  if (old?.confirmation) throw Error("unavailable");
  const remaining = tenderBalance(plan).remaining;
  if (
    !remaining ||
    !Number.isSafeInteger(received) ||
    received <= 0 ||
    (method.kind !== "cash" && received > remaining)
  )
    throw Error("invalidAmount");
  const row = { id, methodId: method.id, received };
  const next = {
    ...plan,
    rows: old
      ? plan.rows.map((r) => (r === old ? row : r))
      : [...plan.rows, row],
  };
  tenderBalance(next);
  return next;
}
export function removeTender(plan: TenderPlan, id: string): TenderPlan {
  if (plan.rows.find((r) => r.id === id)?.confirmation)
    throw Error("unavailable");
  return { ...plan, rows: plan.rows.filter((r) => r.id !== id) };
}
/** Call only after the operator verifies this exact row. Never initiates a charge. */
export function confirmTender(
  plan: TenderPlan,
  expected: TenderRow,
  enabled: readonly TenderMethod[],
  reference: string,
): TenderPlan {
  const row = plan.rows.find((r) => r.id === expected.id);
  const ref = reference.trim();
  if (
    !row ||
    row.received !== expected.received ||
    row.methodId !== expected.methodId
  )
    throw Error("unavailable");
  if (row.confirmation) {
    if (row.confirmation.reference !== ref) throw Error("unavailable");
    return plan;
  }
  const method = enabled.find((m) => m.id === row.methodId);
  if (!method) throw Error("unavailable");
  const { remaining } = tenderBalance(plan);
  if (!remaining || (row.received > remaining && method.kind !== "cash"))
    throw Error("invalidAmount");
  if (
    method.kind !== "cash" &&
    (!ref ||
      ref.length > 100 ||
      plan.rows.some(
        (r) => r.methodId === row.methodId && r.confirmation?.reference === ref,
      ))
  )
    throw Error("unavailable");
  const applied = Math.min(row.received, remaining);
  const confirmation = {
    applied,
    change: row.received - applied,
    reference: ref,
  };
  const next = {
    ...plan,
    rows: plan.rows.map((r) => (r === row ? { ...row, confirmation } : r)),
  };
  tenderBalance(next);
  return next;
}

export type SavedTender = {
  id: string;
  methodId: string;
  label: string;
  kind: TenderMethod["kind"];
  received: number;
  applied: number;
  change: number;
  reference: string;
};
export type TenderEdit =
  | { type: "edit"; id: string; methodId: string; received?: number }
  | { type: "remove"; id: string }
  | { type: "confirm"; expected: TenderRow; reference: string }
  | { type: "cancel" };
export function settleTenders(
  plan: TenderPlan,
  methods: readonly TenderMethod[],
): SavedTender[] {
  if (!tenderBalance(plan).complete || plan.rows.length < 2)
    throw Error("invalidAmount");
  return plan.rows.map((row) => {
    const method = methods.find((m) => m.id === row.methodId);
    if (!method || !row.confirmation) throw Error("unavailable");
    if (
      method.kind !== "cash" &&
      (row.confirmation.change || !row.confirmation.reference.trim())
    )
      throw Error("invalidAmount");
    return {
      id: row.id,
      methodId: method.id,
      label: method.label,
      kind: method.kind,
      received: row.received,
      ...row.confirmation,
    };
  });
}
