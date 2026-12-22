import { test } from "node:test";
import assert from "node:assert/strict";
import { bundleApproval, verifiedBundle } from "../src/services/assistBundle";

const proposal = "a".repeat(24);
const catalog_branch = "b".repeat(24);
const presentation = {
  version: 1,
  title: "Picnic",
  columns: ["Product", "Quantity per bundle"],
  rows: [
    ["Tea", 2],
    ["Cake", 1],
  ],
  note: "10% off current prices. No other discounts apply.",
};
const reply = {
  intent: "catalog_review",
  catalog_kind: "bundle",
  proposal,
  catalog_branch,
  presentation,
};

test("bundle approval binds the complete displayed offer to the outlet", () => {
  assert.deepEqual(bundleApproval(reply), {
    review_id: proposal,
    catalog_branch,
    bundle_review: presentation,
  });
  for (const change of [
    { note: undefined },
    { title: " " },
    { columns: ["Product", "Price"] },
    { rows: [["Tea", 1]] },
    {
      rows: [
        ["Tea", 2],
        ["Cake", -1],
      ],
    },
  ])
    assert.equal(
      bundleApproval({
        ...reply,
        presentation: { ...presentation, ...change },
      }),
      null,
    );
  for (const change of [
    { cash_review: proposal },
    { presentations: [] },
    { catalog_branch: "" },
  ])
    assert.equal(bundleApproval({ ...reply, ...change }), null);
});

test("bundle recovery requires a matching saved response", () => {
  const saved = {
    intent: "catalog_saved",
    catalog_kind: "bundle",
    confirmed_review: proposal,
    catalog_branch,
    answer: "Saved",
  };
  assert.ok(verifiedBundle(reply, saved));
  for (const change of [
    { intent: "catalog_review" },
    { catalog_kind: "create" },
    { confirmed_review: catalog_branch },
    { catalog_branch: proposal },
    { answer: "" },
  ])
    assert.equal(verifiedBundle(reply, { ...saved, ...change }), false);
});
