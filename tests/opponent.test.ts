import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createGame, loadGame, saveGame, startGame } from "../src/controller.ts";
import {
  analyzingProgress,
  engineComputerMove,
  engineLimitsFor,
  mixedEngineComputerMove,
  mixedMoveKey,
  refreshEngineHints,
} from "../src/engine_client.ts";
import { parseMaiaRating, parseOpponentKind } from "../src/option_parsers.ts";
import { buildPositionPayload } from "../src/position_payload.ts";
import type { GameState, OpponentKind } from "../src/controller.ts";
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

function stockfishEngine(
  score: { cp: number; mate: number | null },
  best: EngineMove = { from: "e2", to: "e4" },
): FakeEngine {
  return new FakeEngine(
    "stockfish",
    {
      id: 7,
      fen: "",
      best,
      score,
      depth: 12,
      pv: ["e2e4"],
      moveProbs: [],
    },
    best,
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
  disabled: boolean;
  children: FakeNode[];
  attrs: Record<string, string>;
  listeners: Record<string, (() => void)[]>;
  style?: { setProperty(name: string, value: string): void };
  appendChild(child: FakeNode): void;
  setAttribute(name: string, value: string): void;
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
    disabled: false,
    children: [],
    attrs: {},
    listeners,
    style: {
      setProperty(): void {},
    },
    appendChild(child: FakeNode): void {
      el.children.push(child);
    },
    setAttribute(name: string, value: string): void {
      el.attrs[name] = value;
    },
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
    assert.equal(parseOpponentKind("maia-adaptive"), "maia-adaptive");
    assert.equal(parseOpponentKind("classic"), "classic");
    assert.equal(parseOpponentKind("bogus"), "classic");
    assert.equal(parseOpponentKind(undefined), "classic");
    assert.equal(parseMaiaRating("1500"), 1500);
    assert.equal(parseMaiaRating("9999"), 2600);
    assert.equal(parseMaiaRating("-5"), 600);
    assert.equal(parseMaiaRating("bogus"), 1500);
  });

  // REQ: adaptive_opponent - the challenge setting validates strictly and
  // defaults to an even game.
  it("parses the challenge, defaulting to even", async () => {
    const { parseChallenge } = await import("../src/option_parsers.ts");
    assert.equal(parseChallenge("easier"), "easier");
    assert.equal(parseChallenge("even"), "even");
    assert.equal(parseChallenge("harder"), "harder");
    assert.equal(parseChallenge("extreme"), "even");
    assert.equal(parseChallenge(undefined), "even");
    assert.equal(parseChallenge(2), "even");
  });

  it("maps opponents to engine limits", () => {
    const state = { ...createGame(), aiLevel: 4 as const, maiaRating: 1800 };
    assert.deepEqual(engineLimitsFor("stockfish", state), { level: 4 });
    assert.deepEqual(engineLimitsFor("maia", state), { elo: 1800, temperature: 1 });
    assert.deepEqual(engineLimitsFor("classic", state), {});
  });

  it("plays the engine move as the computer", async () => {
    const engine = stockfishEngine({ cp: 30, mate: null });
    const move = await engineComputerMove(vsComputer(), engine);
    assert.deepEqual(move, { fromFile: 4, fromRow: 6, toFile: 4, toRow: 4 });
  });

  it("resolves null when the worker fails so the caller can name the outage", async () => {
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
    assert.equal(await engineComputerMove(vsComputer(), failing), null);
  });

  it("resolves null for a stale answer instead of playing it", async () => {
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
    assert.equal(await engineComputerMove(vsComputer(), staleEngine), null);
  });

  it("plays a random legal move when the engine suggests an illegal one", async () => {
    const dishonest = new FakeEngine(
      "stockfish",
      {
        id: 7,
        fen: "",
        best: { from: "e2", to: "e5" },
        score: { cp: 30, mate: null },
        depth: 12,
        pv: ["e2e5"],
        moveProbs: [],
      },
      { from: "e2", to: "e5" },
    );
    assert.deepEqual(await engineComputerMove(vsComputer(), dishonest, () => 0), {
      fromFile: 0,
      fromRow: 6,
      toFile: 0,
      toRow: 5,
    });
  });

  it("resolves null when it is not the computer's turn", async () => {
    const engine = stockfishEngine({ cp: 30, mate: null });
    const human = { ...vsComputer(), turn: "black" as const };
    assert.equal(await engineComputerMove(human, engine), null);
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
    assert.equal(await refreshEngineHints(state, buildPositionPayload(state).moves, { stockfish: stockfishEngine({ cp: 1, mate: null }) }), state);
    const over = { ...state, showStockfishHints: true, status: "checkmate" as const };
    assert.equal(await refreshEngineHints(over, buildPositionPayload(over).moves, { stockfish: stockfishEngine({ cp: 1, mate: null }) }), over);
  });

  it("never replays the move animation when hints resolve", async () => {
    const on: GameState = {
      ...createGame(),
      showStockfishHints: true,
      animation: [{ fromFile: 4, fromRow: 6, toFile: 4, toRow: 4 }],
    };
    const next = await refreshEngineHints(on, buildPositionPayload(on).moves, {
      stockfish: stockfishEngine({ cp: 30, mate: null }),
    });
    assert.equal(next.animation, null);
    assert.ok(next.stockfishHint !== null);
  });

  it("grades the last move in plain words on the second refresh", async () => {
    const on: GameState = { ...createGame(), showStockfishHints: true };
    const first = await refreshEngineHints(on, buildPositionPayload(on).moves, {
      stockfish: stockfishEngine({ cp: 120, mate: null }),
    });
    assert.equal(first.stockfishHint, "White is better. Best for White: e4.");
    // White plays e2e4, black is now slightly better: white lost ~150cp.
    const moved = applyMove(createInitialBoard(), 4, 6, 4, 4);
    const afterMove: GameState = {
      ...first,
      board: moved,
      turn: "black",
      lastMoveSan: "e4",
      stockfishHint: null,
      hintFen: null,
    };
    const second = await refreshEngineHints(afterMove, buildPositionPayload(afterMove).moves, {
      stockfish: stockfishEngine({ cp: 30, mate: null }),
    });
    assert.equal(
      second.stockfishHint,
      "White e4: mistake. Black is slightly better. Best for Black: e2e4.",
    );
  });

  it("keeps both sides' verdicts and always recommends the next move", async () => {
    // White e2e4 (mistake), then black e7e5 (best): both stay visible.
    const afterWhite = applyMove(createInitialBoard(), 4, 6, 4, 4);
    const afterBlack = applyMove(afterWhite, 4, 1, 4, 3);
    const whiteMove: GameState = {
      ...createGame(),
      board: afterWhite,
      turn: "black",
      lastMoveSan: "e4",
      showStockfishHints: true,
      hintEval: { fen: "old", score: { cp: 120, mate: null } },
    };
    const gradedWhite = await refreshEngineHints(whiteMove, buildPositionPayload(whiteMove).moves, {
      stockfish: stockfishEngine({ cp: 30, mate: null }, { from: "e7", to: "e5" }),
    });
    assert.equal(
      gradedWhite.stockfishHint,
      "White e4: mistake. Black is slightly better. Best for Black: e5.",
    );
    const blackMove: GameState = {
      ...gradedWhite,
      board: afterBlack,
      turn: "white",
      lastMoveSan: "e5",
      stockfishHint: null,
      hintFen: null,
    };
    const gradedBoth = await refreshEngineHints(blackMove, buildPositionPayload(blackMove).moves, {
      stockfish: stockfishEngine({ cp: -25, mate: null }, { from: "g1", to: "f3" }),
    });
    assert.equal(
      gradedBoth.stockfishHint,
      "White e4: mistake. Black e5: best move. Black is slightly better. Best for White: Nf3.",
    );
  });

  it("skips verdicts without a previous move and best moves without analysis", async () => {
    const on: GameState = { ...createGame(), showStockfishHints: true };
    const noBest = new FakeEngine(
      "stockfish",
      { id: 7, fen: "", best: null, score: { cp: 300, mate: null }, depth: 12, pv: [], moveProbs: [] },
      null,
    );
    const words = await refreshEngineHints(on, buildPositionPayload(on).moves, { stockfish: noBest });
    assert.equal(words.stockfishHint, "White is winning.");
  });

  it("analyses at full strength regardless of play level", async () => {
    let seen: Record<string, unknown> | null = null;
    const recording = new FakeEngine(
      "stockfish",
      { id: 0, fen: "", best: null, score: { cp: 20, mate: null }, depth: 12, pv: [], moveProbs: [] },
      null,
    );
    const engine: Engine = {
      kind: "stockfish",
      bestMove: (fen) => recording.bestMove(fen),
      analyse: (fen, limits) => {
        seen = { ...(limits as Record<string, unknown>) };
        return recording.analyse(fen);
      },
      stop: () => {},
      dispose: () => {},
    };
    const low: GameState = { ...createGame(), showStockfishHints: true, aiLevel: 1 };
    await refreshEngineHints(low, buildPositionPayload(low).moves, { stockfish: engine });
    assert.ok(seen !== null);
    assert.equal((seen as Record<string, unknown>).level, undefined);
    assert.equal((seen as Record<string, unknown>).skill, 20);
  });

  it("forwards analysis progress to the caller", async () => {
    const seen: Array<[number, number]> = [];
    const recording = new FakeEngine(
      "stockfish",
      { id: 0, fen: "", best: null, score: { cp: 20, mate: null }, depth: 12, pv: [], moveProbs: [] },
      null,
    );
    const engine: Engine = {
      kind: "stockfish",
      bestMove: (fen) => recording.bestMove(fen),
      analyse: (fen, _limits, onProgress) => {
        onProgress?.(4, 12);
        return recording.analyse(fen);
      },
      stop: () => {},
      dispose: () => {},
    };
    const on: GameState = { ...createGame(), showStockfishHints: true };
    await refreshEngineHints(on, buildPositionPayload(on).moves, { stockfish: engine }, (depthSeen, depthTarget) => {
      seen.push([depthSeen, depthTarget]);
    });
    assert.deepEqual(seen, [[4, 12]]);
  });

  it("formats analysis progress as a hint-row string", () => {
    assert.equal(analyzingProgress(4, 12), "Analyzing… depth 4/12");
  });

  it("names the most common human move with its share", async () => {
    const on: GameState = { ...createGame(), showMaiaHints: true, maiaRating: 1500 };
    const next = await refreshEngineHints(on, buildPositionPayload(on).moves, {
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
    const next = await refreshEngineHints(on, buildPositionPayload(on).moves, { stockfish: failing, maia: failing });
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
    const next = await refreshEngineHints(on, buildPositionPayload(on).moves, { stockfish: failing, maia: failing });
    assert.ok(next.stockfishHint?.includes("unavailable"));
    assert.ok(next.maiaHint?.includes("unavailable"));
    assert.equal(next.hintFen, null);
  });
});

