import test from "node:test";
import assert from "node:assert/strict";
import {
  watchAssistAccess,
  type AccessState,
} from "../src/services/assistAccessWatch";

test("a late response cannot restore a suspended or replaced chat", async () => {
  const states: AccessState[] = [];
  const pending: ((revision: string) => void)[] = [];
  const watch = watchAssistAccess(
    "original",
    () => new Promise<string>((resolve) => pending.push(resolve)),
    (state) => states.push(state),
  );
  const first = watch.resume();
  watch.suspend();
  const second = watch.resume();
  assert.ok(pending[1] && pending[0]);
  pending[1]("changed");
  await second;
  pending[0]("original");
  await first;
  await watch.resume();
  assert.deepEqual(states, ["checking", "checking", "checking", "denied"]);
  assert.equal(pending.length, 2);
  watch.stop();
});

for (const status of [401, 403, 503, 0]) {
  test("access recheck handles " + status, async () => {
    let attempts = 0;
    const states: AccessState[] = [];
    const watch = watchAssistAccess(
      "original",
      async () => {
        if (!attempts++) throw { status };
        return "original";
      },
      (state) => states.push(state),
    );
    await watch.resume();
    await watch.resume();
    watch.stop();
    assert.deepEqual(
      states,
      status === 401 || status === 403
        ? ["checking", "denied"]
        : ["checking", "offline", "checking", "ready"],
    );
  });
}

test("unmount ignores late access checks", async () => {
  const states: AccessState[] = [];
  const watch = watchAssistAccess(
    "a",
    async () => "b",
    (state) => states.push(state),
  );
  const pending = watch.resume();
  watch.stop();
  await pending;
  assert.deepEqual(states, ["checking"]);
});
