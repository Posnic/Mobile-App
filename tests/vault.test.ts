import { test } from "node:test";
import { trainingShop } from "../src/data/training";
import {
  checkoutScope,
  needsCheckoutReview,
} from "../src/services/assistCheckoutMarker";
import assert from "node:assert/strict";
import { randomBytes, pbkdf2Sync } from "node:crypto";
import {
  SessionVault,
  validPin,
  type SecretStore,
} from "../src/services/sessionVault";
function setup() {
  const data = new Map<string, string>();
  const store: SecretStore = {
    get: async (key) => data.get(key) ?? null,
    set: async (key, value) => {
      data.set(key, value);
    },
    remove: async (key) => {
      data.delete(key);
    },
  };
  return { data, store, vault: new SessionVault(store, randomBytes) };
}
test("checkout markers survive reopening and cannot cross a shop, operator, server or outlet", async () => {
  const { vault, store, data } = setup();
  const scope = ["shop.example", "shop", "till", "employee"];
  const key = JSON.stringify(scope);
  await vault.checkoutMarker(key, { expected: null, next: "review-a" });
  const restarted = new SessionVault(store, randomBytes);
  assert.equal(await restarted.checkoutMarker(key), "review-a");
  for (let i = 0; i < scope.length; i++) {
    const other = [...scope];
    other[i] = "different";
    assert.equal(await restarted.checkoutMarker(JSON.stringify(other)), null);
  }
  assert.ok([...data.keys()].every((k) => !k.includes("employee")));
});
test("a second checkout and a delayed response cannot replace or clear a newer review", async () => {
  const { vault } = setup();
  const save = (next: string) =>
    vault.checkoutMarker("scope", { expected: null, next });
  const clear = (expected: string) =>
    vault.checkoutMarker("scope", { expected, next: null });
  const outcomes = await Promise.allSettled([save("one"), save("two")]);
  assert.deepEqual(
    outcomes.map((v) => v.status),
    ["fulfilled", "rejected"],
  );
  await clear("one");
  await save("two");
  await assert.rejects(clear("one"));
  assert.equal(await vault.checkoutMarker("scope"), "two");
});
const account = {
  username: "cashier",
  password: "password-to-remember",
  token: "signed-session",
  server: "https://shop.example/api",
};
test("PIN follows existing till rules and never accepts common sequences", () => {
  for (const pin of [
    "0000",
    "1234",
    "2580",
    "1212",
    "4567",
    "543210",
    "12",
    "abcd",
  ])
    assert.equal(validPin(pin), false);
  assert.equal(validPin("4829"), true);
});
test("PIN seals remembered credentials, locks tokens, and unlocks after process restart", async () => {
  const { vault, store, data } = setup();
  await vault.remember(account);
  await vault.enroll("4829");
  assert.equal(data.has("posnic.account"), false);
  assert.equal(
    [...data.values()].some(
      (s) => s.includes(account.password) || s.includes(account.token),
    ),
    false,
  );
  vault.lock();
  assert.equal(await vault.token(), null);
  const restarted = new SessionVault(store, randomBytes);
  assert.deepEqual(await restarted.profile(), {
    username: account.username,
    server: account.server,
  });
  await assert.rejects(() => restarted.unlock("9871"), /pinWrong/);
  assert.equal(await restarted.token(), null);
  assert.deepEqual(await restarted.unlock("4829"), account);
  assert.equal(await restarted.token(), account.token);
});
test("five failures persist across restarts; recovery preserves server account", async () => {
  const { vault, store } = setup();
  await vault.remember(account);
  await vault.enroll("4829");
  vault.lock();
  for (let n = 0; n < 5; n++)
    await assert.rejects(() =>
      new SessionVault(store, randomBytes).unlock("9871"),
    );
  await assert.rejects(() => vault.unlock("4829"), /pinAttempts/);
  await vault.recover(account);
  assert.equal(await vault.hasPin(), false);
  assert.equal(await vault.token(), account.token);
});

test("cancelling an in-flight unlock cannot restore a session later", async () => {
  const { vault } = setup();
  await vault.remember(account);
  await vault.enroll("4829");
  vault.lock();
  const opening = vault.unlock("4829");
  await new Promise((resolve) => setTimeout(resolve, 10));
  vault.lock();
  await assert.rejects(() => opening, /pinLocked/);
  assert.equal(await vault.token(), null);
  assert.deepEqual(await vault.unlock("4829"), account);
});

const nativeDerive = async (pin: string, salt: Uint8Array) =>
  new Uint8Array(pbkdf2Sync(pin, salt, 600000, 32, "sha256"));
