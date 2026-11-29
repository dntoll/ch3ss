// REQ: maia_engine - Maia-3 through onnxruntime-node on the server, with
// the exact encoding the verified client version uses: the same
// maia_encode/vocabulary, the same elo input, and the same handler
// semantics (argmax at temperature 0, raw softmax top-k for analysis).
// The model file is read from disk; one session is shared and inference
// calls are serialised.
const path = require("node:path");

const MODEL_PATH = path.join(process.cwd(), "public", "maia", "maia3-5m.onnx");

let ort = null;
function loadOrt() {
  if (ort === null) ort = require("onnxruntime-node");
  return ort;
}

let gameModules = null;
function loadGameModules() {
  if (gameModules === null) {
    gameModules = Promise.all([
      import("../src/engines/maia_handler.ts"),
      import("../src/engines/maia_encode.ts"),
    ]).then(([handler, encode]) => ({ handler, encode }));
  }
  return gameModules;
}

function createMaiaEngine({ modelPath = MODEL_PATH } = {}) {
  let sessionPromise = null;
  // Serialise inference: one run at a time on the shared session.
  let tail = Promise.resolve();

  function ensureSession() {
    if (sessionPromise === null) {
      sessionPromise = (async () => {
        const ortModule = loadOrt();
        return ortModule.InferenceSession.create(modelPath, { executionProviders: ["cpu"] });
      })();
      sessionPromise.catch(() => {
        sessionPromise = null;
      });
    }
    return sessionPromise;
  }

  function infer(input) {
    const run = tail.then(async () => {
      const session = await ensureSession();
      const ortModule = loadOrt();
      const elos = new BigInt64Array([BigInt(input.elo)]);
      const feeds = {
        tokens: new ortModule.Tensor("float32", input.tokens, [1, 64, 97]),
        self_elos: new ortModule.Tensor("int64", elos, [1]),
        oppo_elos: new ortModule.Tensor("int64", elos, [1]),
      };
      const output = await session.run(feeds);
      const logits = output.logits_move.data;
      if (logits instanceof Float32Array) return logits;
      return Float32Array.from(logits);
    });
    tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async function handler() {
    const modules = await loadGameModules();
    return modules.handler.createMaiaHandler(infer);
  }

  return {
    // REQ: maia_engine - one human-like reply at the given rating.
    async play(fen, { elo = 1500, temperature = 1 } = {}) {
      const handle = await handler();
      const result = await handle.handle({ id: 1, kind: "bestMove", fen, limits: { elo, temperature } });
      return "move" in result ? result.move : null;
    },

    // REQ: maia_engine - raw softmax top-k probabilities for analysis.
    async analyse(fen, { elo = 1500, multipv = 3 } = {}) {
      const handle = await handler();
      const result = await handle.handle({ id: 1, kind: "analyse", fen, limits: { elo, multipv } });
      if (!("moveProbs" in result)) return { probs: [] };
      return {
        probs: result.moveProbs.map((scored) => ({
          move: `${scored.move.from}${scored.move.to}${scored.move.promotion ?? ""}`,
          from: scored.move.from,
          to: scored.move.to,
          promotion: scored.move.promotion,
          probability: scored.probability,
        })),
      };
    },

    async close() {
      // The shared onnxruntime session has no per-engine state to free.
    },
  };
}

module.exports = { MODEL_PATH, createMaiaEngine };
