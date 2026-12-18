import assert from "node:assert/strict";
import test from "node:test";
import { translator } from "../src/i18n";
import { languages } from "../src/i18n/registry";
import { cashReply } from "../src/services/assistCashReply";

test("cash acknowledgement never approves a credit sale", () => {
  for (const { code } of languages) {
    const t = translator(code);
    for (const phrase of [
      "cash received",
      "yes, cash received",
      t("cashReceived"),
    ])
      assert.equal(cashReply(phrase, t, undefined, true), undefined, code);
    assert.equal(
      cashReply(t("assistCreditSave"), t, undefined, true),
      "yes",
      code,
    );
  }
});

test("each handset language accepts an explicit cash decision", () => {
  for (const { code } of languages) {
    const t = translator(code);
    for (const [label, result] of [
      ["yes", "yes"],
      ["cashReceived", "yes"],
      ["no", "no"],
      ["assistNotYet", "no"],
      ["cancel", "cancel"],
    ] as const) {
      assert.equal(cashReply(t(label), t), result, code + " " + label);
    }
  }
  assert.equal(cashReply("हाँ।", translator("hi")), "yes");
  assert.equal(cashReply("SÍ!", translator("es")), "yes");
});

test("questions, longer sentences and ambiguous wording do not authorize payment", () => {
  const t = translator("fr");
  for (const text of ["Oui ?", "Yes?", "Oui mais pas encore", "", "…"]) {
    assert.equal(cashReply(text, t), undefined);
  }
  assert.equal(cashReply("Non", translator("fr", { Yes: "Non" })), undefined);
});
