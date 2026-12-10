// REQ: opening_names - build-time download of the pinned Lichess opening
// list. Skips the network when data/openings.json already exists; otherwise
// downloads the pinned TSV files, parses them with server/openings.js, and
// writes the rows. Any failure exits nonzero so the build fails clearly
// instead of shipping nameless.
const fs = require("node:fs");
const path = require("node:path");

const { parseTsv } = require("../server/openings.js");

const ROOT = path.join(__dirname, "..");

function pinPath() {
  return process.env.OPENINGS_PIN_PATH || path.join(ROOT, "tools", "openings.pin.json");
}

function outPath() {
  return process.env.OPENINGS_DATA_PATH || path.join(ROOT, "data", "openings.json");
}

async function downloadText(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GET ${url}: HTTP ${res.status}`);
  return await res.text();
}

// REQ: opening_names - TSV text becomes the stored rows: ECO, name and the
// SAN move order, with the source pin kept for provenance.
function buildData(tsvTexts, meta) {
  const rows = (tsvTexts ?? []).flatMap((text) => parseTsv(text));
  return { repo: meta?.repo ?? null, commit: meta?.commit ?? null, rows };
}

async function main() {
  const out = outPath();
  if (fs.existsSync(out)) {
    console.log(`openings: ${out} exists, skipping download`);
    return 0;
  }
  const pin = JSON.parse(fs.readFileSync(pinPath(), "utf8"));
  try {
    const texts = [];
    for (const file of pin.files ?? []) {
      texts.push(await downloadText(`${pin.base}/${file}`));
    }
    const data = buildData(texts, pin);
    if (data.rows.length === 0) throw new Error("no opening rows parsed");
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, JSON.stringify(data));
    console.log(`openings: wrote ${data.rows.length} rows to ${out}`);
    return 0;
  } catch (err) {
    console.error(`openings: download failed, no book written: ${err?.message ?? err}`);
    console.error(`openings: the build needs ${out}: restore the network or the file, then rebuild.`);
    return 1;
  }
}

module.exports = { buildData, pinPath, outPath };

if (require.main === module) {
  main().then(
    (code) => process.exit(code),
    (err) => {
      console.error(`openings: download failed, no book written: ${err?.message ?? err}`);
      process.exit(1);
    },
  );
}