// REQ: engine_opponent, engine_hints
describe("engine game flow", () => {
  // REQ: mobile_board_layout - the bare turn lives in the frame-top
  // overlay while the game runs, so the status row stays empty.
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
    const frameOpponent = makeNode();
    const frameTurn = makeNode();
    const modeSelect = makeNode();
    const newGameButton = makeNode();
    const engineSelect = makeNode();
    const ratingSelect = makeNode();
    const sfHints = makeNode();
    const maiaHints = makeNode();
    const engineHints = makeNode();
    const stop = startGame(container, doc, {
      statusElement: status,
      frameOpponentElement: frameOpponent,
      frameTurnElement: frameTurn,
      modeElement: modeSelect,
      newGameElement: newGameButton,
      engineElement: engineSelect,
      ratingElement: ratingSelect,
      sfHintsElement: sfHints,
      maiaHintsElement: maiaHints,
      engineHintsElement: engineHints,
      computerDelayMs: 5,
      createEngine: (kind: OpponentKind) => {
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
      assert.equal(frameTurn.textContent, "Black to move");
      assert.equal(status.textContent, "");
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
      assert.equal(frameTurn.textContent, "Black to move");
      assert.equal(status.textContent, "");
      assert.ok(created.includes("stockfish") && created.includes("maia"));
    } finally {
      stop();
    }
  });
});

