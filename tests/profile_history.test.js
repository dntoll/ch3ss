// REQ: profile_history - förmåga över tid: rating som huvudkurva plus en
// valbar skill-kurva under Spelarprofilen, en punkt per parti, gles data
// som lucka. Historiken byggs serversidan från redan lagrade rena drag
// utan nya engine-anrop.
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { buildHistory, estimateRating } = require("../server/profile.js");

function levelsFor(peak, high = 0.5, low = 0.05) {
  const { MAIA_LEVELS } = require("../server/profile.js");
  return Object.fromEntries(MAIA_LEVELS.map((level) => [level, level === peak ? high : low]));
}

function tagRow(id, game, skill, success, peak = 1600) {
  const tags = {
    pjassakerhet: { occasion: false, success: false },
    se_hot: { occasion: false, success: false },
    se_materialvinst: { occasion: false, success: false },
    se_matt: { occasion: false, success: false },
    precision: { occasion: false, success: false },
  };
  tags[skill] = { occasion: true, success };
  return {
    id,
    sessionId: "s",
    gameIndex: game,
    createdAt: id * 1000,
    maiaLevels: levelsFor(peak),
    tags,
  };
}

describe("profile history", () => {
  it("ger en punkt per parti med kumulativ rating och skill-andel", () => {
    const rows = [];
    for (let i = 0; i < 25; i++) {
      rows.push(tagRow(i + 1, 0, "precision", i % 2 === 0));
    }
    for (let i = 0; i < 25; i++) {
      rows.push(tagRow(26 + i, 1, "precision", true));
    }
    const history = buildHistory(rows);
    assert.equal(history.length, 2);
    assert.equal(history[0].game, 1);
    assert.equal(history[0].moves, 25);
    assert.equal(history[1].game, 2);
    assert.equal(history[1].moves, 50);
    // Samma rating som estimateRating över samma kumulativa drag.
    assert.deepEqual(
      { rating: history[1].rating, uncertainty: history[1].uncertainty },
      (({ rating, uncertainty }) => ({ rating, uncertainty }))(estimateRating(rows)),
    );
    // Kumulativ precision: (13 + 25) / 50.
    assert.ok(Math.abs(history[1].skills.precision - 38 / 50) < 1e-9);
  });

  it("visar lucka (null) vid gles data i stället för noll", () => {
    const rows = [];
    for (let i = 0; i < 5; i++) {
      rows.push(tagRow(i + 1, 0, "precision", true));
    }
    const history = buildHistory(rows);
    assert.equal(history.length, 1);
    // Under 20 drag: ingen rating ännu.
    assert.equal(history[0].rating, null);
    assert.equal(history[0].uncertainty, null);
    // Under 10 tillfällen: ingen skill-andel ännu.
    assert.equal(history[0].skills.precision, null);
    assert.equal(history[0].skills.se_matt, null);
  });

  it("returnerar tom historik utan rena drag", () => {
    assert.deepEqual(buildHistory([]), []);
  });

  it("följer med i profilen över lagrade partier", async () => {
    const { createProfiler } = require("../server/profile.js");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "chess-profile-history-"));
    const stockfish = {
      async analyse() {
        return { score: { cp: 0, mate: null }, best: null, lines: [] };
      },
    };
    const maia = {
      async analyse() {
        return { probs: [] };
      },
    };
    const profiler = createProfiler({ dbPath: path.join(dir, "profile.db"), engines: { stockfish, maia } });
    try {
      for (const gameIndex of [0, 1]) {
        profiler.recordMove({
          sessionId: "s",
          gameIndex,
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
          createdAt: (gameIndex + 1) * 1000,
          thinkMs: 0,
          flags: {},
          coachShown: false,
        });
      }
      await profiler.processQueue();
      const profile = profiler.getProfile();
      assert.equal(profile.cleanMoves, 2);
      assert.equal(profile.history.points.length, 2);
      assert.deepEqual(
        profile.history.points.map((point) => point.moves),
        [1, 2],
      );
      assert.deepEqual(
        profile.history.points.map((point) => point.rating),
        [null, null],
      );
    } finally {
      profiler.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("exposes history as { points, skillKeys } matching the client payload", async () => {
    const { createProfiler } = require("../server/profile.js");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "chess-profile-history-shape-"));
    const stockfish = {
      async analyse() {
        return { score: { cp: 0, mate: null }, best: null, lines: [] };
      },
    };
    const maia = {
      async analyse() {
        return { probs: [] };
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
        createdAt: 1000,
        thinkMs: 0,
        flags: {},
        coachShown: false,
      });
      await profiler.processQueue();
      const profile = profiler.getProfile();
      // REQ: profile_history - the client reads history.points, so the
      // server must expose that shape (not a bare array).
      assert.ok(Array.isArray(profile.history.points), "history.points is an array");
      assert.equal(profile.history.points.length, 1);
      assert.deepEqual(profile.history.skillKeys, [
        "pjassakerhet",
        "se_hot",
        "se_materialvinst",
        "se_matt",
        "precision",
      ]);
    } finally {
      profiler.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
