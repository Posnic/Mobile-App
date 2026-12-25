import test from "node:test";
import assert from "node:assert/strict";
import type { ReportView } from "../src/services/assistReport";
import {
  supplierInvoice,
  paymentInput,
  supplierPreview,
  verifiedSupplierPayment,
} from "../src/services/assistSupplierPayment";
const signature = "b".repeat(64),
  id = "a".repeat(24);
const report: ReportView = {
  version: 1,
  title: "Balances",
  columns:
    "Purchase|Supplier|Currency|Invoice|Paid|Credit used|Due|Due date".split(
      "|",
    ),
  rows: [
    [
      "GR-120",
      "Garden Tea",
      "INR",
      "170.00",
      "20.00",
      "0.00",
      "150.00",
      "Unscheduled",
    ],
  ],
  orderIds: [id],
  paymentRows: [true],
};
const invoice = supplierInvoice(report, 0, signature)!;
test("Only the signed single invoice selected for payment inherits entry fields", () => {
  const target = {
    ...report,
    openPayment: true,
    amount: "45.50",
    reference: "Bank/Ref-007",
  };
  const other = "c".repeat(24);
  const draft = supplierInvoice(target, 0, signature, id)!;
  assert.equal(draft.initial, target.amount);
  assert.equal(draft.initialReference, target.reference);
  for (const choice of [
    supplierInvoice(target, 0, signature),
    supplierInvoice(target, 0, signature, other),
    supplierInvoice({ ...target, openPayment: false }, 0, signature, id),
    supplierInvoice(
      {
        ...target,
        rows: [...report.rows, ...report.rows],
        paymentRows: [true, true],
        orderIds: [id, other],
      },
      0,
      signature,
      id,
    ),
  ]) {
    assert.equal(choice?.initial, "");
    assert.equal(choice?.initialReference, "");
  }
});
const data = {
  invoice: "GR-120",
  supplier: "Garden Tea",
  currency: "INR",
  previous: "20.00",
  reference: "REF",
  amount: "45.50",
  paid: "65.50",
  due: "104.50",
  token: "test",
};
test("Invoice actions require eligible unambiguous signed rows", () => {
  assert.equal(invoice.id, id);
  assert.equal(supplierInvoice(report, 0), undefined);
  for (const patch of [
    { paymentRows: [false] },
    { orderIds: [] },
    { columns: report.columns.slice(1) },
    {
      orderIds: [id, id],
      rows: [...report.rows, ...report.rows],
      paymentRows: [true, true],
    },
  ]) {
    assert.equal(
      supplierInvoice({ ...report, ...patch }, 0, signature),
      undefined,
    );
  }
});
test("Payment validation applies currency precision and outstanding balance", () => {
  for (const value of ["0", "-1", "NaN", "1e1", "1.001", "150.01", "1,0,0"])
    assert.equal(paymentInput(invoice, value, "ref"), undefined);
  assert.equal(paymentInput(invoice, "150", "  "), undefined);
  assert.equal(paymentInput(invoice, "150", "ref")?.amount, "150");
  assert.equal(paymentInput(invoice, "45,50", " REF ")?.reference, "REF");
});
test("Supplier review reconciles both totals and every selected invoice field", () => {
  const check = (patch: Partial<typeof data>) =>
    supplierPreview(invoice, "45,50", "REF", {
      type: "success",
      data: { ...data, ...patch },
    });
  assert.deepEqual(check({}), data);
  for (const field of Object.keys(data))
    assert.throws(() => check({ [field]: field === "token" ? "" : "1" }));
});
test("Recovery requires explicit verification and exact persisted values", () => {
  const ok = { paid: 65.5, due: 104.5 };
  const check = (fields: object) =>
    verifiedSupplierPayment(data, { type: "success", data: fields }, true);
  assert.equal(check(ok), false);
  assert.equal(check({ ...ok, verified: true }), true);
  assert.equal(check({ ...ok, verified: true, due: 104.51 }), false);
  assert.equal(verifiedSupplierPayment(data, null), false);
});

for (const [currency, digits] of [
  ["JPY", 0],
  ["INR", 2],
  ["KWD", 3],
  ["CLF", 4],
] as const) {
  test("Supplier payment reconciles return credit in " + currency, () => {
    const scale = 10 ** digits;
    const text = (units: number) => (units / scale).toFixed(digits);
    const row = [
      "GR-120",
      "Garden Tea",
      currency,
      text(100 * scale),
      text(20 * scale),
      text(10 * scale),
      text(70 * scale),
      "Unscheduled",
    ];
    const selected = supplierInvoice({ ...report, rows: [row] }, 0, signature);
    assert.ok(selected);
    const amount = text(2 * scale + 1);
    const paid = text(22 * scale + 1);
    const due = text(68 * scale - 1);
    assert.equal(paymentInput(selected, amount, "REF")?.amount, amount);
    assert.equal(
      paymentInput(selected, amount + (digits ? "1" : ".1"), "REF"),
      undefined,
    );
    const response = { ...data, currency, previous: row[4], amount, paid, due };
    const preview = supplierPreview(selected, amount, "REF", {
      type: "success",
      data: response,
    });
    assert.equal(preview.credit, row[5]);
    assert.equal(
      verifiedSupplierPayment(
        preview,
        {
          type: "success",
          data: { verified: true, paid: Number(paid), due: Number(due) },
        },
        true,
      ),
      true,
    );
    assert.throws(() =>
      supplierPreview(selected, amount, "REF", {
        type: "success",
        data: { ...response, due: text(78 * scale - 1) },
      }),
    );
    const wrong = row.slice();
    wrong[5] = text(10 * scale + 1);
    assert.equal(
      supplierInvoice({ ...report, rows: [wrong] }, 0, signature),
      undefined,
    );
  });
}
