import test from "node:test";
import assert from "node:assert/strict";
import { submitSystemPrint } from "../src/platform/systemPrint";

test("closing the iOS print sheet neither reports success nor retries", async () => {
  let attempts = 0;
  const outcome = await submitSystemPrint(async () => {
    attempts++;
    throw Object.assign(new Error("Printing did not complete"), {
      code: "ERR_PRINT_INCOMPLETE",
    });
  });
  assert.equal(outcome, "dismissed");
  assert.equal(attempts, 1);
});

test("real print errors propagate even with similar display text", async () => {
  for (const code of [
    "ERR_PRINTING_JOB_FAILED",
    "ERR_PDF_NOT_RENDERED",
    undefined,
  ]) {
    const failure = Object.assign(new Error("Printing did not complete"), {
      code,
    });
    await assert.rejects(
      submitSystemPrint(async () => {
        throw failure;
      }),
      (e) => e === failure,
    );
  }
  assert.equal(await submitSystemPrint(async () => {}), "submitted");
});
