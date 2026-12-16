// REQ: server_sessions - failing-first contract for server-owned game
// sessions: create/get/action, validation, persistence, expiry, and
// per-session serialisation.
const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { requestHandler } = require("../server.js");
const { createStore, SESSION_TTL_MS } = require("../server/sessions.js");

function handle(req, store, body) {
  return new Promise((resolve) => {
    const listeners = {};
    const res = {
      status: null,
      headers: null,
      body: "",
      writeHead(status, headers) {
        res.status = status;
        res.headers = headers;
      },
      end(data) {
        res.body += data ?? "";
        resolve(res);
      },
    };
    requestHandler({ ...req, on: (ev, cb) => void (listeners[ev] = cb) }, res, store);
    if (body !== undefined) {
      listeners.data?.(Buffer.from(JSON.stringify(body)));
    }
    listeners.end?.();
  });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe("server sessions", () => {
  let dir;
  let store;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "chess-sessions-"));
    store = createStore(path.join(dir, "sessions.db"));
  });
  afterEach(() => {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("creates a session with a cryptographic id and the starting position", async () => {
    const res = await handle({ method: "POST", url: "/api/sessions" }, store);
    assert.equal(res.status, 201);
    const created = JSON.parse(res.body);
    assert.match(created.id, UUID);
    assert.equal(created.state.turn, "white");
    assert.equal(created.state.board[6][4].type, "pawn");
    assert.equal(created.state.past.length, 0);
  });

  it("returns the stored state for a known session", async () => {
    const created = JSON.parse((await handle({ method: "POST", url: "/api/sessions" }, store)).body);
    const res = await handle({ method: "GET", url: `/api/sessions/${created.id}` }, store);
    assert.equal(res.status, 200);
    assert.equal(JSON.parse(res.body).id, created.id);
  });

  it("404s unknown sessions", async () => {
    const missing = "123e4567-e89b-42d3-a456-426614174000";
    assert.equal((await handle({ method: "GET", url: `/api/sessions/${missing}` }, store)).status, 404);
    assert.equal(
      (
        await handle(
          { method: "POST", url: `/api/sessions/${missing}/actions` },
          store,
          { type: "move", from: "e2", to: "e4" },
        )
      ).status,
      404,
    );
  });

  it("applies a legal move and rejects an illegal one", async () => {
    const created = JSON.parse((await handle({ method: "POST", url: "/api/sessions" }, store)).body);
    const moved = await handle(
      { method: "POST", url: `/api/sessions/${created.id}/actions` },
      store,
      { type: "move", from: "e2", to: "e4" },
    );
    assert.equal(moved.status, 200);
    const state = JSON.parse(moved.body).state;
    assert.equal(state.turn, "black");
    assert.equal(state.board[4][4].type, "pawn");
    assert.equal(state.lastMoveSan, "e4");
    assert.equal(state.past.length, 1);

    const illegal = await handle(
      { method: "POST", url: `/api/sessions/${created.id}/actions` },
      store,
      { type: "move", from: "e2", to: "e4" },
    );
    assert.equal(illegal.status, 422);
  });

  // REQ: computer_opponent - in computer games the human moves only
  // their own side: a move on the computer's turn is illegal and the
  // position is kept.
  it("rejects a move on the computer's turn in vs-computer games", async () => {
    const created = JSON.parse((await handle({ method: "POST", url: "/api/sessions" }, store)).body);
    const url = `/api/sessions/${created.id}/actions`;
    const started = await handle({ method: "POST", url }, store, {
      type: "newGame",
      mode: "vs-computer",
      humanColor: "white",
      aiLevel: 3,
      opponent: "classic",
      maiaRating: 1500,
    });
    assert.equal(started.status, 200);
    const moved = await handle({ method: "POST", url }, store, { type: "move", from: "e2", to: "e4" });
    assert.equal(moved.status, 200);
    const theirs = await handle({ method: "POST", url }, store, { type: "move", from: "e7", to: "e5" });
    assert.equal(theirs.status, 422);
    const kept = JSON.parse((await handle({ method: "GET", url: `/api/sessions/${created.id}` }, store)).body)
      .state;
    assert.equal(kept.turn, "black");
    assert.equal(kept.past.length, 1);
    assert.equal(kept.board[1][4].type, "pawn");
    assert.equal(kept.board[3][4], null);
  });

  it("rejects malformed actions with 400", async () => {
    const created = JSON.parse((await handle({ method: "POST", url: "/api/sessions" }, store)).body);
    for (const body of [
      { type: "move", from: "e2" },
      { type: "move", from: "z9", to: "e4" },
      { type: "dance" },
      { type: "settings", patch: { aiLevel: 99 } },
      null,
    ]) {
      const res = await handle(
        { method: "POST", url: `/api/sessions/${created.id}/actions` },
        store,
        body,
      );
      assert.equal(res.status, 400, JSON.stringify(body));
    }
  });

  it("supports undo, redo, and rejects empty history with 422", async () => {
    const created = JSON.parse((await handle({ method: "POST", url: "/api/sessions" }, store)).body);
    const url = `/api/sessions/${created.id}/actions`;
    assert.equal((await handle({ method: "POST", url }, store, { type: "undo" })).status, 422);
    await handle({ method: "POST", url }, store, { type: "move", from: "e2", to: "e4" });
    const undone = JSON.parse((await handle({ method: "POST", url }, store, { type: "undo" })).body);
    assert.equal(undone.state.turn, "white");
    assert.equal(undone.state.board[6][4].type, "pawn");
    const redone = JSON.parse((await handle({ method: "POST", url }, store, { type: "redo" })).body);
    assert.equal(redone.state.turn, "black");
    assert.equal(redone.state.lastMoveSan, "e4");
  });

  it("starts a new game with the requested settings", async () => {
    const created = JSON.parse((await handle({ method: "POST", url: "/api/sessions" }, store)).body);
    const url = `/api/sessions/${created.id}/actions`;
    await handle({ method: "POST", url }, store, { type: "move", from: "e2", to: "e4" });
    const res = await handle({ method: "POST", url }, store, {
      type: "newGame",
      mode: "vs-computer",
      humanColor: "black",
      aiLevel: 4,
      opponent: "stockfish",
      maiaRating: 1700,
    });
    assert.equal(res.status, 200);
    const state = JSON.parse(res.body).state;
    assert.equal(state.turn, "white");
    assert.equal(state.past.length, 0);
    assert.equal(state.mode, "vs-computer");
    assert.equal(state.humanColor, "black");
    assert.equal(state.aiLevel, 4);
    assert.equal(state.opponent, "stockfish");
    assert.equal(state.maiaRating, 1700);
  });

  it("patches engine settings without touching the position", async () => {
    const created = JSON.parse((await handle({ method: "POST", url: "/api/sessions" }, store)).body);
    const url = `/api/sessions/${created.id}/actions`;
    await handle({ method: "POST", url }, store, { type: "move", from: "e2", to: "e4" });
    const res = await handle({ method: "POST", url }, store, {
      type: "settings",
      patch: { aiLevel: 5, opponent: "maia", maiaRating: 1900 },
    });
    assert.equal(res.status, 200);
    const state = JSON.parse(res.body).state;
    assert.equal(state.board[4][4].type, "pawn");
    assert.equal(state.aiLevel, 5);
    assert.equal(state.opponent, "maia");
    assert.equal(state.maiaRating, 1900);
  });

  it("serialises concurrent actions in one session without corrupting state", async () => {
    const created = JSON.parse((await handle({ method: "POST", url: "/api/sessions" }, store)).body);
    const url = `/api/sessions/${created.id}/actions`;
    const [first, second] = await Promise.all([
      handle({ method: "POST", url }, store, { type: "move", from: "e2", to: "e4" }),
      handle({ method: "POST", url }, store, { type: "move", from: "a2", to: "a3" }),
    ]);
    const statuses = [first.status, second.status].sort();
    assert.deepEqual(statuses, [200, 422]);
    const state = JSON.parse((await handle({ method: "GET", url: `/api/sessions/${created.id}` }, store)).body).state;
    assert.equal(state.past.length, 1);
    assert.equal(state.turn, "black");
  });

  it("survives a store reopen from the same file", async () => {
    const file = path.join(dir, "sessions.db");
    const created = JSON.parse((await handle({ method: "POST", url: "/api/sessions" }, store)).body);
    await handle(
      { method: "POST", url: `/api/sessions/${created.id}/actions` },
      store,
      { type: "move", from: "e2", to: "e4" },
    );
    store.close();
    const reopened = createStore(file);
    try {
      const res = await handle({ method: "GET", url: `/api/sessions/${created.id}` }, reopened);
      assert.equal(res.status, 200);
      assert.equal(JSON.parse(res.body).state.lastMoveSan, "e4");
    } finally {
      reopened.close();
    }
  });

  it("expires sessions idle for more than seven days", async () => {
    assert.equal(SESSION_TTL_MS, 7 * 24 * 60 * 60 * 1000);
    const created = JSON.parse((await handle({ method: "POST", url: "/api/sessions" }, store)).body);
    store.touchForTest(created.id, Date.now() - SESSION_TTL_MS - 1000);
    store.sweep();
    assert.equal(
      (await handle({ method: "GET", url: `/api/sessions/${created.id}` }, store)).status,
      404,
    );
  });

  it("expires idle sessions lazily on access without waiting for a sweep", async () => {
    const created = JSON.parse((await handle({ method: "POST", url: "/api/sessions" }, store)).body);
    store.touchForTest(created.id, Date.now() - SESSION_TTL_MS - 1000);
    assert.equal(
      (await handle({ method: "GET", url: `/api/sessions/${created.id}` }, store)).status,
      404,
    );
  });
});