// REQ: coach_hint - the Tips button fetches level 1 then level 2, labels
// itself along the way, and a shown hint marks the next move as helped.
describe("tips button", () => {
  it("fetches level 1 then level 2 and marks the next move as helped", async () => {
    const realFetch = globalThis.fetch;
    const seenBodies: unknown[] = [];
    const calls: unknown[] = [];
    globalThis.fetch = (async (_url: string, options: { body?: string }) => {
      const body = JSON.parse(options.body ?? "{}") as { level?: unknown };
      seenBodies.push(body.level);
      const level = body.level === 2 ? 2 : 1;
      return {
        ok: true,
        json: async () => ({
          text: level === 2 ? "Konkret ledtråd!" : "Allmän ledtråd!",
          fake: false,
          debug: { prompt: `P${level}`, answer: "!", provider: "test", cached: false },
        }),
      };
    }) as unknown as typeof fetch;
    try {
      const doc: DocumentLike = {
        createElement: (): ElementLike => makeNode(),
      };
      const container = makeNode();
      const status = makeNode();
      const newGameButton = makeNode();
      const tipButton = makeNode();
      const engineHints = makeNode();
      const stop = startGame(container, doc, {
        statusElement: status,
        newGameElement: newGameButton,
        tipElement: tipButton,
        engineHintsElement: engineHints,
        teacherSessionId: "test-session",
        serverSend: (async (action: unknown) => {
          calls.push(action);
          return null;
        }) as never,
        computerDelayMs: 5,
      });
      const squareByName = (name: string): FakeNode => {
        const found = container.children.find((sq) => sq.attrs["data-square"] === name);
        assert.ok(found, `square ${name} rendered`);
        return found;
      };
      try {
        newGameButton.click();
        assert.equal(tipButton.textContent, "💡"); assert.equal(tipButton.attrs["aria-label"], "Tips");
        assert.equal(tipButton.disabled, false);
        tipButton.click();
        await new Promise((resolve) => setTimeout(resolve, 60));
        const texts = (): string[] => engineHints.children.map((child) => child.textContent ?? "");
        assert.ok(texts().some((text) => text.includes("Allmän ledtråd!")), JSON.stringify(texts()));
        assert.equal(tipButton.textContent, "💡"); assert.equal(tipButton.attrs["aria-label"], "Mer tips");
        tipButton.click();
        await new Promise((resolve) => setTimeout(resolve, 60));
        assert.ok(texts().some((text) => text.includes("Konkret ledtråd!")), JSON.stringify(texts()));
        assert.deepEqual(seenBodies, [1, 2]);
        assert.equal(tipButton.textContent, "💡"); assert.equal(tipButton.attrs["aria-label"], "Tips visat");
        assert.equal(tipButton.disabled, true);
        squareByName("e2").click();
        squareByName("e4").click();
        await new Promise((resolve) => setTimeout(resolve, 60));
        const moves = calls.filter(
          (call) => (call as { type?: string }).type === "move",
        ) as { coachShown?: boolean }[];
        assert.equal(moves.length, 1);
        assert.equal(moves[0].coachShown, true, "a shown hint marks the move as helped");
      } finally {
        stop();
      }
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

// REQ: coach_feedback
describe("feedback row", () => {
  it("fetches and shows post-move feedback when enabled", async () => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string) => {
      assert.match(url, /\/api\/sessions\/test-session\/feedback/);
      return {
        ok: true,
        json: async () => ({
          text: "Bra spelat!",
          fake: true,
          debug: { prompt: "P", answer: "Bra spelat!", provider: "fake", cached: false },
        }),
      };
    }) as unknown as typeof fetch;
    try {
      const doc: DocumentLike = {
        createElement: (): ElementLike => makeNode(),
      };
      const container = makeNode();
      const status = makeNode();
      const newGameButton = makeNode();
      const feedbackHints = makeNode();
      const engineHints = makeNode();
      const stop = startGame(container, doc, {
        statusElement: status,
        newGameElement: newGameButton,
        feedbackHintsElement: feedbackHints,
        engineHintsElement: engineHints,
        teacherSessionId: "test-session",
        computerDelayMs: 5,
      });
      const squareByName = (name: string): FakeNode => {
        const found = container.children.find((sq) => sq.attrs["data-square"] === name);
        assert.ok(found, `square ${name} rendered`);
        return found;
      };
      try {
        newGameButton.click();
        feedbackHints.setChecked(true);
        squareByName("e2").click();
        squareByName("e4").click();
        squareByName("e7").click();
        squareByName("e5").click();
        await new Promise((resolve) => setTimeout(resolve, 60));
        const texts = engineHints.children.map((child) => child.textContent ?? "");
        assert.ok(texts.some((text) => text.includes("Bra spelat!")));
        assert.ok(texts.some((text) => text.includes("(demo")));
      } finally {
        stop();
      }
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

// REQ: mixed_opponent
describe("mixed opponent", () => {
  function stockfishLines(pv: string[]): FakeEngine {
    return new FakeEngine(
      "stockfish",
      {
        id: 7,
        fen: "",
        best: { from: "e2", to: "e4" },
        score: { cp: 30, mate: null },
        depth: 12,
        pv,
        moveProbs: [],
      },
      { from: "e2", to: "e4" },
    );
  }

  function sequenceMaia(moves: ({ from: string; to: string } | null)[]): Engine {
    let calls = 0;
    return {
      kind: "maia",
      bestMove: async (fen: string) => ({
        id: 9,
        fen,
        move: moves[Math.min(calls++, moves.length - 1)] ?? null,
      }),
      analyse: async (fen: string) => ({
        id: 9,
        fen,
        best: null,
        score: null,
        depth: null,
        pv: [],
        moveProbs: [],
      }),
      stop: () => {},
      dispose: () => {},
    };
  }

  it("parses the mixed opponent kind", () => {
    assert.equal(parseOpponentKind("mixed"), "mixed");
  });

  it("maps mixed to no single-engine limits", () => {
    const state = { ...createGame(), aiLevel: 4 as const, maiaRating: 1800 };
    assert.deepEqual(engineLimitsFor("mixed", state), {});
  });

  it("combines classic, stockfish and maia candidates and picks uniformly", async () => {
    const state = { ...vsComputer(), aiLevel: 3 as const, maiaRating: 1500 };
    // Fresh fakes per call: the Maia sampler is stateful.
    const deps = () => ({
      stockfish: stockfishLines(["e2e4 e7e5", "d2d4", "g1f3"]),
      maia: sequenceMaia([
        { from: "c2", to: "c4" },
        { from: "b1", to: "c3" },
        { from: "g1", to: "f3" },
      ]),
    });
    const classic = (): { fromFile: number; fromRow: number; toFile: number; toRow: number } => ({
      fromFile: 4,
      fromRow: 6,
      toFile: 4,
      toRow: 5,
    });
    assert.deepEqual(await mixedEngineComputerMove(state, deps(), classic, () => 0), {
      fromFile: 4,
      fromRow: 6,
      toFile: 4,
      toRow: 5,
    });
    assert.deepEqual(await mixedEngineComputerMove(state, deps(), classic, () => 0.999), {
      fromFile: 1,
      fromRow: 7,
      toFile: 2,
      toRow: 5,
    });
  });

  it("deduplicates repeated suggestions across engines", async () => {
    const state = vsComputer();
    const deps = {
      stockfish: stockfishLines(["e2e4", "e2e4"]),
      maia: sequenceMaia([
        { from: "e2", to: "e4" },
        { from: "e2", to: "e4" },
        { from: "e2", to: "e4" },
      ]),
    };
    const classic = (): { fromFile: number; fromRow: number; toFile: number; toRow: number } => ({
      fromFile: 4,
      fromRow: 6,
      toFile: 4,
      toRow: 4,
    });
    assert.deepEqual(await mixedEngineComputerMove(state, deps, classic, () => 0.5), {
      fromFile: 4,
      fromRow: 6,
      toFile: 4,
      toRow: 4,
    });
  });

  it("ignores illegal suggestions and falls back to a random legal move when the pool is empty", async () => {
    const state = vsComputer();
    const deps = {
      stockfish: stockfishLines(["e2e5"]),
      maia: sequenceMaia([{ from: "e2", to: "e5" }]),
    };
    assert.deepEqual(await mixedEngineComputerMove(state, deps, null, () => 0), {
      fromFile: 0,
      fromRow: 6,
      toFile: 0,
      toRow: 5,
    });
  });

  it("keeps playing a random legal move when every engine fails", async () => {
    const state = vsComputer();
    const failing = (kind: EngineKind): FakeEngine =>
      new FakeEngine(
        kind,
        { id: 0, fen: "", best: null, score: null, depth: null, pv: [], moveProbs: [] },
        null,
        true,
      );
    const throwing = (): null => {
      throw new Error("classic down");
    };
    assert.deepEqual(
      await mixedEngineComputerMove(
        state,
        { stockfish: failing("stockfish"), maia: failing("maia") },
        throwing,
        () => 0,
      ),
      { fromFile: 0, fromRow: 6, toFile: 0, toRow: 5 },
    );
  });

  it("ignores a stale stockfish analysis", async () => {
    const state = vsComputer();
    const stale: Engine = {
      kind: "stockfish",
      bestMove: async (fen: string) => ({ id: 7, fen, move: null }),
      analyse: async () => ({
        id: 7,
        fen: "stale-fen",
        best: { from: "e2", to: "e4" },
        score: { cp: 30, mate: null },
        depth: 12,
        pv: ["e2e4"],
        moveProbs: [],
      }),
      stop: () => {},
      dispose: () => {},
    };
    const deps = { stockfish: stale, maia: sequenceMaia([{ from: "d2", to: "d4" }]) };
    assert.deepEqual(await mixedEngineComputerMove(state, deps, null, () => 0), {
      fromFile: 3,
      fromRow: 6,
      toFile: 3,
      toRow: 4,
    });
  });

  it("resolves null when it is not the computer's turn", async () => {
    const human = { ...vsComputer(), turn: "black" as const };
    const deps = {
      stockfish: stockfishLines(["e2e4"]),
      maia: sequenceMaia([{ from: "e2", to: "e4" }]),
    };
    assert.equal(await mixedEngineComputerMove(human, deps, null), null);
  });

  it("keys promotion variants separately", () => {
    assert.notEqual(
      mixedMoveKey({ from: "e7", to: "e8", promotion: "q" }),
      mixedMoveKey({ from: "e7", to: "e8", promotion: "r" }),
    );
    assert.equal(
      mixedMoveKey({ from: "e7", to: "e8" }),
      mixedMoveKey({ from: "e7", to: "e8", promotion: undefined }),
    );
  });
});