test("native PIN setup survives restart, rejects wrong PIN and retains encrypted account", async () => {
  const { store, data } = setup();
  const v = new SessionVault(store, randomBytes, nativeDerive);
  await v.remember(account);
  await v.enroll("4829");
  assert.equal(JSON.parse(data.get("posnic.pin")!).kdf, "pbkdf2-sha256-600k");
  assert.equal(data.has("posnic.account"), false);
  v.lock();
  const restarted = new SessionVault(store, randomBytes, nativeDerive);
  await assert.rejects(restarted.unlock("9871"), /pinWrong/);
  assert.deepEqual(await restarted.unlock("4829"), account);
});
test("failed native first-time setup leaves the signed-in account intact and no partial PIN", async () => {
  const { store } = setup();
  const v = new SessionVault(store, randomBytes, async () => {
    throw Error("pinTimeout");
  });
  await v.remember(account);
  await assert.rejects(v.enroll("4829"), /pinTimeout/);
  assert.equal(await v.hasPin(), false);
  assert.deepEqual(await v.account(), account);
});
test("native-capable app can unlock an existing legacy scrypt PIN", async () => {
  const { vault, store } = setup();
  await vault.remember(account);
  await vault.enroll("4829");
  vault.lock();
  const upgraded = new SessionVault(store, randomBytes, nativeDerive);
  assert.deepEqual(await upgraded.unlock("4829"), account);
});

test("locking while native PIN setup runs discards the derived key without saving a PIN", async () => {
  const { store } = setup();
  let finish!: (key: Uint8Array) => void;
  let started!: () => void;
  const ready = new Promise<void>((resolve) => {
    started = resolve;
  });
  const vault = new SessionVault(
    store,
    randomBytes,
    () =>
      new Promise<Uint8Array>((resolve) => {
        finish = resolve;
        started();
      }),
  );
  await vault.remember(account);
  const setting = vault.enroll("4829");
  await ready;
  vault.lock();
  const key = new Uint8Array(32).fill(7);
  finish(key);
  await assert.rejects(setting, /pinLocked/);
  assert.ok(key.every((value) => value === 0));
  assert.equal(await vault.hasPin(), false);
});

test("each remembered connection uses only its own token, including after PIN unlock", async () => {
  const { vault, store } = setup();
  await vault.remember(account);
  const local = {
    ...account,
    server: "http://192.168.1.200:5555/api",
    token: "local-only",
  };
  await vault.rememberConnection(local);
  assert.equal((await vault.accountFor(account.server))?.token, account.token);
  assert.equal((await vault.accountFor(local.server))?.token, "local-only");
  assert.equal(await vault.accountFor("https://untrusted.example/api"), null);
  await vault.enroll("4829");
  vault.lock();
  assert.equal(await vault.accountFor(account.server), null);
  const restarted = new SessionVault(store, randomBytes);
  await restarted.unlock("4829");
  assert.equal(
    (await restarted.accountFor(account.server))?.token,
    account.token,
  );
  assert.equal((await restarted.accountFor(local.server))?.token, "local-only");
  await restarted.clear();
  assert.equal(await restarted.accountFor(local.server), null);
});

test("account cipher keeps the pre-CryptoKit ciphertext and rejects tampering", async () => {
  const { sealAccount, openAccount } =
    await import("../src/platform/accountCipher");
  const key = new Uint8Array(32).fill(7);
  const nonce = new Uint8Array(12).fill(3);
  const data = Buffer.from("legacy account £");
  const legacy = Buffer.from(
    "SZvEYjlRfiMZIywphSPfzk4zRTHbQq5vn9/LitZ2/86K",
    "base64",
  );
  assert.deepEqual(Buffer.from(await sealAccount(key, nonce, data)), legacy);
  assert.deepEqual(Buffer.from(await openAccount(key, nonce, legacy)), data);
  legacy[0] = legacy.readUInt8(0) ^ 1;
  await assert.rejects(openAccount(key, nonce, legacy));
});

test("only a live authorized shop resumes the same cashier's interrupted checkout", async () => {
  const { vault, store } = setup();
  const shop = {
    ...trainingShop,
    baseUrl: "https://shop.example/api",
    mode: "live" as const,
    capabilities: { ...trainingShop.capabilities, aiAssist: true },
  };
  const scope = checkoutScope(shop);
  assert.equal(await needsCheckoutReview(shop, vault), false);
  const raw = JSON.stringify({
    cash_review: "000000000000000000000001",
    revision: 1,
  });
  await vault.checkoutMarker(scope, { expected: null, next: raw });
  const reopened = new SessionVault(store, randomBytes);
  assert.equal(await needsCheckoutReview(shop, reopened), true);
  for (const field of ["staffId", "branchId", "id", "baseUrl"])
    assert.equal(
      await needsCheckoutReview({ ...shop, [field]: "different" }, reopened),
      false,
    );
  assert.equal(
    await needsCheckoutReview({ ...shop, mode: "training" }, reopened),
    false,
  );
  assert.equal(
    await needsCheckoutReview(
      { ...shop, capabilities: { ...shop.capabilities, aiAssist: false } },
      reopened,
    ),
    false,
  );
  assert.equal(await reopened.checkoutMarker(scope), raw);
  await reopened.checkoutMarker(scope, { expected: raw, next: null });
  assert.equal(await needsCheckoutReview(shop, reopened), false);
});
