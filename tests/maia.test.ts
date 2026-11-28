import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import * as ort from "onnxruntime-web";

const serverRequire = createRequire(import.meta.url)("../server.js") as {
  requestHandler: (req: unknown, res: unknown) => void;
  resolveFile: (url: string) => string | null;
};
import { createMaiaHandler } from "../src/engines/maia_handler.ts";
import type { MaiaInfer } from "../src/engines/maia_handler.ts";
import { loadModelBytes } from "../src/engines/maia_worker.ts";
import type { MaiaModelStore } from "../src/engines/maia_worker.ts";
import { getAllPossibleMoves } from "../src/engines/maia_encode.ts";
import type { EngineWorkerRequest } from "../src/engines/protocol.ts";
import type { BestMoveResult, EngineAnalysis } from "../src/engines/types.ts";

const FIXTURES = join(process.cwd(), "tests", "fixtures");

interface FixturePosition {
  label: string;
  fen: string;
  elo: number;
  top_moves: { uci: string; index: number; prob: number }[];
  argmax_uci: string;
  argmax_index: number;
  legal_mask: number[];
}

function loadVectors(): FixturePosition[] {
  const raw = readFileSync(join(FIXTURES, "maia3_vectors.json"), "utf8");
  return (JSON.parse(raw) as { positions: FixturePosition[] }).positions;
}

const CHECKMATE = "rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 0 1";

function cannedInfer(logits: Float32Array): MaiaInfer {
  return async () => logits;
}

// REQ: maia_engine
describe("maia request handling", () => {
  const vocabulary = getAllPossibleMoves();
  const indexOf = new Map(vocabulary.map((move, i) => [move, i] as const));

  function canned(): Float32Array {
    const logits = new Float32Array(vocabulary.length).fill(-1e9);
    logits[indexOf.get("e2e4")!] = 2;
    logits[indexOf.get("d2d4")!] = 1;
    return logits;
  }

  it("plays the argmax at temperature zero", async () => {
    const handler = createMaiaHandler(cannedInfer(canned()));
    const result = (await handler.handle({
      id: 1,
      kind: "bestMove",
      fen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
      limits: { temperature: 0 },
    })) as BestMoveResult;
    assert.equal(result.id, 1);
    assert.deepEqual(result.move, { from: "e2", to: "e4" });
  });

  it("samples with temperature and stays inside legal moves", async () => {
    const handler = createMaiaHandler(cannedInfer(canned()), { random: () => 0.99 });
    const result = (await handler.handle({
      id: 2,
      kind: "bestMove",
      fen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
      limits: { temperature: 2 },
    })) as BestMoveResult;
    assert.ok(result.move !== null);
    assert.match(`${result.move.from}${result.move.to}`, /^[a-h][1-8][a-h][1-8]$/);
  });

  it("reports top-k probabilities in rank order", async () => {
    const handler = createMaiaHandler(cannedInfer(canned()));
    const result = (await handler.handle({
      id: 3,
      kind: "analyse",
      fen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
      limits: { multipv: 2 },
    })) as EngineAnalysis;
    assert.equal(result.moveProbs.length, 2);
    assert.deepEqual(result.moveProbs[0].move, { from: "e2", to: "e4" });
    assert.deepEqual(result.moveProbs[1].move, { from: "d2", to: "d4" });
    assert.ok(result.moveProbs[0].probability > result.moveProbs[1].probability);
    const total = result.moveProbs.reduce((sum, m) => sum + m.probability, 0);
    assert.ok(Math.abs(total - 1) < 1e-6);
    assert.deepEqual(result.best, { from: "e2", to: "e4" });
  });

  it("answers null moves when no legal move exists", async () => {
    let called = false;
    const handler = createMaiaHandler(async () => {
      called = true;
      return new Float32Array(vocabulary.length);
    });
    const move = (await handler.handle({ id: 4, kind: "bestMove", fen: CHECKMATE })) as BestMoveResult;
    const analysis = (await handler.handle({
      id: 5,
      kind: "analyse",
      fen: CHECKMATE,
    })) as EngineAnalysis;
    assert.equal(move.move, null);
    assert.equal(analysis.best, null);
    assert.deepEqual(analysis.moveProbs, []);
    assert.equal(called, false);
  });

  it("rejects invalid positions", async () => {
    const handler = createMaiaHandler(cannedInfer(canned()));
    await assert.rejects(
      handler.handle({ id: 6, kind: "bestMove", fen: "not-a-fen" } as EngineWorkerRequest),
    );
  });

  it("caches the download and reports progress", async () => {
    const memory = new Map<string, ArrayBuffer>();
    const store: MaiaModelStore = {
      get: async (key) => memory.get(key) ?? null,
      put: async (key, data) => void memory.set(key, data),
    };
    let fetches = 0;
    const fetchImpl = (async () => {
      fetches++;
      return {
        ok: true,
        headers: { get: (name: string) => (name === "content-length" ? "6" : null) },
        body: {
          getReader: () => {
            const chunks = [new Uint8Array([1, 2, 3]), new Uint8Array([4, 5, 6])];
            return {
              read: async () => (chunks.length === 0 ? { done: true as const, value: undefined } : { done: false as const, value: chunks.shift()! }),
            };
          },
        },
      };
    }) as unknown as typeof fetch;
    const seen: [number, number | null][] = [];
    const first = await loadModelBytes({
      url: "https://example.invalid/maia3-5m.onnx",
      version: "test-v1",
      store,
      fetchImpl,
      onProgress: (loaded, total) => void seen.push([loaded, total]),
    });
    assert.equal(first.byteLength, 6);
    assert.deepEqual(seen, [
      [3, 6],
      [6, 6],
    ]);
    const second = await loadModelBytes({ version: "test-v1", store, fetchImpl });
    assert.equal(second.byteLength, 6);
    assert.equal(fetches, 1);
    assert.deepEqual(new Uint8Array(second), new Uint8Array([1, 2, 3, 4, 5, 6]));
  });
});

