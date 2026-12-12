// REQ: coach_game - the coach's setup and move choices: prompt contents
// and strict answer parsing. The LLM picks the human's color, the
// training opening and the learning focus (setup), and one engine or
// book candidate plus a comment, a watch-hint and board layers (move).
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const coach = require("../server/coach.js");

const CANDIDATES = [
  { lineKey: "e4 e5 Nf3", familyName: "Italienskt parti", color: "white", sans: ["e4", "e5", "Nf3"] },
  { lineKey: "e4 c5 Nf3", familyName: "Sicilianskt", color: "white", sans: ["e4", "c5", "Nf3"] },
];

function profile() {
  return {
    cleanMoves: 64,
    ratingEstimate: { rating: 1400, uncertainty: 80, moves: 64 },
    skills: {
      se_matt: { occasions: 20, successes: 4, recentN: 10, recentRate: 0.2 },
    },
  };
}

describe("coach setup prompt", () => {
  it("names the rating, the candidate lines and the JSON contract", () => {
    const prompt = coach.buildSetupPrompt({ profile: profile(), candidates: CANDIDATES });
    assert.match(prompt, /1400/);
    assert.match(prompt, /Italienskt parti/);
    assert.match(prompt, /Sicilianskt/);
    assert.match(prompt, /humanColor/);
    assert.match(prompt, /lineKey/);
    assert.match(prompt, /focus/);
  });

  it("parses a valid setup answer", () => {
    const answer = '{"humanColor": "black", "lineKey": "e4 c5 Nf3", "focus": "Se matt"}';
    assert.deepEqual(coach.parseSetupAnswer(answer, CANDIDATES), {
      humanColor: "black",
      lineKey: "e4 c5 Nf3",
      focus: "Se matt",
    });
  });

  it("rejects unknown colors, unknown lines and garbage", () => {
    assert.equal(
      coach.parseSetupAnswer('{"humanColor": "green", "lineKey": "e4 c5 Nf3"}', CANDIDATES),
      null,
    );
    assert.equal(
      coach.parseSetupAnswer('{"humanColor": "white", "lineKey": "e2 e4"}', CANDIDATES),
      null,
    );
    assert.equal(coach.parseSetupAnswer("Bra spelat!", CANDIDATES), null);
    assert.equal(coach.parseSetupAnswer("", CANDIDATES), null);
  });

  it("accepts a missing line (standard position) and a missing focus", () => {
    assert.deepEqual(coach.parseSetupAnswer('{"humanColor": "white"}', CANDIDATES), {
      humanColor: "white",
      lineKey: null,
      focus: "",
    });
  });
});

describe("coach move prompt", () => {
  const facts = {
    fen: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1",
    history: [{ san: "e4" }],
    level: 3,
    humanColor: "white",
    opponent: "classic",
    maiaRating: 1400,
    mode: "vs-computer",
    profile: profile(),
  };
  const moves = [
    { from: "c7", to: "c5", san: "c5" },
    { from: "e7", to: "e5", san: "e5" },
  ];

  it("names the candidates and the JSON contract", () => {
    const prompt = coach.buildMovePrompt({ ...facts, candidates: moves });
    assert.match(prompt, /c7/);
    assert.match(prompt, /c5/);
    assert.match(prompt, /"from"/);
    assert.match(prompt, /"comment"/);
    assert.match(prompt, /"watch"/);
    assert.match(prompt, /"layers"/);
  });

  it("parses a valid move answer and filters unknown layers", () => {
    const answer =
      '{"from": "e7", "to": "e5", "comment": "Jag tar centrum.", ' +
      '"watch": "Titta på e5-bonden.", "layers": ["pins", "cupcakes"]}';
    assert.deepEqual(coach.parseMoveAnswer(answer, moves), {
      from: "e7",
      to: "e5",
      comment: "Jag tar centrum.",
      watch: "Titta på e5-bonden.",
      layers: ["pins"],
    });
  });

  it("keeps the control layer as control tints", () => {
    const answer =
      '{"from": "e7", "to": "e5", "comment": "Jag tar centrum.", ' +
      '"watch": "Titta på e5-bonden.", "layers": ["control"]}';
    assert.deepEqual(coach.parseMoveAnswer(answer, moves), {
      from: "e7",
      to: "e5",
      comment: "Jag tar centrum.",
      watch: "Titta på e5-bonden.",
      layers: ["control"],
    });
    assert.deepEqual(coach.coachLayersToToggles(["control"]), {
      hints: true,
      showPins: false,
      showHanging: false,
      showThreats: false,
      showOverload: false,
    });
  });

  it("rejects moves outside the candidates and garbage", () => {
    assert.equal(
      coach.parseMoveAnswer('{"from": "d7", "to": "d5", "comment": "x", "watch": "y"}', moves),
      null,
    );
    assert.equal(coach.parseMoveAnswer("e5 är bra", moves), null);
  });

  // REQ: coach_game - the coach's own reply speaks as the opponent in
  // first person to the player ("Jag spelade ...", player is "du").
  it("asks for the coach reply in first person as the opponent", () => {
    const prompt = coach.buildMovePrompt({ ...facts, candidates: moves });
    assert.match(prompt, /jag-form/i);
    assert.match(prompt, /Jag spelade/);
    assert.match(prompt, /du/);
  });
});

// REQ: coach_game - both coach texts use Swedish notation.
describe("coach Swedish notation", () => {
  it("translates English piece letters to S/L/T/D, squares unchanged", () => {
    assert.equal(coach.swedishFreeText("Spela Nf3 eller Nc3."), "Spela Sf3 eller Sc3.");
    assert.equal(coach.swedishFreeText("Bb5 och Qh5, Rh1."), "Lb5 och Dh5, Th1.");
    assert.equal(coach.swedishFreeText("e4 tar plats i centrum."), "e4 tar plats i centrum.");
    assert.equal(coach.swedishFreeText("O-O är möjligt."), "O-O är möjligt.");
    assert.equal(coach.swedishFreeText("Nxf3+ vinner."), "Sxf3+ vinner.");
  });
});
