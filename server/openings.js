// REQ: opening_names - the opening book: Lichess opening names (ECO code,
// English name, SAN move order) shown while the position is still on a
// book line; once the order leaves every book line the answer is null.
// The generated data file (data/openings.json,
// gitignored) is read lazily and cached; a missing or unreadable file
// answers null everywhere so the game plays nameless, never failing.
const fs = require("node:fs");
const path = require("node:path");

const ECO_RE = /^[A-E][0-9]{2}$/;
const SUFFIX_RE = /[+#?!]+$/;

// REQ: opening_names - check/mate marks and annotations describe the same
// move as the plain SAN, so they are stripped before comparing.
function normalizeSan(san) {
  if (typeof san !== "string") return "";
  return san.replace(SUFFIX_RE, "");
}

// Move numbers ("1.", "12...") and results ("1-0", "1/2-1/2") are not moves.
function pgnToSans(pgn) {
  if (typeof pgn !== "string") return [];
  return pgn
    .split(/\s+/)
    .map((token) => token.trim())
    .filter((token) => token.length > 0)
    .filter((token) => !/^\d+\.+$/.test(token))
    .filter((token) => !/^(1-0|0-1|1\/2-1\/2|\*)$/.test(token))
    .map(normalizeSan)
    .filter((san) => san.length > 0);
}

// REQ: opening_names - one row per TSV line: ECO, name, SAN move order.
// The header and malformed lines are skipped, in any column count.
function parseTsv(text) {
  if (typeof text !== "string") return [];
  const rows = [];
  for (const line of text.split("\n")) {
    const cells = line.split("\t").map((cell) => cell.trim());
    if (cells.length < 3) continue;
    const [eco, name, pgn] = cells;
    if (!ECO_RE.test(eco) || name.length === 0) continue;
    const sans = pgnToSans(pgn);
    if (sans.length === 0) continue;
    rows.push({ eco, name, sans });
  }
  return rows;
}

// REQ: opening_names - the lookup index: every book line keyed by its full
// normalized SAN order, plus every proper prefix of every line so the
// lookup can tell a position still on a book line from one that left it.
function buildBook(rows) {
  const byKey = new Map();
  const onLine = new Set();
  let maxLen = 0;
  for (const row of rows ?? []) {
    if (row === null || row === undefined) continue;
    const sans = (row.sans ?? []).map(normalizeSan).filter((san) => san.length > 0);
    if (!ECO_RE.test(row.eco) || typeof row.name !== "string" || sans.length === 0) continue;
    byKey.set(sans.join(" "), { eco: row.eco, name: row.name });
    for (let len = 1; len < sans.length; len++) {
      onLine.add(sans.slice(0, len).join(" "));
    }
    if (sans.length > maxLen) maxLen = sans.length;
  }
  return { byKey, onLine, maxLen };
}

// REQ: opening_knowledge - whether a SAN order is still on a book line:
// a full entry or a proper prefix of one. Unlike the name lookup this
// stays true on unnamed mid-line prefixes, so an occasion counts while
// the position is in the book even when no entry names it exactly.
function staysOnBook(book, sans) {
  if (book === null || book === undefined) return false;
  const moves = (sans ?? []).map(normalizeSan).filter((san) => san.length > 0);
  // The starting position is on every non-empty book line: the first
  // move of the game is always an occasion.
  if (moves.length === 0) return book.maxLen > 0;
  if (moves.length > book.maxLen) return false;
  const full = moves.join(" ");
  return book.byKey.get(full) !== undefined || book.onLine.has(full);
}

// REQ: opening_names - the name for a position still on a book line: the
// full SAN order names its own entry, a mid-line position names its
// longest named prefix, and a transposition through another move order
// gets no (or a shorter) name. Once the order is no prefix of any book
// line the position left the book and the answer is null, so no older
// name lingers on the row.
function lookupOpening(book, sans) {
  if (book === null || book === undefined) return null;
  const moves = (sans ?? []).map(normalizeSan).filter((san) => san.length > 0);
  if (moves.length === 0 || moves.length > book.maxLen) return null;
  const full = moves.join(" ");
  if (book.byKey.get(full) === undefined && !book.onLine.has(full)) return null;
  for (let len = moves.length; len >= 1; len--) {
    const found = book.byKey.get(moves.slice(0, len).join(" "));
    if (found !== undefined) return found;
  }
  return null;
}

// REQ: opening_names - the shown and prompted form: ECO, separator, name.
function formatOpening(entry) {
  if (entry === null || entry === undefined) return null;
  return `${entry.eco} · ${entry.name}`;
}

// REQ: opening_knowledge - historySans is reused for occasions: the
// pre-move order decides whether the position is still in the book.
// The SAN order leading to a session position: every past snapshot names
// the move that arrived at it, and lastMoveSan names the latest one.
function historySans(state) {
  const out = [];
  for (const snapshot of state?.past ?? []) {
    if (typeof snapshot?.lastMoveSan === "string" && snapshot.lastMoveSan.length > 0) {
      out.push(snapshot.lastMoveSan);
    }
  }
  if (typeof state?.lastMoveSan === "string" && state.lastMoveSan.length > 0) {
    out.push(state.lastMoveSan);
  }
  return out;
}

// REQ: opening_names - the formatted name for a session position, or null
// when the book is missing, the game is at the start, or the line left it.
function openingForState(book, state) {
  return formatOpening(lookupOpening(book, historySans(state)));
}

function defaultBookPath() {
  if (process.env.OPENINGS_PATH) return process.env.OPENINGS_PATH;
  return path.join(process.cwd(), "data", "openings.json");
}

let cachedBook = null;
let cachedReady = false;

// REQ: opening_names - lazy book load with a graceful fallback: without a
// generated data file every lookup answers null instead of failing.
function loadBookSync(dir) {
  if (cachedReady) return cachedBook;
  const file = typeof dir === "string" ? path.join(dir, "openings.json") : defaultBookPath();
  let parsed = null;
  try {
    parsed = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    parsed = null;
  }
  // A missing file stays uncached: the next call retries instead of
  // pinning the failure, so a later build shows up without a restart.
  if (parsed === null) return null;
  cachedBook = buildBook(Array.isArray(parsed) ? parsed : parsed?.rows);
  cachedReady = true;
  return cachedBook;
}

function resetBookCacheForTest() {
  cachedBook = null;
  cachedReady = false;
}

module.exports = {
  normalizeSan,
  parseTsv,
  buildBook,
  staysOnBook,
  lookupOpening,
  formatOpening,
  historySans,
  openingForState,
  loadBookSync,
  resetBookCacheForTest,
};
