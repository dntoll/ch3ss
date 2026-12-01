// REQ: player_profile - Maia rating estimate from stored per-move,
// per-level probabilities: argmax of mean log-likelihood with smoothing,
// uncertainty, move count, and no rating under 20 clean moves.
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { createProfiler, estimateRating, MAIA_LEVELS } = require("../server/profile.js");

function levelsFor(peak, high = 0.5, low = 0.05) {
  return Object.fromEntries(MAIA_LEVELS.map((level) => [level, level === peak ? high : low]));
}

describe("maia rating estimate", () => {
  it("picks the level with the highest mean log-likelihood", () => {
    const rows = Array.from({ length: 25 }, () => ({ maiaLevels: levelsFor(1600) }));
    const estimate = estimateRating(rows);
    assert.equal(estimate.rating, 1600);
    assert.equal(estimate.moves, 25);
    assert.ok(estimate.uncertainty < 150, `certain peak, got ${estimate.uncertainty}`);
  });

  it("reports no rating under 20 moves and counts the moves", () => {
    const estimate = estimateRating(Array.from({ length: 5 }, () => ({ maiaLevels: levelsFor(1600) })));
    assert.equal(estimate.rating, null);
    assert.equal(estimate.uncertainty, null);
    assert.equal(estimate.moves, 5);
  });

  it("smooths moves Maia does not list and tolerates missing levels", () => {
    const rows = Array.from({ length: 25 }, () => ({ maiaLevels: { 1600: 0.5 } }));
    const estimate = estimateRating(rows);
    assert.equal(estimate.rating, 1600);
    assert.equal(estimate.moves, 25);
  });

  it("excludes moves where every Maia level fails", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "chess-profile-maia-fail-"));
    const stockfish = {
      async analyse() {
        return { score: { cp: 0, mate: null }, best: null, lines: [] };
      },
    };
    const maia = {
      async analyse() {
        throw new Error("maia down");
      },
    };
    const profiler = createProfiler({ dbPath: path.join(dir, "profile.db"), engines: { stockfish, maia } });
    try {
      profiler.recordMove({
        sessionId: "s",
        gameIndex: 0,
        halfmove: 1,
        color: "white",
        fenBefore: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
        fenAfter: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1",
        from: "e2",
        to: "e4",
        san: "e4",
        opponent: "classic",
        aiLevel: 1,
        maiaRating: 1500,
        createdAt: Date.now(),
        thinkMs: 0,
        flags: {},
        coachShown: false,
      });
      await profiler.processQueue();
      const profile = profiler.getProfile();
      assert.equal(profile.cleanMoves, 1);
      assert.equal(profile.ratingEstimate.moves, 0);
      assert.equal(profile.ratingEstimate.rating, null);
    } finally {
      profiler.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("is uncertain on a flat posterior", () => {
    const flat = Object.fromEntries(MAIA_LEVELS.map((level) => [level, 0.1]));
    const rows = Array.from({ length: 25 }, () => ({ maiaLevels: flat }));
    const estimate = estimateRating(rows);
    assert.ok(estimate.uncertainty > 400, `flat posterior is uncertain, got ${estimate.uncertainty}`);
  });

  it("stores Maia levels per move in the background queue", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "chess-profile-maia-"));
    const stockfish = {
      async analyse() {
        return { score: { cp: 0, mate: null }, best: null, lines: [] };
      },
    };
    const maia = {
      async analyse(fen, opts) {
        void fen;
        const probability = opts?.elo === 1600 ? 0.5 : 0.05;
        return { probs: [{ move: "e2e4", from: "e2", to: "e4", probability }] };
      },
    };
    const profiler = createProfiler({ dbPath: path.join(dir, "profile.db"), engines: { stockfish, maia } });
    try {
      for (let i = 0; i < 20; i++) {
        profiler.recordMove({
          sessionId: "s",
          gameIndex: 0,
          halfmove: i + 1,
          color: "white",
          fenBefore: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
          fenAfter: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1",
          from: "e2",
          to: "e4",
          san: "e4",
          opponent: "classic",
          aiLevel: 1,
          maiaRating: 1500,
          createdAt: Date.now(),
          thinkMs: 0,
          flags: {},
          coachShown: false,
        });
      }
      await profiler.processQueue();
      const profile = profiler.getProfile();
      assert.equal(profile.cleanMoves, 20);
      assert.equal(profile.ratingEstimate.rating, 1600);
      assert.equal(profile.ratingEstimate.moves, 20);
    } finally {
      profiler.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
