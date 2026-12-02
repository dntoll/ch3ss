// REQ: adaptive_opponent - the adaptive level choice is a pure function
// of the profile anchor, the stored adjustment, the manual fallback
// rating and the challenge: deterministic, engine-free and unit-tested.
const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const adaptive = require("../server/adaptive.js");

describe("game result", () => {
  it("maps checkmate to win or loss and stalemate to draw", () => {
    assert.equal(adaptive.gameResult({ status: "playing", winner: null, humanColor: "white" }), null);
    assert.equal(adaptive.gameResult({ status: "checkmate", winner: "white", humanColor: "white" }), "win");
    assert.equal(adaptive.gameResult({ status: "checkmate", winner: "black", humanColor: "white" }), "loss");
    assert.equal(adaptive.gameResult({ status: "stalemate", winner: null, humanColor: "black" }), "draw");
  });
});

describe("nearest Maia level", () => {
  it("keeps grid levels and rounds ties up", () => {
    assert.equal(adaptive.nearestMaiaLevel(1400), 1400);
    assert.equal(adaptive.nearestMaiaLevel(600), 600);
    assert.equal(adaptive.nearestMaiaLevel(2600), 2600);
    assert.equal(adaptive.nearestMaiaLevel(700), 700);
    assert.equal(adaptive.nearestMaiaLevel(1350), 1400);
    assert.equal(adaptive.nearestMaiaLevel(1250), 1300);
  });

  it("clamps to 600..2600", () => {
    assert.equal(adaptive.nearestMaiaLevel(100), 600);
    assert.equal(adaptive.nearestMaiaLevel(599), 600);
    assert.equal(adaptive.nearestMaiaLevel(2601), 2600);
    assert.equal(adaptive.nearestMaiaLevel(5000), 2600);
  });
});

describe("chooseAdaptiveLevel", () => {
  it("uses the manual rating without an anchor and says so", () => {
    const picked = adaptive.chooseAdaptiveLevel({
      anchor: null,
      anchorMoves: 0,
      manualRating: 1400,
      adjustment: 0,
      challenge: "even",
    });
    assert.equal(picked.level, 1400);
    assert.equal(picked.anchor, null);
    assert.equal(picked.adjustment, 0);
    assert.equal(picked.tooLittleData, true);
  });

  it("rounds a non-grid manual rating to the nearest level", () => {
    const picked = adaptive.chooseAdaptiveLevel({
      anchor: null,
      anchorMoves: 3,
      manualRating: 1550,
      adjustment: 0,
      challenge: "even",
    });
    assert.equal(picked.level, 1600);
  });

  it("starts from the anchor with no adjustment", () => {
    const picked = adaptive.chooseAdaptiveLevel({
      anchor: 1400,
      anchorMoves: 64,
      manualRating: 1500,
      adjustment: 0,
      challenge: "even",
    });
    assert.deepEqual([picked.level, picked.anchor, picked.tooLittleData], [1400, 1400, false]);
  });

  it("shifts the challenge offset", () => {
    const base = { anchor: 1400, anchorMoves: 64, manualRating: 1500, adjustment: 0 };
    assert.equal(adaptive.chooseAdaptiveLevel({ ...base, challenge: "easier" }).level, 1300);
    assert.equal(adaptive.chooseAdaptiveLevel({ ...base, challenge: "even" }).level, 1400);
    assert.equal(adaptive.chooseAdaptiveLevel({ ...base, challenge: "harder" }).level, 1500);
  });

  it("adds the result adjustment and clamps the level to 600..2600", () => {
    const up = adaptive.chooseAdaptiveLevel({
      anchor: 2600,
      anchorMoves: 40,
      manualRating: 1500,
      adjustment: 100,
      challenge: "harder",
    });
    assert.equal(up.level, 2600);
    const down = adaptive.chooseAdaptiveLevel({
      anchor: 600,
      anchorMoves: 40,
      manualRating: 1500,
      adjustment: -100,
      challenge: "easier",
    });
    assert.equal(down.level, 600);
  });
});

