import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { applyMove, createInitialBoard, initialCastlingRights, toFen } from "../src/model.ts";
import type { Engine, EngineAnalysis } from "../src/engines/types.ts";
import { parseEngineLevel } from "../src/option_parsers.ts";
import {
  createGame,
  handleSquareClick,
  loadGame,
  redoMove,
  saveGame,
  startGame,
  startNewGame,
  undoFullMove,
  undoMove,
} from "../src/controller.ts";
import { buildPositionPayload } from "../src/position_payload.ts";
import {
  evalGraphPoints,
  refreshEngineHints,
  snapshotOf,
} from "../src/engine_client.ts";
import type { GameState } from "../src/controller.ts";
import { renderEvalGraph } from "../src/view.ts";
import type { DocumentLike, ElementLike } from "../src/view.ts";

function makeDoc(): DocumentLike {
  return { createElement: () => makeUi() as unknown as ElementLike };
}

function twoMoves(): GameState {
  let state = createGame();
  state = handleSquareClick(state, 4, 6);
  state = handleSquareClick(state, 4, 4);
  state = handleSquareClick(state, 4, 1);
  return handleSquareClick(state, 4, 3);
}

// REQ: takeback
describe("takeback", () => {
  it("pushes past positions and clears the future on new moves", () => {
    let state = createGame();
    assert.equal(state.past.length, 0);
    state = handleSquareClick(state, 4, 6);
    state = handleSquareClick(state, 4, 4);
    assert.equal(state.past.length, 1);
    assert.equal(state.future.length, 0);
    assert.deepEqual(state.past[0].board, createInitialBoard());
  });

  it("undoes one move and redoes it with the move gliding back and forth", () => {
    const played = twoMoves();
    assert.equal(played.past.length, 2);
    const undone = undoMove(played);
    assert.deepEqual(undone.board, applyE2E4());
    assert.equal(undone.turn, "black");
    assert.equal(undone.future.length, 1);
    assert.deepEqual(undone.animation, [{ fromFile: 4, fromRow: 3, toFile: 4, toRow: 1 }]);
    const redone = redoMove(undone);
    assert.deepEqual(redone.board, played.board);
    assert.equal(redone.turn, "white");
    assert.equal(redone.past.length, 2);
    assert.equal(redone.future.length, 0);
    assert.deepEqual(redone.animation, [{ fromFile: 4, fromRow: 1, toFile: 4, toRow: 3 }]);
  });

  it("does nothing without history", () => {
    const state = createGame();
    assert.equal(undoMove(state), state);
    assert.equal(redoMove(state), state);
  });

  it("drops the redo branch when a new path is taken", () => {
    const played = twoMoves();
    const undone = undoMove(played);
    assert.equal(undone.future.length, 1);
    let next = handleSquareClick(undone, 3, 1);
    next = handleSquareClick(next, 3, 3);
    assert.equal(next.future.length, 0);
    assert.equal(redoMove(next), next);
  });

  it("restores cached hint strings without recalculation", () => {
    const cached: GameState = {
      ...twoMoves(),
      stockfishHint: "White e4: good move",
      maiaHint: "Most players at 1500 play e5 (45%)",
      hintFen: "cached-fen",
    };
    const moved = handleSquareClick(handleSquareClick(cached, 3, 6), 3, 4);
    assert.equal(moved.stockfishHint, null);
    const back = undoMove(moved);
    assert.equal(back.stockfishHint, "White e4: good move");
    assert.equal(back.maiaHint, "Most players at 1500 play e5 (45%)");
    assert.equal(back.hintFen, "cached-fen");
  });

  it("takes back the full round against the computer", () => {
    const vsComputer: GameState = {
      ...twoMoves(),
      mode: "vs-computer",
      humanColor: "white",
    };
    const back = undoFullMove(vsComputer);
    assert.deepEqual(back.board, createInitialBoard());
    assert.equal(back.turn, "white");
    assert.equal(back.past.length, 0);
    assert.equal(back.future.length, 2);
  });

  it("takes back a single move in shared games", () => {
    const back = undoFullMove(twoMoves());
    assert.deepEqual(back.board, applyE2E4());
    assert.equal(back.past.length, 1);
  });

  it("starts new games without history", () => {
    const next = startNewGame(twoMoves(), {
      mode: "two-player",
      humanColor: "white",
      aiLevel: parseEngineLevel(3),
      opponent: "classic",
      maiaRating: 1500,
    });
    assert.equal(next.past.length, 0);
    assert.equal(next.future.length, 0);
  });

  it("keeps snapshot and live state separate", () => {
    const played = twoMoves();
    const snap = snapshotOf(played);
    assert.deepEqual(snap.board, played.board);
    assert.equal(snap.turn, played.turn);
    assert.deepEqual(Object.keys(snap).sort(), [
      "blackVerdict",
      "board",
      "castlingRights",
      "enPassantTarget",
      "hintEval",
      "hintFen",
      "inCheck",
      "lastMove",
      "lastMoveSan",
      "legalTargets",
      "maiaHint",
      "selected",
      "status",
      "stockfishHint",
      "turn",
      "whiteVerdict",
      "winner",
    ].sort());
  });

  it("has undo and redo buttons on the game screen", () => {
    const html = readFileSync(join(process.cwd(), "index.html"), "utf8");
    assert.ok(html.includes('id="undo"'));
    assert.ok(html.includes('id="redo"'));
  });
});

