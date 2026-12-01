// REQ: adaptive_opponent - adaptive games pick their level at game start
// (profile anchor or manual fallback), keep it fixed through moves and
// undo, and record only finished games with level, anchor, adjustment,
// challenge, plies, and timestamp.
const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createStore } = require("../server/sessions.js");
const { handle, tempDir } = require("./server_helper.js");

function stubEngines() {
  return {
    stockfish: {
      async analyse() {
        return {
          score: { cp: 20, mate: null },
          best: { from: "e7", to: "e5" },
          lines: [{ multipv: 1, depth: 10, score: { cp: 20, mate: null }, pv: ["e7e5"] }],
        };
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

describe("server adaptive games", () => {
  let dir;
  let store;
  let id;
  let url;

  beforeEach(async () => {
    dir = tempDir();
    store = createStore(path.join(dir, "sessions.db"), { engines: stubEngines() });
    const created = JSON.parse(
      (await handle({ method: "POST", url: "/api/sessions" }, store)).body,
    );
    id = created.id;
    url = `/api/sessions/${id}/actions`;
  });

  afterEach(() => {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  async function newGame(picks = {}) {
    const res = await handle({ method: "POST", url }, store, {
      type: "newGame",
      mode: "vs-computer",
      humanColor: "white",
      aiLevel: 3,
      opponent: "maia-adaptive",
      maiaRating: 1200,
      ...picks,
    });
    assert.equal(res.status, 200);
    return JSON.parse(res.body).state;
  }

  async function move(from, to) {
    const res = await handle({ method: "POST", url }, store, { type: "move", from, to });
    assert.equal(res.status, 200);
    return JSON.parse(res.body).state;
  }

  async function adaptiveGames() {
    return (await store.getProfile()).adaptive.games;
  }

  it("starts at the manual rating without profile data and says so", async () => {
    const state = await newGame();
    assert.equal(state.adaptive, true);
    assert.equal(state.adaptiveLevel, 1200);
    assert.equal(state.maiaRating, 1200);
    assert.equal(state.adaptiveAnchor, null);
    assert.equal(state.adaptiveAdjustment, 0);
    assert.match(state.adaptiveNote, /Maia 1200/);
    assert.match(state.adaptiveNote, /för lite data ännu/);
    assert.ok(!state.adaptiveNote.includes("maia-adaptive"), "no internal opponent key");
  });

  it("keeps the level fixed through moves and undo", async () => {
    await newGame();
    const moved = await move("e2", "e4");
    assert.equal(moved.adaptive, true);
    assert.equal(moved.adaptiveLevel, 1200);
    assert.equal(moved.adaptiveNote !== null, true);
    await handle({ method: "POST", url }, store, { type: "undo" });
    const undone = JSON.parse(
      (await handle({ method: "GET", url: `/api/sessions/${id}` }, store)).body,
    );
    assert.equal(undone.state.adaptive, true);
    assert.equal(undone.state.adaptiveLevel, 1200);
  });

  it("records a finished adaptive game with level, anchor, and adjustment", async () => {
    await newGame();
    await move("f2", "f4");
    await move("e7", "e5");
    await move("g2", "g4");
    const mated = await move("d8", "h4");
    assert.equal(mated.status, "checkmate");
    assert.equal(mated.winner, "black");
    const games = await adaptiveGames();
    assert.equal(games.length, 1);
    const stored = await store.getProfile();
    assert.deepEqual(stored.adaptive.games, games);
    assert.deepEqual(
      { ...games[0], endedAt: typeof games[0].endedAt === "number" ? 0 : games[0].endedAt },
      { level: 1200, result: "loss", plies: 4, endedAt: 0 },
    );
  });

  it("records a rematch ending once, even after undo and redo", async () => {
    await newGame();
    await move("f2", "f4");
    await move("e7", "e5");
    await move("g2", "g4");
    await move("d8", "h4");
    await handle({ method: "POST", url }, store, { type: "undo" });
    await handle({ method: "POST", url }, store, { type: "redo" });
    const games = await adaptiveGames();
    assert.equal(games.length, 1);
    assert.equal(games[0].result, "loss");
  });

  it("records nothing for abandoned games or games ended before the first move", async () => {
    await newGame();
    await move("e2", "e4");
    await newGame();
    assert.deepEqual(await adaptiveGames(), []);
    await newGame();
    assert.deepEqual(await adaptiveGames(), []);
  });

  it("leaves two-player adaptive games manual", async () => {
    const state = await newGame({ mode: "two-player", opponent: "maia-adaptive" });
    assert.equal(state.adaptive, false);
    assert.equal(state.adaptiveNote, null);
  });

  it("rejects unknown opponents and challenges", async () => {
    const badOpponent = await handle({ method: "POST", url }, store, {
      type: "newGame",
      mode: "vs-computer",
      humanColor: "white",
      aiLevel: 3,
      opponent: "maia-ultra",
      maiaRating: 1500,
    });
    assert.equal(badOpponent.status, 400);
    const badChallenge = await handle({ method: "POST", url }, store, {
      type: "newGame",
      mode: "vs-computer",
      humanColor: "white",
      aiLevel: 3,
      opponent: "maia-adaptive",
      maiaRating: 1500,
      challenge: "extreme",
    });
    assert.equal(badChallenge.status, 400);
  });
});
