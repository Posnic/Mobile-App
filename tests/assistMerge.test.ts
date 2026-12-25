import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mergeApproval,
  mergeChoices,
  verifiedMerge,
} from "../src/services/assistMerge";

const review = {
  intent: "catalog_review",
  catalog_kind: "merge_items",
  proposal: "a".repeat(24),
  catalog_branch: "b".repeat(24),
  presentation: {
    columns: ["SKU", "Action", "Before", "After"],
    rows: [
      ["A", "Retire", 4, 0],
      ["B", "Keep", 7, 11],
    ],
  },
};
test("merge requires two matching stock rows and an unambiguous action", () => {
  assert.deepEqual(mergeApproval(review), {
    review_id: review.proposal,
    catalog_branch: review.catalog_branch,
    merge_rows: review.presentation.rows,
  });
  for (const change of [
    { cash_review: "a".repeat(24) },
    { catalog_branch: undefined },
    { presentations: [] },
    { review_details: {} },
    { proposal: "wrong" },
  ])
    assert.equal(mergeApproval({ ...review, ...change }), null);
  for (const rows of [
    [["A", "Retire", 4, 0]],
    [
      ["A", "Retire", 4, 0],
      ["a", "Keep", 7, 11],
    ],
    [
      ["A", "Keep", 4, 0],
      ["B", "Retire", 7, 11],
    ],
    [
      ["A", "Retire", 4, 1],
      ["B", "Keep", 7, 11],
    ],
    [
      ["A", "Retire", 4, 0],
      ["B", "Keep", 7, 12],
    ],
    [
      ["A", "Retire", -1, 0],
      ["B", "Keep", 7, 6],
    ],
    [
      ["A", "Retire", 1, 0],
      ["B", "Keep", Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER + 1],
    ],
  ])
    assert.equal(
      mergeApproval({
        ...review,
        presentation: { ...review.presentation, rows },
      }),
      null,
    );
});
test("merge success requires the approved review, outlet and both confirmed quantities", () => {
  const outcome = {
    saved: 2,
    verified: [
      { sku: "A", before: 4, after: 0 },
      { sku: "B", before: 7, after: 11 },
    ],
    skipped: [],
  };
  const result = {
    intent: "catalog_saved",
    catalog_kind: "merge_items",
    confirmed_review: review.proposal,
    catalog_branch: review.catalog_branch,
    answer: "Merged",
    outcome,
  };
  assert.ok(verifiedMerge(review, result));
  for (const change of [
    { answer: " " },
    { confirmed_review: review.catalog_branch },
    { intent: "catalog_partial" },
    { catalog_branch: review.proposal },
    { catalog_kind: "price" },
    { outcome: null },
  ])
    assert.equal(verifiedMerge(review, { ...result, ...change }), false);
  for (const change of [
    { saved: 1 },
    { skipped: ["A"] },
    { verified: [...outcome.verified].reverse() },
    { verified: outcome.verified.slice(1) },
    { verified: [outcome.verified[0], { sku: "B", before: 6, after: 11 }] },
  ])
    assert.equal(
      verifiedMerge(review, { ...result, outcome: { ...outcome, ...change } }),
      false,
    );
});

const duplicates = {
  intent: "duplicate_products",
  catalog_branch: "b".repeat(24),
  conversation_id: "c".repeat(24),
  presentation: {
    version: 1,
    columns: ["Current name", "SKU", "Reason"],
    itemEditor: true,
    itemIds: ["1", "2", "3", "4"].map((n) => n.repeat(24)),
    rows: [
      ["Arabica", "A-1", "Shared name"],
      ["Arabica", "A-2", "Shared name"],
      ["Green tea", "TEA-A", "Shared name"],
      [" green  TEA ", "TEA-B", "Shared name"],
    ],
  },
  suggestions: [
    "Keep SKU A-1",
    "Keep SKU A-2",
    "Keep SKU TEA-A",
    "Keep SKU TEA-B",
  ],
};

test("a duplicate choice requests review of a complete pair without approving it", () => {
  assert.deepEqual(mergeChoices(duplicates), duplicates.suggestions);
  const pair = duplicates.suggestions.slice(2).reverse();
  assert.deepEqual(mergeChoices({ ...duplicates, suggestions: pair }), pair);
  assert.equal(mergeApproval(duplicates), null);
});

test("duplicate choices require distinct visible products, a live outlet and an editable report", () => {
  const view = duplicates.presentation;
  for (const data of [
    { catalog_branch: undefined },
    { conversation_id: undefined },
    { action: {} },
    { proposal: review.proposal },
    { presentations: [view] },
    { suggestions: ["Keep SKU TEA-A", "Keep SKU A-2"] },
    { suggestions: ["Keep SKU TEA-A", "Keep SKU TEA-A"] },
    { suggestions: ["Keep SKU TEA-A", "Keep SKU MISSING"] },
    { suggestions: ["Keep SKU TEA-A", "Merge TEA-B into A-2"] },
    { suggestions: ["Keep SKU TEA-A", "Keep SKU TEA-B and confirm"] },
    { presentation: { ...view, itemEditor: false } },
    {
      presentation: {
        ...view,
        itemIds: [view.itemIds[0], ...view.itemIds.slice(0, 3)],
      },
    },
    {
      presentation: {
        ...view,
        rows: [["Green tea", "A-1", "Shared name"], ...view.rows.slice(1)],
      },
    },
  ])
    assert.equal(mergeChoices({ ...duplicates, ...data }), undefined);
});
