// REQ: player_profile - integration: moves in a game against the computer
// are stored with the right flags; a visible help layer and an undone move
// count as not clean; an aborted game still counts; rebuilding the profile
// gives the same result twice. Served through a real session store with
// scripted engines, over HTTP-shaped routes only.
const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { createStore } = require("../server/sessions.js");
const { handle } = require("./server_helper.js");

const CLEAN_FLAGS = {
  hints: false,
  showPins: false,
  showHanging: false,
  showThreats: false,
  showOverload: false,
  showStockfishHints: false,
  showMaiaHints: false,
  hoverShown: false,
};

function scriptedEngines(seen) {
  return {
    stockfish: {
      async analyse(fen, opts) {
        seen.push({ fen, multipv: opts?.multipv, depth: opts?.depth });
        return { score: { cp: 0, mate: null }, best: null, lines: [] };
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

async function move(store, id, from, to, flags = CLEAN_FLAGS, coachShown = false) {
  const res = await handle({ method: "POST", url: `/api/sessions/${id}/actions` }, store, {
    type: "move",
    from,
    to,
    flags,
    coachShown,
  });
  assert.equal(res.status, 200);
  return JSON.parse(res.body);
}

describe("server player profile", () => {
  let dir;
  let seen;
  let store;
  let id;
  let url;

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "chess-profile-"));
    seen = [];
    store = createStore(path.join(dir, "sessions.db"), { engines: scriptedEngines(seen) });
    id = (await store.create()).id;
    url = `/api/sessions/${id}/actions`;
    const res = await handle({ method: "POST", url }, store, {
      type: "newGame",
      mode: "vs-computer",
      humanColor: "white",
      aiLevel: 1,
      opponent: "classic",
      maiaRating: 1500,
    });
    assert.equal(res.status, 200);
  });

  afterEach(() => {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("stores clean moves, analyses them off the critical path, and serves a profile", async () => {
    await move(store, id, "e2", "e4");
    await store.waitForProfile();
    assert.ok(
      seen.length > 0 && seen.every((call) => call.multipv === 1 && call.depth === 10),
      `queue analyses with multipv 1 depth 10, got ${JSON.stringify(seen)}`,
    );
    const profile = await store.getProfile();
    assert.equal(profile.playerId, "default");
    assert.equal(profile.cleanMoves, 1);
    assert.equal(profile.avgLossCp, 0);
    assert.equal(profile.skills.precision.occasions, 1);
    assert.equal(profile.skills.precision.successes, 1);

    const res = await handle({ method: "GET", url: "/api/profile" }, store);
    assert.equal(res.status, 200);
    assert.deepEqual(JSON.parse(res.body), profile);
  });

  it("a visible help layer and an undone move are not clean; aborted games count", async () => {
    await move(store, id, "e2", "e4");
    await handle({ method: "POST", url }, store, { type: "computerMove" });
    // a2a3 stays legal whatever Black answered on move 1.
    await move(store, id, "a2", "a3", { ...CLEAN_FLAGS, showThreats: true });
    await store.waitForProfile();
    assert.equal((await store.getProfile()).cleanMoves, 1);

    await handle({ method: "POST", url }, store, { type: "computerMove" });
    await move(store, id, "g1", "f3");
    await store.waitForProfile();
    assert.equal((await store.getProfile()).cleanMoves, 2);

    // Undo takes back the computer reply and the human move: the human
    // move no longer counts as clean. The game is never finished, yet the
    // remaining clean move still counts.
    await handle({ method: "POST", url }, store, { type: "undo" });
    await handle({ method: "POST", url }, store, { type: "undo" });
    await store.waitForProfile();
    const profile = await store.getProfile();
    assert.equal(profile.cleanMoves, 1);
  });

  it("rejects malformed move flags and records nothing for the computer's moves", async () => {
    const bad = await handle({ method: "POST", url }, store, {
      type: "move",
      from: "e2",
      to: "e4",
      flags: { showThreats: "yes" },
    });
    assert.equal(bad.status, 400);
    // Not the computer's turn (the human move was rejected): no reply, no row.
    const reply = await handle({ method: "POST", url }, store, { type: "computerMove" });
    assert.equal(reply.status, 422);
    await store.waitForProfile();
    assert.equal((await store.getProfile()).cleanMoves, 0);
  });

  it("rebuilding the profile gives the same result twice", async () => {
    await move(store, id, "e2", "e4");
    await handle({ method: "POST", url }, store, { type: "computerMove" });
    await move(store, id, "g1", "f3");
    await store.waitForProfile();
    const first = await store.getProfile();
    assert.equal(first.cleanMoves, 2);
    await store.retagProfile();
    const second = await store.getProfile();
    await store.retagProfile();
    const third = await store.getProfile();
    assert.deepEqual(second, first);
    assert.deepEqual(third, first);
  });
});
