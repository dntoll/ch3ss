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

  it("lists the three most human-like moves for the coach", () => {
    const prompt = coach.buildCoachPrompt(
      input({
        maia: {
          probs: [
            { san: "e5", move: "e7e5", from: "e7", to: "e5", probability: 0.45 },
            { san: "Nf6", move: "g8f6", from: "g8", to: "f6", probability: 0.2 },
            { san: "Nc6", move: "b8c6", from: "b8", to: "c6", probability: 0.12 },
          ],
        },
      }),
    );
    assert.ok(prompt.includes("Sf6"), "second move shown in Swedish SAN");
    assert.ok(prompt.includes("Sc6"), "third move shown in Swedish SAN");
  });
});

// REQ: coach_teacher - prompten nämner bindningar, taktiska motiv och vad
// ett drag ger, tar och lämnar efter sig, i ord i stället för siffror.
describe("coach tactics and best-move detail", () => {
  it("names pins, mates, captures and checks in words", () => {
    const prompt = coach.buildCoachPrompt(
      input({
        facts: {
          hanging: { white: [], black: [] },
          unprotected: { white: [], black: [] },
          pins: [{ pinned: "c3", pinner: "g7", target: "e5", absolute: false }],
          threats: { white: [], black: [] },
          overload: { white: [], black: [] },
        },
        position: {
          chances: {
            checks: ["Qh5"],
            captures: [{ san: "Qxd6", gain: 1 }],
            mateIn1: ["Qh7"],
            mateIn2: [],
          },
          opponentThreats: null,
        },
      }),
    );
    assert.ok(prompt.includes("bunden av"), "relative pin is named");
    assert.ok(prompt.includes("Matt i ett drag"), "mate in one is named");
    assert.ok(prompt.includes("Lönsamma slag"), "winning captures are named");
    assert.ok(prompt.includes("bondeenhet"), "gains are worded, not bare numbers");
    assert.ok(prompt.includes("Schackar"), "checks are named");
  });

  it("describes what the best move mates, wins, creates and leaves hanging", () => {
    const prompt = coach.buildCoachPrompt(
      input({
        bestMove: null,
        bestLine: [],
        bestDetail: {
          san: "Qh7",
          from: "d3",
          to: "h7",
          capture: { type: "pawn", color: "black" },
          attacks: [],
          protects: [],
          isCheck: false,
          isMate: true,
          gained: 2,
          createsPins: [{ pinned: "f6", pinner: "h7", target: "e8", absolute: true }],
          leftHanging: ["g2"],
        },
      }),
    );
    assert.ok(prompt.includes("tar bonde"), "capture is named");
    assert.ok(prompt.includes("matt"), "mate is named");
    assert.ok(prompt.includes("bindning"), "created pin is named");
    assert.ok(prompt.includes("hänger"), "left-hanging piece is named");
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

  it("håller gränsen mellan jämnt och liten fördel", () => {
    const overrides = {
      bestMove: null,
      bestLine: [],
      bestDetail: null,
      maia: null,
      facts: null,
    };
    const even = coach.buildCoachPrompt(
      targetInput({ ...overrides, stockfish: { score: { cp: 29, mate: null }, best: null, lines: [] } }),
    );
    assert.match(even, /jämnt/);
    const edge = coach.buildCoachPrompt(
      targetInput({ ...overrides, stockfish: { score: { cp: 30, mate: null }, best: null, lines: [] } }),
    );
    assert.match(edge, /liten fördel för vit/);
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
    assert.ok(prompt.includes("1. e4 (bonde e2→e4)"), "historik numreras från drag 1");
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

  it("stannar linjen där rockadrätter störs (speglar analysens nextRights)", async () => {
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
    const fen = "r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 1";
    const pos = parseFen(fen);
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
        score: { cp: 10, mate: null },
        best: { from: "a8", to: "a7" },
        lines: [{ multipv: 1, depth: 10, score: { cp: 10, mate: null }, pv: ["a8a7", "a1a2", "e8g8"] }],
      },
      maia: null,
    };
    const facts = coachFacts.buildCoachFacts(modules, state, payload, current, [], []);
    assert.deepEqual(
      facts.bestLine.map((move) => move.san),
      ["Ra7", "Ra2"],
    );
  });
});

// REQ: coach_teacher - richer facts for the model: real White-perspective
// scores (UCI scores are from the side to move), status, material, the
// mover's chances, the opponent's threats and the last move's consequences.
async function loadModules() {
  const [fen, model, positionPayload, san, diff, effective, squares, analyze, threats] = await Promise.all([
    import("../src/analysis/fen.ts"),
    import("../src/model.ts"),
    import("../src/position_payload.ts"),
    import("../src/analysis/san.ts"),
    import("../src/analysis/diff.ts"),
    import("../src/analysis/effective.ts"),
    import("../src/analysis/squares.ts"),
    import("../src/analysis/analyze.ts"),
    import("../src/analysis/threats.ts"),
  ]);
  return { parseFen: fen.parseFen, positionPayload, modules: { model, san, diff, effective, squares, analyze, threats } };
}

function stateFromFen(parseFen, fen, extra = {}) {
  const pos = parseFen(fen);
  return {
    board: pos.board,
    turn: pos.turn,
    castlingRights: pos.castlingRights,
    enPassantTarget: pos.enPassantTarget,
    status: "playing",
    past: [],
    lastMove: null,
    lastMoveSan: null,
    ...extra,
  };
}

function promptFromFacts(facts, current, overrides = {}) {
  return coach.buildCoachPrompt({
    fen: facts.fen,
    history: facts.history,
    stockfish: facts.stockfish,
    position: facts.position,
    lastMove: facts.lastMove,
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
    ...overrides,
  });
}

describe("coach underlag för modellen", () => {
  it("vänder motorns värdering till vits perspektiv när svart drar", async () => {
    assert.deepEqual(coachFacts.toWhiteScore({ cp: 200, mate: null }, "black"), { cp: -200, mate: null });
    assert.deepEqual(coachFacts.toWhiteScore({ cp: 0, mate: 3 }, "black"), { cp: -0, mate: -3 });
    assert.deepEqual(coachFacts.toWhiteScore({ cp: 50, mate: null }, "white"), { cp: 50, mate: null });
    const { parseFen, positionPayload, modules } = await loadModules();
    const fen = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1";
    const state = stateFromFen(parseFen, fen);
    // Stockfish (UCI) reports +2.00 for the side to move, i.e. Black.
    const current = { stockfish: { score: { cp: 200, mate: null }, best: null, lines: [] }, maia: null };
    const facts = coachFacts.buildCoachFacts(modules, state, positionPayload.buildPositionPayload(state), current, [], []);
    assert.equal(facts.stockfish.score.cp, -200);
    const prompt = promptFromFacts(facts, current);
    assert.match(prompt, /Aktuell Stockfish-utvärdering \(ur vits perspektiv\): -2\.00 \(klar fördel för svart\)/);
  });

  it("ger status, material, möjligheter och motståndarens hot för mål-FEN", async () => {
    const { parseFen, positionPayload, modules } = await loadModules();
    const state = stateFromFen(parseFen, TARGET_FEN);
    const current = {
      stockfish: {
        score: { cp: 350, mate: null },
        best: { from: "d3", to: "h7" },
        lines: [{ multipv: 1, depth: 12, score: { cp: 350, mate: null }, pv: ["d3h7"] }],
      },
      maia: null,
    };
    const facts = coachFacts.buildCoachFacts(modules, state, positionPayload.buildPositionPayload(state), current, [], []);
    assert.equal(facts.position.toMove, "white");
    assert.equal(facts.position.inCheck, false);
    assert.equal(facts.position.material.white.counts.queen, 1);
    assert.equal(facts.position.material.black.counts.queen, 0);
    const prompt = promptFromFacts(facts, current);
    assert.match(prompt, /Vit drar \(din tur\)/);
    assert.match(prompt, /Material: vit \d+, svart \d+ \(vit leder med/);
    assert.match(prompt, /Lönsamma slag: .*Dxd6 \(dam d3 slår bonde d6\)/);
    assert.match(prompt, /# Hot från svart/);
    assert.match(prompt, /Röntgenangrepp:/);
    assert.match(prompt, /Så här svarar du/);
    for (const lan of ["d3h7", "d3d6"]) assert.ok(!prompt.includes(lan), `ingen LAN (${lan})`);
  });

  it("beskriver ett grovt misstag i senaste draget: hängande dam och vad det tillät", async () => {
    const { parseFen, positionPayload, modules } = await loadModules();
    const beforeFen = "4k3/7r/8/8/8/8/3Q4/4K3 w - - 0 1";
    const before = stateFromFen(parseFen, beforeFen);
    // White plays Qd2-d7+, where the king and the rook can take the queen.
    const after = modules.model.applyMove(before.board, 3, 6, 3, 1, null, before.castlingRights);
    const state = stateFromFen(parseFen, beforeFen, {
      board: after,
      turn: "black",
      enPassantTarget: null,
      past: [{ ...before, lastMove: null, lastMoveSan: null }],
      lastMove: [{ fromFile: 3, fromRow: 6, toFile: 3, toRow: 1 }],
      lastMoveSan: "Qd7+",
    });
    const recentAnalyses = [{ stockfish: { score: { cp: 1000, mate: null }, best: { from: "d2", to: "d4" }, lines: [] }, maia: null }];
    // After the blunder Black (to move) is winning: +9.00 from Black's view.
    const current = { stockfish: { score: { cp: 900, mate: null }, best: { from: "e8", to: "d7" }, lines: [] }, maia: null };
    const facts = coachFacts.buildCoachFacts(
      modules,
      state,
      positionPayload.buildPositionPayload(state),
      current,
      [{ san: "Qd7+" }],
      recentAnalyses,
    );
    assert.equal(facts.lastMove.mover, "white");
    assert.ok(facts.lastMove.leftHanging.includes("d7"), "damen på d7 hänger");
    assert.ok(facts.lastMove.loss > 200, "stor förlust för vit");
    assert.ok(facts.lastMove.allowed.captures.some((capture) => capture.gain >= 9), "tillät att damen slås");
    const prompt = promptFromFacts(facts, current);
    assert.match(prompt, /Du \(vit\) spelade Dd7\+ \(dam d2→d7\)/);
    assert.match(prompt, /Ett grovt misstag/);
    assert.match(prompt, /procentenheter/, "förlusten uttrycks i vinstchans");
    assert.match(prompt, /Dd4 \(dam d2→d4\)/, "motorns förstaval med pjäsnamn");
    assert.match(prompt, /Lämnade hängande: dam d7/);
    assert.match(prompt, /Det gav svart: Kxd7 \(kung e8 slår dam d7\) som vinner ungefär 9 bondeenheter/);
    assert.ok(!prompt.includes("motståndaren:"), "sidan namnges, inte 'motståndaren'");
    assert.match(prompt, /Svart drar \(motståndarens tur\)/);
    assert.match(prompt, /Svart står i schack/);
  });

  // Regression (2026-11-29): the model called the c7 pawn "löparen på c7"
  // after reading "Lxc7 (löpare d8→c7)". Captures now name both pieces.
  it("namnger både slående och slagen pjäs: Lxc7 (löpare d8 slår bonde c7)", async () => {
    const { parseFen, positionPayload, modules } = await loadModules();
    const fen = "r1bBkb2/1pp4p/5Qp1/p1p5/3PP3/2N5/PPP2P1P/R3K2R w KQ - 0 1";
    const state = stateFromFen(parseFen, fen);
    const current = {
      stockfish: { score: { cp: 954, mate: null }, best: { from: "h1", to: "g1" }, lines: [] },
      maia: { probs: [{ move: "d8c7", from: "d8", to: "c7", probability: 0.3 }] },
    };
    const facts = coachFacts.buildCoachFacts(modules, state, positionPayload.buildPositionPayload(state), current, [], []);
    const prompt = promptFromFacts(facts, current, { maiaRating: 600, opponent: "maia" });
    assert.ok(prompt.includes("Lxc7 (löpare d8 slår bonde c7)"), "slaget namnger bonden på c7");
    assert.ok(!/löpare c7|löparen på c7/.test(prompt), "c7 beskrivs aldrig som löpare");
    assert.match(prompt, /Hängande pjäser: vit: inga; svart: bonde c7/);
  });
});
