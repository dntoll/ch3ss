// REQ: stockfish_engine, maia_engine - all computer replies and engine
// analysis come from the server. Worker opponents play through the native
// pool or onnxruntime-node; a search superseded by a newer position is
// discarded instead of applied.
const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createStore } = require("../server/sessions.js");
const { handle, tempDir } = require("./server_helper.js");

function hasBinary() {
  const candidates = [
    process.env.STOCKFISH_PATH,
    path.join(process.cwd(), "vendor-native", "stockfish"),
    "stockfish",
  ].filter(Boolean);
  return candidates.some((candidate) => {
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });
}

describe("server engine play and analysis", () => {
  let dir;
  let store;
  beforeEach(() => {
    dir = tempDir();
    store = createStore(path.join(dir, "sessions.db"));
  });
  afterEach(() => {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  async function setup(opponent) {
    const created = JSON.parse(
      (await handle({ method: "POST", url: "/api/sessions" }, store)).body,
    );
    const url = `/api/sessions/${created.id}/actions`;
    await handle({ method: "POST", url }, store, {
      type: "newGame",
      mode: "vs-computer",
      humanColor: "white",
      aiLevel: 1,
      opponent,
      maiaRating: 1500,
    });
    await handle({ method: "POST", url }, store, { type: "move", from: "e2", to: "e4" });
    return { id: created.id, url };
  }

  it("answers computerMove for stockfish and maia", { timeout: 180000 }, async () => {
    if (!hasBinary()) {
      console.log("skipping: no native stockfish binary");
      return;
    }
    for (const opponent of ["stockfish", "maia", "classic"]) {
      const { url } = await setup(opponent);
      const reply = await handle({ method: "POST", url }, store, { type: "computerMove" });
      assert.equal(reply.status, 200, opponent);
      const state = JSON.parse(reply.body).state;
      assert.equal(state.turn, "white");
      assert.equal(state.past.length, 2);
    }
  });

  it("serves engine analysis with stockfish score and maia probs", { timeout: 180000 }, async () => {
    if (!hasBinary()) {
      console.log("skipping: no native stockfish binary");
      return;
    }
    const created = JSON.parse(
      (await handle({ method: "POST", url: "/api/sessions" }, store)).body,
    );
    const res = await handle(
      { method: "POST", url: `/api/sessions/${created.id}/engine-analysis` },
      store,
      { multipv: 64, depth: 8 },
    );
    assert.equal(res.status, 200);
    const body = JSON.parse(res.body);
    assert.equal(body.fen, created.analysis.fen);
    assert.ok(body.stockfish !== null, "stockfish analysis");
    assert.equal(typeof body.stockfish.score.cp, "number");
    assert.ok(body.stockfish.best !== null, "best move");
    assert.ok(body.stockfish.lines.length >= 1, "lines");
    assert.ok(body.maia !== null, "maia analysis");
    assert.ok(body.maia.probs.length > 0, "maia probs");
    const total = body.maia.probs.reduce((sum, m) => sum + m.probability, 0);
    assert.ok(Math.abs(total - 1) < 1e-5, `probs sum to ${total}`);
  });

  it("404s engine analysis for unknown sessions", async () => {
    const res = await handle(
      { method: "POST", url: "/api/sessions/123e4567-e89b-42d3-a456-426614174000/engine-analysis" },
      store,
      {},
    );
    assert.equal(res.status, 404);
  });

  it("discards analysis superseded by a newer position", async () => {
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const slow = {
      async analyse() {
        await gate;
        return { score: { cp: 10, mate: null }, best: null, lines: [] };
      },
      async play() {
        await gate;
        return null;
      },
    };
    const injected = createStore(path.join(dir, "injected.db"), {
      engines: { stockfish: slow, maia: slow },
    });
    try {
      const created = JSON.parse(
        (await handle({ method: "POST", url: "/api/sessions" }, injected)).body,
      );
      const id = created.id;
      const pending = handle(
        { method: "POST", url: `/api/sessions/${id}/engine-analysis` },
        injected,
        {},
      );
      await handle({ method: "POST", url: `/api/sessions/${id}/actions` }, injected, {
        type: "move",
        from: "e2",
        to: "e4",
      });
      release();
      const res = await pending;
      assert.equal(res.status, 409);
    } finally {
      release();
      injected.close();
    }
  });
});
