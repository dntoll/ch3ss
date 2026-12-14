import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  describeEval,
  maiaFrequencyWord,
  moveEvalLoss,
  moveStockfishDelta,
  moveVerdict,
  withMaiaEval,
} from "../src/hints/engine_hints.ts";
import { createGame } from "../src/controller.ts";
import { markEnginesUnavailable, placeholderHints } from "../src/engine_client.ts";
import { renderEngineHints } from "../src/view.ts";
import type { DocumentLike, ElementLike } from "../src/view.ts";

interface FakeEl extends ElementLike {
  children: FakeEl[];
  appendChild(child: FakeEl): void;
}

function makeFakeElement(): FakeEl {
  const el = {
    className: "",
    textContent: null as string | null,
    innerHTML: "",
    children: [] as FakeEl[],
    appendChild(child: FakeEl): void {
      el.children.push(child);
    },
    setAttribute(): void {},
    addEventListener(): void {},
  };
  return el;
}

const fakeDoc: DocumentLike = {
  createElement(_tag: string): ElementLike {
    return makeFakeElement();
  },
};

const START = {
  fen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
  turn: "w",
  inCheck: false,
  outcome: "playing",
  attackers: {},
  effective: {},
  pins: [],
  xray: [],
  see: [],
  control: [],
  hanging: [],
  threats: { checks: [], captures: [], mateIn1: [], mateIn2: [] },
} as unknown as Parameters<typeof withMaiaEval>[0];

// REQ: engine_hints
describe("stockfish verdicts in plain words", () => {
  it("describes the evaluation from the side to move", () => {
    assert.equal(describeEval({ cp: 0, mate: null }, "w"), "Level for White");
    assert.equal(describeEval({ cp: 40, mate: null }, "w"), "White is slightly better");
    assert.equal(describeEval({ cp: 120, mate: null }, "b"), "Black is better");
    assert.equal(describeEval({ cp: -250, mate: null }, "w"), "Black is clearly better");
    assert.equal(describeEval({ cp: 400, mate: null }, "w"), "White is winning");
    assert.equal(describeEval({ cp: 900, mate: null }, "b"), "Black is completely winning");
  });

  it("names checkmate before any number", () => {
    assert.equal(describeEval({ cp: 0, mate: 1 }, "w"), "White mates in 1");
    assert.equal(describeEval({ cp: -500, mate: -3 }, "w"), "Black mates in 3");
  });

  it("grades moves by centipawns lost", () => {
    const loss = (beforeCp: number, afterCp: number): string | null =>
      moveVerdict(moveEvalLoss({ cp: beforeCp, mate: null }, { cp: afterCp, mate: null }));
    assert.equal(loss(50, -60), "best move");
    assert.equal(loss(50, -20), "good move");
    assert.equal(loss(50, 20), "inaccuracy");
    assert.equal(loss(50, 100), "mistake");
    assert.equal(loss(50, 300), "blunder");
    assert.equal(moveVerdict(2), "best move");
  });

  it("calls missed mates and being mated blunders", () => {
    // Mover had mate in 1, then let the opponent take over at +300.
    assert.equal(
      moveVerdict(moveEvalLoss({ cp: 0, mate: 1 }, { cp: 300, mate: null })),
      "blunder",
    );
    // Mover walked into mate in 1.
    assert.equal(
      moveVerdict(moveEvalLoss({ cp: 100, mate: null }, { cp: 0, mate: 1 })),
      "blunder",
    );
    // Mover delivered mate in 1.
    assert.equal(
      moveVerdict(moveEvalLoss({ cp: 300, mate: null }, { cp: 0, mate: -1 })),
      "best move",
    );
  });

  it("reports nothing without both evaluations", () => {
    assert.equal(moveEvalLoss(null, { cp: 0, mate: null }), null);
    assert.equal(moveEvalLoss({ cp: 0, mate: null }, null), null);
    assert.equal(moveVerdict(null), null);
  });

  it("derives the move delta for MoveFacts", () => {
    assert.deepEqual(moveStockfishDelta({ cp: 20, mate: null, pv: ["e7e5"] }), {
      cp: -20,
      pv: ["e7e5"],
    });
    assert.equal(moveStockfishDelta(null), null);
    assert.deepEqual(moveStockfishDelta({ cp: 0, mate: -2, pv: ["h5f7"] }), {
      cp: 99800,
      pv: ["h5f7"],
    });
  });
});

