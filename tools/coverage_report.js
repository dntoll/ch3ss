// REQ: coverage_report - merge NODE_V8_COVERAGE JSON into per-file
// covered/total line counts. A non-blank line is coverable when a V8 range
// contains its first offset, and covered when the innermost such range ran.
// Counts for identical ranges are summed across processes. Only project
// scripts count: tests, dependencies, bundles and data are excluded, and
// files whose source cannot be read are omitted.
const fs = require("node:fs");
const path = require("node:path");

const SKIP_PREFIX = ["node_modules/", "tests/", "public/", "data/", ".git/",
  "vendor-native/", "logs/"];

function urlToRelative(root, url) {
  if (!url.startsWith("file://")) return null;
  let p;
  try {
    p = decodeURIComponent(new URL(url).pathname);
  } catch {
    return null;
  }
  if (!p.startsWith(root + "/")) return null;
  const rel = p.slice(root.length + 1);
  if (SKIP_PREFIX.some((pre) => rel.startsWith(pre))) return null;
  if (!/\.(js|ts|mjs|cjs)$/.test(rel)) return null;
  return rel;
}

function mergeCoverage(root, coverageDocs, readFile) {
  const rangesByFile = new Map();
  for (const data of coverageDocs) {
    for (const script of data.result || []) {
      const rel = urlToRelative(root, script.url || "");
      if (!rel) continue;
      let m = rangesByFile.get(rel);
      if (!m) { m = new Map(); rangesByFile.set(rel, m); }
      for (const fn of script.functions || []) {
        for (const r of fn.ranges || []) {
          const k = r.startOffset + ":" + r.endOffset;
          m.set(k, (m.get(k) || 0) + r.count);
        }
      }
    }
  }
  const out = {};
  for (const rel of [...rangesByFile.keys()].sort()) {
    let text;
    try {
      text = readFile(path.join(root, rel));
    } catch {
      continue;
    }
    const starts = [0];
    for (let i = 0; i < text.length; i++) if (text[i] === "\n") starts.push(i + 1);
    const ranges = [...rangesByFile.get(rel).entries()].map(([k, c]) => {
      const [s, e] = k.split(":").map(Number);
      return { s, e, c, len: e - s };
    }).sort((a, b) => a.len - b.len);
    let total = 0, covered = 0;
    for (let ln = 0; ln < starts.length; ln++) {
      const end = ln + 1 < starts.length ? starts[ln + 1] - 1 : text.length;
      if (text.slice(starts[ln], end).trim() === "") continue;
      const inner = ranges.find((r) => r.s <= starts[ln] && starts[ln] < r.e);
      if (!inner) continue;
      total++;
      if (inner.c > 0) covered++;
    }
    if (total > 0) out[rel] = { coveredLines: covered, totalLines: total };
  }
  return out;
}

if (require.main === module) {
  const dir = process.argv[2];
  const docs = fs.readdirSync(dir).filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")));
  const root = process.argv[3] || process.cwd();
  console.log(JSON.stringify(mergeCoverage(root, docs, (p) => fs.readFileSync(p, "utf8"))));
}

module.exports = { mergeCoverage };
