// REQ: document_requirements - this test enforces the convention: every
// requirement documented in requirements.md must resolve to a REQ cite.
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");

function readRequirements() {
  const text = fs.readFileSync(path.join(ROOT, "requirements.md"), "utf8");
  return text
    .split("\n")
    .filter((line) => line.startsWith("## "))
    .map((line) => line.slice(3).trim());
}

function sourceFiles(dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  return entries.flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.(ts|js)$/.test(entry.name) ? [full] : [];
  });
}

function citedNames() {
  const files = [
    ...sourceFiles(path.join(ROOT, "src")),
    ...sourceFiles(path.join(ROOT, "tests")),
    path.join(ROOT, "server.js"),
  ];
  const cited = new Set();
  for (const file of files) {
    const text = fs.readFileSync(file, "utf8");
    for (const match of text.matchAll(/REQ:\s*([a-z_][a-z_, ]*)/g)) {
      for (const name of match[1].split(",")) cited.add(name.trim());
    }
  }
  return cited;
}

describe("requirements traceability", () => {
  it("resolves every documented requirement to a REQ cite", () => {
    const required = readRequirements();
    assert.ok(required.length > 0, "requirements.md documents at least one requirement");
    const cited = citedNames();
    for (const name of required) {
      assert.ok(cited.has(name), `requirement "${name}" has no REQ cite in code or tests`);
    }
  });

  it("cites only documented requirements", () => {
    const documented = new Set(readRequirements());
    for (const name of citedNames()) {
      assert.ok(documented.has(name), `REQ cite "${name}" matches no documented requirement`);
    }
  });
});
