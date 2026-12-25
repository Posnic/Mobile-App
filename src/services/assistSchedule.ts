import { z } from "zod";

const id = z.string().regex(/^[a-f0-9]{24}$/i);
const date = z.string().datetime({ offset: true });
export const ownerScope = z.object({ branch_id: id, user_id: id });
export type OwnerScope = z.infer<typeof ownerScope>;
// Keep display copy separate from the editable schedule and its recipient.
export const schedulePreview = z
  .object({
    title: z.string().trim().min(1).max(160),
    description: z.string().trim().min(1).max(2000),
  })
  .optional()
  .catch(undefined);
export const scheduleDraft = ownerScope.extend({
  report: z.string().regex(/^[a-z_]{1,64}$/),
  frequency: z.enum(["daily", "weekly", "monthly", "watch"]),
  timezone: z.string().min(1).max(100),
  hour: z.number().int().min(0).max(23).default(8),
  minute: z.number().int().min(0).max(59).default(0),
  weekday: z.number().int().min(0).max(6).default(1),
  channel: z.enum(["email", "sms", "whatsapp"]).default("email"),
  account_email_only: z.boolean().optional(),
  proposal_limit: z.string().max(64).optional(),
  exceptions_only: z.boolean().optional(),
  stock_alert: z.boolean().optional(),
  expiry_alert: z.boolean().optional(),
  expiry_days: z.number().int().min(0).max(365).optional(),
  decline_percent: z.number().int().min(1).max(100).optional(),
});
export type ScheduleDraft = z.infer<typeof scheduleDraft>;
export const scheduleRecord = scheduleDraft.extend({
  _id: id,
  enabled: z.boolean(),
  updated_at: date,
  next_run_at: date,
  destination: z.string().min(1).max(254),
  last_status: z.string().optional(),
  last_error: z.string().nullish(),
  running_at: date.nullish(),
  last_run_at: date.nullish(),
  activity: z
    .array(z.object({ status: z.string(), at: date }))
    .max(50)
    .optional(),
});
export type ScheduleRecord = z.infer<typeof scheduleRecord>;
export type ScheduleAction = "pause" | "run" | "resume" | "delete";
export function matchesOwner(a: OwnerScope, b: OwnerScope) {
  return a.branch_id === b.branch_id && a.user_id === b.user_id;
}
export function allowedScheduleActions(r: ScheduleRecord): ScheduleAction[] {
  if (r.running_at || ["needs_review", "queued"].includes(r.last_status ?? ""))
    return [];
  if (!r.enabled)
    return ["suspended", "paused", "reviewed"].includes(r.last_status ?? "")
      ? ["resume", "delete"]
      : ["delete"];
  if (["requested", "failed", "interrupted"].includes(r.last_status ?? ""))
    return ["pause", "delete"];
  return ["pause", "run", "delete"];
}
export function recipientFor(d: ScheduleDraft, input: string) {
  if (d.account_email_only) return undefined;
  const value = input.trim();
  return d.channel === "email"
    ? value.toLowerCase()
    : value.replace(/[ ()-]/g, "");
}
export function validRecipient(d: ScheduleDraft, input: string) {
  const value = recipientFor(d, input);
  if (value === undefined) return d.channel === "email";
  return d.channel === "email"
    ? /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 254
    : /^\+?\d{8,15}$/.test(value);
}
export function verifySaved(
  r: ScheduleRecord,
  d: ScheduleDraft,
  destination?: string,
) {
  return (
    matchesOwner(r, d) &&
    r.enabled &&
    (destination === undefined
      ? d.account_email_only === true && r.channel === "email"
      : r.destination === destination) &&
    (
      [
        "report",
        "frequency",
        "timezone",
        "hour",
        "minute",
        "weekday",
        "channel",
        "proposal_limit",
        "decline_percent",
        "expiry_days",
        "expiry_alert",
        "stock_alert",
        "exceptions_only",
      ] as const
    ).every((key) => r[key] === d[key])
  );
}
