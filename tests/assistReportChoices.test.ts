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
