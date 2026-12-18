// REQ: mixed_opponent - the Mixed computer reply is computed on the
// server from all three engines: up to three Stockfish MultiPV lines at
// the level's skill and thinking time, three temperature-sampled Maia
// moves at the game rating, and one classic move. Duplicates are removed,
// the pick is uniform among the legal survivors, and an empty pool falls
// back to a random legal move.
const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createStore } = require("../server/sessions.js");
const { handle, tempDir } = require("./server_helper.js");

function scriptedBackends({ analyseLines = null, maiaMoves = null, failing = false } = {}) {
  const lines =
    analyseLines ??
    [
      { multipv: 1, depth: 10, score: { cp: 30, mate: null }, pv: ["e7e5", "g1f3"] },
      { multipv: 2, depth: 10, score: { cp: 20, mate: null }, pv: ["c7c5"] },
      { multipv: 3, depth: 10, score: { cp: 10, mate: null }, pv: ["e7e6", "d2d4"] },
    ];
  const moves = maiaMoves ?? [
    { from: "e7", to: "e5" },
    { from: "c7", to: "c5" },
    { from: "g8", to: "f6" },
  ];
  let maiaCalls = 0;
  const fail = () => {
    throw new Error("engine down");
  };
  return {
    stockfish: {
      play: async () => {
        if (failing) fail();
        return { move: { from: "e7", to: "e5" }, score: { cp: 30, mate: null } };
      },
      analyse: async () => {
        if (failing) fail();
        return { score: { cp: 30, mate: null }, best: { from: "e7", to: "e5" }, lines };
      },
    },
    maia: {
      play: async () => {
        if (failing) fail();
        return moves[Math.min(maiaCalls++, moves.length - 1)];
      },
      analyse: async () => ({ probs: [] }),
    },
  };
}

describe("mixed opponent on the server", () => {
  let dir;
  let store;
  beforeEach(() => {
    dir = tempDir();
    store = createStore(path.join(dir, "sessions.db"), { engines: scriptedBackends() });
  });
  afterEach(() => {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  async function startMixed(bodyOverrides = {}) {
    const created = JSON.parse(
      (await handle({ method: "POST", url: "/api/sessions" }, store)).body,
    );
    const url = `/api/sessions/${created.id}/actions`;
    const started = await handle({ method: "POST", url }, store, {
      type: "newGame",
      mode: "vs-computer",
      humanColor: "white",
      aiLevel: 2,
      opponent: "mixed",
      maiaRating: 1500,
      ...bodyOverrides,
    });
    assert.equal(started.status, 200);
    const state = JSON.parse(started.body).state;
    assert.equal(state.opponent, "mixed");
    await handle({ method: "POST", url }, store, { type: "move", from: "e2", to: "e4" });
    return url;
  }

  it("answers computerMove from the mixed pool", async () => {
    const url = await startMixed();
    const reply = await handle({ method: "POST", url }, store, { type: "computerMove" });
    assert.equal(reply.status, 200);
    const state = JSON.parse(reply.body).state;
    assert.equal(state.turn, "white");
    assert.equal(state.past.length, 2);
    assert.equal(state.opponent, "mixed");
  });

  it("falls back to a random legal move when every engine fails", async () => {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
    dir = tempDir();
    store = createStore(path.join(dir, "sessions.db"), { engines: scriptedBackends({ failing: true }) });
    const url = await startMixed();
    const reply = await handle({ method: "POST", url }, store, { type: "computerMove" });
    assert.equal(reply.status, 200);
    const state = JSON.parse(reply.body).state;
    assert.equal(state.turn, "white");
    assert.equal(state.past.length, 2);
  });

  it("accepts mixed in the settings patch and rejects unknown opponents", async () => {
    const created = JSON.parse(
      (await handle({ method: "POST", url: "/api/sessions" }, store)).body,
    );
    const url = `/api/sessions/${created.id}/actions`;
    const patched = await handle({ method: "POST", url }, store, {
      type: "settings",
      patch: { opponent: "mixed" },
    });
    assert.equal(patched.status, 200);
    assert.equal(JSON.parse(patched.body).state.opponent, "mixed");
    const bogus = await handle({ method: "POST", url }, store, {
      type: "settings",
      patch: { opponent: "bogus" },
    });
    assert.equal(bogus.status, 400);
    const fresh = await handle({ method: "POST", url }, store, {
      type: "newGame",
      mode: "vs-computer",
      humanColor: "white",
      aiLevel: 1,
      opponent: "bogus",
      maiaRating: 1500,
    });
    assert.equal(fresh.status, 400);
  });
});
