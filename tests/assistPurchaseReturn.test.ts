import test from "node:test";
import assert from "node:assert/strict";
import type { AssistTurn } from "../src/services/mobileAssist";
import {
  verifySupplierReturn,
  savedSupplierReturn,
} from "../src/services/assistPurchaseReturn";

const purchase = "b".repeat(24),
  action = "a".repeat(24),
  return_id = "c".repeat(24);
const matches = (branch: string, user: string) =>
  branch === "shop" && user === "owner";
function fixture() {
  return {
    id: purchase,
    expected: {
      digits: 3,
      unit: "KWD",
      credits: [500, 625],
      split: { applied: 1000, excess: 125 },
    },
    lines: ["a", "b"].map((item_id) => ({
      item_id,
      return_quantity: 1,
      item_quantity: 2,
    })),
    review: {
      answer: "Return to supplier",
      presentation: {
        version: 1,
        title: "Purchase 9 \u00b7 KWD",
        columns: ["Item", "Return quantity", "Return amount"],
        rows: [
          ["Tea", 1, "0.500"],
          ["Milk", 1, "0.625"],
        ],
        stats: [
          ["Total return credit", "1.125"],
          ["Applied to balance", "1.000"],
          ["Excess credit", "0.125"],
          ["Remaining due", "0.000"],
        ],
      },
    },
  };
}
function turn(payload = fixture(), expires = Date.now() + 60000) {
  const draft = {
    draft_id: action,
    type: "purchase_return",
    branch_id: "shop",
    user_id: "owner",
    expires,
    payload,
  };
  const token =
    Buffer.from(JSON.stringify(draft)).toString("base64url") +
    "." +
    "x".repeat(43);
  return {
    ...payload.review,
    intent: "purchase_return_review",
    link: "#/receivings/" + purchase + "/return",
    purchase_return_token: token,
    purchase_action_id: action,
  } as AssistTurn;
}
test("supplier return requires the original preview, operator, receipt and approval", () => {
  const reply = turn();
  assert.deepEqual(verifySupplierReturn(reply, matches), { action, purchase });
  assert.throws(() => verifySupplierReturn(reply, () => false));
  for (const change of [
    { link: "#/receivings" },
    { answer: "Other supplier" },
    { purchase_action_id: purchase },
    { proposal: action },
  ]) {
    assert.throws(() => verifySupplierReturn({ ...reply, ...change }, matches));
  }
  reply.presentation!.rows.reverse();
  assert.throws(() => verifySupplierReturn(reply, matches));
  assert.throws(() => verifySupplierReturn(turn(fixture(), 1), matches));
  assert.deepEqual(verifySupplierReturn(turn(fixture(), 1), matches, true), {
    action,
    purchase,
  });
});
test("supplier return checks every quantity, credit and balance even when the previews match", () => {
  for (const change of [
    (p: ReturnType<typeof fixture>) => (p.lines[0]!.item_id = "b"),
    (p: ReturnType<typeof fixture>) => (p.lines[1]!.return_quantity = 2),
    (p: ReturnType<typeof fixture>) => p.expected.credits.reverse(),
    (p: ReturnType<typeof fixture>) => (p.expected.split.applied = 999),
    (p: ReturnType<typeof fixture>) =>
      (p.review.presentation.stats[0]![1] = "1.12"),
    (p: ReturnType<typeof fixture>) =>
      (p.review.presentation.stats[3]![1] = "0.001"),
  ]) {
    const p = fixture();
    change(p);
    assert.throws(() => verifySupplierReturn(turn(p), matches));
  }
});
test("supplier return readback needs a single completed step for the original purchase", () => {
  const output = { purchase_id: purchase, return_id };
  const data = {
    id: action,
    status: "completed",
    type: "purchase_return",
    output,
  };
  const status = {
    ...data,
    expected: 1,
    remaining: 0,
    resumable: false,
    saved: [{ ...output, step: 0 }],
  };
  const expected = { action, purchase };
  assert.deepEqual(savedSupplierReturn({ data }, expected), { output });
  assert.deepEqual(savedSupplierReturn({ data: status }, expected, true), {
    output,
  });
  assert.throws(() =>
    savedSupplierReturn({ data }, { action, purchase: action }),
  );
  for (const change of [
    { id: purchase },
    { status: "pending" },
    { saved: [] },
    { remaining: 1 },
    { resumable: true },
    { saved: [...status.saved, ...status.saved] },
  ]) {
    assert.throws(() =>
      savedSupplierReturn({ data: { ...status, ...change } }, expected, true),
    );
  }
});