describe("adjustmentAfterGame", () => {
  it("adds +100 for two straight wins and caps at +400", () => {
    let state = adaptive.adjustmentAfterGame({
      storedAnchor: 1400,
      storedAdjustment: 0,
      storedDecisiveSince: 1,
      gameAnchor: 1400,
      recentDecisive: ["win", "win"],
    });
    assert.deepEqual([state.anchor, state.adjustment], [1400, 100]);
    state = adaptive.adjustmentAfterGame({
      storedAnchor: 1400,
      storedAdjustment: 100,
      storedDecisiveSince: 1,
      gameAnchor: 1400,
      recentDecisive: ["win", "win"],
    });
    assert.equal(state.adjustment, 200);
    const capped = adaptive.adjustmentAfterGame({
      storedAnchor: 1400,
      storedAdjustment: 400,
      storedDecisiveSince: 1,
      gameAnchor: 1400,
      recentDecisive: ["win", "win"],
    });
    assert.equal(capped.adjustment, 400);
  });

  it("subtracts 100 for two straight losses and floors at -400", () => {
    const state = adaptive.adjustmentAfterGame({
      storedAnchor: 1200,
      storedAdjustment: -300,
      storedDecisiveSince: 1,
      gameAnchor: 1200,
      recentDecisive: ["loss", "loss"],
    });
    assert.equal(state.adjustment, -400);
  });

  it("leaves the adjustment alone without a decisive pair", () => {
    for (const recentDecisive of [[], ["win"], ["win", "loss"], ["loss", "win"]]) {
      const state = adaptive.adjustmentAfterGame({
        storedAnchor: 1400,
        storedAdjustment: 100,
        gameAnchor: 1400,
        recentDecisive,
      });
      assert.deepEqual([state.anchor, state.adjustment], [1400, 100]);
    }
  });

  it("resets the base adjustment when the anchor moves a full level", () => {
    const reset = adaptive.adjustmentAfterGame({
      storedAnchor: 1400,
      storedAdjustment: 100,
      storedDecisiveSince: 1,
      gameAnchor: 1600,
      recentDecisive: ["win", "loss"],
    });
    assert.deepEqual([reset.anchor, reset.adjustment, reset.decisiveSince], [1600, 0, 1]);
    const freshStreak = adaptive.adjustmentAfterGame({
      storedAnchor: 1400,
      storedAdjustment: 100,
      storedDecisiveSince: 0,
      gameAnchor: 1600,
      recentDecisive: ["win", "win"],
    });
    assert.deepEqual([freshStreak.anchor, freshStreak.adjustment, freshStreak.decisiveSince], [1600, 0, 1]);
  });

  it("needs two new decisive games after a step: V,V,V stays, V,V,V,V steps", () => {
    const first = adaptive.adjustmentAfterGame({
      storedAnchor: 1400, storedAdjustment: 0, storedDecisiveSince: 1,
      gameAnchor: 1400, recentDecisive: ["win", "win"],
    });
    assert.deepEqual([first.anchor, first.adjustment, first.decisiveSince], [1400, 100, 0]);
    const second = adaptive.adjustmentAfterGame({
      storedAnchor: 1400, storedAdjustment: 100, storedDecisiveSince: 0,
      gameAnchor: 1400, recentDecisive: ["win", "win"],
    });
    assert.deepEqual([second.anchor, second.adjustment, second.decisiveSince], [1400, 100, 1]);
    const third = adaptive.adjustmentAfterGame({
      storedAnchor: 1400, storedAdjustment: 100, storedDecisiveSince: 1,
      gameAnchor: 1400, recentDecisive: ["win", "win"],
    });
    assert.deepEqual([third.anchor, third.adjustment, third.decisiveSince], [1400, 200, 0]);
  });

  it("steps down again on V,V,F,F", () => {
    const up = adaptive.adjustmentAfterGame({
      storedAnchor: 1400, storedAdjustment: 0, storedDecisiveSince: 1,
      gameAnchor: 1400, recentDecisive: ["win", "win"],
    });
    assert.deepEqual([up.anchor, up.adjustment, up.decisiveSince], [1400, 100, 0]);
    const firstLoss = adaptive.adjustmentAfterGame({
      storedAnchor: 1400, storedAdjustment: 100, storedDecisiveSince: 0,
      gameAnchor: 1400, recentDecisive: ["loss", "win"],
    });
    assert.deepEqual(
      [firstLoss.anchor, firstLoss.adjustment, firstLoss.decisiveSince],
      [1400, 100, 1],
    );
    const secondLoss = adaptive.adjustmentAfterGame({
      storedAnchor: 1400, storedAdjustment: 100, storedDecisiveSince: 1,
      gameAnchor: 1400, recentDecisive: ["loss", "loss"],
    });
    assert.deepEqual(
      [secondLoss.anchor, secondLoss.adjustment, secondLoss.decisiveSince],
      [1400, 0, 0],
    );
  });

  it("treats a missing streak count as a fresh streak", () => {
    const state = adaptive.adjustmentAfterGame({
      storedAnchor: 1400,
      storedAdjustment: 100,
      gameAnchor: 1400,
      recentDecisive: ["win", "win"],
    });
    assert.deepEqual([state.anchor, state.adjustment, state.decisiveSince], [1400, 100, 1]);
  });

  it("does not count a win with undo toward the streak or the step", () => {
    const state = adaptive.adjustmentAfterGame({
      storedAnchor: 1400,
      storedAdjustment: 0,
      storedDecisiveSince: 1,
      gameAnchor: 1400,
      recentDecisive: ["win", "win"],
      countsTowardStreak: false,
    });
    assert.deepEqual([state.anchor, state.adjustment, state.decisiveSince], [1400, 0, 1]);
  });

  it("leaves games without an anchor alone", () => {
    // Draws never reach this function: the caller only steps on decisive
    // games (see maybeRecordAdaptiveResult in server/sessions.js).
    const noAnchor = adaptive.adjustmentAfterGame({
      storedAnchor: null,
      storedAdjustment: 0,
      gameAnchor: null,
      recentDecisive: ["win", "win"],
    });
    assert.deepEqual([noAnchor.anchor, noAnchor.adjustment, noAnchor.decisiveSince], [null, 0, 0]);
  });

  it("ignores draws and games without an anchor", () => {
    const draw = adaptive.adjustmentAfterGame({
      storedAnchor: 1400,
      storedAdjustment: 0,
      gameAnchor: 1400,
      recentDecisive: ["draw", "win"],
    });
    assert.equal(draw.adjustment, 0);
    const noAnchor = adaptive.adjustmentAfterGame({
      storedAnchor: null,
      storedAdjustment: 0,
      gameAnchor: null,
      recentDecisive: ["win", "win"],
    });
    assert.deepEqual([noAnchor.anchor, noAnchor.adjustment], [null, 0]);
  });
});

