// REQ: coach_teacher - the server builds the prompt from session data
// only: history, engine analysis, level and color.
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { createRequire } = require("node:module");

const coach = require("../server/coach.js");
const server = createRequire(__filename)("../server.js");

function post(url, body) {
  return new Promise((resolve) => {
    const handlers = {};
    const res = {
      status: 0,
      headers: {},
      payload: "",
      writeHead(status, headers) {
        res.status = status;
        res.headers = headers;
      },
      end(data) {
        res.payload = typeof data === "string" ? data : String(data);
        resolve(res);
      },
    };
    server.requestHandler(
      {
        method: "POST",
        url,
        on(event, callback) {
          handlers[event] = callback;
        },
      },
      res,
    );
    handlers["data"](Buffer.from(JSON.stringify(body)));
    handlers["end"]();
  });
}

function input(overrides = {}) {
  return {
    fen: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1",
    history: [{ san: "e4", from: "e2", to: "e4", piece: { type: "pawn", color: "white" } }],
    stockfish: {
      score: { cp: 35, mate: null },
      best: { from: "e7", to: "e5" },
      lines: [{ multipv: 1, depth: 12, score: { cp: 35, mate: null }, pv: ["e7e5", "g1f3"] }],
    },
    bestMove: { san: "e5", from: "e7", to: "e5" },
    bestLine: [
      { san: "e5", from: "e7", to: "e5" },
      { san: "Nf3", from: "g1", to: "f3" },
    ],
    bestDetail: null,
    maia: { probs: [{ san: "e5", move: "e7e5", from: "e7", to: "e5", probability: 0.45 }] },
    recents: [],
    level: 3,
    humanColor: "white",
    opponent: "stockfish",
    maiaRating: 1500,
    mode: "vs-computer",
    facts: {
      hanging: { white: [], black: [] },
      unprotected: { white: [], black: [] },
      pins: [],
      threats: { white: [], black: [] },
      overload: { white: [], black: [] },
    },
    ...overrides,
  };
}

describe("coach prompt", () => {
  it("explains the position, history, engines, and the teacher role", () => {
    const prompt = coach.buildCoachPrompt(input());
    assert.match(prompt, /schacklärare/i);
    assert.match(prompt, /Svara på svenska/i);
    assert.ok(prompt.includes("rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1"));
    assert.ok(prompt.includes("e4 (bonde e2→e4)"));
    assert.ok(prompt.includes("1500"));
    assert.ok(prompt.includes("e5 (bonde e7→e5)"));
    assert.ok(!prompt.includes("e7e5"), "ingen LAN i bästa linjen");
    assert.ok(!prompt.includes("g1f3"), "ingen LAN i bästa linjen");
    assert.match(prompt, /Bästa linjen/);
    assert.match(prompt, /Maia/);
    assert.match(prompt, /Aktuell Stockfish-utvärdering.*\+0\.35/);
  });

  it("handles empty history and missing analysis", () => {
    const prompt = coach.buildCoachPrompt(
      input({ history: [], stockfish: null, maia: null, recents: [], facts: null, bestMove: null, bestLine: [], bestDetail: null }),
    );
    assert.match(prompt, /inga drag spelade ännu/i);
    assert.match(prompt, /ingen utvärdering/i);
  });
});

describe("legacy coach endpoint", () => {
  it("points at the session endpoint with 410", async () => {
    const res = await post("/api/coach", { fen: "x" });
    assert.equal(res.status, 410);
    assert.match(res.payload, /sessions\/:id\/coach/);
  });
});

// REQ: coach_teacher - prompten byggs med vitt perspektiv, svenska
// dragbeskrivningar, analysfakta och klartext i stället för etiketter.
const TARGET_FEN = "rnb1k1r1/pp3pp1/3pp3/1P5p/2P4P/P1BQ1N2/5PP1/3RK2R w K - 0 1";

