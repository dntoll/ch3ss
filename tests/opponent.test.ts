import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  createGame,
  engineComputerMove,
  engineLimitsFor,
  loadGame,
  parseMaiaRating,
  parseOpponentKind,
  refreshEngineHints,
  saveGame,
  startGame,
} from "../src/controller.ts";
import type { GameState } from "../src/controller.ts";
import type { DocumentLike, ElementLike } from "../src/view.ts";
import { applyMove, createInitialBoard } from "../src/model.ts";
import type { Engine } from "../src/engines/types.ts";
import type { EngineAnalysis, EngineKind, EngineMove } from "../src/engines/types.ts";
import type { BestMoveResult, EngineLimits } from "../src/engines/types.ts";

class FakeEngine implements Engine {
  readonly kind: EngineKind;
  stopped = 0;
  disposed = false;
  private readonly analysis: EngineAnalysis;
  private readonly move: EngineMove | null;
  private readonly fail: boolean;
  private readonly answerFen: string | null;

  constructor(
    kind: EngineKind,
    analysis: EngineAnalysis,
    move: EngineMove | null,
    fail = false,
    answerFen: string | null = null,
  ) {
    this.kind = kind;
    this.analysis = analysis;
    this.move = move;
    this.fail = fail;
    this.answerFen = answerFen;
  }

  async bestMove(fen: string): Promise<BestMoveResult> {
    if (this.fail) throw new Error("engine down");
    return { id: 7, fen: this.answerFen ?? fen, move: this.move };
  }

  async analyse(fen: string): Promise<EngineAnalysis> {
    if (this.fail) throw new Error("engine down");
    return { ...this.analysis, id: 7, fen };
  }

  stop(): void {
    this.stopped += 1;
  }

  dispose(): void {
    this.disposed = true;
  }
}

function stockfishEngine(score: { cp: number; mate: number | null }): FakeEngine {
  return new FakeEngine(
    "stockfish",
    {
      id: 7,
      fen: "",
      best: { from: "e2", to: "e4" },
      score,
      depth: 12,
      pv: ["e2e4"],
      moveProbs: [],
    },
    { from: "e2", to: "e4" },
  );
}

function maiaEngine(top: { from: string; to: string; prob: number }[]): FakeEngine {
  return new FakeEngine(
    "maia",
    {
      id: 7,
      fen: "",
      best: top[0] === undefined ? null : { from: top[0].from, to: top[0].to },
      score: null,
      depth: null,
      pv: [],
      moveProbs: top.map((move) => ({
        move: { from: move.from, to: move.to },
        probability: move.prob,
      })),
    },
    top[0] === undefined ? null : { from: top[0].from, to: top[0].to },
  );
}

function vsComputer(humanColor: "white" | "black" = "black"): GameState {
  return { ...createGame(), mode: "vs-computer", humanColor, opponent: "stockfish" };
}

interface FakeNode {
  className: string;
  textContent: string | null;
  innerHTML: string;
  checked: boolean;
  value: string;
  children: FakeNode[];
  listeners: Record<string, (() => void)[]>;
  style?: { setProperty(name: string, value: string): void };
  appendChild(child: FakeNode): void;
  setAttribute(): void;
  addEventListener(type: string, listener: () => void): void;
  animate?(): void;
  getBoundingClientRect?(): { left: number; top: number; width: number; height: number };
  click(): void;
  setChecked(value: boolean): void;
}

function makeNode(): FakeNode {
  const listeners: Record<string, (() => void)[]> = {};
  let html = "";
  const el: FakeNode = {
    className: "",
    textContent: null,
    get innerHTML(): string {
      return html;
    },
    set innerHTML(value: string) {
      html = value;
      el.children.length = 0;
    },
    checked: false,
    value: "",
    children: [],
    listeners,
    style: {
      setProperty(): void {},
    },
    appendChild(child: FakeNode): void {
      el.children.push(child);
    },
    setAttribute(): void {},
    addEventListener(type: string, listener: () => void): void {
      (listeners[type] ??= []).push(listener);
    },
    animate(): void {},
    getBoundingClientRect() {
      return { left: 0, top: 0, width: 800, height: 800 };
    },
    click(): void {
      for (const listener of listeners.click ?? []) listener();
    },
    setChecked(value: boolean): void {
      el.checked = value;
      for (const listener of listeners.change ?? []) listener();
    },
  };
  return el;
}

function setSelect(select: FakeNode, value: string): void {
  select.value = value;
  for (const listener of select.listeners.change ?? []) listener();
}

function memoryStorage(): {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  data: Map<string, string>;
} {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}

