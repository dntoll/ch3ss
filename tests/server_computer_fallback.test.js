// REQ: computer_reply_failsafe - a failed engine suggestion falls back to
// a random legal move for every direct opponent (stockfish, maia), just
// like classic and mixed already do, so the computer reply never fails
// while the game is still playing.
const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createStore } = require("../server/sessions.js");
const { handle, tempDir } = require("./server_helper.js");

function failingBackends() {
  const fail = async () => {
    throw new Error("engine down");
  };
  return {
    stockfish: { play: fail, analyse: fail },
    maia: { play: fail, analyse: fail },
  };
}

describe("computer reply failsafe", () => {
  let dir;
  let store;
  beforeEach(() => {
    dir = tempDir();
    store = createStore(path.join(dir, "sessions.db"), { engines: failingBackends() });
  });
  afterEach(() => {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  async function startVsComputer(opponent) {
    const created = JSON.parse(
      (await handle({ method: "POST", url: "/api/sessions" }, store)).body,
    );
    const url = `/api/sessions/${created.id}/actions`;
    const started = await handle({ method: "POST", url }, store, {
      type: "newGame",
      mode: "vs-computer",
      humanColor: "white",
      aiLevel: 2,
      opponent,
      maiaRating: 1500,
    });
    assert.equal(started.status, 200);
    await handle({ method: "POST", url }, store, { type: "move", from: "e2", to: "e4" });
    return url;
  }

  for (const opponent of ["stockfish", "maia"]) {
    it(`falls back to a random legal move when ${opponent} fails`, async () => {
      const url = await startVsComputer(opponent);
      const reply = await handle({ method: "POST", url }, store, { type: "computerMove" });
      assert.equal(reply.status, 200);
      const state = JSON.parse(reply.body).state;
      assert.equal(state.turn, "white");
      assert.equal(state.past.length, 2);
    });
  }
});
