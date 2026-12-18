// REQ: stockfish_engine - native Stockfish through UCI over persistent
// pipes (no WASM). A small process pool bounds concurrent searches; each
// search carries thinking-time caps, and an aborted search sends `stop`,
// stays in sync, and frees its process for the next one.
const { spawn } = require("node:child_process");

// Mirrors the client level mapping exactly (verified by parity test):
// skill weakens play, movetime caps thinking time per level.
function levelToPlay(level) {
  switch (level) {
    case 1:
      return { skill: 0, movetimeMs: 50 };
    case 2:
      return { skill: 5, movetimeMs: 80 };
    case 3:
      return { skill: 10, movetimeMs: 100 };
    case 4:
      return { skill: 15, movetimeMs: 150 };
    case 5:
      return { skill: 20, movetimeMs: 250 };
    default:
      return { skill: 10, movetimeMs: 100 };
  }
}

const ANALYSIS_MAX_DEPTH = 18;
const ANALYSIS_MOVETIME_MS = 4000;
const SEARCH_TIMEOUT_SLACK_MS = 15000;

function parseMove(uci) {
  if (typeof uci !== "string" || uci === "(none)") return null;
  const move = uci.trim();
  if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(move)) return null;
  const out = { from: move.slice(0, 2), to: move.slice(2, 4) };
  if (move.length === 5) out.promotion = move[4];
  return out;
}

function parseScore(text) {
  const mate = /score mate (-?\d+)/.exec(text);
  if (mate !== null) {
    const mates = Number(mate[1]);
    const sign = mates > 0 ? 1 : mates < 0 ? -1 : 0;
    return { cp: sign * (100000 - 100 * Math.abs(mates)), mate: mates };
  }
  const cp = /score cp (-?\d+)/.exec(text);
  if (cp !== null) return { cp: Number(cp[1]), mate: null };
  return null;
}

function parseInfo(line) {
  const depth = /info depth (\d+)/.exec(line);
  if (depth === null) return null;
  const multipv = /multipv (\d+)/.exec(line);
  const score = parseScore(line);
  if (score === null) return null;
  const pv = line.split(/\spv\s+/)[1];
  if (pv === undefined) return null;
  return {
    depth: Number(depth[1]),
    multipv: multipv === null ? 1 : Number(multipv[1]),
    score,
    pv: pv.trim().split(/\s+/).filter(Boolean),
  };
}

function abortedError() {
  const error = new Error("search aborted");
  error.code = "ABORTED";
  return error;
}

