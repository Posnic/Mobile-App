import assert from "node:assert/strict";
import test from "node:test";
import {
  citations,
  citationPath,
  readCitation,
} from "../src/services/assistCitation";
const input = {
  title: "Guide",
  document_id: "a".repeat(24),
  source_version: "b".repeat(64),
  revision: "2",
  chunk: 3,
};
const data = {
  _id: input.document_id,
  title: input.title,
  source_version: input.source_version,
  content: "Full document.",
};
test("help citations request only a revision and version bound document", () => {
  assert.equal(
    citationPath(input),
    "/documents/" +
      input.document_id +
      "?revision=2&chunk=3&source_version=" +
      input.source_version,
  );
  assert.equal(citations.parse([{ ...input, chunk: -1 }]), undefined);
  assert.equal(citations.parse([{ ...input, source_version: "" }]), undefined);
  assert.deepEqual(citations.parse([{ central: true, title: "Guide" }]), [
    { central: true, title: "Guide" },
  ]);
});
test("reading a source requires the same title, version and document", () => {
  assert.equal(readCitation(input, { data }), data.content);
  for (const change of [
    { title: "Other" },
    { source_version: "c".repeat(64) },
    { _id: "d".repeat(24) },
  ])
    assert.throws(() => readCitation(input, { data: { ...data, ...change } }));
  assert.equal(
    readCitation(input, {
      data: { ...data, sections: [{ page: 3, text: "Specific evidence." }] },
    }),
    "3\nSpecific evidence.",
  );
});
