import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { withEngineEval } from "../src/analysis/stockfish.ts";
import type { EngineEvaluation } from "../src/analysis/stockfish.ts";
import { isEngineWorkerResponse } from "../src/engines/protocol.ts";
import {
  StockfishEngine,
  engineEvaluationFromAnalysis,
  levelToStockfish,
} from "../src/engines/stockfish_engine.ts";
import type { UciPort } from "../src/engines/stockfish_engine.ts";
import { EngineCancelledError } from "../src/engines/types.ts";
import type { EngineAnalysis } from "../src/engines/types.ts";
const server = createRequire(import.meta.url)("../server.js") as {
  requestHandler: (req: unknown, res: unknown) => void;
  resolveFile: (url: string) => string | null;
};
const { requestHandler, resolveFile } = server;

const SCHOLARS = "r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4";
const HANGING_QUEEN = "rnb1kbnr/ppp1pppp/8/3q4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 1";

class FakeUci implements UciPort {
  readonly sent: string[] = [];
  onmessage: ((line: string) => void) | null = null;
  onerror: ((reason: unknown) => void) | null = null;
  terminated = false;

  send(line: string): void {
    this.sent.push(line);
  }

  terminate(): void {
    this.terminated = true;
  }

  receive(line: string): void {
    this.onmessage?.(line);
  }
}

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

async function handshake(port: FakeUci): Promise<void> {
  await tick();
  assert.deepEqual(port.sent, ["uci"]);
  port.receive("id name Stockfish");
  port.receive("uciok");
  await tick();
  assert.deepEqual(port.sent.slice(-1), ["isready"]);
  port.receive("readyok");
  await tick();
}

// REQ: stockfish_engine
describe("stockfish levels", () => {
  it("maps game levels to skill and thinking time", () => {
    assert.deepEqual(levelToStockfish(1), { skill: 0, movetimeMs: 50 });
    assert.deepEqual(levelToStockfish(3), { skill: 10, movetimeMs: 100 });
    assert.deepEqual(levelToStockfish(5), { skill: 20, movetimeMs: 250 });
    assert.deepEqual(levelToStockfish(99), levelToStockfish(3));
  });
});

// REQ: stockfish_engine
describe("stockfish UCI play", () => {
  it("shakes hands once and plays the engine best move", async () => {
    const port = new FakeUci();
    const engine = new StockfishEngine(port);
    const pending = engine.bestMove(SCHOLARS, { level: 1 });
    await handshake(port);
    await tick();
    assert.ok(port.sent.includes("setoption name Skill Level value 0"));
    assert.ok(port.sent.includes(`position fen ${SCHOLARS}`));
    assert.ok(port.sent.includes("go movetime 50"));
    port.receive("info depth 12 score cp 99999 pv h5f7");
    port.receive("bestmove h5f7");
    const result = await pending;
    assert.deepEqual(result.move, { from: "h5", to: "f7" });
    assert.equal(result.fen, SCHOLARS);
    assert.equal(typeof result.id, "number");
    engine.dispose();
  });

  it("parses promotions and empty best moves", async () => {
    const port = new FakeUci();
    const engine = new StockfishEngine(port);
    const promo = engine.bestMove(SCHOLARS);
    await handshake(port);
    await tick();
    port.receive("bestmove e7e8q");
    assert.deepEqual((await promo).move, { from: "e7", to: "e8", promotion: "q" });
    const empty = engine.bestMove(SCHOLARS);
    await tick();
    port.receive("bestmove (none)");
    assert.equal((await empty).move, null);
    engine.dispose();
  });

  it("sends elo limits and only resends changed options", async () => {
    const port = new FakeUci();
    const engine = new StockfishEngine(port);
    const first = engine.bestMove(SCHOLARS, { elo: 1500 });
    await handshake(port);
    await tick();
    assert.ok(port.sent.includes("setoption name UCI_LimitStrength value true"));
    assert.ok(port.sent.includes("setoption name UCI_Elo value 1500"));
    port.receive("bestmove h5f7");
    await first;
    const skillSends = port.sent.filter((l) => l.startsWith("setoption")).length;
    const second = engine.bestMove(SCHOLARS, { elo: 1500 });
    await tick();
    port.receive("bestmove h5f7");
    await second;
    assert.equal(
      port.sent.filter((l) => l.startsWith("setoption")).length,
      skillSends,
      "unchanged options are not resent",
    );
    engine.dispose();
  });

  it("fails pending work when the worker errors", async () => {
    const port = new FakeUci();
    const engine = new StockfishEngine(port);
    const pending = engine.bestMove(SCHOLARS);
    await tick();
    port.onerror?.(new Error("worker crashed"));
    await assert.rejects(pending, /worker crashed/);
    engine.dispose();
  });

  it("times out instead of hanging forever", async () => {
    const port = new FakeUci();
    const engine = new StockfishEngine(port, { timeoutMs: 20 });
    await assert.rejects(engine.bestMove(SCHOLARS), /timed out/);
    engine.dispose();
  });

  it("times out a search that never answers", async () => {
    const port = new FakeUci();
    const engine = new StockfishEngine(port, { timeoutMs: 30 });
    const pending = engine.bestMove(SCHOLARS);
    await handshake(port);
    await tick();
    assert.ok(port.sent.includes("go movetime 100"));
    await assert.rejects(pending, /timed out/);
    engine.dispose();
  });

  it("stop aborts the search and stale answers are discarded", async () => {
    const port = new FakeUci();
    const engine = new StockfishEngine(port);
    const first = engine.bestMove(SCHOLARS);
    await handshake(port);
    await tick();
    engine.stop();
    assert.ok(port.sent.includes("stop"));
    await assert.rejects(first, EngineCancelledError);
    // The aborted search still answers: it must be ignored.
    port.receive("bestmove h5f7");
    const second = engine.bestMove(HANGING_QUEEN);
    await tick();
    port.receive("bestmove d1d5");
    assert.deepEqual((await second).move, { from: "d1", to: "d5" });
    engine.dispose();
  });

  it("dispose terminates the port and rejects further calls", async () => {
    const port = new FakeUci();
    const engine = new StockfishEngine(port);
    const pending = engine.bestMove(SCHOLARS);
    await tick();
    engine.dispose();
    assert.equal(port.terminated, true);
    await assert.rejects(pending, EngineCancelledError);
    await assert.rejects(engine.bestMove(SCHOLARS), EngineCancelledError);
    engine.dispose();
  });
});

