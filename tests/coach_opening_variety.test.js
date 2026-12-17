// REQ: coach_opening_variety - the coach varies the opening game: it
// repeats the weakest practised line most games (~75%), introduces a new
// line or family otherwise (~25%, weighted 70/30), and never picks the
// same line twice in a row.
const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const knowledge = require("../server/opening_knowledge.js");

function line(key, familyId, familyName) {
  return {
    lineKey: key,
    familyId,
    familyName,
    sans: key.split(" ").filter((san) => san.length > 0),
  };
}

const POOL = [
  line("e4 e5", "kings-pawn", "King's Pawn Game"),
  line("e4 e5 Nf3 Nc6", "kings-pawn", "King's Pawn Game"),
  line("e4 c5", "sicilian", "Sicilian Defense"),
  line("e4 c5 Nf3 d6", "sicilian", "Sicilian Defense"),
  line("d4 d5", "closed", "Closed Game"),
];

function summaryLine(key, occasions, recentBookRate) {
  return {
    key,
    eco: "",
    name: key,
    sans: key.split(" "),
    white: stat(occasions, recentBookRate),
    black: stat(0, null),
    all: stat(occasions, recentBookRate),
  };
}

function stat(occasions, recentBookRate) {
  return {
    occasions,
    bookHits: recentBookRate === null ? 0 : Math.round(recentBookRate * occasions),
    bookRate: occasions === 0 ? null : (recentBookRate ?? 0),
    recentBookRate,
    recentN: occasions,
    avgLossCp: null,
    recentAvgLossCp: null,
  };
}

function family(id, name, lines) {
  return {
    id,
    name,
    white: stat(0, null),
    black: stat(0, null),
    all: {
      ...stat(
        lines.reduce((sum, entry) => sum + entry.all.occasions, 0),
        null,
      ),
    },
    lines,
    mainLine: null,
    recommended: { white: null, black: null },
  };
}

function openingsFor(families) {
  return { parti: { total: null, families }, ovning: { total: null, families: [] } };
}

function sequence(values) {
  let index = 0;
  return () => values[Math.min(index++, values.length - 1)];
}

describe("coach opening variety", () => {
  it("repeats the weakest practised line", () => {
    const profileOpenings = openingsFor([
      family("kings-pawn", "King's Pawn Game", [
        summaryLine("e4 e5", 5, 0.2),
        summaryLine("e4 e5 Nf3 Nc6", 4, 0.8),
      ]),
    ]);
    const picked = knowledge.chooseCoachOpeningLine({
      pool: POOL,
      profileOpenings,
      lastLineKey: null,
      random: sequence([0.9]),
    });
    assert.equal(picked.lineKey, "e4 e5");
    assert.equal(picked.reason, "svagaste");
  });

  it("falls back to a new line when nothing is practised", () => {
    const picked = knowledge.chooseCoachOpeningLine({
      pool: POOL,
      profileOpenings: openingsFor([]),
      lastLineKey: null,
      random: sequence([0.9, 0.5, 0.0]),
    });
    assert.ok(picked !== null);
    assert.ok(POOL.some((entry) => entry.lineKey === picked.lineKey));
    assert.equal(picked.reason, "ny-familj");
  });

  it("weights a new line in a known family over a new family", () => {
    const profileOpenings = openingsFor([
      family("kings-pawn", "King's Pawn Game", [
        summaryLine("e4 e5", 5, 1.0),
        summaryLine("e4 e5 Nf3 Nc6", 0, null),
      ]),
    ]);
    const known = knowledge.chooseCoachOpeningLine({
      pool: POOL,
      profileOpenings,
      lastLineKey: null,
      random: sequence([0.1, 0.5, 0.0]),
    });
    assert.equal(known.lineKey, "e4 e5 Nf3 Nc6");
    assert.equal(known.reason, "ny-linje");
    const fresh = knowledge.chooseCoachOpeningLine({
      pool: POOL,
      profileOpenings,
      lastLineKey: null,
      random: sequence([0.1, 0.9, 0.0]),
    });
    assert.ok(["e4 c5", "e4 c5 Nf3 d6", "d4 d5"].includes(fresh.lineKey));
    assert.equal(fresh.reason, "ny-familj");
  });

  it("never picks the same line twice in a row", () => {
    const profileOpenings = openingsFor([
      family("kings-pawn", "King's Pawn Game", [
        summaryLine("e4 e5", 5, 0.2),
        summaryLine("e4 e5 Nf3 Nc6", 4, 0.8),
      ]),
    ]);
    const picked = knowledge.chooseCoachOpeningLine({
      pool: POOL,
      profileOpenings,
      lastLineKey: "e4 e5",
      random: sequence([0.9]),
    });
    assert.equal(picked.lineKey, "e4 e5 Nf3 Nc6");
    assert.equal(picked.reason, "svagaste");
  });

  it("keeps a single practised line when it is the only choice", () => {
    const profileOpenings = openingsFor([
      family("kings-pawn", "King's Pawn Game", [summaryLine("e4 e5", 5, 0.2)]),
    ]);
    const picked = knowledge.chooseCoachOpeningLine({
      pool: [line("e4 e5", "kings-pawn", "King's Pawn Game")],
      profileOpenings,
      lastLineKey: "e4 e5",
      random: sequence([0.9]),
    });
    assert.equal(picked.lineKey, "e4 e5");
  });

  it("returns null for an empty pool", () => {
    const picked = knowledge.chooseCoachOpeningLine({
      pool: [],
      profileOpenings: openingsFor([]),
      lastLineKey: null,
      random: sequence([0.1]),
    });
    assert.equal(picked, null);
  });
});