// REQ: engine_opponent
describe("engine opponent selection", () => {
  it("parses the opponent and rating controls", () => {
    assert.equal(parseOpponentKind("stockfish"), "stockfish");
    assert.equal(parseOpponentKind("maia"), "maia");
    assert.equal(parseOpponentKind("classic"), "classic");
    assert.equal(parseOpponentKind("bogus"), "classic");
    assert.equal(parseOpponentKind(undefined), "classic");
    assert.equal(parseMaiaRating("1500"), 1500);
    assert.equal(parseMaiaRating("9999"), 2600);
    assert.equal(parseMaiaRating("-5"), 600);
    assert.equal(parseMaiaRating("bogus"), 1500);
  });

  it("maps opponents to engine limits", () => {
    const state = { ...createGame(), aiLevel: 4 as const, maiaRating: 1800 };
    assert.deepEqual(engineLimitsFor("stockfish", state), { level: 4 });
    assert.deepEqual(engineLimitsFor("maia", state), { elo: 1800, temperature: 1 });
    assert.deepEqual(engineLimitsFor("classic", state), {});
  });

  it("plays the engine move as the computer", async () => {
    const engine = stockfishEngine({ cp: 30, mate: null });
    const next = await engineComputerMove(vsComputer(), engine);
    assert.equal(next.turn, "black");
    assert.notDeepEqual(next.board, createInitialBoard());
  });

  it("falls back to the classic engine when the worker fails", async () => {
    const failing = new FakeEngine(
      "stockfish",
      {
        id: 7,
        fen: "",
        best: null,
        score: null,
        depth: null,
        pv: [],
        moveProbs: [],
      },
      null,
      true,
    );
    const next = await engineComputerMove(vsComputer(), failing);
    assert.equal(next.turn, "black");
  });

  it("uses the fallback when the answer is for a stale position", async () => {
    const staleEngine = new FakeEngine(
      "stockfish",
      {
        id: 7,
        fen: "",
        best: { from: "e2", to: "e4" },
        score: { cp: 30, mate: null },
        depth: 12,
        pv: ["e2e4"],
        moveProbs: [],
      },
      { from: "e2", to: "e4" },
      false,
      "stale-fen",
    );
    const knight = { fromFile: 6, fromRow: 7, toFile: 5, toRow: 5 };
    const next = await engineComputerMove(vsComputer(), staleEngine, () => knight);
    assert.equal(next.turn, "black");
    assert.deepEqual(next.board[5][5], { type: "knight", color: "white" });
  });

  it("leaves the state alone when it is not the computer's turn", async () => {
    const engine = stockfishEngine({ cp: 30, mate: null });
    const human = { ...vsComputer(), turn: "black" as const };
    assert.equal(await engineComputerMove(human, engine), human);
  });

  it("persists the opponent, rating and hint toggles", () => {
    const storage = memoryStorage();
    const state: GameState = {
      ...createGame(),
      opponent: "maia",
      maiaRating: 1800,
      showStockfishHints: true,
      showMaiaHints: true,
    };
    saveGame(state, storage);
    const loaded = loadGame(storage);
    assert.ok(loaded !== null);
    assert.equal(loaded.opponent, "maia");
    assert.equal(loaded.maiaRating, 1800);
    assert.equal(loaded.showStockfishHints, true);
    assert.equal(loaded.showMaiaHints, true);
    assert.equal(loaded.stockfishHint, null);
    const legacy = memoryStorage();
    saveGame(createGame(), legacy);
    const raw = JSON.parse(legacy.data.get("chess-game-v2") as string) as Record<string, unknown>;
    delete raw.opponent;
    delete raw.maiaRating;
    legacy.data.set("chess-game-v2", JSON.stringify(raw));
    const withDefaults = loadGame(legacy);
    assert.ok(withDefaults !== null);
    assert.equal(withDefaults.opponent, "classic");
    assert.equal(withDefaults.maiaRating, 1500);
  });
});

