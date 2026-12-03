"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { SOURCE_METADATA_KEYS, parseMetadata } = require("../parser.js");

const doc = (...lines) => lines.join("\n");

test("front matter sets allowed keys and quotes the line", () => {
  const out = parseMetadata("a.md", doc("---", "status: archived", "revision: 2",
    "superseded_by: \"b.md\"", "owner: someone", "---", "# Body"));
  assert.deepEqual(out.metadata, { status: "archived", revision: "2", superseded_by: "b.md" });
  assert.equal(out.frontMatter, "ok");
  assert.deepEqual(out.rules[0], { key: "status", value: "archived", quote: "status: archived",
    line: 2, source: "front_matter" });
});

test("only the allowed keys survive", () => {
  const out = parseMetadata("a.md", doc("---", "document_id: forged", "start_line: 9",
    "__proto__: x", "constructor: y", "tags:", "  - one", "- two", "version: 3", "---"));
  assert.deepEqual(out.metadata, { version: "3" });
  assert.ok(Object.keys(out.metadata).every((key) => SOURCE_METADATA_KEYS.includes(key)));
});

for (const [name, content] of [
  ["unterminated block", doc("---", "status: active", "# Body")],
  ["not key value", doc("---", "status active", "---")],
  ["unterminated quote", doc("---", "status: \"active", "---")],
  ["duplicate key", doc("---", "status: active", "status: archived", "---")],
  ["list value", doc("---", "status: [a, b]", "---")],
  ["nested value", doc("---", "status:", "  - active", "---")],
  ["block scalar", doc("---", "status: |", "  active", "---")],
]) {
  test(`malformed front matter falls back to the filename: ${name}`, () => {
    const out = parseMetadata("guide_OLD.md", content);
    assert.equal(out.frontMatter, "malformed");
    assert.deepEqual(out.metadata, { status: "obsolete" });
    assert.equal(out.rules[0].source, "filename");
    assert.equal(out.rules[0].quote, "_OLD");
    assert.match(out.notes[0], /Front matter ignored/);
  });
}

test("filename tokens are case-insensitive and quoted as written", () => {
  for (const [name, status, quote] of [
    ["r_ARCHIVED.md", "archived", "_ARCHIVED"], ["r_superseded.txt", "superseded", "_superseded"],
    ["r_Deprecated.md", "deprecated", "_Deprecated"], ["r_OBSOLETE.MD", "obsolete", "_OBSOLETE"],
    ["r_old.md", "obsolete", "_old"],
  ]) {
    const out = parseMetadata(name, "body");
    assert.equal(out.metadata.status, status, name);
    assert.equal(out.rules[0].quote, quote, name);
  }
  assert.deepEqual(parseMetadata("r_v2_ARCHIVED.md", "x").metadata, { version: "2", status: "archived" });
  assert.deepEqual(parseMetadata("r_v2.1.md", "x").metadata, { version: "2.1" });
});

test("tokens must end at a delimiter", () => {
  for (const name of ["older.md", "r_older.md", "r_vendor.md", "ARCHIVED.md", "r_v2beta.md", "dir_OLD/clean.md"]) {
    assert.deepEqual(parseMetadata(name, "x").metadata, {}, name);
  }
});

test("front matter wins over the filename and the conflict is noted", () => {
  const out = parseMetadata("r_ARCHIVED.md", doc("---", "status: active", "---"));
  assert.equal(out.metadata.status, "active");
  assert.match(out.notes[0], /_ARCHIVED.*not applied/);
});

test("unicode filenames, BOM and CRLF", () => {
  assert.equal(parseMetadata("Überblick-手順書_ARCHIVED.md", "x").metadata.status, "archived");
  assert.deepEqual(parseMetadata("ранбук 📄_v3.txt", "x").metadata, { version: "3" });
  const out = parseMetadata("é.md", "\ufeff---\r\nstatus: archivé # note\r\n---\r\n");
  assert.deepEqual(out.metadata, { status: "archivé" });
});

test("never throws on bad input", () => {
  for (const [name, content] of [[undefined, undefined], [null, 42], ["", ""], [{}, []],
    ["a.md", "---"], ["a.md", "---\n\u0000:\u0000\n---"], ["a.md", "-".repeat(100000)],
    ["_".repeat(50000), "---\n" + "x: 1\n".repeat(20000)]]) {
    assert.doesNotThrow(() => parseMetadata(name, content));
  }
});

test("a horizontal rule later in the body is not front matter", () => {
  assert.equal(parseMetadata("a.md", doc("# Title", "---", "status: archived", "---")).frontMatter, "none");
});
