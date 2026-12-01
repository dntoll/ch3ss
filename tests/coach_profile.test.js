// REQ: player_profile - the "# Spelarprofil" prompt section: built
// server-side from the profile, with rating, strengths/weaknesses and
// current-position relevance, never leaking internal skill keys. The
// cache key changes when the profile changes.
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const coach = require("../server/coach.js");

const INTERNAL_KEYS = ["pjassakerhet", "se_hot", "se_materialvinst", "se_matt"];

function skill(overrides = {}) {
  return {
    occasions: 0,
    successes: 0,
    rate: null,
    recentRate: null,
    recentN: 0,
    examples: [],
    ...overrides,
  };
}

function profile(overrides = {}) {
  return {
    playerId: "default",
    cleanMoves: 0,
    avgLossCp: null,
    ratingEstimate: { rating: null, uncertainty: null, moves: 0, method: "Maia" },
    skills: {
      pjassakerhet: skill(),
      se_hot: skill(),
      se_materialvinst: skill(),
      se_matt: skill(),
      precision: skill(),
    },
    storage: "sqlite",
    ...overrides,
  };
}

function input(overrides = {}) {
  return {
    fen: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e3 0 1",
    history: [{ san: "e4", from: "e2", to: "e4", piece: { type: "pawn", color: "white" } }],
    stockfish: { score: { cp: 35, mate: null }, best: null, lines: [] },
    bestMove: null,
    bestLine: [],
    bestDetail: null,
    maia: { probs: [] },
    recents: [],
    level: 3,
    humanColor: "white",
    opponent: "classic",
    maiaRating: 1500,
    mode: "vs-computer",
    facts: null,
    profile: profile(),
    ...overrides,
  };
}

function assertNoKeys(prompt) {
  for (const key of INTERNAL_KEYS) {
    assert.ok(!prompt.includes(key), `no internal key ${key} in the prompt`);
  }
}

describe("coach profile section", () => {
  it("says too little data for an empty profile and claims nothing", () => {
    const prompt = coach.buildCoachPrompt(input());
    assert.ok(prompt.includes("# Spelarprofil"), "section exists");
    assert.ok(prompt.includes("För lite data"), "too little data");
    assert.ok(!prompt.includes("Styrka:"), "no strengths");
    assert.ok(!prompt.includes("Svaghet:"), "no weaknesses");
    assertNoKeys(prompt);
  });

  it("names strengths, weaknesses and current relevance in plain text", () => {
    const prompt = coach.buildCoachPrompt(
      input({
        profile: profile({
          cleanMoves: 30,
          ratingEstimate: { rating: 1600, uncertainty: 120, moves: 30, method: "Maia" },
          skills: {
            pjassakerhet: skill({ occasions: 30, successes: 24, rate: 0.8, recentRate: 0.8, recentN: 10 }),
            se_hot: skill({ occasions: 12, successes: 9, rate: 0.75, recentRate: 0.7, recentN: 10 }),
            se_materialvinst: skill({ occasions: 12, successes: 4, rate: 0.33, recentRate: 0.4, recentN: 10 }),
            se_matt: skill({ occasions: 4, successes: 4, rate: 1, recentRate: 1, recentN: 4 }),
            precision: skill({ occasions: 30, successes: 27, rate: 0.9, recentRate: 0.9, recentN: 10 }),
          },
        }),
        position: {
          chances: { checks: [], captures: [{ san: "exd5", gain: 1 }], mateIn1: [], mateIn2: [] },
          opponentThreats: { checks: [], captures: [], mateIn1: [], mateIn2: [] },
        },
      }),
    );
    assert.ok(prompt.includes("1600"), "rating estimate");
    assert.ok(prompt.includes("Styrka: Precision"), "strongest skill in plain text");
    assert.ok(prompt.includes("Svaghet: Se materialvinster"), "weakest skill in plain text");
    assert.ok(prompt.includes("30"), "clean move count");
    assert.ok(
      prompt.includes("Här finns ett lönsamt slag"),
      "relevance when a winning capture exists",
    );
    assert.ok(prompt.includes("missar i 6 av 10 fall"), "miss frequency from the recent share");
    assert.ok(!prompt.includes("Se matt"), "sparse skills stay out of strengths");
    assertNoKeys(prompt);
  });

  it("adapts to the profile in the instructions without inventing a level", () => {
    const prompt = coach.buildCoachPrompt(input());
    assert.ok(prompt.includes("Spelarprofilen"), "instructions use the profile");
  });

  it("changes the feedback cache key when the profile changes", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "chess-coach-cache-"));
    const logPath = path.join(dir, "coach.jsonl");
    const seen = [];
    const provider = {
      name: "fake",
      async complete(prompt) {
        seen.push(prompt);
        return "svar";
      },
    };
    const instance = coach.createCoach({ provider, logPath });
    try {
      // REQ: coach_feedback - the profile feeds the feedback cache key.
      const base = {
        sessionId: "s1",
        fenBefore: "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 1",
        fenNow: "rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 0 1",
        history: [],
        move: null,
        reply: null,
        profile: profile(),
        level: 3,
        humanColor: "white",
        opponent: "classic",
        maiaRating: 1500,
        mode: "vs-computer",
      };
      const first = await instance.feedback(base);
      assert.equal(first.debug.cached, false);
      const same = await instance.feedback({ ...base });
      assert.equal(same.debug.cached, true, "same profile hits the cache");
      const changed = await instance.feedback({
        ...base,
        profile: profile({ cleanMoves: 1 }),
      });
      assert.equal(changed.debug.cached, false, "changed profile misses the cache");
      assert.ok(!changed.debug.prompt.includes("pjassakerhet"));
      const logged = fs
        .readFileSync(logPath, "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
      assert.ok(logged.length >= 3);
      for (const entry of logged) assert.equal(entry.kind, "feedback");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
