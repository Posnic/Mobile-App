import test from "node:test";
import assert from "node:assert/strict";
import { watchAssistAccess } from "../src/services/assistAccessWatch";
import { saveReport } from "../src/services/saveReport";

function target(mode = "ok") {
  const log: string[] = [];
  let bytes = new Uint8Array(0);
  const pick = async () => ({
    createFile(name: string, mime: string) {
      assert.match(name, /^posnic-report-[\dTZ-]+\.csv$/);
      assert.equal(mime, "text/csv");
      log.push("create");
      return {
        write(data: Uint8Array) {
          log.push("write");
          if (mode === "full") throw Error("full");
          bytes = new Uint8Array(data);
        },
        async bytes() {
          log.push("read");
          if (mode === "short") return bytes.slice(1);
          if (mode === "corrupt") bytes[0] = 0;
          return bytes;
        },
        delete() {
          log.push("delete");
        },
      };
    },
  });
  return { pick, log, read: () => Buffer.from(bytes).toString("utf8") };
}
test("native CSV verifies the whole file including BOM, multilingual rows and line endings", async () => {
  const f = target();
  const csv = "\uFEFF" + '"பால்","₹22.50"\r\n'.repeat(1000);
  assert.ok((await saveReport(csv, f.pick))?.endsWith(".csv"));
  assert.deepEqual(f.log, ["create", "write", "read"]);
  assert.equal(f.read(), csv);
});
test("dismissal and leaving a report before folder selection write nothing", async () => {
  for (const code of ["ERR_PICKER_CANCELLED", "ERR_FILE_PICKING_CANCELLED"])
    assert.equal(
      await saveReport("csv", async () => {
        throw { code };
      }),
      null,
    );
  await assert.rejects(
    saveReport("csv", async () => {
      throw Error("denied");
    }),
    /denied/,
  );
  const f = target();
  assert.equal(await saveReport("csv", f.pick, () => false), null);
  assert.deepEqual(f.log, []);
});
test("failed write, short file and same-length corruption remove only the newly created export", async () => {
  for (const mode of ["short", "corrupt", "full"]) {
    const f = target(mode);
    await assert.rejects(saveReport("records", f.pick));
    assert.equal(f.log.at(-1), "delete");
  }
});

for (const outcome of ["resume", "foreground", "changed", "offline", "stop"]) {
  test(
    "folder picker checks access before CSV creation · " + outcome,
    async () => {
      const f = target();
      const states: string[] = [];
      const watch = watchAssistAccess(
        "same",
        async () => {
          if (outcome === "offline") throw { status: 503 };
          return outcome === "changed" ? "different" : "same";
        },
        (state) => states.push(state),
      );
      const guard = watch.beginExport();
      assert.ok(guard);
      assert.equal(watch.beginExport(), undefined);
      watch.suspend();
      if (outcome === "foreground") await watch.resume();
      const pending = saveReport("csv", f.pick, guard.authorize);
      await Promise.resolve();
      assert.deepEqual(f.log, []);
      if (outcome === "stop") watch.stop();
      else if (outcome !== "foreground") await watch.resume();
      const saved = await pending;
      const success = outcome === "resume" || outcome === "foreground";
      assert.equal(!!saved, success);
      assert.deepEqual(f.log, success ? ["create", "write", "read"] : []);
      assert.equal(await guard.authorize(), false);
      guard.release();
      assert.equal(watch.picking(), false);
      if (success) {
        const next = watch.beginExport();
        assert.ok(next);
        guard.release();
        assert.equal(watch.picking(), true);
        next.release();
      }
      watch.stop();
    },
  );
}
