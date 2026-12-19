// REQ: coach_game - the training game against the coach, started from
// Öva with one button: LLM-chosen color and opening from the profile,
// engine/book moves on the player's level with a delay, automatic
// comments and board hints, undo for learning, no rating impact, safe
// defaults when the setup answer fails, and a blocked reply while the
// LLM is down. The old engine opponent "coach"
// is gone: it is rejected in new games and settings, and stored games
// with it answer 410 instead of continuing.
const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createStore } = require("../server/sessions.js");
const { createCoach } = require("../server/coach.js");
const openings = require("../server/openings.js");
const { handle, tempDir } = require("./server_helper.js");

const BOOK_TSV = [
  "eco\tname\tpgn",
  "C20\tKing's Pawn Game\t1. e4 e5",
  "C50\tItalian Game\t1. e4 e5 2. Nf3 Nc6 3. Bc4",
  "B40\tSicilian Defense\t1. e4 c5",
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

function providerStub(answers = {}, fail = {}) {
  const calls = [];
  return {
    calls,
    provider: {
      name: "stub",
      complete: async (prompt) => {
        calls.push(prompt);
        if (fail.setup === true && calls.length === 1) throw new Error("llm down");
        return answers.setup ?? '{"humanColor": "white", "focus": "Se matt"}';
      },
    },
  };
}

function coachStub({ setupAnswer, moveAnswer, failSetup = false, failMove = false } = {}) {
  return {
    name: "stub",
    async setup() {
      if (failSetup) throw new Error("llm down");
      return (
        setupAnswer ?? { humanColor: "white", lineKey: null, focus: "Se matt", fake: true, debug: null }
      );
    },
    async chooseMove() {
      if (failMove) throw new Error("llm down");
      return (
        moveAnswer ?? {
          from: "e7",
          to: "e5",
          comment: "Jag tar plats i centrum.",
          watch: "Titta efter vad e5-bonden hotar.",
          layers: ["pins"],
          fake: true,
          debug: null,
        }
      );
    },
    async feedback() {
      return { text: "Bra tänkt med e4.", fake: true, debug: null };
    },
    async hint() {
      return { text: "Titta på centrum.", fake: true, debug: null };
    },
  };
}

describe("coach game", () => {
  let dir;
  let store;
  let id;
  let savedDelay;
  let savedKey;
  let savedLog;

  beforeEach(async () => {
    dir = tempDir();
    savedDelay = process.env.COACH_MOVE_DELAY_MS;
    savedKey = process.env.LLM_API_KEY;
    savedLog = process.env.COACH_LOG_PATH;
    process.env.COACH_MOVE_DELAY_MS = "0";
    delete process.env.LLM_API_KEY;
    process.env.COACH_LOG_PATH = path.join(dir, "coach.jsonl");
    store = createStore(path.join(dir, "sessions.db"), {
      engines: stubEngines(),
      openings: openings.buildBook(openings.parseTsv(BOOK_TSV)),
      coach: coachStub(),
    });
    const created = JSON.parse((await handle({ method: "POST", url: "/api/sessions" }, store)).body);
    id = created.id;
  });

  afterEach(() => {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
    if (savedDelay === undefined) delete process.env.COACH_MOVE_DELAY_MS;
    else process.env.COACH_MOVE_DELAY_MS = savedDelay;
    if (savedKey === undefined) delete process.env.LLM_API_KEY;
    else process.env.LLM_API_KEY = savedKey;
    if (savedLog === undefined) delete process.env.COACH_LOG_PATH;
    else process.env.COACH_LOG_PATH = savedLog;
  });

  async function action(body) {
    return handle({ method: "POST", url: `/api/sessions/${id}/actions` }, store, body);
  }

  async function startCoach(overrides = {}) {
    return action({
      type: "newGame",
      mode: "vs-computer",
      humanColor: "white",
      aiLevel: 3,
      maiaRating: 1500,
      coach: true,
      ...overrides,
    });
  }

  it("starts a training game with the LLM-chosen color and a level note", async () => {
    const res = await startCoach();
    assert.equal(res.status, 200);
    const state = JSON.parse(res.body).state;
    assert.equal(state.mode, "vs-computer");
    assert.equal(state.opponent, "classic");
    assert.equal(state.humanColor, "white");
    assert.equal(state.coachGame, true);
    assert.equal(state.coachFocus, "Se matt");
    assert.match(state.coachNote ?? "", /1500/);
  });

  it("bakes the adaptive level into the game when a profile exists", async () => {
    const rated = createStore(path.join(dir, "rated.db"), {
      engines: stubEngines(),
      openings: openings.buildBook(openings.parseTsv(BOOK_TSV)),
      coach: coachStub(),
    });
    try {
      const created = JSON.parse((await handle({ method: "POST", url: "/api/sessions" }, rated)).body);
      const other = created.id;
      const play = (body) => handle({ method: "POST", url: `/api/sessions/${other}/actions` }, rated, body);
      await play({ type: "newGame", mode: "vs-computer", humanColor: "white", opponent: "maia" });
      for (let n = 0; n < 25; n += 1) {
        await play({ type: "move", from: "e2", to: "e4" });
        await play({ type: "computerMove" });
        await play({ type: "undo" });
        await play({ type: "undo" });
      }
      const res = await play({ type: "newGame", mode: "vs-computer", humanColor: "white", aiLevel: 3, maiaRating: 1500, coach: true });
      assert.equal(res.status, 200);
      const state = JSON.parse(res.body).state;
      assert.equal(state.opponent, "classic");
      assert.equal(state.coachGame, true);
    } finally {
      rated.close();
    }
  });

  it("starts from the standard position with the chosen book opening as a goal", async () => {
    const withLine = createStore(path.join(dir, "line.db"), {
      engines: stubEngines(),
      openings: openings.buildBook(openings.parseTsv(BOOK_TSV)),
      coach: coachStub({
        setupAnswer: {
          humanColor: "white",
          lineKey: "e4 e5",
          focus: "Se matt",
          fake: false,
          debug: null,
        },
      }),
    });
    try {
      const created = JSON.parse((await handle({ method: "POST", url: "/api/sessions" }, withLine)).body);
      const res = await handle(
        { method: "POST", url: `/api/sessions/${created.id}/actions` },
        withLine,
        { type: "newGame", mode: "vs-computer", humanColor: "white", aiLevel: 3, maiaRating: 1500, coach: true },
      );
      assert.equal(res.status, 200);
      const body = JSON.parse(res.body);
      const state = body.state;
      assert.equal(state.coachLineKey, "e4 e5");
      assert.equal(state.past.length, 0);
      assert.equal(state.turn, "white");
      assert.equal(state.board[6][4]?.type, "pawn");
      assert.equal(state.board[6][4]?.color, "white");
      assert.equal(state.board[1][4]?.type, "pawn");
      assert.equal(state.board[1][4]?.color, "black");
      assert.ok(state.coachOpeningGoal, "goal object exists");
      assert.equal(state.coachOpeningGoal.lineKey, "e4 e5");
      assert.match(state.coachOpeningGoal.familyName ?? "", /King's Pawn Game/);
      assert.match(state.coachOpeningGoal.helpText ?? "", /e4/);
    } finally {
      withLine.close();
    }
  });

  it("replies with a move, both comments and hint layers", async () => {
    const started = await startCoach();
    assert.equal(started.status, 200);
    let state = JSON.parse(started.body).state;
    assert.equal(state.turn, "white");
    const moved = await action({ type: "move", from: "e2", to: "e4" });
    assert.equal(moved.status, 200);
    const replied = await action({ type: "computerMove" });
    assert.equal(replied.status, 200);
    state = JSON.parse(replied.body).state;
    assert.equal(state.turn, "white");
    assert.equal(state.lastMoveSan, "e5");
    assert.match(state.feedbackText ?? "", /Bra tänkt/);
    assert.match(state.coachAdvice ?? "", /centrum/);
    assert.match(state.coachAdvice ?? "", /e5/);
    assert.deepEqual(state.coachLayers, {
      hints: false,
      showPins: true,
      showHanging: false,
      showThreats: false,
      showOverload: false,
    });
    assert.equal(state.coachDemo, true);
  });

  it("keeps training games out of the profile and the adaptive record", async () => {
    const started = await startCoach();
    assert.equal(started.status, 200);
    await action({ type: "move", from: "e2", to: "e4" });
    await action({ type: "computerMove" });
    await store.waitForProfile();
    const profile = await store.getProfile();
    assert.equal(profile.cleanMoves, 0);
    assert.deepEqual(profile.adaptive.recentGames, []);
  });

  it("allows undo for learning after the coach reply", async () => {
    await startCoach();
    await action({ type: "move", from: "e2", to: "e4" });
    await action({ type: "computerMove" });
    let res = await action({ type: "undo" });
    assert.equal(res.status, 200);
    res = await action({ type: "undo" });
    assert.equal(res.status, 200);
    const state = JSON.parse(res.body).state;
    assert.equal(state.status, "playing");
    assert.equal(state.turn, "white");
    assert.equal(state.coachGame, true);
    assert.equal(state.past.length, 0);
  });

  it("blocks the coach reply while the LLM is down, without moving", async () => {
    const failing = createStore(path.join(dir, "failing.db"), {
      engines: stubEngines(),
      openings: openings.buildBook(openings.parseTsv(BOOK_TSV)),
      coach: coachStub({ failMove: true }),
    });
    try {
      const created = JSON.parse(
        (await handle({ method: "POST", url: "/api/sessions" }, failing)).body,
      );
      const other = created.id;
      const play = (body) =>
        handle({ method: "POST", url: `/api/sessions/${other}/actions` }, failing, body);
      const started = await play({ type: "newGame", mode: "vs-computer", humanColor: "white", aiLevel: 3, maiaRating: 1500, coach: true });
      assert.equal(started.status, 200);
      await play({ type: "move", from: "e2", to: "e4" });
      // REQ: computer_opponent - the opponent's reply is never posted
      // through the human move action; undo plus redo restores the
      // computer-to-move position the 503 case needs.
      const undoBack = await play({ type: "undo" });
      assert.equal(undoBack.status, 200);
      await play({ type: "redo" });
      const replied = await play({ type: "computerMove" });
      assert.equal(replied.status, 503);
      const record = await failing.get(other);
      assert.equal(record.state.turn, "black");
      assert.equal(record.state.past.length, 1);
    } finally {
      failing.close();
    }
  });

  it("starts a coach game with safe defaults while the LLM setup is down", async () => {
    // REQ: coach_game - a failed setup answer falls back to a safe
    // default (white, standard position) instead of blocking the mode.
    const failing = createStore(path.join(dir, "setup-down.db"), {
      engines: stubEngines(),
      openings: openings.buildBook(openings.parseTsv(BOOK_TSV)),
      coach: coachStub({ failSetup: true }),
    });
    try {
      const created = JSON.parse(
        (await handle({ method: "POST", url: "/api/sessions" }, failing)).body,
      );
      const res = await handle(
        { method: "POST", url: `/api/sessions/${created.id}/actions` },
        failing,
        { type: "newGame", mode: "vs-computer", humanColor: "white", aiLevel: 3, maiaRating: 1500, coach: true },
      );
      assert.equal(res.status, 200);
      const state = JSON.parse(res.body).state;
      assert.equal(state.coachGame, true);
      assert.equal(state.humanColor, "white");
      assert.equal(state.coachLineKey, null);
      assert.equal(state.coachOpeningGoal, null);
      assert.equal(state.turn, "white");
      assert.equal(state.past.length, 0);
    } finally {
      failing.close();
    }
  });

  it("rejects the removed coach opponent in new games and settings", async () => {
    const bad = await startCoach({ opponent: "borg" });
    assert.equal(bad.status, 400);
    const legacy = await action({
      type: "newGame",
      mode: "vs-computer",
      humanColor: "white",
      opponent: "coach",
    });
    assert.equal(legacy.status, 400);
    const normal = await action({
      type: "newGame",
      mode: "vs-computer",
      humanColor: "white",
      opponent: "classic",
    });
    assert.equal(normal.status, 200);
    const patched = await action({ type: "settings", patch: { opponent: "coach" } });
    assert.equal(patched.status, 400);
  });

  it("rejects coach games outside vs-computer and together with practice", async () => {
    const twoPlayer = await startCoach({ mode: "two-player" });
    assert.equal(twoPlayer.status, 400);
    const withPractice = await startCoach({
      practice: { familyId: "italian", color: "white", mode: "fortsatt", lineSource: "rekommenderad" },
    });
    assert.equal(withPractice.status, 400);
  });

  it("answers 410 for stored games with the removed coach opponent", async () => {
    const started = await startCoach();
    assert.equal(started.status, 200);
    const record = await store.get(id);
    assert.ok(record !== null);
    const legacy = { ...record.state, opponent: "coach" };
    const { DatabaseSync } = require("node:sqlite");
    const db = new DatabaseSync(path.join(dir, "sessions.db"));
    try {
      db.prepare("UPDATE sessions SET state = ? WHERE id = ?").run(JSON.stringify(legacy), id);
    } finally {
      db.close();
    }
    const moved = await action({ type: "move", from: "e2", to: "e4" });
    assert.equal(moved.status, 410);
    assert.match(JSON.parse(moved.body).error ?? "", /Öva/);
    const replied = await action({ type: "computerMove" });
    assert.equal(replied.status, 410);
    assert.match(JSON.parse(replied.body).error ?? "", /Öva/);
    const undone = await action({ type: "undo" });
    assert.equal(undone.status, 410);
    const resigned = await action({ type: "resign" });
    assert.equal(resigned.status, 410);
    assert.match(JSON.parse(resigned.body).error ?? "", /Öva/);
    const settings = await action({ type: "settings", patch: { aiLevel: 2 } });
    assert.equal(settings.status, 410);
    assert.match(JSON.parse(settings.body).error ?? "", /Öva/);
  });

  it("translates coach texts to Swedish notation and names the book opening", async () => {
    const noted = createStore(path.join(dir, "noted.db"), {
      engines: stubEngines(),
      openings: openings.buildBook(openings.parseTsv(BOOK_TSV)),
      coach: coachStub({
        moveAnswer: {
          from: "e7",
          to: "e5",
          comment: "Spela Nf3 nästa gång.",
          watch: "Titta på Qh5.",
          layers: [],
          fake: true,
          debug: null,
        },
      }),
    });
    try {
      const created = JSON.parse((await handle({ method: "POST", url: "/api/sessions" }, noted)).body);
      const play = (body) =>
        handle({ method: "POST", url: `/api/sessions/${created.id}/actions` }, noted, body);
      await play({ type: "newGame", mode: "vs-computer", humanColor: "white", aiLevel: 3, maiaRating: 1500, coach: true });
      await play({ type: "move", from: "e2", to: "e4" });
      const replied = await play({ type: "computerMove" });
      assert.equal(replied.status, 200);
      const state = JSON.parse(replied.body).state;
      assert.match(state.coachAdvice ?? "", /Sf3/);
      assert.doesNotMatch(state.coachAdvice ?? "", /Nf3/);
      assert.match(state.coachAdvice ?? "", /Dh5/);
      assert.match(state.feedbackText ?? "", /Öppning:/);
    } finally {
      noted.close();
    }
  });

  it("loads the player comment first without overwriting it on the reply", async () => {
    await startCoach();
    await action({ type: "move", from: "e2", to: "e4" });
    const first = await action({ type: "coachComment" });
    assert.equal(first.status, 200);
    const before = JSON.parse(first.body).state;
    assert.match(before.feedbackText ?? "", /Bra tänkt/);
    const kept = before.feedbackText;
    const replied = await action({ type: "computerMove" });
    assert.equal(replied.status, 200);
    const after = JSON.parse(replied.body).state;
    assert.equal(after.feedbackText, kept);
    assert.match(after.coachAdvice ?? "", /centrum/);
  });

  // REQ: coach_pause - a paused coach game answers with a silent
  // engine/book move: no model calls, no delay, shown advice kept, and
  // silent replies are rejected outside coach games.
  it("answers a silent move with no model calls when the game is paused", async () => {
    let llmCalls = 0;
    const counting = createStore(path.join(dir, "silent.db"), {
      engines: stubEngines(),
      openings: openings.buildBook(openings.parseTsv(BOOK_TSV)),
      coach: {
        async setup() {
          return { humanColor: "white", lineKey: null, focus: "Se matt", fake: true, debug: null };
        },
        async chooseMove() {
          llmCalls += 1;
          throw new Error("the silent reply must not call the model");
        },
        async feedback() {
          llmCalls += 1;
          throw new Error("the silent reply must not call the model");
        },
        async hint() {
          llmCalls += 1;
          throw new Error("the silent reply must not call the model");
        },
      },
    });
    const previousDelay = process.env.COACH_MOVE_DELAY_MS;
    // Large delay with a load-tolerant bound below it: if the silent path
    // ever waits, elapsed lands at >= 30 s and fails; the skipped-delay
    // path takes ~3 s even under full-suite load, well under 15 s.
    process.env.COACH_MOVE_DELAY_MS = "30000";
    try {
      const created = JSON.parse((await handle({ method: "POST", url: "/api/sessions" }, counting)).body);
      const play = (body) =>
        handle({ method: "POST", url: `/api/sessions/${created.id}/actions` }, counting, body);
      const started = await play({ type: "newGame", mode: "vs-computer", humanColor: "white", aiLevel: 3, maiaRating: 1500, coach: true });
      assert.equal(started.status, 200);
      await play({ type: "move", from: "e2", to: "e4" });
      const begin = Date.now();
      const replied = await play({ type: "computerMove", silent: true });
      const elapsed = Date.now() - begin;
      assert.equal(replied.status, 200);
      const state = JSON.parse(replied.body).state;
      assert.equal(state.turn, "white");
      assert.equal(state.lastMoveSan, "c5", "the book line comes before the engine suggestion");
      assert.equal(state.coachGame, true);
      assert.equal(state.feedbackText, null);
      assert.equal(state.coachAdvice, null);
      assert.equal(state.coachLayers, null);
      assert.equal(llmCalls, 0, "no model calls for a silent reply");
      assert.ok(elapsed < 15000, `silent reply skips the coach delay (took ${elapsed} ms)`);
    } finally {
      if (previousDelay === undefined) delete process.env.COACH_MOVE_DELAY_MS;
      else process.env.COACH_MOVE_DELAY_MS = previousDelay;
      counting.close();
    }
  });

  it("keeps already shown advice on a silent reply", async () => {
    await startCoach();
    await action({ type: "move", from: "e2", to: "e4" });
    const first = await action({ type: "coachComment" });
    assert.equal(first.status, 200);
    const kept = JSON.parse(first.body).state.feedbackText;
    assert.match(kept ?? "", /Bra tänkt/);
    const replied = await action({ type: "computerMove", silent: true });
    assert.equal(replied.status, 200);
    const state = JSON.parse(replied.body).state;
    assert.equal(state.turn, "white");
    assert.equal(state.lastMoveSan, "c5", "the book line comes before the engine suggestion");
    assert.equal(state.feedbackText, kept);
    assert.equal(state.coachAdvice, null, "no new coach text on a silent reply");
    assert.equal(state.coachGame, true);
  });

  it("rejects silent replies outside coach games", async () => {
    const normal = await action({
      type: "newGame",
      mode: "vs-computer",
      humanColor: "white",
      opponent: "classic",
    });
    assert.equal(normal.status, 200);
    await action({ type: "move", from: "e2", to: "e4" });
    const silent = await action({ type: "computerMove", silent: true });
    assert.equal(silent.status, 400);
    const badShape = await action({ type: "computerMove", silent: "yes" });
    assert.equal(badShape.status, 400);
  });

  it("uses the real coach with a fake provider when no key is set", async () => {
    const real = createStore(path.join(dir, "real.db"), {
      engines: stubEngines(),
      openings: openings.buildBook(openings.parseTsv(BOOK_TSV)),
      coach: createCoach({ provider: providerStub().provider, logPath: path.join(dir, "r.jsonl") }),
    });
    try {
      const created = JSON.parse((await handle({ method: "POST", url: "/api/sessions" }, real)).body);
      const res = await handle(
        { method: "POST", url: `/api/sessions/${created.id}/actions` },
        real,
        { type: "newGame", mode: "vs-computer", humanColor: "white", aiLevel: 3, maiaRating: 1500, coach: true },
      );
      assert.equal(res.status, 200);
      assert.equal(JSON.parse(res.body).state.coachGame, true);
    } finally {
      real.close();
    }
  });
});
