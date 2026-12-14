// REQ: coach_game - the coach game starts from the standard position and
// shows a book opening as a goal to play towards: the family name comes
// from the opening book, the goal stays visible for the first moves, and
// beginners get shorter lines than advanced players.
const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createStore } = require("../server/sessions.js");
const openings = require("../server/openings.js");
const { handle, tempDir } = require("./server_helper.js");

const BOOK_TSV = [
  "eco\tname\tpgn",
  "C20\tKing's Pawn Game\t1. e4 e5",
  "C50\tItalian Game\t1. e4 e5 2. Nf3 Nc6 3. Bc4",
  "B40\tSicilian Defense\t1. e4 c5",
  "C60\tRuy Lopez\t1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O",
  "A00\tHungarian Opening\t1. g3",
  "A00\tHungarian Opening\t1. g3 d5 2. Bg2",
].join("\n");

function stubEngines() {
  return {
    stockfish: {
      async analyse() {
        return { score: { cp: 20, mate: null }, best: null, lines: [] };
      },
      async play() {
        return { move: { from: "e7", to: "e5" }, score: null };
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

function coachStub(lineKey) {
  return {
    name: "stub",
    async setup() {
      return { humanColor: "white", lineKey, focus: "Se matt", fake: true, debug: null };
    },
    async chooseMove() {
      return {
        from: "e7",
        to: "e5",
        comment: "Jag tar plats i centrum.",
        watch: "Se upp för d4.",
        layers: [],
        fake: true,
        debug: null,
      };
    },
    async feedback() {
      return { text: "Bra tänkt med e4.", fake: true, debug: null };
    },
    async hint() {
      return { text: "Titta på centrum.", fake: true, debug: null };
    },
  };
}

describe("coach opening goal", () => {
  let dir;
  let savedDelay;
  let savedKey;
  let savedLog;

  beforeEach(() => {
    dir = tempDir();
    savedDelay = process.env.COACH_MOVE_DELAY_MS;
    savedKey = process.env.LLM_API_KEY;
    savedLog = process.env.COACH_LOG_PATH;
    process.env.COACH_MOVE_DELAY_MS = "0";
    delete process.env.LLM_API_KEY;
    process.env.COACH_LOG_PATH = path.join(dir, "coach.jsonl");
  });

  afterEach(() => {
    if (savedDelay === undefined) delete process.env.COACH_MOVE_DELAY_MS;
    else process.env.COACH_MOVE_DELAY_MS = savedDelay;
    if (savedKey === undefined) delete process.env.LLM_API_KEY;
    else process.env.LLM_API_KEY = savedKey;
    if (savedLog === undefined) delete process.env.COACH_LOG_PATH;
    else process.env.COACH_LOG_PATH = savedLog;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  async function startCoachGame(lineKey) {
    const store = createStore(path.join(dir, `goal-${Date.now()}-${Math.random()}.db`), {
      engines: stubEngines(),
      openings: openings.buildBook(openings.parseTsv(BOOK_TSV)),
      coach: coachStub(lineKey),
    });
    try {
      const created = JSON.parse((await handle({ method: "POST", url: "/api/sessions" }, store)).body);
      const res = await handle(
        { method: "POST", url: `/api/sessions/${created.id}/actions` },
        store,
        { type: "newGame", mode: "vs-computer", humanColor: "white", aiLevel: 3, maiaRating: 1500, coach: true },
      );
      assert.equal(res.status, 200);
      return JSON.parse(res.body).state;
    } finally {
      store.close();
    }
  }

  it("starts from the standard position with the book goal as a target", async () => {
    const state = await startCoachGame("e4 e5");
    assert.equal(state.coachGame, true);
    assert.equal(state.past.length, 0);
    assert.equal(state.turn, "white");
    assert.equal(state.board[6][4]?.type, "pawn");
    assert.equal(state.board[6][4]?.color, "white");
    assert.equal(state.coachLineKey, "e4 e5");
    assert.ok(state.coachOpeningGoal, "goal object exists");
    assert.equal(state.coachOpeningGoal.lineKey, "e4 e5");
    assert.match(state.coachOpeningGoal.familyName ?? "", /King's Pawn Game/);
    assert.match(state.coachOpeningGoal.helpText ?? "", /e4/);
  });

  async function startCoachSession(lineKey) {
    const sessionDir = tempDir();
    const store = createStore(path.join(sessionDir, `goal-live.db`), {
      engines: stubEngines(),
      openings: openings.buildBook(openings.parseTsv(BOOK_TSV)),
      coach: coachStub(lineKey),
    });
    const created = JSON.parse((await handle({ method: "POST", url: "/api/sessions" }, store)).body);
    const id = created.id;
    const gamed = await handle(
      { method: "POST", url: `/api/sessions/${id}/actions` },
      store,
      { type: "newGame", mode: "vs-computer", humanColor: "white", aiLevel: 3, maiaRating: 1500, coach: true },
    );
    assert.equal(gamed.status, 200);
    return { store, sessionDir, id };
  }

  async function act(store, id, body) {
    const res = await handle({ method: "POST", url: `/api/sessions/${id}/actions` }, store, body);
    assert.equal(res.status, 200);
    return JSON.parse(res.body).state;
  }

  // REQ: coach_game - the goal follows the book line: after the human's
  // move it names the next human move in the line, skipping the reply.
  it("names the next human move in the line after a played move", async () => {
    const { store, sessionDir, id } = await startCoachSession("e4 e5 Nf3 Nc6 Bc4");
    try {
      const moved = await act(store, id, { type: "move", from: "e2", to: "e4" });
      assert.ok(moved.coachOpeningGoal, "goal stays while on the line");
      assert.match(moved.coachOpeningGoal.helpText ?? "", /Nf3/);
      assert.doesNotMatch(moved.coachOpeningGoal.helpText ?? "", /sikta på e4/);
    } finally {
      store.close();
      fs.rmSync(sessionDir, { recursive: true, force: true });
    }
  });

  // REQ: coach_game - the Hungarian case from the card: once the booked
  // human move is played the goal switches to the achieved state.
  it("switches to the achieved state once the booked move is played", async () => {
    const { store, sessionDir, id } = await startCoachSession("g3");
    try {
      const moved = await act(store, id, { type: "move", from: "g2", to: "g3" });
      assert.ok(moved.coachOpeningGoal, "goal stays when the line is complete");
      assert.match(moved.coachOpeningGoal.helpText ?? "", /g3 spelat, öppning uppnådd/);
    } finally {
      store.close();
      fs.rmSync(sessionDir, { recursive: true, force: true });
    }
  });

  // REQ: coach_game - along a longer line the goal first points at the
  // next human move and then reports the achieved state at its end.
  it("walks a longer line to the achieved state across the reply", async () => {
    const { store, sessionDir, id } = await startCoachSession("g3 d5 Bg2");
    try {
      const moved = await act(store, id, { type: "move", from: "g2", to: "g3" });
      assert.match(moved.coachOpeningGoal.helpText ?? "", /Bg2/);
      const replied = await act(store, id, { type: "computerMove", silent: true });
      assert.ok(replied.coachOpeningGoal, "goal survives the coach reply on the line");
      const done = await act(store, id, { type: "move", from: "f1", to: "g2" });
      assert.match(done.coachOpeningGoal.helpText ?? "", /Bg2 spelat, öppning uppnådd/);
    } finally {
      store.close();
      fs.rmSync(sessionDir, { recursive: true, force: true });
    }
  });

  // REQ: coach_game - leaving the book line breaks it and hides the goal.
  it("hides the goal when the player leaves the book line", async () => {
    const { store, sessionDir, id } = await startCoachSession("g3");
    try {
      const moved = await act(store, id, { type: "move", from: "e2", to: "e4" });
      assert.equal(moved.coachOpeningGoal, null);
    } finally {
      store.close();
      fs.rmSync(sessionDir, { recursive: true, force: true });
    }
  });

  // REQ: coach_game - taking back the booked move brings the next-move
  // goal back.
  it("restores the next-move goal when the booked move is taken back", async () => {
    const { store, sessionDir, id } = await startCoachSession("g3");
    try {
      await act(store, id, { type: "move", from: "g2", to: "g3" });
      const undone = await act(store, id, { type: "undo" });
      assert.ok(undone.coachOpeningGoal, "goal returns after undo");
      assert.match(undone.coachOpeningGoal.helpText ?? "", /sikta på g3/);
    } finally {
      store.close();
      fs.rmSync(sessionDir, { recursive: true, force: true });
    }
  });

  it("adapts the offered lines to a beginner level", async () => {
    const { filterCoachCandidates } = require("../server/coach.js");
    const candidates = [
      { lineKey: "e4 e5", familyName: "King's Pawn Game", sans: ["e4", "e5"] },
      { lineKey: "e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O", familyName: "Ruy Lopez", sans: ["e4", "e5", "Nf3", "Nc6", "Bb5", "a6", "Ba4", "Nf6", "O-O"] },
    ];
    const beginner = filterCoachCandidates(candidates, 1, 800);
    assert.ok(beginner.length >= 1);
    assert.ok(beginner.every((entry) => entry.sans.length <= 2), "beginners get short lines");
    const advanced = filterCoachCandidates(candidates, 5, 1800);
    assert.ok(advanced.some((entry) => entry.sans.length > 2), "advanced players may get long lines");
  });
});
