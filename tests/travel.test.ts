import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { trainingShop as shop } from "../src/data/training";
import {
  decision,
  nearby,
  rememberVisit,
  verifyTill,
  validProof,
  type Visit,
} from "../src/services/travel";
const proof = {
  handle: "b".repeat(32),
  secret: "c".repeat(64),
  expires: new Date(Date.now() + 3600000).toISOString(),
};
const nonce = "a".repeat(64);
const v: Visit = {
  server: "http://192.168.1.4:5555/api",
  shopId: shop.id,
  staffId: shop.staffId,
  branchId: "second",
  token: "private",
  name: "Market",
  username: "user",
  proof,
};
const signal = new AbortController().signal;
function answer(status = "active", challenge = nonce): typeof fetch {
  return async (url, init) => {
    assert.equal(init?.credentials, "omit");
    assert.equal(init?.headers, undefined);
    assert.ok(!String(url).includes(v.token));
    const mac = createHmac("sha256", Buffer.from(proof.secret, "hex"))
      .update(
        [
          "posnic-till-v1",
          proof.handle,
          challenge,
          v.shopId,
          v.branchId,
          v.staffId,
          status,
        ].join(":"),
      )
      .digest("hex");
    return Response.json({ status, proof: mac });
  };
}
test("proof binds a fresh challenge to owner, branch and approval without sending login", async () => {
  await verifyTill(v, v.server, nonce, signal, answer());
  await assert.rejects(
    verifyTill(v, v.server, nonce, signal, answer("active", "old")),
    /tillUnknown/,
  );
  await assert.rejects(
    verifyTill({ ...v, branchId: "wrong" }, v.server, nonce, signal, answer()),
    /tillUnknown/,
  );
  await assert.rejects(
    verifyTill(v, v.server, nonce, signal, answer("denied")),
    /mobileAccessDenied/,
  );
  await assert.rejects(
    verifyTill(
      { ...v, proof: { ...proof, expires: "2001-01-01" } },
      v.server,
      nonce,
      signal,
      answer(),
    ),
    /authorizationExpired/,
  );
  assert.equal(validProof({ ...proof, ...v }, shop), undefined);
});
test("same IP and shop name only select the matching trusted till on newly joined Wi-Fi", async () => {
  const old = {
    ...v,
    branchId: shop.branchId,
    proof: { ...proof, handle: "d".repeat(32) },
  };
  const first = rememberVisit(undefined, shop, old);
  assert.equal(first.mode, "ask");
  const saved = rememberVisit(first, shop, v);
  assert.equal(saved.visits.length, 2);
  const hits = await nearby(
    [...saved.visits, { ...v, staffId: "other" }],
    shop,
    "192.168.12.23",
    signal,
    undefined,
    (target, address, s) => verifyTill(target, address, nonce, s, answer()),
  );
  assert.deepEqual(hits, [{ ...v, server: "http://192.168.12.4:5555/api" }]);
  assert.equal(decision("ask", hits, shop, true), "ask");
  assert.equal(decision("auto", hits, shop, true), "auto");
  assert.equal(decision("auto", hits, shop, false), "stay");
  assert.equal(decision("auto", [old, v], shop, true), "ask");
  assert.equal(decision("manual", hits, shop, true), "stay");
  assert.equal(decision("auto", [], shop, true), "stay");
  assert.equal(
    decision("auto", [old], { ...shop, baseUrl: old.server }, true),
    "stay",
  );
});
