// REQ: coverage_report - unit tests for the V8 coverage merge: line
// classification (covered/uncovered/blank), count summing across
// processes, and exclusion of non-source files.
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const { mergeCoverage } = require("../tools/coverage_report.js");

const ROOT = "/repo";
const URL = "file:///repo/src/example.js";

function doc(ranges, url = URL) {
  return { result: [{ url, functions: [{ ranges }] }] };
}

describe("coverage merge", () => {
  it("marks covered, uncovered and blank lines", () => {
    const text = "const a = 1;\n\nif (a) {\n  foo();\n}\n";
    const out = mergeCoverage(ROOT, [doc([{ startOffset: 0, endOffset: 34, count: 1 },
      { startOffset: 23, endOffset: 30, count: 0 }])], () => text);
    assert.deepEqual(out, { "src/example.js": { coveredLines: 3, totalLines: 4 } });
  });

  it("sums counts for the same range across processes", () => {
    const text = "foo();\n";
    const range = { startOffset: 0, endOffset: 6, count: 0 };
    const out = mergeCoverage(ROOT, [doc([range]),
      doc([{ startOffset: 0, endOffset: 6, count: 2 }])], () => text);
    assert.deepEqual(out, { "src/example.js": { coveredLines: 1, totalLines: 1 } });
  });

  it("excludes tests, dependencies and non-script files", () => {
    const docs = [
      doc([{ startOffset: 0, endOffset: 3, count: 1 }], "file:///repo/tests/x.test.js"),
      doc([{ startOffset: 0, endOffset: 3, count: 1 }], "file:///repo/node_modules/dep/index.js"),
      doc([{ startOffset: 0, endOffset: 3, count: 1 }], "file:///repo/data/blob.json"),
      doc([{ startOffset: 0, endOffset: 3, count: 1 }], "file:///other/place/src/example.js"),
    ];
    assert.deepEqual(mergeCoverage(ROOT, docs, () => "foo"), {});
  });

  it("omits files whose source cannot be read", () => {
    const out = mergeCoverage(ROOT, [doc([{ startOffset: 0, endOffset: 3, count: 1 }])], () => {
      throw new Error("gone");
    });
    assert.deepEqual(out, {});
  });
});
