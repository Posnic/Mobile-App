import test from "node:test";
import assert from "node:assert/strict";
import {
  quotationReview,
  verifyQuotation,
  savedQuotation,
} from "../src/services/assistQuotation";

const id = "a".repeat(24),
  record = { id: "b".repeat(24), quote_id: "QUO-3" };
const current = (branch: string, user: string) =>
  branch === "shop" && user === "staff";
function draft(expires = Date.now() + 60000) {
  const line = {
    item_id: id,
    item_name: "Café",
    qty: 2,
    unit_price: 50,
    tax_type: "exclusive",
    tax_value: 10,
  };
  const payload = {
    customer_name: "Walk-in",
    lines: [line, { ...line, qty: 1, unit_price: 110, tax_type: "inclusive" }],
    tax_total: 20,
    total: 220,
  };
  const type = "sale_draft";
  const body = Buffer.from(
    JSON.stringify({
      type,
      draft_id: id,
      branch_id: "shop",
      user_id: "staff",
      payload,
      expires,
    }),
  ).toString("base64url");
  return {
    intent: "sale_draft_action",
    quotation_draft_id: id,
    quotation_review: quotationReview.parse({
      id,
      type,
      payload,
      expires_at: new Date(expires).toISOString(),
    }),
    sale_review: body + "." + "s".repeat(43),
  };
}
test("quotation binds operator, action, expiry and every displayed line", () => {
  const reply = draft();
  assert.equal(verifyQuotation(reply, current).payload.total, 220);
  assert.throws(() => verifyQuotation(reply, () => false));
  for (const change of [
    { quotation_draft_id: record.id },
    { cash_review: "other" },
    { proposal: id },
    { sale_review: "invalid" },
  ])
    assert.throws(() => verifyQuotation({ ...reply, ...change }, current));
  reply.quotation_review.payload.lines[0]!.item_name = "Other";
  assert.throws(() => verifyQuotation(reply, current));
  const old = draft(1000);
  assert.throws(() => verifyQuotation(old, current));
  assert.equal(verifyQuotation(old, current, true).id, id);
});
test("quotation rejects inconsistent totals even if the envelope agrees", () => {
  for (const field of ["tax_total", "total"] as const) {
    const reply = draft();
    const body = JSON.parse(
      Buffer.from(reply.sale_review.split(".")[0]!, "base64url").toString(),
    );
    body.payload[field] = reply.quotation_review.payload[field] += 0.01;
    reply.sale_review =
      Buffer.from(JSON.stringify(body)).toString("base64url") +
      "." +
      "s".repeat(43);
    assert.throws(() => verifyQuotation(reply, current));
  }
});
test("only a complete quotation acknowledgement or exact readback is accepted", () => {
  const data = {
    id,
    type: "sale_draft",
    status: "completed",
    output: { quotation: record },
  };
  assert.deepEqual(savedQuotation({ data }, id).output.quotation, record);
  for (const change of [
    { id: record.id },
    { type: "stock_count" },
    { status: "pending" },
    { output: {} },
    { output: { quotation: { id, quote_id: " " } } },
    { output: { quotation: record, purchase_orders: [] } },
  ])
    assert.throws(() => savedQuotation({ data: { ...data, ...change } }, id));
  const state = {
    id,
    type: data.type,
    status: data.status,
    expected: 1,
    remaining: 0,
    resumable: false,
    saved: [{ ...record, step: 0 }],
  };
  assert.equal(
    savedQuotation({ data: state }, id, true).output.quotation.quote_id,
    record.quote_id,
  );
  for (const change of [
    { remaining: 1 },
    { resumable: true },
    { saved: [] },
    { saved: [{ ...record, step: 1 }] },
    { expected: 2 },
  ])
    assert.throws(() =>
      savedQuotation({ data: { ...state, ...change } }, id, true),
    );
});
