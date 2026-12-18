import test from "node:test";
import assert from "node:assert/strict";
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