// REQ: engine_hints
describe("engine hint refresh", () => {
  it("leaves the state alone when hints are off or the game is over", async () => {
    const state = createGame();
    assert.equal(await refreshEngineHints(state, { stockfish: stockfishEngine({ cp: 1, mate: null }) }), state);
    const over = { ...state, showStockfishHints: true, status: "checkmate" as const };
    assert.equal(await refreshEngineHints(over, { stockfish: stockfishEngine({ cp: 1, mate: null }) }), over);
  });

  it("never replays the move animation when hints resolve", async () => {
    const on: GameState = {
      ...createGame(),
      showStockfishHints: true,
      animation: [{ fromFile: 4, fromRow: 6, toFile: 4, toRow: 4 }],
    };
    const next = await refreshEngineHints(on, {
      stockfish: stockfishEngine({ cp: 30, mate: null }),
    });
    assert.equal(next.animation, null);
    assert.ok(next.stockfishHint !== null);
  });

  it("grades the last move in plain words on the second refresh", async () => {
    const on: GameState = { ...createGame(), showStockfishHints: true };
    const first = await refreshEngineHints(on, {
      stockfish: stockfishEngine({ cp: 120, mate: null }),
    });
    assert.ok(first.stockfishHint !== null && !first.stockfishHint.includes("—"));
    assert.ok(first.stockfishHint.includes("White is better"));
    assert.ok(first.stockfishHint.includes("Best: e4"));
    // White plays e2e4, black is now slightly better: white lost ~150cp.
    const moved = applyMove(createInitialBoard(), 4, 6, 4, 4);
    const afterMove: GameState = {
      ...first,
      board: moved,
      turn: "black",
      stockfishHint: null,
      hintFen: null,
    };
    const second = await refreshEngineHints(afterMove, {
      stockfish: stockfishEngine({ cp: 30, mate: null }),
    });
    assert.ok(
      second.stockfishHint?.startsWith("White's last move: mistake — "),
      second.stockfishHint ?? "no hint",
    );
    assert.ok(second.stockfishHint?.includes("Try e2e4"));
  });

  it("names whose last move is graded", async () => {
    const moved = applyMove(applyMove(createInitialBoard(), 4, 6, 4, 4), 4, 1, 4, 3);
    const old = { fen: "old", score: { cp: 0, mate: null } } as const;
    const computerMoved: GameState = {
      ...createGame(),
      mode: "vs-computer",
      humanColor: "white",
      turn: "white",
      board: moved,
      showStockfishHints: true,
      hintEval: old,
    };
    const computerGraded = await refreshEngineHints(computerMoved, {
      stockfish: stockfishEngine({ cp: 150, mate: null }),
    });
    assert.ok(
      computerGraded.stockfishHint?.startsWith("Computer's last move: mistake — "),
      computerGraded.stockfishHint ?? "no hint",
    );
    const iMoved: GameState = {
      ...computerMoved,
      humanColor: "black",
      turn: "white",
      showStockfishHints: true,
    };
    const iGraded = await refreshEngineHints(
      { ...iMoved, hintEval: old },
      { stockfish: stockfishEngine({ cp: 50, mate: null }) },
    );
    assert.ok(
      iGraded.stockfishHint?.startsWith("Your last move: good move — "),
      iGraded.stockfishHint ?? "no hint",
    );
  });

  it("skips the recommendation when the move was good and without a best move", async () => {
    const on: GameState = { ...createGame(), showStockfishHints: true };
    const good = await refreshEngineHints(
      { ...on, hintEval: { fen: "old", score: { cp: 40, mate: null } } },
      { stockfish: stockfishEngine({ cp: 10, mate: null }) },
    );
    assert.ok(good.stockfishHint?.includes("good move"), good.stockfishHint ?? "no hint");
    assert.ok(!good.stockfishHint?.includes("Try"), good.stockfishHint ?? "no hint");
    const noBest = new FakeEngine(
      "stockfish",
      { id: 7, fen: "", best: null, score: { cp: 300, mate: null }, depth: 12, pv: [], moveProbs: [] },
      null,
    );
    const words = await refreshEngineHints(on, { stockfish: noBest });
    assert.equal(words.stockfishHint, "White is winning");
  });

  it("names the most common human move with its share", async () => {
    const on: GameState = { ...createGame(), showMaiaHints: true, maiaRating: 1500 };
    const next = await refreshEngineHints(on, {
      maia: maiaEngine([{ from: "e2", to: "e4", prob: 0.64 }]),
    });
    assert.equal(next.maiaHint, "Most players at 1500 play e4 (64%)");
  });

  it("keeps old strings when an engine fails", async () => {
    const on: GameState = {
      ...createGame(),
      showStockfishHints: true,
      showMaiaHints: true,
      stockfishHint: "old",
      maiaHint: "older",
    };
    const failing = new FakeEngine(
      "stockfish",
      { id: 0, fen: "", best: null, score: null, depth: null, pv: [], moveProbs: [] },
      null,
      true,
    );
    const next = await refreshEngineHints(on, { stockfish: failing, maia: failing });
    assert.equal(next.stockfishHint, "old");
    assert.equal(next.maiaHint, "older");
  });

  it("says when an engine is unavailable and retries later", async () => {
    const on: GameState = {
      ...createGame(),
      showStockfishHints: true,
      showMaiaHints: true,
    };
    const failing = new FakeEngine(
      "stockfish",
      { id: 0, fen: "", best: null, score: null, depth: null, pv: [], moveProbs: [] },
      null,
      true,
    );
    const next = await refreshEngineHints(on, { stockfish: failing, maia: failing });
    assert.ok(next.stockfishHint?.includes("unavailable"));
    assert.ok(next.maiaHint?.includes("unavailable"));
    assert.equal(next.hintFen, null);
  });
});

