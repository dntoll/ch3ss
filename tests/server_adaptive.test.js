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
const { MAIA_LEVELS } = require("../server/profile.js");
const { DatabaseSync } = require("node:sqlite");
const { handle, tempDir } = require("./server_helper.js");

const FEN_START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const FEN_E4 = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1";

function seedProfilePeak(profileDbPath, peak, count) {
  const probs = Object.fromEntries(MAIA_LEVELS.map((level) => [level, level === peak ? 0.9 : 0.05]));
  const db = new DatabaseSync(profileDbPath);
  try {
    const insert = db.prepare(
      "INSERT INTO profile_moves (player_id, session_id, game_index, halfmove, color, fen_before, " +
        "fen_after, from_sq, to_sq, san, opponent, ai_level, maia_rating, created_at, think_ms, flags, " +
        "coach_shown, undone, clean, status, maia_probs) VALUES " +
        "(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    );
    const now = Date.now();
    for (let halfmove = 1; halfmove <= count; halfmove += 1) {
      insert.run(
        "default", "seed", 0, halfmove, "white", FEN_START, FEN_E4, "e2", "e4", "e4",
        "classic", 3, 1500, now, 0, "{}", 0, 0, 1, "done", JSON.stringify(probs),
      );
    }
  } finally {
    db.close();
  }
}

function stubEngines(scripted) {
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
      // REQ: computer_opponent - the opponent's scripted replies come
      // through the server's computerMove, never through the human move
      // action. An empty queue falls back to a random legal move.
      async play() {
        return scripted.length > 0 ? scripted.shift() : null;
      },
    },
  };
}

