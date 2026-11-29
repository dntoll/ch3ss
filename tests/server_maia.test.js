// REQ: maia_engine - Maia-3 through onnxruntime-node on the server, with
// the exact encoding the verified client version uses. Tested against the
// same reference positions as the browser build.
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const FIXTURES = path.join(process.cwd(), "tests", "fixtures");

function loadVectors() {
  const raw = fs.readFileSync(path.join(FIXTURES, "maia3_vectors.json"), "utf8");
  return JSON.parse(raw).positions;
}

describe("server maia engine", () => {
  it("matches the official implementation on reference positions", { timeout: 180000 }, async () => {
    const { createMaiaEngine } = require("../server/maia.js");
    const engine = createMaiaEngine();
    try {
      for (const pos of loadVectors()) {
        const analysis = await engine.analyse(pos.fen, {
          elo: pos.elo,
          multipv: pos.top_moves.length,
        });
        assert.ok(analysis.probs.length > 0, `${pos.label}: no probs`);
        const full = await engine.analyse(pos.fen, { elo: pos.elo, multipv: 64 });
        const total = full.probs.reduce((sum, m) => sum + m.probability, 0);
        assert.ok(Math.abs(total - 1) < 1e-5, `${pos.label}: probs sum to ${total}`);
        const top = analysis.probs[0];
        assert.ok(top !== undefined);
        const topUci = `${top.from}${top.to}${top.promotion ?? ""}`;
        assert.equal(topUci, pos.argmax_uci, `${pos.label}: argmax`);
        assert.ok(
          Math.abs(top.probability - pos.top_moves[0].prob) < 1e-3,
          `${pos.label}: p=${top.probability} vs ${pos.top_moves[0].prob}`,
        );
        const move = await engine.play(pos.fen, { elo: pos.elo, temperature: 0 });
        const played = move === null ? null : `${move.from}${move.to}${move.promotion ?? ""}`;
        assert.equal(played, pos.argmax_uci, `${pos.label}: play`);
      }
    } finally {
      await engine.close();
    }
  });

  it("samples inside legal moves with temperature", { timeout: 120000 }, async () => {
    const { createMaiaEngine } = require("../server/maia.js");
    const engine = createMaiaEngine();
    try {
      const startpos = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
      for (let i = 0; i < 5; i += 1) {
        const move = await engine.play(startpos, { elo: 1500, temperature: 2 });
        assert.ok(move !== null);
        assert.match(`${move.from}${move.to}`, /^[a-h][1-8][a-h][1-8]$/);
      }
    } finally {
      await engine.close();
    }
  });

  it("reports null with no legal moves", async () => {
    const { createMaiaEngine } = require("../server/maia.js");
    const engine = createMaiaEngine();
    try {
      // Stalemated side to move has no legal moves: the handler reports
      // no move and no probs.
      const stalemate = "k7/8/1Q6/8/8/8/8/7K b - - 0 1";
      assert.equal(await engine.play(stalemate, { elo: 1500, temperature: 0 }), null);
    } finally {
      await engine.close();
    }
  });
});
