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
const { createProfiler, migrateHoverShown } = require("../server/profile.js");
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
    // REQ: profile_history - the stored profile carries one cumulative
    // history point per game, exposed as { points, skillKeys } for the
    // client's profileHistoryViewOf.
    assert.equal(profile.history.points.length, 1);
    assert.equal(profile.history.points[0].moves, 1);
    assert.equal(profile.history.points[0].rating, null);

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

  // REQ: player_profile - the move right after an undo is not clean
  // (the player saw the consequence), while the move after that can be.
  it("marks the move after an undo as not clean and lets the next move be clean", async () => {
    await move(store, id, "e2", "e4");
    await handle({ method: "POST", url }, store, { type: "computerMove" });
    // Two undos: the reply and e4 itself, back to White to move with a
    // redo branch waiting.
    await handle({ method: "POST", url }, store, { type: "undo" });
    await handle({ method: "POST", url }, store, { type: "undo" });
    await move(store, id, "d2", "d4");
    await handle({ method: "POST", url }, store, { type: "computerMove" });
    await move(store, id, "g1", "f3");
    await store.waitForProfile();
    // e4 was undone and d4 followed the undo: only Nf3 stays clean.
    assert.equal((await store.getProfile()).cleanMoves, 1);
  });

  it("treats a shown hover preview as not clean", async () => {
    await move(store, id, "e2", "e4");
    await handle({ method: "POST", url }, store, { type: "computerMove" });
    await move(store, id, "a2", "a3", { ...CLEAN_FLAGS, hoverShown: true });
    await store.waitForProfile();
    assert.equal((await store.getProfile()).cleanMoves, 1);
  });

  // REQ: coach_hint - a shown hint marks the move as helped: coachShown
  // true stores the move unclean, out of the profile.
  it("treats a shown hint as not clean", async () => {
    await move(store, id, "e2", "e4", CLEAN_FLAGS, true);
    await store.waitForProfile();
    assert.equal((await store.getProfile()).cleanMoves, 0);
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

  it("an undo during analysis keeps the move unclean and out of the profile", async () => {
    const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), "chess-profile-undo-"));
    const gated = [];
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const base = scriptedEngines(gated);
    const engines = {
      ...base,
      stockfish: {
        ...base.stockfish,
        async analyse(fen, opts) {
          gated.push({ fen, multipv: opts?.multipv, depth: opts?.depth });
          await gate;
          return { score: { cp: 0, mate: null }, best: null, lines: [] };
        },
      },
    };
    const store2 = createStore(path.join(dir2, "sessions.db"), { engines });
    try {
      const id2 = (await store2.create()).id;
      const url2 = `/api/sessions/${id2}/actions`;
      const game = await handle({ method: "POST", url: url2 }, store2, {
        type: "newGame",
        mode: "vs-computer",
        humanColor: "white",
        aiLevel: 1,
        opponent: "classic",
        maiaRating: 1500,
      });
      assert.equal(game.status, 200);
      const played = await handle({ method: "POST", url: url2 }, store2, {
        type: "move",
        from: "e2",
        to: "e4",
        flags: CLEAN_FLAGS,
        coachShown: false,
      });
      assert.equal(played.status, 200);
      for (let i = 0; i < 200 && gated.length === 0; i++) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      assert.ok(gated.length > 0, "background analysis starts before the undo");
      const undone = await handle({ method: "POST", url: url2 }, store2, { type: "undo" });
      assert.equal(undone.status, 200);
      release();
      await store2.waitForProfile();
      assert.equal((await store2.getProfile()).cleanMoves, 0);
    } finally {
      store2.close();
      fs.rmSync(dir2, { recursive: true, force: true });
    }
  });

  it("falls back to memory with a warning when SQLite cannot open, and reports storage", async () => {
    const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), "chess-profile-storage-"));
    const blocker = path.join(dir2, "blocker");
    fs.writeFileSync(blocker, "x");
    const warnings = [];
    const originalWarn = console.warn;
    console.warn = (...args) => {
      warnings.push(args.join(" "));
    };
    let profiler = null;
    let sql = null;
    try {
      profiler = createProfiler({
        dbPath: path.join(blocker, "profile.db"),
        engines: scriptedEngines([]),
      });
      assert.equal(profiler.getProfile().storage, "memory");
      assert.ok(
        warnings.some((warning) => /memory/.test(warning)),
        `warns about the memory fallback, got ${JSON.stringify(warnings)}`,
      );
      sql = createProfiler({ dbPath: path.join(dir2, "profile.db"), engines: scriptedEngines([]) });
      assert.equal(sql.getProfile().storage, "sqlite");
    } finally {
      console.warn = originalWarn;
      if (profiler !== null) profiler.close();
      if (sql !== null) sql.close();
      fs.rmSync(dir2, { recursive: true, force: true });
    }
  });

  it("migrates old clean moves with a shown preview to unclean, once", async () => {
    const { DatabaseSync } = require("node:sqlite");
    const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), "chess-profile-migrate-"));
    const dbPath = path.join(dir2, "profile.db");
    const seed = createProfiler({ dbPath, engines: scriptedEngines([]) });
    seed.close();
    const setup = new DatabaseSync(dbPath);
    const insert = setup.prepare(
      "INSERT INTO profile_moves (player_id, session_id, game_index, halfmove, color, " +
        "fen_before, fen_after, from_sq, to_sq, san, opponent, ai_level, maia_rating, " +
        "created_at, think_ms, flags, coach_shown, undone, clean, status) VALUES " +
        "('default', 's', 0, 1, 'white', 'f', 'f', 'e2', 'e4', 'e4', 'classic', 1, 1500, " +
        "0, 0, ?, 0, 0, 1, 'pending')",
    );
    insert.run(JSON.stringify({ ...CLEAN_FLAGS, hoverShown: true }));
    insert.run(JSON.stringify({ ...CLEAN_FLAGS, hoverShown: false }));
    setup.close();
    assert.equal(migrateHoverShown(dbPath), 1);
    assert.equal(migrateHoverShown(dbPath), 0);
    const verify = new DatabaseSync(dbPath);
    try {
      assert.deepEqual(
        verify.prepare("SELECT clean FROM profile_moves ORDER BY id").all().map((row) => row.clean),
        [0, 1],
      );
    } finally {
      verify.close();
      fs.rmSync(dir2, { recursive: true, force: true });
    }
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
