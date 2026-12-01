// REQ: coverage_report - regenerate .trumpet/test-report.json: runs the
// suite once with V8 coverage, parses pass/fail totals, maps per-file
// results (a green run means every file passed; otherwise only files named
// on failure lines are marked failed and the rest are omitted), merges
// per-source-file covered/total lines, and writes the report with the
// checked-out commit and the dirty flag from when the run started.
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { mergeCoverage } = require("./coverage_report.js");

const ROOT = path.join(__dirname, "..");

function git(args) {
  return spawnSync("git", args, { cwd: ROOT, encoding: "utf8" }).stdout.trim();
}

function listTestFiles() {
  return fs.readdirSync(path.join(ROOT, "tests"))
    .filter((f) => /\.test\.(ts|js)$/.test(f))
    .map((f) => "tests/" + f)
    .sort();
}

function parseTotals(output) {
  const get = (name) => {
    const m = output.match(new RegExp("^ℹ " + name + " (\\d+)", "m"));
    return m ? Number(m[1]) : 0;
  };
  return { tests: get("tests"), pass: get("pass"), fail: get("fail"), skipped: get("skipped") };
}

function failedFiles(output) {
  const found = new Set();
  for (const line of output.split("\n")) {
    if (/✖|not ok|failing/i.test(line) || /^\s+at\s/.test(line)) {
      for (const m of line.matchAll(/tests\/([\w./-]+\.test\.(?:ts|js))/g)) {
        found.add("tests/" + m[1]);
      }
    }
  }
  return found;
}

function main() {
  const commit = git(["rev-parse", "HEAD"]);
  const dirty = git(["status", "--porcelain"]) !== "";
  const testFiles = listTestFiles();
  const covDir = fs.mkdtempSync(path.join(os.tmpdir(), "ch3ss-cov-"));
  try {
    const run = spawnSync("node",
      ["--test", "--experimental-test-coverage", ...testFiles],
      {
        cwd: ROOT,
        encoding: "utf8",
        maxBuffer: 200 * 1024 * 1024,
        env: { ...process.env, NODE_V8_COVERAGE: covDir },
      });
    const output = (run.stdout || "") + (run.stderr || "");
    const totals = parseTotals(output);
    let tests;
    if (run.status === 0 && totals.fail === 0 && totals.tests > 0) {
      tests = Object.fromEntries(testFiles.map((f) => [f, "passed"]));
    } else {
      tests = {};
      for (const f of failedFiles(output)) tests[f] = "failed";
      console.error(`warning: test run failed (exit ${run.status}, ` +
        `pass ${totals.pass}, fail ${totals.fail}); unidentified files omitted`);
    }
    const docs = fs.readdirSync(covDir).filter((f) => f.endsWith(".json"))
      .map((f) => JSON.parse(fs.readFileSync(path.join(covDir, f), "utf8")));
    const coverage = mergeCoverage(ROOT, docs,
      (p) => fs.readFileSync(p, "utf8"));
    const report = { commit, coverage, dirty, schemaVersion: 1, tests };
    fs.writeFileSync(path.join(ROOT, ".trumpet", "test-report.json"),
      JSON.stringify(report));
    console.log(`tests: pass ${totals.pass}, fail ${totals.fail}; ` +
      `coverage files: ${Object.keys(coverage).length}; dirty: ${dirty}`);
    if (run.status !== 0) process.exitCode = 1;
  } finally {
    fs.rmSync(covDir, { recursive: true, force: true });
  }
}

if (require.main === module) main();