function targetInput(overrides = {}) {
  return {
    fen: TARGET_FEN,
    turn: "w",
    history: [],
    stockfish: {
      score: { cp: 120, mate: null },
      best: { from: "d3", to: "h7" },
      lines: [{ multipv: 1, depth: 10, score: { cp: 120, mate: null }, pv: ["d3h7"] }],
    },
    bestMove: { san: "Qh7", from: "d3", to: "h7" },
    bestLine: [{ san: "Qh7", from: "d3", to: "h7" }],
    bestDetail: {
      san: "Qh7",
      from: "d3",
      to: "h7",
      capture: null,
      attacks: [
        { square: "g8", type: "rook", color: "black" },
        { square: "g7", type: "pawn", color: "black" },
      ],
      protects: [],
      isCheck: false,
      isMate: false,
    },
    maia: { probs: [{ move: "d3h7", from: "d3", to: "h7", probability: 0.35 }] },
    recents: [],
    level: 2,
    humanColor: "white",
    opponent: "classic",
    maiaRating: 1500,
    mode: "vs-computer",
    facts: {
      hanging: { white: [], black: ["d6"] },
      unprotected: { white: [], black: ["g8", "h5"] },
      pins: [],
      threats: { white: [{ san: "Qxd6", from: "d3", to: "d6" }], black: [] },
      overload: { white: [], black: [] },
    },
    ...overrides,
  };
}

describe("coach prompt underlag", () => {
  it("säger att vit drar, att d3 är en dam och att Rg8 saknar skydd", () => {
    const prompt = coach.buildCoachPrompt(targetInput());
    assert.match(prompt, /vit drar/i);
    assert.ok(prompt.includes("d3") && prompt.includes("dam"), "d3 ska beskrivas som dam");
    assert.ok(prompt.includes("g8") && prompt.includes("saknar skydd"), "Rg8 ska sakna skydd");
  });

  it("normaliserar alla värderingar till vits perspektiv i ord", () => {
    const prompt = coach.buildCoachPrompt(
      targetInput({
        fen: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1",
        stockfish: {
          score: { cp: 35, mate: null },
          best: { from: "e7", to: "e5" },
          lines: [],
        },
        bestMove: { san: "e5", from: "e7", to: "e5" },
        bestLine: [{ san: "e5", from: "e7", to: "e5" }],
        bestDetail: null,
        maia: null,
        facts: null,
        recents: [
          {
            san: "e4",
            from: "e2",
            to: "e4",
            analysis: { stockfish: { score: { cp: -200, mate: null } }, maia: null },
          },
        ],
      }),
    );
    assert.ok(!prompt.includes("the mover"), "ingen 'the mover'");
    assert.match(prompt, /liten fördel för vit/);
    assert.match(prompt, /klar fördel för svart/);
    assert.match(prompt, /\+0\.35/);
  });

  it("beskriver matt ur vits perspektiv i ord", () => {
    const whiteMates = coach.buildCoachPrompt(
      targetInput({ stockfish: { score: { cp: 0, mate: 3 }, best: null, lines: [] }, bestMove: null, bestLine: [], bestDetail: null, maia: null, facts: null }),
    );
    assert.match(whiteMates, /vit sätter matt i 3/);
    const blackMates = coach.buildCoachPrompt(
      targetInput({ stockfish: { score: { cp: 0, mate: -2 }, best: null, lines: [] }, bestMove: null, bestLine: [], bestDetail: null, maia: null, facts: null }),
    );
    assert.match(blackMates, /svart sätter matt i 2/);
  });

  it("härleder sidan som drar från FEN, inte från turn", () => {
    const prompt = coach.buildCoachPrompt(targetInput({ turn: "b" }));
    assert.match(prompt, /vit drar/i);
    assert.ok(!prompt.includes("svart drar"), "FEN säger vit drar trots turn=b");
  });

  it("anger alla drag i SAN med pjäsnamn och rutor, ingen LAN", () => {
    const prompt = coach.buildCoachPrompt(
      targetInput({
        history: [
          { san: "e4", from: "e2", to: "e4", piece: { type: "pawn", color: "white" } },
          { san: "Nf6", from: "g8", to: "f6", piece: { type: "knight", color: "black" } },
        ],
      }),
    );
    assert.ok(prompt.includes("Dh7 (dam d3→h7)"), "bästa draget i SAN med pjäsnamn");
    assert.ok(prompt.includes("e4 (bonde e2→e4)"), "historik i SAN med pjäsnamn");
    assert.ok(prompt.includes("Sf6 (springare g8→f6)"), "engelsk N blir svensk S");
    assert.ok(prompt.includes("Dxd6 (dam d3→d6)"), "hot i SAN med pjäsnamn");
    for (const lan of ["d3h7", "e2e4", "g8f6", "d3d6", "e7e5"]) {
      assert.ok(!prompt.includes(lan), `ingen LAN (${lan})`);
    }
  });

  it("ersätter level och classic med rating och motståndartyp i klartext", () => {
    const prompt = coach.buildCoachPrompt(targetInput());
    assert.ok(!prompt.includes("level 2"), "ingen intern nivåetikett");
    assert.ok(!prompt.includes("classic"), "ingen intern motståndaretikett");
    assert.ok(!prompt.includes("the mover"), "ingen 'the mover'");
    assert.match(prompt, /1500/);
    assert.match(prompt, /klassisk dator/);
  });

  it("benämner stockfish- och maia-motståndare i klartext", () => {
    const sf = coach.buildCoachPrompt(targetInput({ opponent: "stockfish" }));
    assert.match(sf, /Stockfish/);
    assert.ok(!sf.includes("classic"));
    const maia = coach.buildCoachPrompt(targetInput({ opponent: "maia" }));
    assert.match(maia, /Maia/);
  });
});

