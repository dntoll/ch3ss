// REQ: eval_graph - the client-side fen->score journal that keeps the
// sparkline across server-owned positions.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createInitialBoard, initialCastlingRights, toFen } from "../src/model.ts";
import { createGame } from "../src/controller.ts";
import {
  evalGraphPoints,
  loadEvalJournal,
  recordEval,
  saveEvalJournal,
  stateWithJournalEvals,
} from "../src/engine_client.ts";
import type { GameState } from "../src/controller.ts";

const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

function memoryStorage(initial: Record<string, string> = {}): {
  store: Record<string, string>;
  storage: { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void };
} {
  const store: Record<string, string> = { ...initial };
  return {
    store,
    storage: {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => void (store[k] = v),
      removeItem: (k) => void delete store[k],
    },
  };
}

describe("eval journal", () => {
  it("records scores by fen and skips nulls", () => {
    const journal = new Map();
    recordEval(journal, START_FEN, null);
    assert.equal(journal.size, 0);
    recordEval(journal, START_FEN, { cp: 30, mate: null });
    assert.deepEqual(journal.get(START_FEN), { cp: 30, mate: null });
  });

  it("caps the journal instead of growing forever", () => {
    const journal = new Map();
    for (let i = 0; i < 250; i += 1) {
      recordEval(journal, `fen-${i}`, { cp: i, mate: null });
    }
    assert.equal(journal.size, 200);
    assert.equal(journal.has("fen-0"), false);
    assert.equal(journal.get("fen-249")?.cp, 249);
  });

  it("restamps only snapshots the journal knows", () => {
    const board = createInitialBoard();
    const fen = toFen(board, "white", initialCastlingRights(), null);
    const snapshot = {
      board,
      turn: "white" as const,
      selected: null,
      legalTargets: [],
      enPassantTarget: null,
      castlingRights: initialCastlingRights(),
      status: "playing" as const,
      winner: null,
      inCheck: false,
      stockfishHint: null,
      maiaHint: null,
      hintFen: null,
      hintEval: null,
      lastMove: null,
      lastMoveSan: null,
      whiteVerdict: null,
      blackVerdict: null,
    };
    const state: GameState = { ...createGame(), past: [snapshot], future: [] };
    const journal = new Map([[fen, { cp: 42, mate: null }]]);
    const stamped = stateWithJournalEvals(state, journal);
    assert.deepEqual(stamped.past[0].hintEval, { fen, score: { cp: 42, mate: null } });
    assert.deepEqual(evalGraphPoints(stamped).length, 2);
    const unstamped = stateWithJournalEvals(state, new Map());
    assert.equal(unstamped.past[0].hintEval, null);
  });

  it("round-trips through storage and starts empty when corrupt", () => {
    const { store, storage } = memoryStorage();
    assert.equal(loadEvalJournal(storage).size, 0);
    assert.equal(loadEvalJournal(null).size, 0);
    const journal = new Map([[START_FEN, { cp: 30, mate: null }]]);
    saveEvalJournal(storage, journal);
    assert.ok(store["chess-eval-journal-v1"].includes(START_FEN));
    const loaded = loadEvalJournal(storage);
    assert.deepEqual(loaded.get(START_FEN), { cp: 30, mate: null });
    saveEvalJournal(null, journal);
    const corrupt = memoryStorage({ "chess-eval-journal-v1": "not json{" });
    assert.equal(loadEvalJournal(corrupt.storage).size, 0);
    const wrongShape = memoryStorage({ "chess-eval-journal-v1": JSON.stringify({ fen: 1 }) });
    assert.equal(loadEvalJournal(wrongShape.storage).size, 0);
  });

  it("stays in memory when storage throws", () => {
    const fail = (): never => {
      throw new Error("storage unavailable");
    };
    const storage = { getItem: fail, setItem: fail, removeItem: fail };
    assert.equal(loadEvalJournal(storage).size, 0);
    const journal = new Map([[START_FEN, { cp: 30, mate: null }]]);
    assert.doesNotThrow(() => saveEvalJournal(storage, journal));
  });

  it("skips malformed journal entries instead of failing", () => {
    const mixed = memoryStorage({
      "chess-eval-journal-v1": JSON.stringify([
        [START_FEN, { cp: 30, mate: null }],
        "garbage",
        [42, null],
        ["other-fen", { cp: "lots", mate: null }],
      ]),
    });
    const loaded = loadEvalJournal(mixed.storage);
    assert.equal(loaded.size, 1);
    assert.deepEqual(loaded.get(START_FEN), { cp: 30, mate: null });
  });
});