// REQ: stockfish_engine, engine_hints
describe("stockfish analyse progress", () => {
  it("reports deepening depth to onProgress", async () => {
    const port = new FakeUci();
    const engine = new StockfishEngine(port);
    const seen: Array<[number, number]> = [];
    const pending = engine.analyse(SCHOLARS, { skill: 20, depth: 12 }, (depthSeen, depthTarget) => {
      seen.push([depthSeen, depthTarget]);
    });
    await handshake(port);
    await tick();
    port.receive("info depth 1 seldepth 1 multipv 1 score cp 10 pv e2e4");
    port.receive("info depth 2 seldepth 2 multipv 1 score cp 12 pv e2e4 e7e5");
    port.receive("info depth 2 seldepth 3 multipv 1 score cp 12 pv e2e4 e7e5");
    port.receive("bestmove e2e4");
    await pending;
    assert.deepEqual(seen, [
      [1, 12],
      [2, 12],
    ]);
    engine.dispose();
  });
});

// REQ: stockfish_engine
describe("stockfish synchronous answers", () => {
  it("survives a warm engine that answers in the same tick", async () => {
    const port = new FakeUci();
    const engine = new StockfishEngine(port);
    port.send = (line: string): void => {
      port.sent.push(line);
      if (line === "uci") port.receive("uciok");
      else if (line === "isready") port.receive("readyok");
      else if (line.startsWith("go ")) {
        port.receive("info depth 12 seldepth 2 multipv 1 score mate 1 pv h5f7");
        port.receive("bestmove h5f7");
      }
    };
    const result = await engine.bestMove(SCHOLARS);
    assert.deepEqual(result.move, { from: "h5", to: "f7" });
    engine.dispose();
  });
});

