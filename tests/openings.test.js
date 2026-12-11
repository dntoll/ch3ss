// REQ: opening_names - the opening book: TSV parsing, SAN normalization,
// longest-prefix matching from the start, and display formatting.
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const openings = require("../server/openings.js");

const TSV = [
  "eco\tname\tpgn",
  "B00\tKing's Pawn Game\t1. e4",
  "C20\tKing's Pawn Game\t1. e4 e5",
  "C50\tItalian Game\t1. e4 e5 2. Nf3 Nc6 3. Bc4",
  "C50\tItalian Game\t1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5",
].join("\n");

function stateOf(sans) {
  const past = [{ lastMoveSan: null, lastMove: null }];
  for (const san of sans.slice(0, -1)) {
    past.push({ lastMoveSan: san, lastMove: [{ fromFile: 0, fromRow: 0, toFile: 0, toRow: 0 }] });
  }
  return { past, lastMoveSan: sans.length > 0 ? sans[sans.length - 1] : null };
}

describe("opening book", () => {
  it("parses TSV rows with ECO, name and SAN moves", () => {
    const rows = openings.parseTsv(TSV);
    assert.equal(rows.length, 4);
    assert.deepEqual(rows[2], { eco: "C50", name: "Italian Game", sans: ["e4", "e5", "Nf3", "Nc6", "Bc4"] });
  });

  it("skips the header and malformed lines", () => {
    const rows = openings.parseTsv(`${TSV}\nbroken line\n\t\t\nZ99\tBogus\t1. e4`);
    assert.equal(rows.length, 4);
  });

  it("normalizes check, mate and annotation suffixes", () => {
    assert.equal(openings.normalizeSan("Qh7#"), "Qh7");
    assert.equal(openings.normalizeSan("Nf3+"), "Nf3");
    assert.equal(openings.normalizeSan("e4?!"), "e4");
    assert.equal(openings.normalizeSan("O-O"), "O-O");
  });

  it("matches the longest prefix from the starting position", () => {
    const book = openings.buildBook(openings.parseTsv(TSV));
    assert.deepEqual(openings.lookupOpening(book, ["e4", "e5", "Nf3", "Nc6", "Bc4"]), {
      eco: "C50",
      name: "Italian Game",
    });
    assert.deepEqual(openings.lookupOpening(book, ["e4", "e5", "Nf3"]), {
      eco: "C20",
      name: "King's Pawn Game",
    });
    assert.deepEqual(openings.lookupOpening(book, ["e4"]), { eco: "B00", name: "King's Pawn Game" });
  });

  it("matches suffix-annotated moves against plain book lines", () => {
    const book = openings.buildBook(openings.parseTsv(TSV));
    assert.deepEqual(openings.lookupOpening(book, ["e4+", "e5", "Nf3#"]), {
      eco: "C20",
      name: "King's Pawn Game",
    });
  });

  it("returns null once the line leaves the book, without falling back", () => {
    const book = openings.buildBook(openings.parseTsv(TSV));
    // 6.Bc4 d6 deviates from both Italian lines above: no book line
    // starts this way, so no shorter prefix may linger on the row.
    assert.equal(
      openings.lookupOpening(book, ["e4", "e5", "Nf3", "Nc6", "Bc4", "d6"]),
      null,
    );
    assert.equal(openings.lookupOpening(book, ["e4", "e5", "Nf3", "Nf6"]), null);
    assert.equal(
      openings.openingForState(book, stateOf(["e4", "e5", "Nf3", "Nc6", "Bc4", "d6"])),
      null,
    );
  });

  it("returns null at the starting position and outside the book", () => {
    const book = openings.buildBook(openings.parseTsv(TSV));
    assert.equal(openings.lookupOpening(book, []), null);
    assert.equal(openings.lookupOpening(null, ["e4"]), null);
    assert.equal(openings.lookupOpening(book, ["d4", "d5"]), null);
    // A transposition through another move order keeps no longer name.
    assert.equal(openings.lookupOpening(book, ["Nf3", "d5", "e4"]), null);
  });

  it("formats entries as ECO, separator, name", () => {
    assert.equal(openings.formatOpening({ eco: "C50", name: "Italian Game" }), "C50 · Italian Game");
    assert.equal(openings.formatOpening(null), null);
  });

  it("reads the SAN order from the session history", () => {
    const book = openings.buildBook(openings.parseTsv(TSV));
    assert.deepEqual(openings.historySans(stateOf([])), []);
    assert.deepEqual(openings.historySans(stateOf(["e4", "e5"])), ["e4", "e5"]);
    assert.equal(openings.openingForState(book, stateOf([])), null);
    assert.equal(
      openings.openingForState(book, stateOf(["e4", "e5", "Nf3", "Nc6", "Bc4"])),
      "C50 · Italian Game",
    );
  });

  it("loads no book without a data file, never throwing", () => {
    assert.equal(openings.loadBookSync("/nonexistent-openings-dir-xyz"), null);
  });
});
