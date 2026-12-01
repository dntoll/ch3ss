// REQ: coach_hint - the two hint levels share the facts but not the
// instructions, cache keys, or log identity. Level 1 never names a
// piece, square, or move.
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const coach = require("../server/coach.js");

function input(overrides = {}) {
  return {
    fen: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1",
    history: [{ san: "e4", from: "e2", to: "e4", piece: { type: "pawn", color: "white" } }],
    stockfish: {
      score: { cp: 35, mate: null },
      best: { from: "e7", to: "e5" },
      lines: [{ multipv: 1, depth: 12, score: { cp: 35, mate: null }, pv: ["e7e5"] }],
    },
    bestMove: { san: "e5", from: "e7", to: "e5" },
    bestLine: [{ san: "e5", from: "e7", to: "e5" }],
    bestDetail: null,
    maia: { probs: [] },
    recents: [],
    facts: null,
    level: 3,
    humanColor: "white",
    opponent: "classic",
    maiaRating: 1500,
    mode: "vs-computer",
    ...overrides,
  };
}

describe("hint levels", () => {
  it("level 1 and 2 give different prompts", () => {
    const first = coach.buildHintPrompt(input(), 1);
    const second = coach.buildHintPrompt(input(), 2);
    assert.notEqual(first, second);
    assert.match(first, /allmän/);
    assert.match(second, /Mer tips|konkretare/i);
  });

  it("level 1 forbids piece, square, and move in the instruction", () => {
    const prompt = coach.buildHintPrompt(input(), 1);
    const instruction = prompt.split("# Spelaren")[0];
    assert.match(instruction, /pjäs/, "pieces are forbidden");
    assert.match(instruction, /ruta/, "squares are forbidden");
    assert.match(instruction, /drag/, "moves are forbidden");
    assert.match(instruction, /ALDRIG/, "a ban, not a suggestion");
  });

  it("level 2 may name a piece or a threat but never the whole move", () => {
    const prompt = coach.buildHintPrompt(input(), 2);
    const instruction = prompt.split("# Spelaren")[0];
    assert.match(instruction, /pjäs|hotat/, "piece or threat allowed");
    assert.match(instruction, /aldrig hela draget/, "the full move stays hidden");
  });

  it("keeps the shared prompt conventions and no internal keys", () => {
    for (const level of [1, 2]) {
      const prompt = coach.buildHintPrompt(input(), level);
      assert.ok(prompt.includes("e4 (bonde e2→e4)"), "history in Swedish SAN");
      assert.ok(!prompt.includes("level 3"), "no internal level label");
      assert.ok(!prompt.includes("classic"), "no internal opponent label");
      const withoutFen = prompt
        .split("\n")
        .filter((line) => !line.includes("FEN"))
        .join("\n");
      assert.ok(!/[a-h][1-8][a-h][1-8]/.test(withoutFen), "no LAN outside the FEN line");
    }
  });
});
