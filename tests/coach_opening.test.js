// REQ: opening_knowledge - the feedback prompt carries the commented
// move as an opening occasion: family, book fidelity and the
// engine-judged quality of a deviation. History facts only, never
// anything about the current position.
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const coach = require("../server/coach.js");

function input(overrides = {}) {
  return {
    fenBefore: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1",
    history: [{ san: "e4", from: "e2", to: "e4", piece: { type: "pawn", color: "white" }, captured: null }],
    openingBefore: "B00 · King's Pawn Game",
    move: {
      san: "e5",
      from: "e7",
      to: "e5",
      piece: { type: "pawn", color: "black" },
      captured: null,
      mover: "black",
      evalBefore: { cp: 20, mate: null },
      evalAfter: { cp: 25, mate: null },
      loss: 0,
      lossWp: 0,
      bestBefore: null,
      wasBest: true,
      gained: 0,
      leftHanging: [],
      lessDefended: [],
      createsPins: [],
      breaksPins: [],
      allowed: { captures: [], mateIn1: [], mateIn2: [] },
    },
    reply: null,
    ended: true,
    profile: null,
    level: 3,
    humanColor: "white",
    opponent: "classic",
    maiaRating: 1500,
    mode: "vs-computer",
    ...overrides,
  };
}

describe("opening knowledge in feedback", () => {
  it("names the family and praises a book move", () => {
    const prompt = coach.buildFeedbackPrompt(
      input({
        openingKnowledge: { familyName: "Italian Game", bookHit: true, lossCp: 5, verdict: "bra" },
      }),
    );
    assert.match(prompt, /# Öppningskunskap/);
    assert.match(prompt, /Öppningsfamilj: Italian Game/);
    assert.match(prompt, /Följde boken: ja/);
    assert.doesNotMatch(prompt, /Avvikelsen/);
  });

  it("judges a deviation with the engine quality", () => {
    const prompt = coach.buildFeedbackPrompt(
      input({
        openingKnowledge: { familyName: "Sicilian Defense", bookHit: false, lossCp: 320, verdict: "misstag" },
      }),
    );
    assert.match(prompt, /Öppningsfamilj: Sicilian Defense/);
    assert.match(prompt, /Följde boken: nej/);
    assert.match(prompt, /Avvikelsen/);
    assert.match(prompt, /svag/);
  });

  it("calls a small-loss deviation good instead of correcting it", () => {
    const prompt = coach.buildFeedbackPrompt(
      input({
        openingKnowledge: { familyName: "Sicilian Defense", bookHit: false, lossCp: 20, verdict: "bra" },
      }),
    );
    assert.match(prompt, /Följde boken: nej/);
    assert.match(prompt, /bra/);
  });

  it("omits the section without opening knowledge", () => {
    const prompt = coach.buildFeedbackPrompt(input({ openingKnowledge: null }));
    assert.doesNotMatch(prompt, /# Öppningskunskap/);
  });
});
