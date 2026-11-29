// REQ: stockfish_engine - the native Stockfish pool: UCI over persistent
// pipes, one process per search up to the limit, thinking-time caps, and
// abortable searches.
const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createStockfishPool, levelToPlay } = require("../server/stockfish.js");

const SCHOLARS = "r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4";
const HANGING_QUEEN = "rnb1kbnr/ppp1pppp/8/3q4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 1";

function binaryPath() {
  return (
    process.env.STOCKFISH_PATH ??
    (fs.existsSync(path.join(process.cwd(), "vendor-native", "stockfish"))
      ? path.join(process.cwd(), "vendor-native", "stockfish")
      : "stockfish")
  );
}

function hasBinary() {
  try {
    fs.accessSync(binaryPath(), fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

// A scripted UCI binary: answers handshake, then canned lines per `go`.
function scripted(lines) {
  const script = `
    const lines = ${JSON.stringify(lines)};
    let buf = "";
    process.stdin.on("data", (d) => {
      buf += d.toString();
      const parts = buf.split("\\n");
      buf = parts.pop();
      for (const line of parts) {
        const cmd = line.trim();
        if (cmd === "uci") { process.stdout.write("id name scripted\\nuxiok\\n".replace("uxiok", "uciok")); }
        else if (cmd === "isready") process.stdout.write("readyok\\n");
        else if (cmd.startsWith("go")) {
          for (const out of lines) process.stdout.write(out + "\\n");
        }
      }
    });
  `;
  return { command: process.execPath, args: ["-e", script] };
}

describe("native stockfish pool", () => {
  it("maps levels exactly like the client engine", async () => {
    const { levelToStockfish } = await import("../src/engines/stockfish_engine.ts");
    for (const level of [1, 2, 3, 4, 5]) {
      assert.deepEqual(levelToPlay(level), levelToStockfish(level));
    }
  });

  it("plays a scripted move and reports the score", async () => {
    const fake = scripted([
      "info depth 12 seldepth 20 multipv 1 score cp 36 nodes 100 nps 1000 time 10 pv g1f3 g8f6",
      "bestmove g1f3 ponder g8f6",
    ]);
    const pool = createStockfishPool({
      command: fake.command,
      args: fake.args,
      maxProcesses: 1,
    });
    try {
      const played = await pool.play("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1", {
        skill: 20,
        movetimeMs: 50,
      });
      assert.deepEqual(played.move, { from: "g1", to: "f3" });
      const analysis = await pool.analyse(
        "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1",
        { multipv: 1, depth: 12 },
      );
      assert.deepEqual(analysis.score, { cp: 36, mate: null });
      assert.equal(analysis.lines.length, 1);
      assert.ok(analysis.lines[0].pv[0].startsWith("g1f3"));
    } finally {
      await pool.close();
    }
  });

  it("parses mate scores", async () => {
    const fake = scripted([
      "info depth 12 seldepth 2 multipv 1 score mate 1 pv h5f7",
      "bestmove h5f7",
    ]);
    const pool = createStockfishPool({
      command: fake.command,
      args: fake.args,
      maxProcesses: 1,
    });
    try {
      const analysis = await pool.analyse(SCHOLARS, { multipv: 1, depth: 12 });
      assert.deepEqual(analysis.score, { cp: 99900, mate: 1 });
      assert.deepEqual(analysis.best, { from: "h5", to: "f7" });
    } finally {
      await pool.close();
    }
  });

  it("serialises searches through one process", async () => {
    const fake = {
      command: process.execPath,
      args: [
        "-e",
        `
        let n = 0;
        let buf = "";
        process.stdin.on("data", (d) => {
          buf += d.toString();
          const parts = buf.split("\\n");
          buf = parts.pop();
          for (const line of parts) {
            const cmd = line.trim();
            if (cmd === "uci") process.stdout.write("uciok\\n");
            else if (cmd === "isready") process.stdout.write("readyok\\n");
            else if (cmd.startsWith("position")) { n += 1; }
            else if (cmd.startsWith("go")) {
              const seen = n;
              setTimeout(() => process.stdout.write("bestmove a2a3\\n"), 60);
              void seen;
            }
          }
        });
      `,
      ],
    };
    const pool = createStockfishPool({ ...fake, maxProcesses: 1 });
    try {
      const both = await Promise.all([
        pool.play("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1", { movetimeMs: 10 }),
        pool.play("rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1", { movetimeMs: 10 }),
      ]);
      assert.equal(pool.processCount(), 1);
      assert.deepEqual(
        both.map((r) => r.move),
        [
          { from: "a2", to: "a3" },
          { from: "a2", to: "a3" },
        ],
      );
    } finally {
      await pool.close();
    }
  });

  it("aborts a running search and reuses the process", async () => {
    const fake = {
      command: process.execPath,
      args: [
        "-e",
        `
        let buf = "";
        let timer = null;
        const answer = () => {
          if (timer !== null) { clearTimeout(timer); timer = null; }
          process.stdout.write("bestmove a2a3\\n");
        };
        process.stdin.on("data", (d) => {
          buf += d.toString();
          const parts = buf.split("\\n");
          buf = parts.pop();
          for (const line of parts) {
            const cmd = line.trim();
            if (cmd === "uci") process.stdout.write("uciok\\n");
            else if (cmd === "isready") process.stdout.write("readyok\\n");
            else if (cmd === "stop") answer();
            else if (cmd.startsWith("go")) {
              if (timer === null) timer = setTimeout(answer, 5000);
            }
          }
        });
      `,
      ],
    };
    const pool = createStockfishPool({ ...fake, maxProcesses: 1 });
    try {
      const controller = new AbortController();
      const pending = pool.analyse(
        "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
        { multipv: 1, depth: 30 },
        controller.signal,
      );
      controller.abort();
      await assert.rejects(pending, /aborted/i);
      const next = await pool.play("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1", {
        movetimeMs: 10,
      });
      assert.deepEqual(next.move, { from: "a2", to: "a3" });
    } finally {
      await pool.close();
    }
  });

  it("mates in one and wins the hanging queen with the real binary", { timeout: 120000 }, async () => {
    if (!hasBinary()) {
      console.log("skipping: no native stockfish binary (STOCKFISH_PATH or vendor-native/stockfish)");
      return;
    }
    const pool = createStockfishPool({ command: binaryPath(), maxProcesses: 1 });
    try {
      const mate = await pool.play(SCHOLARS, { skill: 20, movetimeMs: 300 });
      assert.deepEqual(mate.move, { from: "h5", to: "f7" });
      const mateAnalysis = await pool.analyse(SCHOLARS, { multipv: 1, depth: 12 });
      assert.equal(mateAnalysis.score.mate, 1);
      assert.deepEqual(mateAnalysis.best, { from: "h5", to: "f7" });
      const capture = await pool.play(HANGING_QUEEN, { skill: 20, movetimeMs: 300 });
      assert.deepEqual(capture.move, { from: "e4", to: "d5" });
    } finally {
      await pool.close();
    }
  });
});