function createStockfishPool({ command = "stockfish", args = [], maxProcesses = 2 } = {}) {
  const idle = [];
  const live = new Set();
  const waiters = [];
  let closed = false;

  function write(proc, line) {
    return new Promise((resolve, reject) => {
      if (proc.dead) {
        reject(new Error("stockfish process exited"));
        return;
      }
      proc.proc.stdin.write(`${line}\n`, (error) => {
        if (error) reject(error);
        else resolve();
      });
    });
  }

  function destroy(proc) {
    live.delete(proc);
    proc.dead = true;
    try {
      proc.proc.kill("SIGKILL");
    } catch {
      // Already gone.
    }
  }

  function spawnOne() {
    return new Promise((resolve, reject) => {
      const child = spawn(command, args, { stdio: ["pipe", "pipe", "ignore"] });
      const proc = { proc: child, buffer: "", skill: null, dead: false, onLine: null };
      live.add(proc);
      const fail = (error) => {
        destroy(proc);
        if (!settled) {
          settled = true;
          reject(error instanceof Error ? error : new Error(String(error)));
        }
      };
      let settled = false;
      child.on("error", fail);
      child.on("exit", () => fail(new Error("stockfish process exited")));
      child.stdout.on("data", (chunk) => {
        proc.buffer += chunk.toString();
        const parts = proc.buffer.split("\n");
        proc.buffer = parts.pop() ?? "";
        for (const raw of parts) {
          const line = raw.trim();
          if (line.length > 0 && proc.onLine !== null) {
            try {
              proc.onLine(line);
            } catch {
              // A listener failure must not kill the reader loop.
            }
          }
        }
      });
      const ready = [];
      proc.onLine = (line) => {
        if (line === "uciok" || line === "readyok") {
          const next = ready.shift();
          if (next) next();
        }
      };
      const waitFor = (value) =>
        new Promise((done) => {
          ready.push(() => done(value));
        });
      child.stdin.write("uci\n", async () => {
        try {
          await waitFor("uciok");
          await write(proc, "isready");
          await waitFor("readyok");
          if (closed) {
            destroy(proc);
            reject(new Error("pool closed"));
            return;
          }
          settled = true;
          resolve(proc);
        } catch (error) {
          fail(error);
        }
      });
    });
  }

  async function acquire() {
    const ready = idle.pop();
    if (ready !== undefined && !ready.dead) return ready;
    if (ready !== undefined) live.delete(ready);
    if (live.size < maxProcesses) return spawnOne();
    return new Promise((resolve, reject) => {
      waiters.push({ resolve, reject });
    });
  }

  function release(proc) {
    if (proc.dead) {
      live.delete(proc);
    } else if (closed) {
      destroy(proc);
    } else if (waiters.length > 0) {
      const next = waiters.shift();
      if (next) next.resolve(proc);
      return;
    } else {
      idle.push(proc);
      return;
    }
    const next = waiters.shift();
    if (next) {
      spawnOne().then(next.resolve, next.reject);
    }
  }

  // One search on an acquired process: position, skill, go; collect info
  // until bestmove. Abort sends `stop` and still consumes the bestmove so
  // the process stays in sync for the next search.
  function run(proc, { fen, skill, go, signal, timeoutMs }) {
    return new Promise((resolve, reject) => {
      let done = false;
      let timer = null;
      const finish = (fn) => (value) => {
        if (done) return;
        done = true;
        if (timer !== null) clearTimeout(timer);
        if (signal !== undefined) signal.removeEventListener("abort", onAbort);
        proc.onLine = null;
        fn(value);
      };
      const succeed = finish((value) => {
        release(proc);
        resolve(value);
      });
      const fail = finish((error) => {
        destroy(proc);
        const next = waiters.shift();
        if (next) spawnOne().then(next.resolve, next.reject);
        reject(error);
      });
      const abortFinish = finish(() => {
        release(proc);
        reject(abortedError());
      });
      const onAbort = () => {
        if (done) return;
        // Ask for a prompt bestmove, then report the abort once the
        // engine answers and the protocol is back in sync.
        void write(proc, "stop").catch(() => {});
        proc.onLine = (line) => {
          if (line.startsWith("bestmove")) abortFinish();
        };
      };
      const infos = new Map();
      proc.onLine = (line) => {
        if (line.startsWith("bestmove")) {
          const parts = line.split(/\s+/);
          succeed({ bestmove: parts[1] ?? null, infos: [...infos.values()] });
          return;
        }
        const info = parseInfo(line);
        if (info !== null) infos.set(info.multipv, info);
      };
      // Registered after the collector so a pre-aborted signal replaces
      // it with the abort watcher instead of being overwritten by it.
      if (signal !== undefined) {
        if (signal.aborted) {
          onAbort();
        } else {
          signal.addEventListener("abort", onAbort, { once: true });
        }
      }
      timer = setTimeout(() => {
        fail(new Error("stockfish search timed out"));
      }, timeoutMs);
      if (timer.unref) timer.unref();
      (async () => {
        try {
          if (skill !== null && skill !== undefined && proc.skill !== skill) {
            await write(proc, `setoption name Skill Level value ${skill}`);
            proc.skill = skill;
          }
          // Always send position+go, even when aborting: the abort watcher
          // above consumes the coming bestmove, which keeps the process in
          // sync for the next search.
          await write(proc, `position fen ${fen}`);
          await write(proc, go);
        } catch (error) {
          fail(error instanceof Error ? error : new Error(String(error)));
        }
      })();
    });
  }

  async function withProcess(work) {
    if (closed) throw new Error("pool closed");
    const proc = await acquire();
    if (closed) {
      release(proc);
      throw new Error("pool closed");
    }
    return work(proc);
  }

  const pool = {
    processCount() {
      return live.size;
    },

    // REQ: stockfish_engine - a reply move with its evaluation.
    async play(fen, { skill = 10, movetimeMs = 100 } = {}, signal) {
      const clamped = Math.max(10, Math.min(2000, movetimeMs));
      return withProcess(async (proc) => {
        const { bestmove, infos } = await run(proc, {
          fen,
          skill,
          go: `go movetime ${clamped}`,
          signal,
          timeoutMs: clamped + SEARCH_TIMEOUT_SLACK_MS,
        });
        const move = parseMove(bestmove);
        const last = infos.length > 0 ? infos[infos.length - 1] : null;
        return { move, score: last?.score ?? null };
      });
    },

    // REQ: stockfish_engine - MultiPV analysis with score and lines.
    // REQ: mixed_opponent - mixed replies analyse at the game level's
    // skill and thinking time instead of full strength; hints keep the
    // default, so they stay full-strength.
    async analyse(fen, { multipv = 1, depth = ANALYSIS_MAX_DEPTH, movetimeMs = ANALYSIS_MOVETIME_MS, skill = 20 } = {}, signal) {
      const cappedDepth = Math.max(1, Math.min(ANALYSIS_MAX_DEPTH, depth));
      const cappedMovetime = Math.max(50, Math.min(30000, movetimeMs));
      const cappedMultipv = Math.max(1, Math.min(5, multipv));
      return withProcess(async (proc) => {
        await write(proc, `setoption name MultiPV value ${cappedMultipv}`);
        try {
          const { bestmove, infos } = await run(proc, {
            fen,
            skill,
            go: `go depth ${cappedDepth} movetime ${cappedMovetime}`,
            signal,
            timeoutMs: cappedMovetime + SEARCH_TIMEOUT_SLACK_MS,
          });
          const lines = [...infos]
            .sort((a, b) => a.multipv - b.multipv)
            .map((info) => ({ multipv: info.multipv, depth: info.depth, score: info.score, pv: info.pv }));
          const first = lines[0] ?? null;
          return {
            score: first?.score ?? null,
            best: parseMove(bestmove),
            lines,
          };
        } finally {
          await write(proc, "setoption name MultiPV value 1").catch(() => {});
        }
      });
    },

    async close() {
      closed = true;
      for (const waiter of waiters.splice(0)) {
        waiter.reject(new Error("pool closed"));
      }
      for (const proc of [...live]) destroy(proc);
      idle.length = 0;
    },
  };
  return pool;
}

module.exports = { ANALYSIS_MAX_DEPTH, createStockfishPool, levelToPlay };
