import test from "node:test";
import assert from "node:assert/strict";
import {
  scheduleDraft,
  schedulePreview,
  scheduleRecord,
  validRecipient,
  allowedScheduleActions,
  verifySaved,
  recipientFor,
} from "../src/services/assistSchedule";

const draft = scheduleDraft.parse({
  report: "sales",
  branch_id: "a".repeat(24),
  user_id: "b".repeat(24),
  timezone: "Asia/Kolkata",
  frequency: "weekly",
  hour: 8,
  minute: 15,
});
const saved = scheduleRecord.parse({
  ...draft,
  _id: "c".repeat(24),
  destination: "owner@example.invalid",
  enabled: true,
  updated_at: "2026-11-01T00:00:00Z",
  next_run_at: "2026-11-02T02:45:00Z",
});
test("loss and register monitor approval requires the saved alerts-only policy", () => {
  for (const report of ["product_loss", "register_variance"]) {
    const alert = scheduleDraft.parse({
      ...draft,
      report,
      exceptions_only: true,
    });
    const row = scheduleRecord.parse({ ...saved, ...alert });
    assert.equal(row.exceptions_only, true);
    assert.ok(verifySaved(row, alert, saved.destination));
    assert.equal(
      verifySaved(
        { ...row, exceptions_only: undefined },
        alert,
        saved.destination,
      ),
      false,
    );
  }
});
test("low stock approval keeps changes-only alerts distinct from regular reports", () => {
  const alert = scheduleDraft.parse({
    ...draft,
    report: "low_stock",
    stock_alert: true,
  });
  const row = scheduleRecord.parse({ ...saved, ...alert });
  assert.equal(row.stock_alert, true);
  assert.ok(verifySaved(row, alert, saved.destination));
  assert.equal(
    verifySaved({ ...row, stock_alert: undefined }, alert, saved.destination),
    false,
  );
});

test("expiry alert approval requires the stored notification mode to match", () => {
  const alert = scheduleDraft.parse({
    ...draft,
    report: "stock_expiry",
    expiry_days: 7,
    expiry_alert: true,
  });
  const row = scheduleRecord.parse({ ...saved, ...alert });
  assert.equal(row.expiry_alert, true);
  assert.ok(verifySaved(row, alert, saved.destination));
  assert.equal(
    verifySaved({ ...row, expiry_alert: undefined }, alert, saved.destination),
    false,
  );
});

test("mobile schedule rejects the wrong scope, timing, destination and status", () => {
  assert.ok(verifySaved(saved, draft, saved.destination));
  for (const diff of [
    { enabled: false },
    { minute: 30 },
    { weekday: 2 },
    { timezone: "UTC" },
    { user_id: draft.branch_id },
    { branch_id: draft.user_id },
    { destination: "elsewhere@example.invalid" },
  ])
    assert.equal(
      verifySaved({ ...saved, ...diff }, draft, saved.destination),
      false,
    );
  for (const diff of [
    { hour: 24 },
    { weekday: 7 },
    { minute: 60 },
    { channel: "fax" },
  ])
    assert.equal(scheduleDraft.safeParse({ ...draft, ...diff }).success, false);
});
test("account-only reports never forward an entered address or a phone destination", () => {
  const restricted = { ...draft, account_email_only: true };
  assert.equal(recipientFor(restricted, "external@example.invalid"), undefined);
  assert.equal(
    validRecipient({ ...restricted, channel: "sms" }, "123456789"),
    false,
  );
  assert.equal(validRecipient(draft, "not mail"), false);
  assert.equal(
    recipientFor({ ...draft, channel: "whatsapp" }, "+91 123-456-7890"),
    "+911234567890",
  );
});
test("mobile schedule actions respect queued, uncertain, paused and active runs", () => {
  for (const diff of [
    { last_status: "queued" },
    { last_status: "needs_review" },
    {
      last_status: "needs_review",
      running_at: saved.updated_at,
      enabled: false,
    },
    { running_at: saved.updated_at },
  ])
    assert.deepEqual(allowedScheduleActions({ ...saved, ...diff }), []);
  assert.deepEqual(
    allowedScheduleActions({ ...saved, last_status: "interrupted" }),
    ["pause", "delete"],
  );
  assert.deepEqual(
    allowedScheduleActions({ ...saved, last_status: "requested" }),
    ["pause", "delete"],
  );
  assert.deepEqual(
    allowedScheduleActions({ ...saved, enabled: false, last_status: "paused" }),
    ["resume", "delete"],
  );
});

test("schedule explanations contain display text only and tolerate older replies", () => {
  const preview = {
    title: "Cash register discrepancies",
    description: "Compare expected and counted cash.",
  };
  assert.deepEqual(
    schedulePreview.parse({
      ...preview,
      title: " " + preview.title + " ",
      hour: 17,
      channel: "sms",
      destination: "other@example.invalid",
    }),
    preview,
  );
  for (const invalid of [
    undefined,
    null,
    {},
    { ...preview, title: " " },
    { ...preview, description: 42 },
    { ...preview, description: "x".repeat(2001) },
  ]) {
    assert.equal(schedulePreview.parse(invalid), undefined);
  }
});
