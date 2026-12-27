import { test } from "node:test";
import assert from "node:assert/strict";
import { receiptTime } from "../src/domain/receiptTime";
test("receipt clocks respect daylight saving on the sale date and distinguish a repeated hour", () => {
  const options = {
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  } as const;
  const receipt = {
    timeZone: "America/New_York",
    createdAt: "2026-11-01T05:30:00Z",
  };
  const first = receiptTime(receipt, "en-US", options);
  const second = receiptTime(
    { ...receipt, createdAt: "2026-11-01T06:30:00Z" },
    "en-US",
    options,
  );
  assert.match(first, /1:30/);
  assert.match(second, /1:30/);
  assert.notEqual(first, second);
});
test("legacy receipts and a zone missing from the device remain readable", () => {
  const createdAt = "2026-10-18T18:45:00Z";
  for (const locale of ["en", "ta", "ar"]) {
    const expected = new Date(createdAt).toLocaleString(locale);
    assert.equal(receiptTime({ createdAt }, locale), expected);
    assert.equal(
      receiptTime({ createdAt, timeZone: "Unknown/Zone" }, locale),
      expected,
    );
  }
});
