import { test } from "node:test";
import assert from "node:assert/strict";
import { tenderPreview } from "../src/services/assistTender";
import { cashReply } from "../src/services/assistCashReply";
import { translator } from "../src/i18n";

for (const method of ["Card", "Upi"] as const) {
  test(method + " never prompts for cash or accepts a different tender", () => {
    const t = translator("en");
    const bill = {
      currency: "INR",
      currencyDigits: 2,
      total: 90,
      payment_method: method,
    };
    assert.equal(tenderPreview(bill, "100"), undefined);
    for (const wrong of [
      "cash received",
      t("cashReceived"),
      method === "Card" ? "UPI received" : "Card received",
    ])
      assert.equal(cashReply(wrong, t, method), undefined);
    assert.equal(
      cashReply("confirm " + method.toUpperCase() + " received", t, method),
      "yes",
    );
    assert.equal(cashReply("not yet", t, method), "no");
    assert.equal(cashReply("cancel", t, method), "cancel");
  });
}
