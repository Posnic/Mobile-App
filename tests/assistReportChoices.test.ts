import assert from "node:assert/strict";
import test from "node:test";
import {
  reportChoices,
  currentReportChoices,
} from "../src/services/assistReportChoices";

const conversation_id = "a".repeat(24);
const suggestions = ["Show total sales today", "Show net profit today"];
const earnings = {
  intent: "earnings_choice",
  conversation_id,
  period: "today",
  suggestions,
};
const groups = {
  intent: "clarification",
  conversation_id,
  sales_grouping: true,
  suggestions: ["Show sales by branch", "Show sales by category"],
};
test("preserve only the report options returned by the API", () => {
  for (const reply of [earnings, groups]) {
    assert.deepEqual(reportChoices(reply), reply.suggestions);
    const limited = reply.suggestions.slice(0, 1);
    assert.deepEqual(
      reportChoices({ ...reply, suggestions: limited }),
      limited,
    );
    for (const invalid of [
      [],
      [...limited, ...limited],
      [...limited, "Refund sale"],
      [...limited, null],
      ["Show total sales yesterday"],
      ["Show sales by category today", "Show sales by customer yesterday"],
    ])
      assert.equal(
        reportChoices({ ...reply, suggestions: invalid }),
        undefined,
      );
    assert.equal(
      reportChoices({ ...reply, conversation_id: undefined }),
      undefined,
    );
    assert.equal(reportChoices({ ...reply, action: {} }), undefined);
  }
  assert.equal(reportChoices({ ...groups, sales_grouping: false }), undefined);
  assert.equal(reportChoices({ ...earnings, intent: "help" }), undefined);
});
test("keep the selected reporting window", () => {
  for (const period of ["week", "last_month", "year", "yesterday"]) {
    const when =
      period === "week" || period === "year"
        ? "this " + period
        : period.replace("_", " ");
    const labels = ["Show total sales " + when];
    assert.deepEqual(
      reportChoices({ ...earnings, period, suggestions: labels }),
      labels,
    );
    const by = [
      "Show sales by customer " + when,
      "Show sales by employee " + when,
    ];
    assert.deepEqual(reportChoices({ ...groups, suggestions: by }), by);
  }
});
test("never reuse a different conversation or outlet", () => {
  const reply = { conversation_id, reportChoices: suggestions };
  assert.deepEqual(
    currentReportChoices(reply, conversation_id, "active"),
    suggestions,
  );
  assert.deepEqual(currentReportChoices(reply, "other", "active"), []);
  assert.deepEqual(currentReportChoices(reply, conversation_id), []);
  assert.deepEqual(
    currentReportChoices(
      { ...reply, scope: { branch_id: "other" } },
      conversation_id,
      "active",
    ),
    [],
  );
});

test("Tamil reorder choices stay read-only and tied to the active conversation", () => {
  const choices = [
    "மறு ஆர்டர் அளவுக்குக் கீழே",
    "மறு ஆர்டர் அளவில் அல்லது கீழே",
  ];
  const reply = {
    intent: "clarification",
    mode: "clarification",
    conversation_id,
    suggestions: choices,
  };
  const current = {
    conversation_id,
    reportChoices: reportChoices(reply),
    scope: { branch_id: "local" },
  };
  assert.deepEqual(
    currentReportChoices(current, conversation_id, "local"),
    choices,
  );
  assert.deepEqual(currentReportChoices(current, "other", "local"), []);
  assert.deepEqual(currentReportChoices(current, conversation_id, "away"), []);
  for (const extra of [
    { action: {} },
    { proposal: {} },
    { intent: "help" },
    { mode: "report" },
    { period_selection: true },
    { suggestions: [choices[0], "Order stock"] },
    { suggestions: [choices[0]] },
  ]) {
    assert.equal(reportChoices({ ...reply, ...extra }), undefined);
  }
});

test("stock directions offer only the authorized read-only query for the current branch and chat", () => {
  const branch = "b".repeat(24);
  const data = {
    intent: "help",
    mode: "directory",
    conversation_id,
    scope: { branch_id: branch },
    suggestions: ["Show low stock"],
  };
  const current = { ...data, reportChoices: reportChoices(data) };
  assert.deepEqual(
    currentReportChoices(current, conversation_id, branch),
    data.suggestions,
  );
  assert.deepEqual(
    currentReportChoices(current, conversation_id, "c".repeat(24)),
    [],
  );
  assert.deepEqual(currentReportChoices(current, "d".repeat(24), branch), []);
  for (const patch of [
    { intent: "other" },
    { mode: "direct" },
    { scope: undefined },
    { scope: { branch_id: "bad" } },
    { action: {} },
    { proposal: "x" },
    { stock_review: "x" },
    { presentation: {} },
    { suggestions: ["Create an order"] },
    { suggestions: ["Show low stock", "Sell 2"] },
  ])
    assert.equal(reportChoices({ ...data, ...patch }), undefined);
});