// REQ: engine_hints
describe("engine hint styling", () => {
  it("renders hint rows in a light color on the dark background", () => {
    const css = readFileSync(join(process.cwd(), "styles.css"), "utf8");
    // REQ: app_theme - the card palette replaces the old #f7f7f7 with
    // the primary text #f1e5cf on the #101a18 page; the light-on-dark
    // intent is unchanged.
    assert.match(css, /#engine-hints\s*{[^}]*color:\s*(#f1e5cf|var\(--ink\))/);
    assert.match(css, /#about\s*{[^}]*color:\s*(#f1e5cf|var\(--ink\))/);
  });
});

// REQ: engine_hints
describe("engine hint rows", () => {
  it("renders one row per enabled engine hint", () => {
    const element = makeFakeElement();
    renderEngineHints(element, fakeDoc, {
      stockfish: "Mistake — Black is winning",
      maia: "Most players at 1500 play e4 (64%)",
    });
    assert.equal(element.children.length, 2);
    assert.equal(element.children[0].className, "engine-hint stockfish-hint");
    assert.equal(element.children[0].textContent, "Mistake — Black is winning");
    assert.equal(element.children[1].className, "engine-hint maia-hint");
    assert.equal(element.children[1].textContent, "Most players at 1500 play e4 (64%)");
  });

  it("renders nothing when both hints are off", () => {
    const element = makeFakeElement();
    renderEngineHints(element, fakeDoc, { stockfish: null, maia: null });
    assert.equal(element.children.length, 0);
  });

  // REQ: coach_feedback - the coach text sits above the other help, so
  // the teacher row renders before the engine rows.
  it("renders the teacher row before the engine rows", () => {
    const element = makeFakeElement();
    renderEngineHints(element, fakeDoc, {
      stockfish: "Mistake — Black is winning",
      maia: null,
      coach: "Bra spelat!",
    });
    assert.equal(element.children.length, 2);
    assert.equal(element.children[0].className, "engine-hint coach-hint");
    assert.equal(element.children[0].textContent, "Bra spelat!");
  });

  // REQ: coach_feedback
  it("skips the teacher row without advice", () => {
    const element = makeFakeElement();
    renderEngineHints(element, fakeDoc, { stockfish: null, maia: null, coach: null });
    assert.equal(element.children.length, 0);
  });

  // REQ: coach_feedback - the coach text sits above the other help so it
  // needs no scroll on mobile: feedback and coach rows render first.
  // REQ: coach_game - chronological order: the player's move comment
  // (feedback) renders before the coach's reply comment (coach).
  it("renders the feedback and coach rows before the engine rows", () => {
    const element = makeFakeElement();
    renderEngineHints(element, fakeDoc, {
      stockfish: "Mistake — Black is winning",
      maia: "Most players at 1500 play e4 (64%)",
      coach: "Bra spelat!",
      feedback: "1. e4 var starkt.",
    });
    assert.equal(element.children.length, 4);
    assert.equal(element.children[0].className, "engine-hint feedback-hint");
    assert.equal(element.children[0].textContent, "1. e4 var starkt.");
    assert.equal(element.children[1].className, "engine-hint coach-hint");
    assert.equal(element.children[1].textContent, "Bra spelat!");
    assert.equal(element.children[2].className, "engine-hint stockfish-hint");
    assert.equal(element.children[3].className, "engine-hint maia-hint");
  });
});

// REQ: engine_hints
describe("maia hint words", () => {
  it("turns probabilities into frequency words", () => {
    assert.equal(maiaFrequencyWord(0.5), "most");
    assert.equal(maiaFrequencyWord(0.3), "many");
    assert.equal(maiaFrequencyWord(0.15), "some");
    assert.equal(maiaFrequencyWord(0.03), "few");
  });

  it("placeholders enabled hints without answers yet", () => {
    const on = {
      ...createGame(),
      showStockfishHints: true,
      showMaiaHints: true,
      stockfishHint: "old",
    };
    const next = placeholderHints(on);
    assert.equal(next.stockfishHint, "old");
    assert.equal(next.maiaHint, "Analyzing…");
    const off = placeholderHints(createGame());
    assert.equal(off.stockfishHint, null);
    assert.equal(off.maiaHint, null);
  });

  it("names unavailable engines instead of going quiet", () => {
    const on = { ...createGame(), showStockfishHints: true, showMaiaHints: true };
    const named = markEnginesUnavailable(on);
    assert.equal(named.stockfishHint, "Stockfish is unavailable right now");
    assert.equal(named.maiaHint, "Maia is unavailable right now");
    const keep = markEnginesUnavailable({ ...on, stockfishHint: "old", maiaHint: "older" });
    assert.equal(keep.stockfishHint, "old");
    assert.equal(keep.maiaHint, "older");
    const off = markEnginesUnavailable(createGame());
    assert.equal(off.stockfishHint, null);
    assert.equal(off.maiaHint, null);
  });

  it("attaches maia facts without mutating the input", () => {
    const top = [{ uci: "e2e4", prob: 0.64 }];
    const out = withMaiaEval(START, 1500, top);
    assert.deepEqual(out.maia, { rating: 1500, top });
    assert.equal("maia" in START, false);
  });
});
