import { test } from "node:test";
import assert from "node:assert/strict";
import { PosnicApi } from "../src/services/api";
import {
  describeConnection,
  responseReason,
} from "../src/services/connectionFailure";
import { translator } from "../src/i18n";
const base = "http://192.168.50.4:5555/api";
test("diagnostics separate timeout, refused access, invalid responses and HTTP service failures", async () => {
  const stalled = new PosnicApi(
    base,
    async (_, init) =>
      new Promise((_, reject) =>
        init!.signal!.addEventListener("abort", () => reject(Error("abort"))),
      ),
    5,
  );
  await assert.rejects(stalled.probe(), /connectionTimeout/);
  for (const [status, body, reason] of [
    [200, "<html>", /invalidServer/],
    [200, "{}", /invalidServer/],
    [404, "", /invalidServer/],
    [503, "private", /httpError:503/],
    [429, "", /httpError:429/],
  ] as const) {
    const client = new PosnicApi(
      base,
      async () => new Response(body, { status }),
    );
    await assert.rejects(client.probe(), reason);
  }
  assert.equal(
    responseReason(
      "/mobile/v1/pair",
      403,
      null,
      "This account cannot connect.",
      false,
    ),
    "pairDenied",
  );
  assert.equal(
    responseReason(
      "/mobile/v1/pair",
      401,
      null,
      "Pairing code expired or already used.",
      false,
    ),
    "pairInvalid",
  );
  assert.equal(
    responseReason(
      "/mobile/v1/products/options",
      403,
      null,
      "Item management permission is required.",
      true,
    ),
    "itemAccessDenied",
  );
  assert.equal(
    responseReason("/mobile/v1/bootstrap", 401, null, "", true),
    "serverSignIn",
  );
  for (const [message, key] of [
    ["UPI is disabled for this branch or account.", "paymentDisabled"],
    ["Split payments are disabled.", "paymentDisabled"],
    ["Payment method is disabled.", "paymentDisabled"],
    ["Unexpected text", "permissionDenied"],
  ] as const)
    assert.equal(
      responseReason("/mobile/v1/sales", 403, null, message, true),
      key,
    );
  const t = translator("en");
  const hint = describeConnection(t, "networkError", base + "?code=secret");
  assert.match(hint, /192\.168\.50\.4:5555/);
  assert.doesNotMatch(hint, /secret|disabled/);
});
