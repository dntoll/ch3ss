// REQ: coach_feedback - the post-move feedback prompt only ever sees the
// position before the player's move, the move, and the opponent's reply.
// Nothing about the current position may reach it.
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const coach = require("../server/coach.js");

function moveFacts(overrides = {}) {
  return {
    san: "Sf3",
    from: "g1",
    to: "f3",
    piece: { type: "knight", color: "white" },
    captured: null,
    mover: "white",
    evalBefore: { cp: 30, mate: null },
    evalAfter: { cp: -60, mate: null },
    loss: 90,
    lossWp: 12,
    bestBefore: { san: "d4", from: "d2", to: "d4" },
    wasBest: false,
    gained: 0,
    leftHanging: ["g5"],
    lessDefended: [],
    createsPins: [],
    breaksPins: [],
    allowed: {
      captures: [{ san: "Hxg5", from: "h4", to: "g5", gain: 1 }],
      mateIn1: [],
      mateIn2: [],
    },
    ...overrides,
  };
}

function input(overrides = {}) {
  return {
    fenBefore: "rnbqkbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 1",
    history: [{ san: "e4", from: "e2", to: "e4", piece: { type: "pawn", color: "white" }, captured: null }],
    move: moveFacts(),
    reply: {
      san: "Hxg5",
      from: "h4",
      to: "g5",
      piece: { type: "pawn", color: "black" },
      captured: { type: "knight", color: "white" },
      mover: "black",
      gained: 3,
      exploited: true,
      exploitedSquare: "g5",
      exploitedPiece: { type: "knight", color: "white" },
    },
    profile: {
      cleanMoves: 40,
      ratingEstimate: { rating: 1200, uncertainty: 150, moves: 40 },
      skills: {
        pjassakerhet: { occasions: 30, successes: 9, rate: 0.3, recentRate: 0.25, recentN: 20 },
      },
    },
    level: 3,
    humanColor: "white",
    opponent: "classic",
    maiaRating: 1500,
    mode: "vs-computer",
    ...overrides,
  };
}

describe("feedback prompt", () => {
  it("comments the player's move, the better alternative, and the reply", () => {
    const prompt = coach.buildFeedbackPrompt(input());
    assert.match(prompt, /misstag/);
    assert.match(prompt, /motorns förstaval d4/);
    assert.match(prompt, /g5/);
    assert.match(prompt, /Hxg5/);
    assert.match(prompt, /Spelarprofil/);
    assert.match(prompt, /Pjässäkerhet/);
  });

  it("contains nothing about the current position", () => {
    const prompt = coach.buildFeedbackPrompt(input());
    for (const section of [
      "Möjligheter för",
      "Hot från",
      "Maia",
      "Bästa linjen",
      "Bästa draget",
      "# Pjässäkerhet",
      "Tidigare ställningar",
      "Aktuell Stockfish",
      "Röntgen",
      "Mänskliga drag",
    ]) {
      assert.ok(!prompt.includes(section), `current-position section leaked: ${section}`);
    }
    assert.ok(!prompt.includes("level 3"), "ingen intern nivåetikett");
    assert.ok(!prompt.includes("classic"), "ingen intern motståndaretikett");
  });

  it("names a weak skill only with enough data, never as a live occasion", () => {
    const thin = coach.buildFeedbackPrompt(
      input({
        profile: {
          cleanMoves: 5,
          ratingEstimate: { rating: null, uncertainty: null, moves: 5 },
          skills: {
            pjassakerhet: { occasions: 4, successes: 1, rate: 0.25, recentRate: 0.25, recentN: 4 },
          },
        },
      }),
    );
    assert.ok(!thin.includes("Pjässäkerhet"), "no skill claim without data");
    assert.ok(!thin.includes("Här finns"), "never a live occasion note");
    const prompt = coach.buildFeedbackPrompt(input());
    assert.ok(!prompt.includes("Här finns"), "never a live occasion note");
  });

  it("names an adaptive opponent as a plain fact, without internals", () => {
    const prompt = coach.buildFeedbackPrompt(input({ adaptive: { level: 1400, anchor: 1400 } }));
    assert.ok(prompt.includes("Motståndare: anpassad Maia (vald nivå 1400)."), "adaptive fact shown");
    assert.ok(!prompt.includes("maia-adaptive"), "no internal opponent key");
    assert.ok(!prompt.includes("easier"), "no internal challenge key");
    const manual = coach.buildFeedbackPrompt(input({ adaptive: null }));
    assert.ok(manual.includes("Motståndare: klassisk dator"), "manual opponent unchanged");
  });

  // REQ: mixed_opponent
  it("names the mixed opponent instead of the classic fallback", () => {
    const prompt = coach.buildFeedbackPrompt(input({ opponent: "mixed" }));
    assert.ok(prompt.includes("Motståndare: Mixed (alla tre modellerna)"), "mixed fact shown");
  });
});

// REQ: opening_names - feedback names only the opening before the
// player's move, never the current one, and stays byte-identical with
// the toggle off.
describe("feedback opening section", () => {
  it("names the opening before the move, never the current one", () => {
    const prompt = coach.buildFeedbackPrompt(input({ openingBefore: "C50 · Italian Game" }));
    assert.match(prompt, /# Öppning/);
    assert.match(prompt, /Före draget: C50 · Italian Game/);
    assert.ok(!prompt.includes("Aktuell:"), "no current-position name");
  });

  it("names absence without leaking the current position", () => {
    const prompt = coach.buildFeedbackPrompt(input({ openingBefore: null }));
    assert.match(prompt, /Före draget: ingen/);
    assert.ok(!prompt.includes("Aktuell:"), "no current-position name");
  });

  it("stays byte-identical with the toggle off", () => {
    assert.equal(
      coach.buildFeedbackPrompt(input({ openingBefore: undefined })),
      coach.buildFeedbackPrompt(input()),
    );
  });
});

describe("feedback leak filter", () => {
  it("drops consequences that are still true in the current position", () => {
    const filtered = coach.filterFeedbackFacts(moveFacts(), {
      chanceSquares: ["e5"],
      oppThreatSquares: [],
      hangingSquares: ["g5"],
      oppMateNow: false,
    });
    assert.deepEqual(filtered.leftHanging, []);
    assert.deepEqual(filtered.allowed.captures, []);
    // The verdict itself survives the filter.
    assert.equal(filtered.lossWp, 12);
    assert.deepEqual(filtered.bestBefore, { san: "d4", from: "d2", to: "d4" });
  });

  it("keeps consequences the reply already settled", () => {
    const filtered = coach.filterFeedbackFacts(moveFacts(), {
      chanceSquares: [],
      oppThreatSquares: [],
      hangingSquares: [],
      oppMateNow: false,
    });
    assert.deepEqual(filtered.leftHanging, ["g5"]);
    assert.equal(filtered.allowed.captures.length, 1);
  });
});
