import test from "node:test";
import assert from "node:assert/strict";
import {
  modelCatalog,
  chatModels,
  modelFields,
  selectedModel,
} from "../src/services/assistModels";
const managed = "a".repeat(32),
  own = "shop-" + "b".repeat(32);
const model = {
  label: "Atlas",
  provider: "openai",
  efforts: ["low", "medium"],
  id: managed,
};
const models = modelCatalog.parse({
  standardLabel: "Nova",
  standardEfforts: ["low", "medium"],
  premium: true,
  premiumLabel: "Pro",
  defaultModel: own,
  assigned: [model, model, null, { ...model, id: own }],
  shop: [
    { ...model, id: own },
    { ...model, id: "shop-" + "c".repeat(32), visible: false },
  ],
  configured: [{ id: "hidden" }],
});
const rows = chatModels({ cloud: true, models });
test("mobile models include only distinct authorized public choices", () => {
  assert.deepEqual(
    rows.map((r) => r.id),
    ["standard", managed, own, "premium"],
  );
  assert.deepEqual(
    rows.map((r) => r.account),
    ["Posnic", "Posnic", "shop", "Posnic"],
  );
  assert.deepEqual(chatModels({ cloud: false, models }), []);
  assert.deepEqual(chatModels({ cloud: true }), []);
  assert.deepEqual(modelFields(undefined), {});
});
test("shop default, explicit selection and supported effort use distinct request fields", () => {
  assert.deepEqual(
    modelFields(selectedModel(rows, undefined, models?.defaultModel)),
    { assist_model: own },
  );
  assert.deepEqual(
    modelFields(selectedModel(rows, { id: managed, effort: "medium" })),
    { assist_model: managed, assist_effort: "medium" },
  );
  assert.deepEqual(
    modelFields(selectedModel(rows, { id: own, effort: "medium" })),
    { assist_model: own },
  );
  assert.deepEqual(
    modelFields(selectedModel(rows, { id: "standard", effort: "high" })),
    { assist_model: "standard" },
  );
  assert.deepEqual(
    modelFields(selectedModel(rows, { id: "removed", effort: "low" })),
    { assist_model: "standard" },
  );
});
test("older catalogs tolerate absent lists and individual invalid records", () => {
  const parsed = modelCatalog.parse({ assigned: [{ label: 42 }, model] });
  assert.deepEqual(
    chatModels({ cloud: true, models: parsed }).map((r) => r.id),
    ["standard", managed],
  );
});