describe("server adaptive games", () => {
  let dir;
  let store;
  let id;
  let url;
  let scriptedReplies;

  beforeEach(async () => {
    dir = tempDir();
    scriptedReplies = [];
    store = createStore(path.join(dir, "sessions.db"), { engines: stubEngines(scriptedReplies) });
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

  // REQ: computer_opponent - the opponent's moves in adaptive games go
  // through computerMove with a scripted stub reply, the way the client
  // drives them; posting them as human moves is illegal.
  async function reply(from, to) {
    scriptedReplies.push({ from, to });
    const res = await handle({ method: "POST", url }, store, { type: "computerMove" });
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
    assert.equal(state.maiaRating, 1200, "picked level is baked into maiaRating");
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

  it("answers adaptive games with the picked Maia level", async () => {
    await newGame({ opponent: "maia-adaptive", maiaRating: 1500 });
    await move("e2", "e4");
    const reply = await handle({ method: "POST", url }, store, { type: "computerMove" });
    assert.equal(reply.status, 200);
    const state = JSON.parse(reply.body).state;
    assert.equal(state.turn, "white");
    assert.equal(state.adaptive, true);
    // No profile data: the manual rating is picked and baked in.
    assert.equal(state.adaptiveLevel, 1500);
    assert.equal(state.maiaRating, 1500);
  });

  it("records a finished adaptive game with level, anchor, and adjustment", async () => {
    await newGame();
    await move("f2", "f4");
    await reply("e7", "e5");
    await move("g2", "g4");
    const mated = await reply("d8", "h4");
    assert.equal(mated.status, "checkmate");
    assert.equal(mated.winner, "black");
    const games = await adaptiveGames();
    assert.equal(games.length, 1);
    const stored = await store.getProfile();
    assert.deepEqual(stored.adaptive.games, games);
    assert.deepEqual(
      { ...games[0], endedAt: typeof games[0].endedAt === "number" ? 0 : games[0].endedAt },
      { level: 1200, result: "loss", reason: null, withUndo: false, plies: 4, endedAt: 0 },
    );
  });

  it("flags a finished game with undo without breaking the loss streak", async () => {
    await newGame();
    await move("e2", "e4");
    await handle({ method: "POST", url }, store, { type: "undo" });
    await move("f2", "f4");
    await reply("e7", "e5");
    await move("g2", "g4");
    const mated = await reply("d8", "h4");
    assert.equal(mated.status, "checkmate");
    const games = await adaptiveGames();
    assert.equal(games.length, 1);
    assert.equal(games[0].result, "loss");
    assert.equal(games[0].reason, null);
    assert.equal(games[0].withUndo, true);
  });

  it("picks the anchor level and lowers it after two straight losses", async () => {
    seedProfilePeak(path.join(dir, "player_profile.db"), 1400, 20);
    const profile = await store.getProfile();
    assert.equal(profile.ratingEstimate.rating, 1400);
    let state = await newGame({ opponent: "maia-adaptive", maiaRating: 1500 });
    assert.equal(state.adaptive, true);
    assert.equal(state.adaptiveLevel, 1400);
    assert.equal(state.adaptiveAnchor, 1400);
    assert.match(state.adaptiveNote ?? "", /vald efter din profil \(cirka 1400/);
    // Two fool's mates as White, then the adjustment kicks in.
    for (const expected of [1400, 1300]) {
      await move("f2", "f4");
      await reply("e7", "e5");
      await move("g2", "g4");
      const mated = await reply("d8", "h4");
      assert.equal(mated.status, "checkmate");
      await store.waitForProfile();
      state = await newGame({ opponent: "maia-adaptive", maiaRating: 1500, challenge: "even" });
      assert.equal(state.adaptiveLevel, expected);
    }
    assert.equal(state.adaptiveAdjustment, -100);
    // A third straight loss is only the first game of a new streak: no step.
    await move("f2", "f4");
    await reply("e7", "e5");
    await move("g2", "g4");
    const matedAgain = await reply("d8", "h4");
    assert.equal(matedAgain.status, "checkmate");
    await store.waitForProfile();
    const third = await newGame({ opponent: "maia-adaptive", maiaRating: 1500, challenge: "even" });
    assert.equal(third.adaptiveLevel, 1300);
    assert.equal(third.adaptiveAdjustment, -100);
    // Harder from the lowered level: 1400 anchor - 100 streak + 100 challenge.
    const hard = await newGame({ opponent: "maia-adaptive", maiaRating: 1500, challenge: "harder" });
    assert.equal(hard.adaptiveLevel, 1400);
  });

  it("records a rematch ending once, even after undo and redo", async () => {
    await newGame();
    await move("f2", "f4");
    await reply("e7", "e5");
    await move("g2", "g4");
    await reply("d8", "h4");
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

  it("records a resignation as a loss with reason resigned", async () => {
    await newGame();
    const resigned = await handle({ method: "POST", url }, store, { type: "resign" });
    assert.equal(resigned.status, 422, "no moves played yet");
    await move("e2", "e4");
    const done = await handle({ method: "POST", url }, store, { type: "resign" });
    assert.equal(done.status, 200);
    const state = JSON.parse(done.body).state;
    assert.equal(state.status, "resigned");
    assert.equal(state.winner, "black");
    const games = await adaptiveGames();
    assert.equal(games.length, 1);
    assert.equal(games[0].result, "loss");
    assert.equal(games[0].reason, "resigned");
    assert.equal(games[0].withUndo, false);
  });

  it("rejects resign outside adaptive games and after the game ended", async () => {
    await newGame({ opponent: "classic" });
    await move("e2", "e4");
    const classic = await handle({ method: "POST", url }, store, { type: "resign" });
    assert.equal(classic.status, 422, "classic opponent is not adaptive");
    await newGame();
    await move("f2", "f4");
    await reply("e7", "e5");
    await move("g2", "g4");
    await reply("d8", "h4");
    const mated = await handle({ method: "POST", url }, store, { type: "resign" });
    assert.equal(mated.status, 422, "game is over");
    // Only the mated game recorded; the refused resign added nothing.
    const games = await adaptiveGames();
    assert.equal(games.length, 1);
    assert.equal(games[0].result, "loss");
    assert.equal(games[0].reason, null);
  });

  it("records starting over mid-game with 4+ own moves as abandoned", async () => {
    await newGame();
    await move("e2", "e4");
    await reply("e7", "e5");
    await move("g1", "f3");
    await reply("b8", "c6");
    await move("f1", "c4");
    await newGame();
    assert.deepEqual(await adaptiveGames(), []);
    await move("e2", "e4");
    await reply("e7", "e5");
    await move("g1", "f3");
    await reply("b8", "c6");
    await move("f1", "c4");
    await reply("f8", "c5");
    await move("d2", "d3");
    const fresh = await newGame();
    assert.equal(fresh.status, "playing");
    const games = await adaptiveGames();
    assert.equal(games.length, 1);
    assert.equal(games[0].result, "loss");
    assert.equal(games[0].reason, "abandoned");
  });

  it("steps down after two abandoned games in a row", async () => {
    seedProfilePeak(path.join(dir, "player_profile.db"), 1400, 20);
    for (let game = 0; game < 2; game += 1) {
      await newGame({ opponent: "maia-adaptive", maiaRating: 1500 });
      await move("e2", "e4");
      await reply("e7", "e5");
      await move("g1", "f3");
      await reply("b8", "c6");
      await move("f1", "c4");
      await reply("f8", "c5");
      await move("d2", "d3");
      await store.waitForProfile();
      const state = await newGame({ opponent: "maia-adaptive", maiaRating: 1500 });
      assert.equal(state.adaptiveLevel, game === 0 ? 1400 : 1300);
    }
    const summary = await store.getProfile();
    assert.equal(summary.adaptive.adjustment, -100);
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
