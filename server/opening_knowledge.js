// REQ: opening_knowledge - pure opening-knowledge logic: families from the
// book, book-fidelity plus engine-quality classification, weakest and main
// lines, and per-family plus global aggregation. No I/O, no engines, so
// the aggregation is deterministic over the stored attempts.
const { normalizeSan } = require("./openings.js");

// REQ: opening_knowledge - a good deviation stays within half a pawn of the
// engine's first choice; anything worse (or unmeasured) counts as weak.
const GOOD_LOSS_CP = 50;
// REQ: opening_knowledge - trend uses the same shape as the skills: total
// share plus a sliding recent share. Openings are sparser than skills, so
// the family window is 20 attempts and the per-line window is 10.
const RECENT_N = 20;
const LINE_RECENT_N = 10;
// REQ: opening_knowledge - weakest means lowest recent book fidelity and
// needs at least this many attempts on the line, so one miss never steers
// the recommendation.
const MIN_LINE_ATTEMPTS = 3;

// REQ: opening_knowledge - family means the coarse group from the book
// name before the colon ("Sicilian Defense: Najdorf" -> "Sicilian Defense"),
// so every played line in the family feeds the same trend.
function slugFamily(name) {
  const slug = String(name ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9åäö]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug.length > 0 ? slug : "okand";
}

function familyOf(eco, name) {
  const display = String(name ?? "").split(":")[0].trim();
  const fallback = typeof eco === "string" && eco.length > 0 ? eco : "Okänd";
  const finalName = display.length > 0 ? display : fallback;
  return { id: slugFamily(finalName), name: finalName };
}

// REQ: opening_knowledge - the families behind the practice picker and the
// profile: every book line grouped by family, each with its ECO, name and
// SAN order. Lines sort longest first so the main line is lines[0].
function listFamilies(book) {
  const groups = new Map();
  const rows = book?.byKey;
  if (rows === null || rows === undefined) return [];
  for (const [key, entry] of rows) {
    const sans = key.split(" ").filter((san) => san.length > 0);
    if (sans.length === 0) continue;
    const family = familyOf(entry.eco, entry.name);
    if (!groups.has(family.id)) groups.set(family.id, { ...family, lines: [] });
    groups.get(family.id).lines.push({ key, eco: entry.eco, name: entry.name, sans });
  }
  const families = [...groups.values()];
  for (const family of families) {
    family.lines.sort((a, b) => b.sans.length - a.sans.length || (a.key < b.key ? -1 : 1));
  }
  families.sort((a, b) => (a.name < b.name ? -1 : 1));
  return families;
}

// REQ: opening_knowledge - the main line of a family: the longest book
// line, the default drill when no history points at a weaker one.
function mainLineOf(lines) {
  if (!Array.isArray(lines) || lines.length === 0) return null;
  return lines.reduce((best, line) =>
    line.sans.length > best.sans.length ? line : best,
  );
}

// REQ: opening_knowledge - one occasion carries both measures: whether the
// move stayed on a book line and the engine-judged centipawn loss. Together
// they give three states: book move, good deviation, weak deviation.
function classifyAttempt({ bookHit, lossCp }) {
  if (bookHit === true) return { outcome: "bokdrag" };
  if (typeof lossCp === "number" && lossCp <= GOOD_LOSS_CP) return { outcome: "bra_avvikelse" };
  return { outcome: "svag_avvikelse" };
}

// REQ: opening_knowledge - share over every attempt plus a sliding share
// over the last recentN, with mean engine loss alongside. Empty scopes
// stay null, never zero.
function statOf(attempts, recentN = RECENT_N) {
  const occasions = attempts.length;
  if (occasions === 0) {
    return {
      occasions: 0,
      bookHits: 0,
      bookRate: null,
      recentBookRate: null,
      recentN: 0,
      avgLossCp: null,
      recentAvgLossCp: null,
    };
  }
  const bookHits = attempts.filter((row) => row.bookHit === true).length;
  const recent = attempts.slice(-recentN);
  const recentHits = recent.filter((row) => row.bookHit === true).length;
  const losses = attempts.map((row) => row.lossCp).filter((loss) => typeof loss === "number");
  const recentLosses = recent.map((row) => row.lossCp).filter((loss) => typeof loss === "number");
  const mean = (values) =>
    values.length === 0 ? null : Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 10) / 10;
  return {
    occasions,
    bookHits,
    bookRate: bookHits / occasions,
    recentBookRate: recentHits / recent.length,
    recentN: recent.length,
    avgLossCp: mean(losses),
    recentAvgLossCp: mean(recentLosses),
  };
}

