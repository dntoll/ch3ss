// REQ: coach_history - the coach sees its own two previous feedback texts
// so it can avoid repetition and build on earlier points. The section is
// quoted history only, the cache key follows it, and each text is
// truncated so the prompt stays bounded.
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const coach = require("../server/coach.js");

function feedbackInput(overrides = {}) {
  return {
    fenBefore: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1",
    fenNow: "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2",
    history: [{ san: "e4", from: "e2", to: "e4", piece: { type: "pawn", color: "white" }, captured: null }],
    move: {
      san: "e4",
      from: "e2",
      to: "e4",
      piece: { type: "pawn", color: "white" },
      captured: null,
      mover: "white",
      evalBefore: { cp: 20, mate: null },
      evalAfter: { cp: 25, mate: null },
      loss: 0,
      lossWp: 1,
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
    profile: { cleanMoves: 0 },
    level: 3,
    humanColor: "white",
    opponent: "classic",
    maiaRating: 1100,
    mode: "vs-computer",
    ...overrides,
  };
}

describe("coach history section", () => {
  it("is omitted when there is no history", () => {
    const plain = coach.buildFeedbackPrompt(feedbackInput());
    assert.ok(!plain.includes("Tidigare coach"), "history section leaked into a history-free prompt");
    const withEmpty = coach.buildFeedbackPrompt(feedbackInput({ coachHistory: [] }));
    assert.equal(withEmpty, plain);
  });

  it("quotes one earlier text with a no-repetition instruction", () => {
    const prompt = coach.buildFeedbackPrompt(
      feedbackInput({ coachHistory: ["Bra tänkt med e4."] }),
    );
    assert.match(prompt, /Tidigare coach-kommentarer/);
    assert.match(prompt, /Bra tänkt med e4\./);
    assert.match(prompt, /[Uu]pprep/);
    assert.match(prompt, /Senast/);
  });

  it("lists two texts oldest first and marks the latest", () => {
    const prompt = coach.buildFeedbackPrompt(
      feedbackInput({ coachHistory: ["Första poängen.", "Andra poängen."] }),
    );
    const first = prompt.indexOf("Första poängen.");
    const second = prompt.indexOf("Andra poängen.");
    assert.ok(first !== -1 && second !== -1 && first < second, "history order wrong");
    const latestMark = prompt.lastIndexOf("Senast");
    assert.ok(latestMark !== -1 && latestMark < second, "latest text not marked as latest");
  });

  it("truncates each text to about 500 characters", () => {
    const long = `x${"å".repeat(600)}`;
    const prompt = coach.buildFeedbackPrompt(feedbackInput({ coachHistory: [long] }));
    const section = prompt.slice(prompt.indexOf("Tidigare coach-kommentarer"));
    assert.ok(section.length < 900, `history section too long: ${section.length}`);
    assert.ok(!section.includes("å".repeat(600)), "long history text was not truncated");
  });

  it("keeps the history section out of hint prompts", () => {
    assert.equal(typeof coach.buildHintPrompt, "function");
    const hintInput = {
      fen: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1",
      history: [],
      level: 3,
      humanColor: "white",
      opponent: "classic",
      maiaRating: 1100,
      mode: "vs-computer",
      profile: { cleanMoves: 0 },
      coachHistory: ["Bra tänkt med e4."],
    };
    for (const level of [1, 2]) {
      const prompt = coach.buildHintPrompt(hintInput, level);
      assert.ok(!prompt.includes("Bra tänkt med e4."), `hint level ${level} leaked coach history`);
    }
  });
});
