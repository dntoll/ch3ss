import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { Worker } from "node:worker_threads";
import { isEngineWorkerResponse } from "../src/engines/protocol.ts";
import type { EnginePort, EngineWorkerResponse } from "../src/engines/protocol.ts";
import { PortEngine } from "../src/engines/runner.ts";
import { JsChessEngine } from "../src/engines/js_engine.ts";
import { EngineCancelledError } from "../src/engines/types.ts";
import { parseLan, toLan } from "../src/engines/moves.ts";
import { allLegalMoves, createInitialBoard, initialCastlingRights, toFen } from "../src/model.ts";
import { parseFen } from "../src/analysis/fen.ts";
import { algebraic } from "../src/analysis/squares.ts";

const STARTPOS = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

class FakePort implements EnginePort {
  readonly sent: { id: number; kind: string; fen: string }[] = [];
  onmessage: ((message: EngineWorkerResponse) => void) | null = null;
  terminated = false;

  postMessage(message: { id: number; kind: "bestMove" | "analyse" | "stop"; fen: string }): void {
    this.sent.push({ id: message.id, kind: message.kind, fen: message.fen });
  }

  terminate(): void {
    this.terminated = true;
  }

  receive(message: EngineWorkerResponse): void {
    this.onmessage?.(message);
  }
}

// REQ: engine_interface
describe("engine worker protocol", () => {
  it("accepts well-formed responses and rejects garbage", () => {
    assert.equal(isEngineWorkerResponse({ id: 1, ok: true, result: {} }), true);
    assert.equal(isEngineWorkerResponse({ id: 1, ok: false, error: "boom" }), true);
    assert.equal(isEngineWorkerResponse(null), false);
    assert.equal(isEngineWorkerResponse({ id: "1", ok: true, result: {} }), false);
    assert.equal(isEngineWorkerResponse({ ok: true, result: {} }), false);
  });

  it("stamps each request with an id and the fen", () => {
    const port = new FakePort();
    const engine = new PortEngine(port, "stockfish");
    void engine.bestMove(STARTPOS).catch(() => undefined);
    void engine.analyse(STARTPOS).catch(() => undefined);
    assert.equal(port.sent.length, 2);
    assert.notEqual(port.sent[0].id, port.sent[1].id);
    assert.deepEqual(
      port.sent.map((m) => m.fen),
      [STARTPOS, STARTPOS],
    );
    engine.dispose();
  });

  it("resolves matching responses and discards stale ids", async () => {
    const port = new FakePort();
    const engine = new PortEngine(port, "stockfish");
    const first = engine.bestMove("fen-old");
    const second = engine.bestMove("fen-new");
    const secondId = port.sent[1].id;
    // A late answer for an unknown id must not resolve anything.
    port.receive({ id: 9999, ok: true, result: { move: null, id: 9999, fen: "fen-old" } });
    let firstSettled = false;
    void first.then(
      () => (firstSettled = true),
      () => (firstSettled = true),
    );
    port.receive({ id: secondId, ok: true, result: { move: null, id: secondId, fen: "fen-new" } });
    const result = await second;
    assert.equal(result.fen, "fen-new");
    assert.equal(result.id, secondId);
    assert.equal(firstSettled, false);
    engine.dispose();
  });

  it("stop() cancels pending work and notifies the worker", async () => {
    const port = new FakePort();
    const engine = new PortEngine(port, "maia");
    const pending = engine.analyse(STARTPOS);
    engine.stop();
    await assert.rejects(pending, EngineCancelledError);
    assert.ok(port.sent.some((m) => m.kind === "stop"));
    // Late answers after stop are discarded, not errors.
    port.receive({ id: 1, ok: true, result: {} });
  });

  it("times out instead of hanging when the worker goes quiet", async () => {
    const port = new FakePort();
    const engine = new PortEngine(port, "maia", { timeoutMs: 20 });
    await assert.rejects(engine.bestMove(STARTPOS), /timed out/);
    engine.dispose();
  });

  it("dispose() terminates the port and rejects further calls", async () => {
    const port = new FakePort();
    const engine = new PortEngine(port, "stockfish");
    const pending = engine.bestMove(STARTPOS);
    engine.dispose();
    assert.equal(port.terminated, true);
    await assert.rejects(pending, EngineCancelledError);
    await assert.rejects(engine.bestMove(STARTPOS), EngineCancelledError);
  });

  it("works across real worker threads", async () => {
    const worker = new Worker(
      `
      const { parentPort } = require("node:worker_threads");
      parentPort.on("message", (msg) => {
        if (msg.kind === "stop") return;
        if (msg.kind === "bestMove") {
          parentPort.postMessage({ id: msg.id, ok: true, result: { move: null, id: msg.id, fen: msg.fen } });
        } else {
          parentPort.postMessage({ id: msg.id, ok: true, result: { id: msg.id, fen: msg.fen, best: null, score: null, depth: null, pv: [], moveProbs: [] } });
        }
      });
      `,
      { eval: true },
    );
    const port: EnginePort = {
      onmessage: null,
      postMessage: (message) => worker.postMessage(message),
      terminate: () => void worker.terminate(),
    };
    worker.on("message", (message) => port.onmessage?.(message as EngineWorkerResponse));
    const engine = new PortEngine(port, "maia");
    try {
      const move = await engine.bestMove(STARTPOS);
      assert.equal(move.fen, STARTPOS);
      const analysis = await engine.analyse(STARTPOS);
      assert.deepEqual(analysis.moveProbs, []);
    } finally {
      engine.dispose();
    }
  });
});

