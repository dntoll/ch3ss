// REQ: coach_game - the coach never lights the whole-board control
// tints: hints/control layers are dropped from answers and toggles, and
// the move prompt only offers pins, hanging, threats and overload.
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const coach = require("../server/coach.js");

const MOVES = [
  { from: "e7", to: "e5", san: "e5" },
  { from: "c7", to: "c5", san: "c5" },
];

describe("coach never lights hints/control", () => {
  it("drops hints and control layers from a move answer", () => {
    const answer =
      '{"from": "e7", "to": "e5", "comment": "Jag tar centrum.", ' +
      '"watch": "Titta på e5.", "layers": ["hints", "control", "pins"]}';
    assert.deepEqual(coach.parseMoveAnswer(answer, MOVES), {
      from: "e7",
      to: "e5",
      comment: "Jag tar centrum.",
      watch: "Titta på e5.",
      layers: ["pins"],
    });
  });

  it("maps even legacy hints/control toggles to hints off", () => {
    assert.deepEqual(coach.coachLayersToToggles(["hints"]), {
      hints: false,
      showPins: false,
      showHanging: false,
      showThreats: false,
      showOverload: false,
    });
    assert.deepEqual(coach.coachLayersToToggles(["control"]), {
      hints: false,
      showPins: false,
      showHanging: false,
      showThreats: false,
      showOverload: false,
    });
  });

  it("never offers hints/control in the move prompt", () => {
    const prompt = coach.buildMovePrompt({
      fen: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1",
      history: [{ san: "e4" }],
      level: 3,
      humanColor: "white",
      opponent: "classic",
      maiaRating: 1400,
      mode: "vs-computer",
      profile: null,
      candidates: MOVES,
    });
    assert.ok(!prompt.includes('"hints"'), "prompt must not offer hints");
    assert.ok(!prompt.includes("control (samma"), "prompt must not offer control");
    assert.match(prompt, /pins/);
    assert.match(prompt, /aldrig.*hints/i);
  });
});
