import { z } from "zod";
const text = z.string().trim().min(1);
function invalid(): never {
  throw new Error("invalidServer");
}

// The server authenticates the signature. Compare the preview with the exact
// content being submitted, including optional fields, on both native and web.
export function draftEnvelope(
  token: string,
  type: "purchase_order" | "sale_draft" | "purchase_return",
  id: string,
  matches: (branch: string, user: string) => boolean,
  recovery: boolean,
  expectedSteps?: readonly number[],
) {
  if (
    !/^[\w-]+\.[\w-]{43}$/.test(token) ||
    token.length > (type === "sale_draft" ? 16384 : 2097152)
  )
    invalid();
  const alphabet =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  let bits = 0,
    value = 0,
    encoded = "";
  for (const char of token.split(".")[0]!) {
    value = (value << 6) | alphabet.indexOf(char);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      encoded += "%" + ((value >>> bits) & 255).toString(16).padStart(2, "0");
    }
  }
  const draft = z
    .object({
      branch_id: text,
      user_id: text,
      type: z.literal(type),
      draft_id: z.literal(id),
      resume_steps:
        expectedSteps && type === "purchase_order"
          ? z
              .array(z.number().int().nonnegative())
              .min(1)
              .refine(
                (steps) =>
                  JSON.stringify(steps) === JSON.stringify(expectedSteps),
              )
          : z.never().optional(),
      payload: z.unknown(),
      expires: z.number().int(),
    })
    .parse(JSON.parse(decodeURIComponent(encoded)));
  if (
    !matches(draft.branch_id, draft.user_id) ||
    (!recovery && draft.expires <= Date.now())
  )
    invalid();
  return draft;
}