// REQ: coach_teacher - faktaunderlaget härleds från ställningen (utan att
// ändra analysmodulen): oskyddade pjäser via effektiva försvarare,
// angrepp via kontrollskiften för bästa draget.
const coachFacts = require("../server/coach_facts.js");

describe("coach facts derivation", () => {
  it("härleder oskyddad Rg8 och Qh7-angrepp för mål-FEN", async () => {
    const [{ parseFen }, model, positionPayload, san, diff, effective, squares] =
      await Promise.all([
        import("../src/analysis/fen.ts"),
        import("../src/model.ts"),
        import("../src/position_payload.ts"),
        import("../src/analysis/san.ts"),
        import("../src/analysis/diff.ts"),
        import("../src/analysis/effective.ts"),
        import("../src/analysis/squares.ts"),
      ]);
    const modules = { model, san, diff, effective, squares };
    const pos = parseFen(TARGET_FEN);
    const state = {
      board: pos.board,
      turn: pos.turn,
      castlingRights: pos.castlingRights,
      enPassantTarget: pos.enPassantTarget,
      status: "playing",
      past: [],
      lastMove: null,
      lastMoveSan: null,
    };
    const payload = positionPayload.buildPositionPayload(state);
    const current = {
      stockfish: {
        score: { cp: 120, mate: null },
        best: { from: "d3", to: "h7" },
        lines: [{ multipv: 1, depth: 10, score: { cp: 120, mate: null }, pv: ["d3h7"] }],
      },
      maia: { probs: [{ move: "d3h7", from: "d3", to: "h7", probability: 0.4 }] },
    };
    const facts = coachFacts.buildCoachFacts(modules, state, payload, current, [], []);
    assert.ok(facts.facts.unprotected.black.includes("g8"), "g8 saknar skydd");
    assert.ok(facts.facts.hanging.black.includes("d6"), "d6 hänger");
    assert.equal(facts.bestMove.san, "Qh7");
    assert.deepEqual(
      facts.bestDetail.attacks.map((attack) => attack.square).sort(),
      ["g7", "g8", "h5"],
    );
    const prompt = coach.buildCoachPrompt({
      fen: TARGET_FEN,
      history: facts.history,
      stockfish: current.stockfish,
      bestMove: facts.bestMove,
      bestLine: facts.bestLine,
      bestDetail: facts.bestDetail,
      maia: { probs: facts.maiaMoves },
      recents: facts.recents,
      facts: facts.facts,
      level: 2,
      humanColor: "white",
      opponent: "classic",
      maiaRating: 1500,
      mode: "vs-computer",
    });
    assert.match(prompt, /vit drar/i);
    assert.ok(prompt.includes("Dh7 (dam d3→h7)"));
    assert.ok(prompt.includes("torn g8") && prompt.includes("saknar skydd"));
    assert.ok(prompt.includes("bonde g7"));
    assert.ok(!prompt.includes("d3h7"), "ingen LAN");
  });
});