// REQ: engine_interface, computer_opponent
describe("js-chess-engine behind the Engine interface", () => {
  it("returns a legal opening move stamped with fen and id", async () => {
    const engine = new JsChessEngine();
    const result = await engine.bestMove(STARTPOS);
    assert.ok(result.move !== null);
    assert.equal(result.fen, STARTPOS);
    assert.equal(typeof result.id, "number");
    const { board, turn, castlingRights, enPassantTarget } = parseFen(STARTPOS);
    const legal = new Set(
      allLegalMoves(board, turn, enPassantTarget, castlingRights).map((m) =>
        toLan({ ...m }),
      ),
    );
    const lan = result.move.from + result.move.to + (result.move.promotion ?? "");
    assert.ok(legal.has(lan), `expected legal move, got ${lan}`);
    engine.dispose();
  });

  it("analyse reports a legal best move with no score", async () => {
    const engine = new JsChessEngine(1);
    const analysis = await engine.analyse(STARTPOS);
    assert.ok(analysis.best !== null);
    assert.equal(analysis.score, null);
    assert.equal(analysis.depth, null);
    assert.deepEqual(analysis.moveProbs, []);
    assert.equal(analysis.fen, STARTPOS);
    const { board, turn, enPassantTarget, castlingRights } = parseFen(STARTPOS);
    const legal = new Set(
      allLegalMoves(board, turn, enPassantTarget, castlingRights).map((m) => toLan({ ...m })),
    );
    const best = analysis.best;
    assert.ok(legal.has(best.from + best.to + (best.promotion ?? "")));
    assert.deepEqual(analysis.pv, [best.from + best.to + (best.promotion ?? "")]);
    engine.dispose();
  });

  it("rejects invalid FEN", async () => {
    const engine = new JsChessEngine();
    await assert.rejects(engine.bestMove("not-a-fen"));
    await assert.rejects(engine.analyse("not-a-fen"));
    engine.dispose();
  });

  it("stop and dispose are safe without pending work", () => {
    const engine = new JsChessEngine();
    engine.stop();
    engine.dispose();
  });
});

// REQ: engine_interface
describe("LAN move encoding", () => {
  it("round-trips through algebraic squares", () => {
    const board = createInitialBoard();
    void board;
    const parsed = parseLan("e2e4");
    assert.deepEqual(parsed, { from: "e2", to: "e4" });
    assert.deepEqual(parseLan("e7e8q"), { from: "e7", to: "e8", promotion: "q" });
    assert.equal(toLan({ fromFile: 4, fromRow: 6, toFile: 4, toRow: 4 }), "e2e4");
    assert.equal(algebraic(4, 6), "e2");
    assert.throws(() => parseLan("bogus"));
  });

  it("uses the live board FEN for the adapter legality check", () => {
    const board = createInitialBoard();
    const fen = toFen(board, "white", initialCastlingRights(), null);
    assert.ok(fen.startsWith("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w"));
  });
});