describe("adaptive store", () => {
  let dir;
  let store;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "chess-adaptive-"));
    store = adaptive.createAdaptiveStore(path.join(dir, "adaptive.db"));
  });

  afterEach(() => {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("starts with a null anchor and zero adjustment", () => {
    assert.deepEqual(store.getState(), { anchor: null, adjustment: 0, decisiveSince: 0 });
    assert.deepEqual(store.recentGames(20), []);
  });

  it("stores results and lists them newest first", () => {
    store.recordResult({
      sessionId: "s1",
      gameIndex: 1,
      result: "loss",
      level: 1400,
      anchor: 1400,
      adjustment: 0,
      challenge: "even",
      plies: 24,
      endedAt: 1000,
    });
    store.recordResult({
      sessionId: "s1",
      gameIndex: 2,
      result: "win",
      level: 1400,
      anchor: 1400,
      adjustment: 0,
      challenge: "even",
      plies: 31,
      endedAt: 2000,
    });
    const games = store.recentGames(20);
    assert.equal(games.length, 2);
    assert.equal(games[0].result, "win");
    assert.equal(games[1].result, "loss");
    assert.equal(games[0].level, 1400);
    assert.equal(games[0].plies, 31);
    assert.deepEqual(store.recentGames(1).map((game) => game.result), ["win"]);
  });

  it("stores the reason and the undo flag with the result", () => {
    store.recordResult({
      sessionId: "s1", gameIndex: 1, result: "loss", level: 1300, anchor: 1400, adjustment: 0,
      challenge: "even", plies: 30, endedAt: 1000, reason: "resigned", withUndo: true,
    });
    const [game] = store.recentGames(20);
    assert.equal(game.result, "loss");
    assert.equal(game.reason, "resigned");
    assert.equal(game.withUndo, true);
  });

  it("keeps wins with undo out of the streak pair but counts undo losses", () => {
    store.recordResult({
      sessionId: "s1", gameIndex: 1, result: "loss", level: 1400, anchor: 1400, adjustment: 0,
      challenge: "even", plies: 30, endedAt: 1000 });
    store.recordResult({
      sessionId: "s1", gameIndex: 2, result: "win", level: 1400, anchor: 1400, adjustment: 0,
      challenge: "even", plies: 22, endedAt: 2000, withUndo: true });
    store.recordResult({
      sessionId: "s1", gameIndex: 3, result: "loss", level: 1400, anchor: 1400, adjustment: 0,
      challenge: "even", plies: 34, endedAt: 3000, withUndo: true });
    assert.deepEqual(store.recentDecisive(1400, 10), ["loss", "loss"]);
  });

  it("lists only decisive results for an anchor, newest first", () => {
    store.recordResult({
      sessionId: "s1", gameIndex: 1, result: "win", level: 1200, anchor: 1200, adjustment: 0, challenge: "even", plies: 20, endedAt: 1000 });
    store.recordResult({
      sessionId: "s1", gameIndex: 2, result: "draw", level: 1200, anchor: 1200, adjustment: 0, challenge: "even", plies: 40, endedAt: 2000 });
    store.recordResult({
      sessionId: "s1", gameIndex: 3, result: "loss", level: 1400, anchor: 1400, adjustment: 0, challenge: "even", plies: 30, endedAt: 3000 });
    store.recordResult({
      sessionId: "s1", gameIndex: 4, result: "win", level: 1200, anchor: 1200, adjustment: 0, challenge: "even", plies: 22, endedAt: 4000 });
    assert.deepEqual(store.recentDecisive(1200, 10), ["win", "win"]);
    assert.deepEqual(store.recentDecisive(1400, 10), ["loss"]);
    assert.deepEqual(store.recentDecisive(1200, 1), ["win"]);
  });

  it("rejects unknown results", () => {
    assert.throws(
      () =>
        store.recordResult({
      sessionId: "s1", gameIndex: 1, result: "resign", level: 1400, anchor: 1400, adjustment: 0, challenge: "even", plies: 10, endedAt: 1 }),
      /result/,
    );
  });

  it("round-trips the tuning state", () => {
    store.setState({ anchor: 1600, adjustment: -100, decisiveSince: 1 });
    assert.deepEqual(store.getState(), { anchor: 1600, adjustment: -100, decisiveSince: 1 });
  });
});