// REQ: stockfish_engine
describe("stockfish MultiPV analysis", () => {
  async function analysed(port: FakeUci, engine: StockfishEngine): Promise<EngineAnalysis> {
    const pending = engine.analyse(SCHOLARS, { multipv: 3, depth: 12 });
    await handshake(port);
    await tick();
    assert.ok(port.sent.includes("setoption name MultiPV value 3"));
    assert.ok(port.sent.includes("go depth 12"));
    port.receive("info depth 12 seldepth 2 multipv 1 score mate 1 nodes 520 time 10 pv h5f7");
    port.receive("info depth 12 seldepth 3 multipv 2 score cp 312 nodes 900 time 10 pv d1h5 g7g6 h5h4");
    port.receive("info depth 12 seldepth 3 multipv 3 score cp 280 nodes 950 time 10 pv f1c4 g8f6 e4e5");
    port.receive("bestmove h5f7");
    return pending;
  }

  it("reports score, depth and principal variations", async () => {
    const port = new FakeUci();
    const engine = new StockfishEngine(port);
    const analysis = await analysed(port, engine);
    assert.deepEqual(analysis.best, { from: "h5", to: "f7" });
    assert.deepEqual(analysis.score, { cp: 99900, mate: 1 });
    assert.equal(analysis.depth, 12);
    assert.deepEqual(analysis.pv, ["h5f7", "d1h5 g7g6 h5h4", "f1c4 g8f6 e4e5"]);
    assert.deepEqual(analysis.moveProbs, []);
    assert.equal(analysis.fen, SCHOLARS);
    engine.dispose();
  });

  it("feeds withEngineEval without touching the analyzer", async () => {
    const port = new FakeUci();
    const engine = new StockfishEngine(port);
    const analysis = await analysed(port, engine);
    engine.dispose();
    const evaluation: EngineEvaluation = engineEvaluationFromAnalysis(analysis);
    assert.deepEqual(evaluation, { depth: 12, cp: 99900, pv: ["h5f7", "d1h5 g7g6 h5h4", "f1c4 g8f6 e4e5"] });
    const facts = withEngineEval(
      { fen: SCHOLARS } as unknown as Parameters<typeof withEngineEval>[0],
      evaluation,
    );
    assert.deepEqual(facts.stockfish, { depth: 12, cp: 99900, pv: ["h5f7", "d1h5 g7g6 h5h4", "f1c4 g8f6 e4e5"] });
    assert.equal(isEngineWorkerResponse({ id: 1, ok: true, result: {} }), true);
  });
});

// REQ: stockfish_engine
describe("stockfish static routes", () => {
  it("serves the bundled engine files as wasm", async () => {
    assert.equal(
      resolveFile("/stockfish/stockfish-19-lite-single.js"),
      ["public", "stockfish", "stockfish-19-lite-single.js"].join("/"),
    );
    assert.equal(
      resolveFile("/stockfish/stockfish-19-lite-single.wasm"),
      ["public", "stockfish", "stockfish-19-lite-single.wasm"].join("/"),
    );
    assert.equal(resolveFile("/stockfish/other.bin"), null);
    const seen = await get("/stockfish/stockfish-19-lite-single.wasm");
    assert.equal(seen.status, 200);
    assert.match(seen.headers["Content-Type"], /application\/wasm/);
  });
});

// REQ: stockfish_engine
describe("stockfish live engine", () => {
  it("mates in one and wins the hanging queen", async () => {
    const engine = loadLiveEngine();
    const mate = await engine.bestMove(SCHOLARS, { movetimeMs: 200 });
    assert.deepEqual(mate.move, { from: "h5", to: "f7" });
    const mateAnalysis = await engine.analyse(SCHOLARS, { multipv: 3, depth: 10 });
    assert.deepEqual(mateAnalysis.best, { from: "h5", to: "f7" });
    assert.deepEqual(mateAnalysis.score, { cp: 99900, mate: 1 });
    assert.ok(mateAnalysis.pv[0].startsWith("h5f7"));
    const capture = await engine.bestMove(HANGING_QUEEN, { movetimeMs: 200 });
    assert.ok(capture.move !== null);
    assert.equal(capture.move.to, "d5");
    const captureAnalysis = await engine.analyse(HANGING_QUEEN, { depth: 10 });
    assert.ok((captureAnalysis.score?.cp ?? 0) > 500);
    engine.dispose();
  });
});

function loadLiveEngine(): StockfishEngine {
  const require = createRequire(import.meta.url);
  const getEngine = require("../public/stockfish/stockfish-19-lite-single.js") as () => {
    processCommand(cmd: string): void;
    listener: ((line: string) => void) | null;
  };
  const native = getEngine();
  const port: UciPort = {
    onmessage: null,
    send: (line: string): void => native.processCommand(line),
    terminate: (): void => undefined,
  };
  native.listener = (line: string): void => port.onmessage?.(line);
  return new StockfishEngine(port, { movetimeMs: 200, depth: 10 });
}

function get(url: string): Promise<{ status: number; headers: Record<string, string>; body: string }> {
  return new Promise((resolve) => {
    const res = { status: 0, headers: {}, body: "" } as {
      status: number;
      headers: Record<string, string>;
      body: string;
    };
    requestHandler({ method: "GET", url } as never, {
      writeHead(status: number, headers: Record<string, string>) {
        res.status = status;
        res.headers = headers;
      },
      end(data?: string) {
        res.body += data ?? "";
        resolve(res);
      },
    } as never);
  });
}
