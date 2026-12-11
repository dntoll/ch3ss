// REQ: opening_knowledge - pure opening-knowledge logic: families from
// the book, book-fidelity plus engine-quality classification, weakest and
// main lines, and per-family plus global aggregation.
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const knowledge = require("../server/opening_knowledge.js");
const openings = require("../server/openings.js");

const ROWS = [
  { eco: "C50", name: "Italian Game", sans: ["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5"] },
  { eco: "C50", name: "Italian Game: Giuoco Piano", sans: ["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5", "c3"] },
  { eco: "B40", name: "Sicilian Defense", sans: ["e4", "c5"] },
  { eco: "B90", name: "Sicilian Defense: Najdorf", sans: ["e4", "c5", "Nf3", "d6", "d4", "cxd4", "Nxd4", "Nf6", "Nc3", "a6"] },
];

function book() {
  return openings.buildBook(ROWS);
}

describe("opening families", () => {
  it("groups book lines by the name before the colon", () => {
    assert.deepEqual(knowledge.familyOf("C50", "Italian Game: Giuoco Piano"), {
      id: "italian-game",
      name: "Italian Game",
    });
    assert.deepEqual(knowledge.familyOf("B90", "Sicilian Defense: Najdorf"), {
      id: "sicilian-defense",
      name: "Sicilian Defense",
    });
  });

  it("lists one family per group with its lines and longest main line", () => {
    const families = knowledge.listFamilies(book());
    assert.equal(families.length, 2);
    const italian = families.find((family) => family.id === "italian-game");
    assert.equal(italian.name, "Italian Game");
    assert.equal(italian.lines.length, 2);
    assert.deepEqual(knowledge.mainLineOf(italian.lines).sans, [
      "e4",
      "e5",
      "Nf3",
      "Nc6",
      "Bc4",
      "Bc5",
      "c3",
    ]);
  });
});

describe("book fidelity", () => {
  it("stays on the book while the order is a book prefix", () => {
    const grown = book();
    assert.equal(openings.staysOnBook(grown, ["e4", "e5", "Nf3"]), true);
    assert.equal(openings.staysOnBook(grown, ["e4", "e5", "Nf3", "Nf6"]), false);
    assert.equal(openings.staysOnBook(grown, []), true);
    assert.equal(openings.staysOnBook(null, ["e4"]), false);
    assert.equal(openings.staysOnBook(openings.buildBook([]), []), false);
  });

  it("classifies book moves, good deviations and weak deviations", () => {
    assert.equal(
      knowledge.classifyAttempt({ bookHit: true, lossCp: 120 }).outcome,
      "bokdrag",
    );
    assert.equal(
      knowledge.classifyAttempt({ bookHit: false, lossCp: 30 }).outcome,
      "bra_avvikelse",
    );
    assert.equal(
      knowledge.classifyAttempt({ bookHit: false, lossCp: 200 }).outcome,
      "svag_avvikelse",
    );
    assert.equal(
      knowledge.classifyAttempt({ bookHit: false, lossCp: null }).outcome,
      "svag_avvikelse",
    );
  });
});

function attempt(overrides) {
  return {
    kind: "parti",
    color: "white",
    familyId: "italian-game",
    familyName: "Italian Game",
    lineKey: "e4 e5 Nf3 Nc6 Bc4 Bc5",
    lineName: "C50 · Italian Game",
    bookHit: true,
    lossCp: 10,
    ...overrides,
  };
}

describe("opening aggregation", () => {
  it("aggregates per family plus a global total with overall and recent shares", () => {
    const rows = [
      attempt({}),
      attempt({ bookHit: false, lossCp: 300 }),
      attempt({ color: "black", familyId: "sicilian-defense", familyName: "Sicilian Defense" }),
    ];
    const openings_ = knowledge.aggregateOpeningAttempts(rows);
    assert.equal(openings_.parti.total.all.occasions, 3);
    assert.equal(openings_.parti.total.all.bookHits, 2);
    assert.equal(openings_.parti.families.length, 2);
    const italian = openings_.parti.families.find((family) => family.id === "italian-game");
    assert.equal(italian.all.occasions, 2);
    assert.equal(italian.all.bookRate, 0.5);
    assert.equal(italian.all.recentBookRate, 0.5);
    assert.equal(italian.white.occasions, 2);
    assert.equal(italian.black.occasions, 0);
    assert.equal(openings_.ovning.total.all.occasions, 0);
  });

  it("recommends the weakest practised line and falls back to the main line", () => {
    const longKey = "e4 e5 Nf3 Nc6 Bc4 Bc5 c3";
    const rows = [
      attempt({ lineKey: "e4 e5 Nf3 Nc6 Bc4 Bc5", bookHit: true }),
      attempt({ lineKey: "e4 e5 Nf3 Nc6 Bc4 Bc5", bookHit: true }),
      attempt({ lineKey: "e4 e5 Nf3 Nc6 Bc4 Bc5", bookHit: true }),
      attempt({ lineKey: longKey, bookHit: false, lossCp: 400 }),
      attempt({ lineKey: longKey, bookHit: false, lossCp: 350 }),
      attempt({ lineKey: longKey, bookHit: true, lossCp: 5 }),
    ];
    const lines = [
      { key: "e4 e5 Nf3 Nc6 Bc4 Bc5", eco: "C50", name: "Italian Game", sans: ["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5"] },
      { key: longKey, eco: "C50", name: "Italian Game: Giuoco Piano", sans: ["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5", "c3"] },
    ];
    const family = knowledge.summarizeFamily(
      { id: "italian-game", name: "Italian Game", lines },
      rows,
    );
    assert.equal(family.recommended.white.lineKey, longKey);
    assert.equal(family.recommended.white.reason, "svagaste");
    assert.equal(family.recommended.black.reason, "huvudlinje");
    assert.equal(family.mainLine.lineKey, longKey);
  });

  it("uses a 10-attempt recent window per line", () => {
    const lineKey = "e4 e5 Nf3 Nc6 Bc4 Bc5";
    const rows = [];
    for (let index = 0; index < 5; index++) {
      rows.push(attempt({ lineKey, bookHit: false, lossCp: 300 }));
    }
    for (let index = 0; index < 10; index++) {
      rows.push(attempt({ lineKey, bookHit: true, lossCp: 10 }));
    }
    const family = knowledge.summarizeFamily(
      {
        id: "italian-game",
        name: "Italian Game",
        lines: [{ key: lineKey, eco: "C50", name: "Italian Game", sans: ["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5"] }],
      },
      rows,
    );
    const line = family.lines.find((entry) => entry.key === lineKey);
    assert.equal(line.all.occasions, 15);
    assert.equal(line.all.recentN, 10);
    assert.equal(line.all.recentBookRate, 1);
  });

  it("recommends the main line without history", () => {
    const lines = [
      { key: "e4 c5", eco: "B40", name: "Sicilian Defense", sans: ["e4", "c5"] },
      { key: "e4 c5 Nf3 d6", eco: "B90", name: "Sicilian Defense: Najdorf start", sans: ["e4", "c5", "Nf3", "d6"] },
    ];
    const family = knowledge.summarizeFamily(
      { id: "sicilian-defense", name: "Sicilian Defense", lines },
      [],
    );
    assert.equal(family.recommended.white.lineKey, "e4 c5 Nf3 d6");
    assert.equal(family.recommended.white.reason, "huvudlinje");
    assert.equal(family.recommended.black.lineKey, "e4 c5 Nf3 d6");
    assert.equal(family.mainLine.lineKey, "e4 c5 Nf3 d6");
  });
});
