// REQ: opening_names - the build-time book download: the pin file pins the
// Lichess list by commit, the fetch script skips when data exists and fails
// clearly offline, and TSV text builds the stored rows.
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const PIN_PATH = path.join(ROOT, "tools", "openings.pin.json");
const FETCH_SCRIPT = path.join(ROOT, "tools", "fetch_openings.cjs");

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "chess-openings-"));
}

function runFetch(env) {
  return spawnSync("node", [FETCH_SCRIPT], {
    cwd: ROOT,
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
}

describe("opening book build", () => {
  it("pins the Lichess list by commit", () => {
    const pin = JSON.parse(fs.readFileSync(PIN_PATH, "utf8"));
    assert.equal(pin.repo, "https://github.com/lichess-org/chess-openings");
    assert.match(pin.commit, /^[0-9a-f]{40}$/);
    assert.ok(String(pin.base).includes(pin.commit));
    assert.deepEqual(pin.files, ["a.tsv", "b.tsv", "c.tsv", "d.tsv", "e.tsv"]);
  });

  it("skips the download when the data file already exists", () => {
    const dir = tempDir();
    const out = path.join(dir, "openings.json");
    fs.writeFileSync(out, JSON.stringify([{ eco: "C50", name: "Italian Game", sans: ["e4"] }]));
    const pin = path.join(dir, "pin.json");
    fs.writeFileSync(pin, JSON.stringify({ base: "http://127.0.0.1:9/unreachable", files: ["a.tsv"] }));
    const run = runFetch({ OPENINGS_PIN_PATH: pin, OPENINGS_DATA_PATH: out });
    assert.equal(run.status, 0);
    assert.match(run.stdout, /skipping/);
    assert.equal(JSON.parse(fs.readFileSync(out, "utf8")).length, 1);
  });

  it("fails clearly when the data file is missing and unreachable", () => {
    const dir = tempDir();
    const pin = path.join(dir, "pin.json");
    fs.writeFileSync(pin, JSON.stringify({ base: "http://127.0.0.1:9/unreachable", files: ["a.tsv"] }));
    const run = runFetch({
      OPENINGS_PIN_PATH: pin,
      OPENINGS_DATA_PATH: path.join(dir, "openings.json"),
    });
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, /openings:/);
  });

  it("builds stored rows from TSV text", () => {
    const { buildData } = require("../tools/fetch_openings.cjs");
    const data = buildData(
      ["eco\tname\tpgn\nC50\tItalian Game\t1. e4 e5 2. Nf3 Nc6 3. Bc4\n"],
      { repo: "https://github.com/lichess-org/chess-openings", commit: "abc" },
    );
    assert.equal(data.rows.length, 1);
    assert.deepEqual(data.rows[0], {
      eco: "C50",
      name: "Italian Game",
      sans: ["e4", "e5", "Nf3", "Nc6", "Bc4"],
    });
  });
});
