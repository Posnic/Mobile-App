import test from "node:test";
import assert from "node:assert/strict";
import {
  refundLines,
  pendingRefund,
  damageMatches,
  remapRefundDraft,
} from "../src/services/assistRefund";
test("refund journal accepts only scoped review identifiers and the approved amount", () => {
  const marker = {
    kind: "refund",
    sale: "a".repeat(24),
    review_id: "b".repeat(24),
    return_amount: 72,
  };
  assert.deepEqual(pendingRefund(JSON.stringify(marker)), marker);
  for (const patch of [
    { kind: "sale" },
    { sale: "" },
    { review_id: undefined },
    { return_amount: -1 },
    { return_amount: "72" },
    { name: "customer" },
  ])
    assert.equal(pendingRefund(JSON.stringify({ ...marker, ...patch })), null);
  assert.equal(pendingRefund("{"), null);
});
test("return condition is bound to line identity and quantity, including reordered previews", () => {
  const rows = [
    { key: "one", quantity: 3 },
    { key: "two", quantity: 1 },
  ];
  const selection = refundLines(rows, ["2", "1"], ["one"])!;
  assert.deepEqual(selection, [
    { key: "one", quantity: 2, condition: "damaged" },
    { key: "two", quantity: 1 },
  ]);
  assert.equal(refundLines(rows, ["2", "0"], ["missing"]), undefined);
  assert.deepEqual(refundLines(rows, ["0", "1"], ["one"]), [
    { key: "two", quantity: 1 },
  ]);
  const returned = { damaged_key: "one", quantity: 2 };
  assert.ok(damageMatches(selection, [{ quantity: 1 }, returned]));
  for (const invalid of [
    [],
    [returned, returned],
    [{ ...returned, quantity: 1 }],
    [{ ...returned, damaged_key: "two" }],
  ]) {
    assert.equal(damageMatches(selection, invalid), false);
  }
});
const lines = [
  { key: "batch:a", quantity: 1.25 },
  { key: "batch:b", quantity: 4 },
];
test("mobile returns preserve distinct receipt lines and exclude zero quantities", () => {
  assert.deepEqual(refundLines(lines, ["١٫١٢٥", "0"]), [
    { key: "batch:a", quantity: 1.125 },
  ]);
  assert.deepEqual(refundLines(lines, ["0", "२,५"]), [
    { key: "batch:b", quantity: 2.5 },
  ]);
});
test("invalid, over-limit or ambiguous return lines never become a partial selection", () => {
  for (const v of ["1.251", "1.0001", "-1", " ", "1e0", "1."])
    assert.equal(refundLines(lines, [v, "2"]), undefined);
  assert.equal(refundLines(lines, ["0", "0"]), undefined);
  assert.equal(refundLines(lines, ["1"]), undefined);
  assert.equal(refundLines([...lines, lines[0]!], ["1", "1", "0"]), undefined);
});
test("refund edits follow line keys across reordered previews and keep localized input", () => {
  const inputs = ["١٫١٢٥", "0"];
  const reversed = [...lines].reverse();
  const draft = remapRefundDraft(lines, inputs, reversed);
  assert.deepEqual(draft, ["0", "١٫١٢٥"]);
  assert.deepEqual(refundLines(reversed, draft!), refundLines(lines, inputs));
});
test("changed, missing or repeated lines require a fresh refund preview", () => {
  for (const next of [
    lines.slice(1),
    [...lines, lines[0]!],
    [lines[0]!, lines[0]!],
    [lines[0]!, { ...lines[1]!, quantity: 1 }],
    [lines[0]!, { ...lines[1]!, key: "replacement" }],
  ])
    assert.equal(remapRefundDraft(lines, ["1", "0"], next), undefined);
});
