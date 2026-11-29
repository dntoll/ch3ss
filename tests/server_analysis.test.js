// REQ: server_analysis - every session response carries the full render
// payload for its position: legal moves with SAN, effective control,
// pins, hanging pieces, threat arrows, overloads, captured pieces, and a
// hover preview for EVERY legal move, so hovering stays instant with no
// further network calls. The classic computer reply is also computed on
// the server.
const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createStore } = require("../server/sessions.js");
const { handle, tempDir } = require("./server_helper.js");

const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

describe("server analysis payload", () => {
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

  async function create() {
    const res = await handle({ method: "POST", url: "/api/sessions" }, store);
    assert.equal(res.status, 201);
    return JSON.parse(res.body);
  }

  it("returns a complete render payload with the session", async () => {
    const created = await create();
    const analysis = created.analysis;
    assert.equal(analysis.fen, START_FEN);
    assert.equal(analysis.turn, "w");
    assert.equal(analysis.moves.length, 20);
    const e4 = analysis.moves.find((m) => m.from === "e2" && m.to === "e4");
    assert.deepEqual(e4, { from: "e2", to: "e4", san: "e4" });
    assert.equal(Object.keys(analysis.hover).length, 20);
    const preview = analysis.hover["e2e4"];
    for (const key of ["move", "gain", "lost", "threats", "opened", "closed"]) {
      assert.ok(key in preview, `hover preview lacks ${key}`);
    }
    assert.equal(preview.move, "e2e4");
    for (const color of ["white", "black"]) {
      assert.equal(analysis.counts[color].own.length, 8);
      assert.equal(analysis.counts[color].enemy.length, 8);
      assert.equal(analysis.rawCounts[color].own.length, 8);
      assert.equal(analysis.rawCounts[color].enemy.length, 8);
      assert.ok(Array.isArray(analysis.hanging[color]));
      assert.ok(Array.isArray(analysis.threatArrows[color]));
      assert.ok(Array.isArray(analysis.overload[color]));
    }
    assert.ok(Array.isArray(analysis.pins));
    assert.ok(typeof analysis.captured === "object");
  });

  it("matches the analysis module on the same position", async () => {
    const created = await create();
    const { parseFen } = await import("../src/analysis/fen.ts");
    const { smartControlCounts } = await import("../src/controller.ts");
    const board = parseFen(START_FEN).board;
    assert.deepEqual(created.analysis.counts.white, smartControlCounts(board, "white"));
    assert.deepEqual(created.analysis.counts.black, smartControlCounts(board, "black"));
  });

  it("refreshes the payload after every action", async () => {
    const created = await create();
    const url = `/api/sessions/${created.id}/actions`;
    const moved = JSON.parse(
      (await handle({ method: "POST", url }, store, { type: "move", from: "e2", to: "e4" })).body,
    );
    assert.match(moved.analysis.fen, / b /);
    assert.equal(moved.analysis.turn, "b");
    assert.equal(moved.analysis.moves.length, 20);
    for (const move of moved.analysis.moves) {
      assert.ok(move.san.length > 0);
      assert.ok(`${move.from}${move.to}` in moved.analysis.hover);
    }
    const fetched = JSON.parse(
      (await handle({ method: "GET", url: `/api/sessions/${created.id}` }, store)).body,
    );
    assert.deepEqual(fetched.analysis, moved.analysis);
  });

  it("computes the classic computer reply on the server", async () => {
    const created = await create();
    const url = `/api/sessions/${created.id}/actions`;
    await handle({ method: "POST", url }, store, {
      type: "newGame",
      mode: "vs-computer",
      humanColor: "white",
      aiLevel: 1,
      opponent: "classic",
      maiaRating: 1500,
    });
    await handle({ method: "POST", url }, store, { type: "move", from: "e2", to: "e4" });
    const reply = await handle({ method: "POST", url }, store, { type: "computerMove" });
    assert.equal(reply.status, 200);
    const state = JSON.parse(reply.body);
    assert.equal(state.state.turn, "white");
    assert.equal(state.state.past.length, 2);
    assert.match(state.analysis.fen, / w /);
  });

  it("rejects computerMove when it is not the computer's classic turn", async () => {
    const created = await create();
    const url = `/api/sessions/${created.id}/actions`;
    // Human's turn in two-player mode.
    assert.equal(
      (await handle({ method: "POST", url }, store, { type: "computerMove" })).status,
      422,
    );
    // Worker opponent: the browser engine answers, not the server.
    await handle({ method: "POST", url }, store, {
      type: "newGame",
      mode: "vs-computer",
      humanColor: "white",
      aiLevel: 1,
      opponent: "stockfish",
      maiaRating: 1500,
    });
    await handle({ method: "POST", url }, store, { type: "move", from: "e2", to: "e4" });
    assert.equal(
      (await handle({ method: "POST", url }, store, { type: "computerMove" })).status,
      422,
    );
  });
});