// REQ: engine_opponent, engine_hints
describe("engine game flow", () => {
  it("plays the computer reply and shows both hint rows", async () => {
    const stockfishCalls: string[] = [];
    const stockfish = new FakeEngine(
      "stockfish",
      {
        id: 7,
        fen: "",
        best: { from: "e2", to: "e4" },
        score: { cp: 120, mate: null },
        depth: 12,
        pv: ["e2e4"],
        moveProbs: [],
      },
      { from: "e2", to: "e4" },
    );
    const trackingStockfish: Engine = {
      kind: "stockfish",
      bestMove: async (fen: string) => {
        stockfishCalls.push(fen);
        return stockfish.bestMove(fen);
      },
      analyse: (fen: string) => stockfish.analyse(fen),
      stop: () => stockfish.stop(),
      dispose: () => stockfish.dispose(),
    };
    let maiaCalls = 0;
    let maiaElo = 0;
    const maia: Engine = {
      kind: "maia",
      bestMove: async (fen: string) => ({
        id: 8,
        fen,
        move: { from: "e2", to: "e4" },
      }),
      analyse: async (fen: string, limits?: EngineLimits) => {
        maiaCalls += 1;
        maiaElo = limits?.elo ?? 0;
        return {
          id: 8,
          fen,
          best: { from: "e7", to: "e5" },
          score: null,
          depth: null,
          pv: [],
          moveProbs: [{ move: { from: "e7", to: "e5" }, probability: 0.45 }],
        };
      },
      stop: () => {},
      dispose: () => {},
    };
    let stops = 0;
    const created: string[] = [];
    const doc: DocumentLike = {
      createElement: (): ElementLike => makeNode(),
    };
    const container = makeNode();
    const status = makeNode();
    const modeSelect = makeNode();
    const newGameButton = makeNode();
    const engineSelect = makeNode();
    const ratingSelect = makeNode();
    const sfHints = makeNode();
    const maiaHints = makeNode();
    const engineHints = makeNode();
    const stop = startGame(container, doc, {
      statusElement: status,
      modeElement: modeSelect,
      newGameElement: newGameButton,
      engineElement: engineSelect,
      ratingElement: ratingSelect,
      sfHintsElement: sfHints,
      maiaHintsElement: maiaHints,
      engineHintsElement: engineHints,
      computerDelayMs: 5,
      createEngine: (kind: "classic" | "stockfish" | "maia") => {
        created.push(kind);
        return kind === "stockfish" ? trackingStockfish : maia;
      },
      stopEngines: () => {
        stops += 1;
      },
    });
    try {
      setSelect(modeSelect, "black");
      setSelect(engineSelect, "stockfish");
      newGameButton.click();
      await new Promise((resolve) => setTimeout(resolve, 80));
      assert.equal(status.textContent, "Black to move.");
      assert.ok(stockfishCalls.length > 0);
      sfHints.setChecked(true);
      await new Promise((resolve) => setTimeout(resolve, 60));
      assert.equal(engineHints.children.length, 1);
      assert.ok(engineHints.children[0].textContent?.includes("Black is better"));
      maiaHints.setChecked(true);
      await new Promise((resolve) => setTimeout(resolve, 60));
      assert.equal(engineHints.children.length, 2);
      assert.ok(engineHints.children[1].textContent?.includes("Most players at 1500 play e5 (45%)"));
      setSelect(engineSelect, "maia");
      assert.ok(stops > 0);
      setSelect(ratingSelect, "1800");
      await new Promise((resolve) => setTimeout(resolve, 60));
      assert.equal(maiaElo, 1800);
      newGameButton.click();
      await new Promise((resolve) => setTimeout(resolve, 80));
      assert.ok(maiaCalls > 0);
      assert.equal(status.textContent, "Black to move.");
      assert.ok(created.includes("stockfish") && created.includes("maia"));
    } finally {
      stop();
    }
  });
});