const BOOK_TSV = [
  "eco\tname\tpgn",
  "C20\tA Family\t1. e4 e5",
  "C50\tZ Family\t1. d4 d5 2. c4 e6 3. Nc3 Nf6",
].join("\n");

function stubEngines() {
  return {
    stockfish: {
      async analyse() {
        return { score: { cp: 20, mate: null }, best: null, lines: [] };
      },
      async play() {
        return { move: null };
      },
    },
    maia: {
      async analyse() {
        return { probs: [] };
      },
      async play() {
        return null;
      },
    },
  };
}

describe("coach setup narrowing", () => {
  let dir;
  let savedRandom;
  let savedDelay;
  let savedLog;

  beforeEach(() => {
    const os = require("node:os");
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "chess-var-"));
    savedRandom = Math.random;
    savedDelay = process.env.COACH_MOVE_DELAY_MS;
    savedLog = process.env.COACH_LOG_PATH;
    process.env.COACH_MOVE_DELAY_MS = "0";
    process.env.COACH_LOG_PATH = path.join(dir, "coach.jsonl");
  });

  afterEach(() => {
    Math.random = savedRandom;
    if (savedDelay === undefined) delete process.env.COACH_MOVE_DELAY_MS;
    else process.env.COACH_MOVE_DELAY_MS = savedDelay;
    if (savedLog === undefined) delete process.env.COACH_LOG_PATH;
    else process.env.COACH_LOG_PATH = savedLog;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("offers a single varied line and avoids the previous game", async () => {
    const { createStore } = require("../server/sessions.js");
    const openings = require("../server/openings.js");
    const { handle } = require("./server_helper.js");
    const book = openings.buildBook(openings.parseTsv(BOOK_TSV));
    const seen = [];
    const echo = {
      name: "echo",
      async setup(input) {
        seen.push(input.candidates.map((entry) => entry.lineKey));
        const lineKey = input.candidates[0]?.lineKey ?? null;
        return { humanColor: "white", lineKey, focus: "Se matt", fake: true, debug: null };
      },
      async chooseMove() {
        return { from: "e7", to: "e5", comment: "Jag tar plats.", watch: "Se upp.", layers: [], fake: true, debug: null };
      },
      async feedback() {
        return { text: "Bra.", fake: true, debug: null };
      },
      async hint() {
        return { text: "Titta.", fake: true, debug: null };
      },
    };
    Math.random = sequence([0.1, 0.9, 0.0]);
    const first = createStore(path.join(dir, "sessions.db"), { engines: stubEngines(), openings: book, coach: echo });
    try {
      const created = JSON.parse((await handle({ method: "POST", url: "/api/sessions" }, first)).body);
      const res = await handle(
        { method: "POST", url: `/api/sessions/${created.id}/actions` },
        first,
        { type: "newGame", mode: "vs-computer", humanColor: "white", aiLevel: 5, maiaRating: 2600, coach: true },
      );
      assert.equal(res.status, 200);
      assert.equal(seen.length, 1);
      assert.equal(seen[0].length, 1);
    } finally {
      first.close();
    }
    Math.random = sequence([0.1, 0.9, 0.0]);
    const second = createStore(path.join(dir, "sessions.db"), { engines: stubEngines(), openings: book, coach: echo });
    try {
      const created = JSON.parse((await handle({ method: "POST", url: "/api/sessions" }, second)).body);
      const res = await handle(
        { method: "POST", url: `/api/sessions/${created.id}/actions` },
        second,
        { type: "newGame", mode: "vs-computer", humanColor: "white", aiLevel: 5, maiaRating: 2600, coach: true },
      );
      assert.equal(res.status, 200);
      assert.equal(seen.length, 2);
      assert.equal(seen[1].length, 1);
      assert.notEqual(seen[1][0], seen[0][0]);
    } finally {
      second.close();
    }
  });
});
