// REQ: coach_history - only shown, real feedback/coach texts build the
// history: fake answers and hints never record, and undo/redo/new game
// roll the visible history back to what is actually on the board.
const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createStore } = require("../server/sessions.js");
const { handle, tempDir } = require("./server_helper.js");

function stubEngines(scripted) {
  const queue = scripted ?? [];
  return {
    stockfish: {
      async analyse() {
        return {
          score: { cp: 20, mate: null },
          best: { from: "d2", to: "d4" },
          lines: [{ multipv: 3, depth: 10, score: { cp: 20, mate: null }, pv: ["d2d4"] }],
        };
      },
      // REQ: computer_opponent - the opponent's scripted replies come
      // through the server's computerMove, never through the human move
      // action. An empty queue falls back to a harmless default (random
      // legal move when it is illegal here).
      async play() {
        return { move: queue.length > 0 ? queue.shift() : { from: "e7", to: "e5" }, score: null };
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

// A non-fake coach: every feedback call answers the next canned text and
// records the history it was given, so the test sees what the server
// passed in.
function recordingCoach(seen) {
  let n = 0;
  return {
    name: "recording",
    async feedback(input) {
      n += 1;
      seen.push([...(input.coachHistory ?? [])]);
      return { text: `Coachtext ${n}`, fake: false, debug: { prompt: "prompt", answer: `Coachtext ${n}` } };
    },
    async hint() {
      return { text: "Titta på centrum.", fake: false, debug: null };
    },
    async setup() {
      return { humanColor: "white", lineKey: null, focus: "Se matt", fake: false, debug: null };
    },
    async chooseMove(input) {
      seen.push([...(input.coachHistory ?? [])]);
      return {
        from: "e7",
        to: "e5",
        comment: "Jag tar plats i centrum.",
        watch: "Se upp för centrum.",
        layers: [],
        fake: false,
        debug: null,
      };
    },
  };
}

describe("server coach history", () => {
  let dir;
  let store;
  let seen;
  let scriptedReplies;
  let savedDelay;
  let savedKey;
  let savedLog;

  beforeEach(() => {
    dir = tempDir();
    seen = [];
    scriptedReplies = [];
    savedDelay = process.env.COACH_MOVE_DELAY_MS;
    savedKey = process.env.LLM_API_KEY;
    savedLog = process.env.COACH_LOG_PATH;
    process.env.COACH_MOVE_DELAY_MS = "0";
    delete process.env.LLM_API_KEY;
    process.env.COACH_LOG_PATH = path.join(dir, "coach.jsonl");
    store = createStore(path.join(dir, "sessions.db"), {
      engines: stubEngines(scriptedReplies),
      coach: recordingCoach(seen),
    });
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

  async function newGame(id) {
    const url = `/api/sessions/${id}/actions`;
    await handle({ method: "POST", url }, store, {
      type: "newGame",
      mode: "vs-computer",
      humanColor: "white",
      aiLevel: 3,
      opponent: "stockfish",
      maiaRating: 1500,
    });
  }

  async function move(id, from, to) {
    const res = await handle({ method: "POST", url: `/api/sessions/${id}/actions` }, store, {
      type: "move",
      from,
      to,
    });
    assert.equal(res.status, 200);
  }

  // REQ: computer_opponent - the opponent's moves in these games go
  // through computerMove with a scripted stub reply, the way the client
  // drives them; posting them as human moves is illegal.
  async function reply(id, from, to) {
    scriptedReplies.push({ from, to });
    const res = await handle({ method: "POST", url: `/api/sessions/${id}/actions` }, store, {
      type: "computerMove",
    });
    assert.equal(res.status, 200);
    return JSON.parse(res.body).state;
  }

  async function feedback(id) {
    const res = await handle({ method: "POST", url: `/api/sessions/${id}/feedback` }, store, {});
    assert.equal(res.status, 200);
    return JSON.parse(res.body);
  }

  it("feeds the two previous shown texts into later feedback", async () => {
    const created = JSON.parse((await handle({ method: "POST", url: "/api/sessions" }, store)).body);
    const id = created.id;
    await newGame(id);
    await move(id, "e2", "e4");
    await reply(id, "e7", "e5");
    await move(id, "g1", "f3");
    await reply(id, "b8", "c6");
    const first = await feedback(id);
    assert.equal(first.text, "Coachtext 1");
    assert.deepEqual(seen[0], []);
    await move(id, "f1", "c4");
    await reply(id, "g8", "f6");
    const second = await feedback(id);
    assert.equal(second.text, "Coachtext 2");
    assert.deepEqual(seen[1], ["Coachtext 1"]);
    await move(id, "d2", "d3");
    await reply(id, "d7", "d6");
    const third = await feedback(id);
    assert.equal(third.text, "Coachtext 3");
    assert.deepEqual(seen[2], ["Coachtext 1", "Coachtext 2"]);
  });

  it("rolls history back on undo and restores it on redo", async () => {
    const created = JSON.parse((await handle({ method: "POST", url: "/api/sessions" }, store)).body);
    const id = created.id;
    const url = `/api/sessions/${id}/actions`;
    await newGame(id);
    await move(id, "e2", "e4");
    await reply(id, "e7", "e5");
    await move(id, "g1", "f3");
    await reply(id, "b8", "c6");
    await feedback(id);
    await move(id, "f1", "c4");
    await reply(id, "g8", "f6");
    await feedback(id);
    await move(id, "d2", "d3");
    await reply(id, "d7", "d6");
    await feedback(id);
    assert.deepEqual(seen[2], ["Coachtext 1", "Coachtext 2"]);
    await handle({ method: "POST", url }, store, { type: "undo" });
    await handle({ method: "POST", url }, store, { type: "undo" });
    const afterUndo = await feedback(id);
    assert.equal(afterUndo.text, "Coachtext 4");
    assert.deepEqual(seen[3], ["Coachtext 1"]);
    await handle({ method: "POST", url }, store, { type: "redo" });
    await handle({ method: "POST", url }, store, { type: "redo" });
    const afterRedo = await feedback(id);
    assert.equal(afterRedo.text, "Coachtext 5");
    // The re-shown text at the undone position replaced the older one
    // there, so redo continues from the latest shown text per position.
    assert.deepEqual(seen[4], ["Coachtext 1", "Coachtext 4"]);
  });

  it("starts a new game with empty history even on the same moves", async () => {
    const created = JSON.parse((await handle({ method: "POST", url: "/api/sessions" }, store)).body);
    const id = created.id;
    await newGame(id);
    await move(id, "e2", "e4");
    await reply(id, "e7", "e5");
    await move(id, "g1", "f3");
    await reply(id, "b8", "c6");
    await feedback(id);
    assert.deepEqual(seen[0], []);
    await newGame(id);
    await move(id, "e2", "e4");
    await reply(id, "e7", "e5");
    await move(id, "g1", "f3");
    await reply(id, "b8", "c6");
    await feedback(id);
    assert.deepEqual(seen[1], []);
  });

  it("skips fake answers so demos never build history", async () => {
    const fakeReplies = [];
    const fakeStore = createStore(path.join(dir, "fake.db"), { engines: stubEngines(fakeReplies) });
    try {
      const created = JSON.parse((await handle({ method: "POST", url: "/api/sessions" }, fakeStore)).body);
      const id = created.id;
      const url = `/api/sessions/${id}/actions`;
      const play = (body) => handle({ method: "POST", url }, fakeStore, body);
      // REQ: computer_opponent - the opponent's replies go through
      // computerMove with scripted stub answers, never the human move.
      const answer = (from, to) => {
        fakeReplies.push({ from, to });
        return play({ type: "computerMove" });
      };
      await play({ type: "newGame", mode: "vs-computer", humanColor: "white", aiLevel: 3, opponent: "stockfish", maiaRating: 1500 });
      await play({ type: "move", from: "e2", to: "e4" });
      await answer("e7", "e5");
      await play({ type: "move", from: "g1", to: "f3" });
      await answer("b8", "c6");
      const first = JSON.parse(
        (await handle({ method: "POST", url: `/api/sessions/${id}/feedback` }, fakeStore, {})).body,
      );
      assert.equal(first.fake, true);
      await play({ type: "move", from: "f1", to: "c4" });
      await answer("g8", "f6");
      const second = JSON.parse(
        (await handle({ method: "POST", url: `/api/sessions/${id}/feedback` }, fakeStore, {})).body,
      );
      assert.equal(second.fake, true);
      assert.ok(!second.debug.prompt.includes("Tidigare coach"), "fake text leaked into history");
    } finally {
      fakeStore.close();
    }
  });

  it("never records hints as history", async () => {
    const created = JSON.parse((await handle({ method: "POST", url: "/api/sessions" }, store)).body);
    const id = created.id;
    await newGame(id);
    await move(id, "e2", "e4");
    await reply(id, "e7", "e5");
    await move(id, "g1", "f3");
    await reply(id, "b8", "c6");
    await feedback(id);
    await handle({ method: "POST", url: `/api/sessions/${id}/hint` }, store, { level: 1 });
    await move(id, "f1", "c4");
    await reply(id, "g8", "f6");
    await feedback(id);
    assert.deepEqual(seen[1], ["Coachtext 1"]);
  });

  it("hands the step 1 text to the coach-game step 2 prompt", async () => {
    const created = JSON.parse((await handle({ method: "POST", url: "/api/sessions" }, store)).body);
    const id = created.id;
    const url = `/api/sessions/${id}/actions`;
    await handle({ method: "POST", url }, store, {
      type: "newGame",
      mode: "vs-computer",
      humanColor: "white",
      aiLevel: 3,
      maiaRating: 1500,
      coach: true,
    });
    await handle({ method: "POST", url }, store, { type: "move", from: "e2", to: "e4" });
    await handle({ method: "POST", url }, store, { type: "coachComment" });
    const before = seen.length;
    await handle({ method: "POST", url }, store, { type: "computerMove" });
    const step2history = seen[seen.length - 1];
    assert.ok(before >= 1, "step 1 recorded no history input");
    assert.deepEqual(step2history, ["Coachtext 1"]);
  });
});