function scoringEngine(scores: Record<string, { cp: number; mate: number | null }>): Engine {
  return {
    kind: "stockfish",
    bestMove: async (fen: string) => ({ id: 1, fen, move: null }),
    analyse: async (fen: string): Promise<EngineAnalysis> => ({
      id: 1,
      fen,
      best: null,
      score: scores[fen] ?? { cp: 0, mate: null },
      depth: 12,
      pv: [],
      moveProbs: [],
    }),
    stop: () => {},
    dispose: () => {},
  };
}

function scoringFen(board: ReturnType<typeof createInitialBoard>, turn: "white" | "black"): string {
  return toFen(board, turn, initialCastlingRights(), null);
}

// REQ: eval_graph
describe("evaluation graph", () => {
  it("plots white-perspective scores for every analysed position", async () => {
    const engine = scoringEngine({});
    let state: GameState = { ...createGame(), showStockfishHints: true };
    state = await refreshEngineHints(state, buildPositionPayload(state).moves, { stockfish: engine });
    state = handleSquareClick(handleSquareClick(state, 4, 6), 4, 4);
    state = await refreshEngineHints(state, buildPositionPayload(state).moves, { stockfish: engine });
    const points = evalGraphPoints(state);
    assert.equal(points.length, 2);
    assert.ok(Math.abs((points[0] ?? 9) - 0) < 1e-9);
    assert.ok(Math.abs((points[1] ?? 9) - 0) < 1e-9);
  });

  it("negates black-to-move scores and pegs mates", async () => {
    const startFen = scoringFen(createInitialBoard(), "white");
    const afterFen = scoringFen(applyMove(createInitialBoard(), 4, 6, 4, 4), "black");
    const engine = scoringEngine({ [startFen]: { cp: 30, mate: null } });
    let state: GameState = { ...createGame(), showStockfishHints: true };
    state = await refreshEngineHints(state, buildPositionPayload(state).moves, { stockfish: engine });
    state = handleSquareClick(handleSquareClick(state, 4, 6), 4, 4);
    const mated = scoringEngine({ [afterFen]: { cp: 0, mate: 2 } });
    state = await refreshEngineHints(state, buildPositionPayload(state).moves, { stockfish: mated });
    assert.deepEqual(evalGraphPoints(state), [30, -1200]);
  });

  it("plots from the human player's perspective against the computer", async () => {
    const startFen = scoringFen(createInitialBoard(), "white");
    const engine = scoringEngine({ [startFen]: { cp: 30, mate: null } });
    let state: GameState = {
      ...createGame(),
      mode: "vs-computer",
      humanColor: "black",
      showStockfishHints: true,
    };
    state = await refreshEngineHints(state, buildPositionPayload(state).moves, { stockfish: engine });
    assert.deepEqual(evalGraphPoints(state), [-30]);
  });

  it("leaves gaps for positions without fresh analysis", () => {
    const moved = handleSquareClick(handleSquareClick(createGame(), 4, 6), 4, 4);
    assert.deepEqual(evalGraphPoints({ ...moved, showStockfishHints: true }), [null, null]);
  });

  it("renders ten pixels per move from the left with a frame", () => {
    const element = makeUi();
    renderEvalGraph(element as unknown as ElementLike, makeDoc(), [0, 600, null, -1200, 200]);
    const svg = element.innerHTML;
    assert.ok(svg.includes("<svg"));
    assert.ok(svg.includes("<rect"));
    assert.ok(svg.includes("5.0,18.0 15.0,10.5"));
    assert.ok(svg.includes("35.0,33.0 45.0,15.5"));
    assert.ok(svg.includes('fill="#f6c945"'));
    assert.ok(svg.includes('stroke-dasharray="3 2"'));
    assert.ok(svg.includes("15.0,10.5 35.0,33.0"));
  });

  it("marks every analysed move, not just the latest", () => {
    const element = makeUi();
    renderEvalGraph(element as unknown as ElementLike, makeDoc(), [10, null, -20]);
    const dots = element.innerHTML.match(/<circle/g) ?? [];
    assert.equal(dots.length, 2);
    const lines = element.innerHTML.match(/<polyline/g) ?? [];
    assert.equal(lines.length, 1);
    assert.ok(element.innerHTML.includes("stroke-dasharray"));
    assert.ok(!/<polyline(?![^>]*stroke-dasharray)/.test(element.innerHTML));
  });

  it("scales small scores up so early moves stay visible", () => {
    const element = makeUi();
    renderEvalGraph(element as unknown as ElementLike, makeDoc(), [0, 100]);
    assert.ok(element.innerHTML.includes("5.0,18.0 15.0,10.5"));
  });

  it("renders nothing without points", () => {
    const element = makeUi();
    renderEvalGraph(element as unknown as ElementLike, makeDoc(), []);
    assert.equal(element.innerHTML, "");
    renderEvalGraph(element as unknown as ElementLike, makeDoc(), [null, null]);
    assert.equal(element.innerHTML, "");
  });

  it("has a graph section below the status that compacts to fit", () => {
    const html = readFileSync(join(process.cwd(), "index.html"), "utf8");
    assert.ok(html.includes('id="eval-graph"'));
    assert.ok(html.indexOf('id="status"') < html.indexOf('id="eval-graph"'));
    const css = readFileSync(join(process.cwd(), "styles.css"), "utf8");
    assert.match(css, /#eval-graph\s+svg\s*{[^}]*max-width\s*:\s*100%/);
  });

  it("renders the graph with a viewBox so it scales down", () => {
    const element = makeUi();
    renderEvalGraph(element as unknown as ElementLike, makeDoc(), [0, 600, null, -1200, 200]);
    assert.ok(element.innerHTML.includes('viewBox="0 0 50 36"'));
  });
});

// REQ: session_persistence
describe("takeback persistence", () => {
  function memoryStorage(): {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem(key: string): void;
    raw(): string | null;
    writeRaw(value: string): void;
  } {
    const data = new Map<string, string>();
    return {
      getItem: (key) => data.get(key) ?? null,
      setItem: (key, value) => void data.set(key, value),
      removeItem: (key) => void data.delete(key),
      raw: () => data.get("chess-game-v2") ?? null,
      writeRaw: (value) => void data.set("chess-game-v2", value),
    };
  }

  async function playedState(): Promise<GameState> {
    const engine = scoringEngine({});
    let state: GameState = { ...createGame(), showStockfishHints: true };
    state = await refreshEngineHints(state, buildPositionPayload(state).moves, { stockfish: engine });
    state = handleSquareClick(handleSquareClick(state, 4, 6), 4, 4);
    return refreshEngineHints(state, buildPositionPayload(state).moves, { stockfish: engine });
  }

  it("saves and restores the undo history with cached hints", async () => {
    const storage = memoryStorage();
    const state = await playedState();
    assert.equal(state.past.length, 1);
    saveGame(state, storage);
    const loaded = loadGame(storage);
    assert.ok(loaded !== null);
    assert.equal(loaded.past.length, 1);
    assert.deepEqual(loaded.past[0].board, createInitialBoard());
    assert.equal(loaded.past[0].hintFen, "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1");
    assert.deepEqual(loaded.lastMove, [{ fromFile: 4, fromRow: 6, toFile: 4, toRow: 4 }]);
    assert.equal(loaded.lastMoveSan, "e4");
    assert.deepEqual(undoMove(loaded).board, createInitialBoard());
    assert.equal(loaded.future.length, 0);
  });

  it("drops a corrupt last move but keeps the game", async () => {
    const storage = memoryStorage();
    saveGame(await playedState(), storage);
    const raw = JSON.parse(storage.raw() as string) as Record<string, unknown>;
    raw.lastMove = [{ fromFile: 99, fromRow: 0, toFile: 0, toRow: 0 }];
    raw.lastMoveSan = 42;
    storage.writeRaw(JSON.stringify(raw));
    const loaded = loadGame(storage);
    assert.ok(loaded !== null);
    assert.equal(loaded.lastMove, null);
    assert.equal(loaded.lastMoveSan, null);
    assert.equal(loaded.past.length, 1);
  });

  it("drops corrupt history but keeps the game", async () => {
    const storage = memoryStorage();
    saveGame(await playedState(), storage);
    const raw = JSON.parse(storage.raw() as string) as { past: unknown[] };
    raw.past[0] = { board: "broken", turn: "white" };
    storage.writeRaw(JSON.stringify(raw));
    const loaded = loadGame(storage);
    assert.ok(loaded !== null);
    assert.deepEqual(loaded.board, applyMove(createInitialBoard(), 4, 6, 4, 4));
    assert.equal(loaded.past.length, 0);
    assert.equal(undoMove(loaded), loaded);
  });
});

function applyE2E4(): ReturnType<typeof createInitialBoard> {
  const board = createInitialBoard();
  board[4][4] = board[6][4];
  board[6][4] = null;
  return board;
}

interface UiEl {
  className: string;
  textContent: string | null;
  innerHTML: string;
  children: UiEl[];
  attrs: Record<string, string>;
  listeners: Record<string, (() => void)[]>;
  checked: boolean;
  value: string;
  disabled: boolean;
  appendChild(child: UiEl): void;
  setAttribute(name: string, value: string): void;
  addEventListener(type: string, listener: () => void): void;
  click(): void;
}

function makeUi(): UiEl {
  const listeners: Record<string, (() => void)[]> = {};
  const el: UiEl = {
    className: "",
    textContent: null,
    innerHTML: "",
    children: [],
    attrs: {},
    listeners,
    checked: false,
    value: "",
    disabled: false,
    appendChild(child: UiEl): void {
      el.children.push(child);
    },
    setAttribute(name: string, value: string): void {
      el.attrs[name] = value;
    },
    addEventListener(type: string, listener: () => void): void {
      (listeners[type] ??= []).push(listener);
    },
    click(): void {
      for (const listener of listeners.click ?? []) listener();
    },
  };
  return el;
}

function clickSquare(container: UiEl, name: string): void {
  const square = container.children.find((child) => child.attrs["data-square"] === name);
  assert.ok(square !== undefined, `no square ${name}`);
  square.click();
}

// REQ: takeback
describe("takeback buttons", () => {
  // REQ: mobile_board_layout - the bare turn lives in the frame-top
  // overlay while the game runs, so the status row stays empty.
  it("undoes and redoes through the game view buttons", () => {
    const doc: DocumentLike = { createElement: () => makeUi() as unknown as ElementLike };
    const container = makeUi();
    const status = makeUi();
    const frameOpponent = makeUi();
    const frameTurn = makeUi();
    const undoButton = makeUi();
    const redoButton = makeUi();
    const stop = startGame(container as unknown as ElementLike, doc, {
      statusElement: status as unknown as ElementLike,
      frameOpponentElement: frameOpponent as unknown as ElementLike,
      frameTurnElement: frameTurn as unknown as ElementLike,
      undoElement: undoButton as unknown as ElementLike,
      redoElement: redoButton as unknown as ElementLike,
    });
    try {
      assert.equal(undoButton.disabled, true);
      assert.equal(redoButton.disabled, true);
      clickSquare(container, "e2");
      clickSquare(container, "e4");
      assert.equal(frameTurn.textContent, "Black to move");
      assert.equal(status.textContent, "");
      assert.equal(undoButton.disabled, false);
      undoButton.click();
      assert.equal(frameTurn.textContent, "White to move");
      assert.equal(status.textContent, "");
      assert.equal(undoButton.disabled, true);
      assert.equal(redoButton.disabled, false);
      redoButton.click();
      assert.equal(frameTurn.textContent, "Black to move");
      assert.equal(status.textContent, "");
      assert.equal(redoButton.disabled, true);
    } finally {
      stop();
    }
  });
});