function colorSplit(rows, recentN = RECENT_N) {
  const white = rows.filter((row) => row.color === "white");
  const black = rows.filter((row) => row.color === "black");
  return { white: statOf(white, recentN), black: statOf(black, recentN), all: statOf(rows, recentN) };
}

// REQ: opening_knowledge - the drill recommendation for one color: the
// practised line (at least MIN_LINE_ATTEMPTS attempts) with the lowest
// recent book fidelity, otherwise the main line. New lines without
// history never count as weakest. Works on summarized lines so the
// session layer can reuse the profile payload directly.
function pickLine(lines, color, main) {
  const statKey = color === "black" ? "black" : "white";
  let weakest = null;
  for (const line of lines ?? []) {
    const stat = line[statKey] ?? null;
    const occasions = stat?.occasions ?? 0;
    if (occasions < MIN_LINE_ATTEMPTS) continue;
    const rate = stat?.recentBookRate ?? stat?.bookRate ?? 0;
    if (
      weakest === null ||
      rate < weakest.rate ||
      (rate === weakest.rate && occasions > weakest.occasions)
    ) {
      weakest = { line, rate, occasions };
    }
  }
  if (weakest !== null) {
    return { lineKey: weakest.line.key, lineName: weakest.line.name, reason: "svagaste" };
  }
  if (main !== null && main !== undefined) {
    return { lineKey: main.key, lineName: main.name, reason: "huvudlinje" };
  }
  return null;
}

// REQ: opening_knowledge - one family summary for the profile and the
// drill picker: per-color plus total stats, per-line stats, the main
// line, and the per-color recommendation (weakest when one qualifies,
// otherwise the main line, which can always be chosen instead).
function summarizeFamily(family, rows) {
  const scoped = (rows ?? []).filter((row) => row.familyId === family.id);
  const lines = (family.lines ?? []).map((line) => {
    const lineRows = scoped.filter((row) => row.lineKey === line.key);
    return { key: line.key, eco: line.eco ?? "", name: line.name, sans: [...(line.sans ?? [])], ...colorSplit(lineRows, LINE_RECENT_N) };
  });
  const main = mainLineOf(family.lines ?? []);
  const mainRef = main === null ? null : { key: main.key, name: main.name };
  return {
    id: family.id,
    name: family.name,
    ...colorSplit(scoped),
    lines,
    mainLine:
      main === null ? null : { lineKey: main.key, lineName: main.name },
    recommended: {
      white: pickLine(lines, "white", mainRef),
      black: pickLine(lines, "black", mainRef),
    },
  };
}

// REQ: opening_knowledge - families from the stored attempts alone, so the
// profile needs no book: one entry per played family with its played
// lines (key, display name and SAN order from the stored line key).
function familiesFromRows(rows) {
  const groups = new Map();
  for (const row of rows ?? []) {
    if (!groups.has(row.familyId)) {
      groups.set(row.familyId, { id: row.familyId, name: row.familyName, lines: [] });
    }
    const family = groups.get(row.familyId);
    if (!family.lines.some((line) => line.key === row.lineKey)) {
      family.lines.push({
        key: row.lineKey,
        eco: "",
        name: row.lineName,
        sans: String(row.lineKey ?? "").split(" ").filter((san) => san.length > 0),
      });
    }
  }
  const families = [...groups.values()];
  families.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return families;
}

// REQ: opening_knowledge - the profile payload: practice (ovning) and real
// games (parti) tracked separately with the same two measures, per played
// family plus a global total, each split into white, black and all.
function aggregateOpeningAttempts(rows) {
  const kinds = {};
  for (const kind of ["parti", "ovning"]) {
    const scoped = (rows ?? []).filter((row) => row.kind === kind);
    kinds[kind] = {
      total: colorSplit(scoped),
      families: familiesFromRows(scoped).map((family) => summarizeFamily(family, scoped)),
    };
  }
  return kinds;
}

module.exports = {
  GOOD_LOSS_CP,
  RECENT_N,
  LINE_RECENT_N,
  MIN_LINE_ATTEMPTS,
  slugFamily,
  familyOf,
  listFamilies,
  mainLineOf,
  classifyAttempt,
  statOf,
  pickLine,
  summarizeFamily,
  familiesFromRows,
  aggregateOpeningAttempts,
};