// REQ: maia_engine
describe("maia static routes", () => {
  it("serves the model and runtime with isolation headers", async () => {
    assert.equal(
      serverRequire.resolveFile("/maia/maia3-5m.onnx"),
      ["public", "maia", "maia3-5m.onnx"].join("/"),
    );
    assert.equal(
      serverRequire.resolveFile("/maia/ort/ort-wasm-simd-threaded.wasm"),
      ["public", "maia", "ort", "ort-wasm-simd-threaded.wasm"].join("/"),
    );
    assert.equal(serverRequire.resolveFile("/maia/other.bin"), null);
    const seen = await new Promise<{ status: number; headers: Record<string, string> }>(
      (resolve) => {
        const res = { status: 0, headers: {} as Record<string, string> };
        serverRequire.requestHandler(
          { method: "GET", url: "/maia/ort/ort-wasm-simd-threaded.wasm" },
          {
            writeHead(status: number, headers: Record<string, string>) {
              res.status = status;
              res.headers = headers;
            },
            end() {
              resolve(res);
            },
          },
        );
      },
    );
    assert.equal(seen.status, 200);
    assert.match(seen.headers["Content-Type"], /application\/wasm/);
    assert.equal(seen.headers["Cross-Origin-Opener-Policy"], "same-origin");
    assert.equal(seen.headers["Cross-Origin-Embedder-Policy"], "require-corp");
  });
});

// REQ: maia_engine
describe("maia live model", () => {
  it("matches the official implementation on reference positions", async () => {
    const session = await ort.InferenceSession.create(
      join(process.cwd(), "public", "maia", "maia3-5m.onnx"),
      { executionProviders: ["wasm"] },
    );
    const infer: MaiaInfer = async ({ tokens, elo }) => {
      const elos = new BigInt64Array([BigInt(elo)]);
      const output = await session.run({
        tokens: new ort.Tensor("float32", tokens, [1, 64, 97]),
        self_elos: new ort.Tensor("int64", elos, [1]),
        oppo_elos: new ort.Tensor("int64", elos, [1]),
      });
      return output.logits_move.data as Float32Array;
    };
    const handler = createMaiaHandler(infer);
    for (const pos of loadVectors()) {
      const analysis = (await handler.handle({
        id: 7,
        kind: "analyse",
        fen: pos.fen,
        limits: { elo: pos.elo, multipv: 64 },
      })) as EngineAnalysis;
      assert.ok(analysis.moveProbs.length > 0);
      assert.equal(analysis.moveProbs[0].probability > 0, true);
      const total = analysis.moveProbs.reduce((sum, m) => sum + m.probability, 0);
      assert.ok(Math.abs(total - 1) < 1e-5, `${pos.label}: probs sum to ${total}`);
      const top = analysis.moveProbs[0];
      const topUci = `${top.move.from}${top.move.to}${top.move.promotion ?? ""}`;
      assert.equal(topUci, pos.argmax_uci);
      const expected = pos.top_moves[0].prob;
      assert.ok(Math.abs(top.probability - expected) < 1e-3, `${pos.label}: p=${top.probability} vs ${expected}`);
      assert.ok(pos.legal_mask.length > 0);
      const move = (await handler.handle({
        id: 8,
        kind: "bestMove",
        fen: pos.fen,
        limits: { elo: pos.elo, temperature: 0 },
      })) as BestMoveResult;
      const played = move.move === null ? null : `${move.move.from}${move.move.to}${move.move.promotion ?? ""}`;
      assert.equal(played, pos.argmax_uci);
    }
  });
});