describe("summarizeAdaptive", () => {
  function profile(overrides = {}) {
    return {
      cleanMoves: 64,
      ratingEstimate: { rating: 1400, uncertainty: 120, moves: 64 },
      skills: {},
      ...overrides,
    };
  }

  it("reports too little data without an anchor", () => {
    const summary = adaptive.summarizeAdaptive({
      profile: profile({ cleanMoves: 5, ratingEstimate: { rating: null, uncertainty: null, moves: 5 } }),
      stored: { anchor: null, adjustment: 0 },
      recentGames: [],
    });
    assert.equal(summary.tooLittleData, true);
    assert.equal(summary.anchor, null);
    assert.deepEqual(summary.games, []);
    assert.ok(summary.explanation.some((line) => line.includes("färre än 20 rena drag")));
    assert.ok(summary.explanation.some((line) => line.includes("manuell Maia-rating")));
  });

  it("explains the anchor, adjustment, and next levels in plain words", () => {
    const summary = adaptive.summarizeAdaptive({
      profile: profile(),
      stored: { anchor: 1400, adjustment: 100 },
      recentGames: [
        { level: 1400, result: "win", plies: 30, endedAt: 3000 },
        { level: 1400, result: "win", plies: 28, endedAt: 2000 },
        { level: 1400, result: "loss", plies: 40, endedAt: 1000 },
      ],
    });
    assert.equal(summary.tooLittleData, false);
    assert.equal(summary.anchor, 1400);
    assert.equal(summary.anchorMoves, 64);
    assert.equal(summary.adjustment, 100);
    assert.deepEqual(summary.nextLevels, { easier: 1400, even: 1500, harder: 1600 });
    const text = summary.explanation.join("\n");
    assert.match(text, /Ankare: ~1400 \(64 rena drag\)/);
    assert.match(text, /\+100/);
    assert.match(text, /vinst, vinst/);
    assert.match(text, /Lättare 1400/);
    assert.ok(!text.includes("maia-adaptive"), "no internal opponent key");
    assert.ok(!text.includes("easier"), "no internal challenge key");
  });

  it("names how a game ended in plain words", () => {
    const summary = summarizeWith([
      { level: 1300, result: "loss", reason: "resigned", withUndo: true, plies: 30, endedAt: 3000 },
      { level: 1300, result: "loss", reason: "abandoned", withUndo: false, plies: 12, endedAt: 2000 },
      { level: 1300, result: "win", reason: null, withUndo: true, plies: 40, endedAt: 1000 },
    ]);
    const text = summary.explanation.join("\n");
    assert.match(text, /förlust \(uppgivet, med ångra\)/);
    assert.match(text, /förlust \(avbrutet\)/);
    assert.match(text, /vinst \(med ångra\)/);
    const [first, second, third] = summary.games;
    assert.equal(first.reason, "resigned");
    assert.equal(first.withUndo, true);
    assert.equal(second.reason, "abandoned");
    assert.equal(third.withUndo, true);
    function summarizeWith(games) {
      return adaptive.summarizeAdaptive({
        profile: profile(),
        stored: { anchor: 1400, adjustment: 100, decisiveSince: 1 },
        recentGames: games,
      });
    }
  });

  it("resets the shown adjustment when the anchor moved", () => {
    const summary = adaptive.summarizeAdaptive({
      profile: profile({ cleanMoves: 80, ratingEstimate: { rating: 1600, uncertainty: 100, moves: 80 } }),
      stored: { anchor: 1400, adjustment: 100 },
      recentGames: [],
    });
    assert.equal(summary.adjustment, 0);
    assert.deepEqual(summary.nextLevels, { easier: 1500, even: 1600, harder: 1700 });
  });

  it("caps the game list at 20", () => {
    const games = Array.from({ length: 25 }, (_, index) => ({
      level: 1400,
      result: index % 2 === 0 ? "win" : "loss",
      plies: 30,
      endedAt: index,
    }));
    const summary = adaptive.summarizeAdaptive({ profile: profile(), stored: { anchor: 1400, adjustment: 0 }, recentGames: games });
    assert.equal(summary.games.length, 20);
  });
});
