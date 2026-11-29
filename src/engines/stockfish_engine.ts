// REQ: stockfish_engine - Stockfish behind the common Engine interface.
// Speaks UCI over a line port (a Web Worker running the single-threaded
// lite WASM build in the browser; the same glue file in-process in tests).
// Searches carry a generation: stop() aborts the run, and any bestmove
// from an older generation is discarded. MultiPV analysis maps onto
// EngineAnalysis and, via engineEvaluationFromAnalysis, onto withEngineEval.
import { parseEngineLevel } from "../option_parsers.ts";
import { parseFen } from "../analysis/fen.ts";
import type { EngineEvaluation } from "../analysis/stockfish.ts";
import { parseLan } from "./moves.ts";
import { EngineCancelledError, EngineTimeoutError } from "./types.ts";
import type {
  AnalyseProgress,
  BestMoveResult,
  Engine,
  EngineAnalysis,
  EngineKind,
  EngineLimits,
  EngineMove,
  EngineScore,
} from "./types.ts";

/** Minimal line-based UCI transport. */
export interface UciPort {
  send(line: string): void;
  terminate(): void;
  onmessage: ((line: string) => void) | null;
  onerror?: ((reason: unknown) => void) | null;
}

export function wrapUciWorker(worker: Worker): UciPort {
  const port: UciPort = {
    onmessage: null,
    onerror: null,
    send: (line: string): void => worker.postMessage(line),
    terminate: (): void => worker.terminate(),
  };
  worker.onmessage = (event: MessageEvent): void => {
    port.onmessage?.(String(event.data));
  };
  worker.onerror = (event: Event | string): void => {
    const reason = typeof event === "string" ? event : event instanceof ErrorEvent ? event.message : "worker error";
    port.onerror?.(reason);
  };
  return port;
}

export interface StockfishOptions {
  readonly movetimeMs?: number;
  readonly depth?: number;
  readonly multipv?: number;
  readonly skill?: number;
  /** Give up waiting for an answer after this long (default 30 s). */
  readonly timeoutMs?: number;
}

const DEFAULTS: Required<StockfishOptions> = {
  movetimeMs: 100,
  depth: 12,
  multipv: 3,
  skill: 20,
  timeoutMs: 30000,
};

export function levelToStockfish(level: number): { skill: number; movetimeMs: number } {
  switch (parseEngineLevel(level)) {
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
  }
}

/** Map a mate score to centipawns: mate in N beats any plain evaluation. */
export function mateToCp(mate: number): number {
  const sign = mate > 0 ? 1 : mate < 0 ? -1 : 0;
  return sign * (100000 - 100 * Math.abs(mate));
}

export function engineEvaluationFromAnalysis(analysis: EngineAnalysis): EngineEvaluation {
  const score = analysis.score;
  return {
    depth: analysis.depth ?? 0,
    cp: score === null ? 0 : score.mate === null ? score.cp : mateToCp(score.mate),
    pv: [...analysis.pv],
  };
}

const BESTMOVE_PATTERN = /^bestmove\s+([a-h][1-8][a-h][1-8][qrbn]?|\(none\))(?:\s+ponder\s+\S+)?$/;
const MULTIPV_PATTERN = /\bmultipv (\d+)\b/;
const SCORE_PATTERN = /\bscore (cp|mate) (-?\d+)\b/;
const PV_PATTERN = /\bpv ((?:[a-h][1-8][a-h][1-8][qrbn]?\s*)+)$/;
const LAN_TOKEN = /^[a-h][1-8][a-h][1-8][qrbn]?$/;

interface InfoEntry {
  depth: number;
  multipv: number;
  score: EngineScore;
  pv: string[];
}

function parseInfo(line: string): InfoEntry | null {
  const depth = /^\s*info\s+depth\s+(\d+)\s/.exec(line);
  const score = SCORE_PATTERN.exec(line);
  const pv = PV_PATTERN.exec(line);
  if (depth === null || score === null || pv === null) return null;
  const tokens = pv[1].trim().split(/\s+/);
  if (!tokens.every((token) => LAN_TOKEN.test(token))) return null;
  const kind = score[1];
  const value = Number(score[2]);
  return {
    depth: Number(depth[1]),
    multipv: MULTIPV_PATTERN.exec(line) === null ? 1 : Number(MULTIPV_PATTERN.exec(line)?.[1] ?? 1),
    score: kind === "mate" ? { cp: mateToCp(value), mate: value } : { cp: value, mate: null },
    pv: tokens,
  };
}

interface PendingTask {
  readonly id: number;
  readonly fen: string;
  readonly mode: "play" | "analyse";
  readonly movetimeMs: number;
  readonly depth: number;
  readonly multipv: number;
  readonly skill: number;
  readonly elo: number | null;
  readonly resolve: (value: never) => void;
  readonly reject: (reason: unknown) => void;
  readonly onProgress: AnalyseProgress | null;
  reportedDepth: number;
  infos: InfoEntry[];
  timeout?: ReturnType<typeof setTimeout>;
}

function clearTaskTimeout(task: PendingTask): void {
  if (task.timeout !== undefined) {
    clearTimeout(task.timeout);
    task.timeout = undefined;
  }
}

export class StockfishEngine implements Engine {
  readonly kind: EngineKind = "stockfish";
  private readonly port: UciPort;
  private readonly defaults: Required<StockfishOptions>;
  private readonly sentOptions = new Map<string, string>();
  private readonly queue: PendingTask[] = [];
  private readonly lineWaiters: {
    match: (line: string) => boolean;
    resolve: (line: string) => void;
    reject: (reason: unknown) => void;
    timer: ReturnType<typeof setTimeout>;
  }[] = [];
  private current: (PendingTask & { generation: number }) | null = null;
  private stopDrain: Promise<void> | null = null;
  private readyPromise: Promise<void> | null = null;
  private nextId = 0;
  private generation = 0;
  private disposed = false;

  constructor(port: UciPort, options?: StockfishOptions) {
    this.port = port;
    this.defaults = { ...DEFAULTS, ...options };
    port.onmessage = (line: string): void => this.handleLine(line);
    port.onerror = (reason: unknown): void => this.failAll(
      reason instanceof Error ? reason : new Error(`engine worker failed: ${String(reason)}`),
    );
  }

  private failAll(reason: unknown): void {
    for (const task of this.queue.splice(0)) {
      clearTaskTimeout(task);
      task.reject(reason);
    }
    if (this.current !== null) {
      clearTaskTimeout(this.current);
      this.current.reject(reason);
      this.current = null;
    }
    for (const waiter of this.lineWaiters.splice(0)) {
      clearTimeout(waiter.timer);
      waiter.reject(reason);
    }
    this.stopDrain = null;
  }

  bestMove(fen: string, limits?: EngineLimits): Promise<BestMoveResult> {
    return this.enqueue(fen, "play", limits).then((task) => ({
      id: task.id,
      fen: task.fen,
      move: task.move,
    }));
  }

  analyse(fen: string, limits?: EngineLimits, onProgress?: AnalyseProgress): Promise<EngineAnalysis> {
    return this.enqueue(fen, "analyse", limits, onProgress).then((task) => ({
      id: task.id,
      fen: task.fen,
      best: task.move,
      score: task.score,
      depth: task.depthSeen,
      pv: task.pv,
      moveProbs: [],
    }));
  }

  stop(): void {
    if (this.disposed) return;
    this.generation += 1;
    for (const task of this.queue.splice(0)) {
      task.reject(new EngineCancelledError("stopped"));
    }
    if (this.current !== null) {
      clearTaskTimeout(this.current);
      this.current.reject(new EngineCancelledError("stopped"));
      this.current = null;
      const drain = this.waitForLine((line) => BESTMOVE_PATTERN.test(line.trim())); // before send: answer may be sync
      this.port.send("stop");
      const clear = (): void => {
        if (this.stopDrain === drained) this.stopDrain = null;
        this.pump();
      };
      const drained: Promise<void> = drain.then(clear, clear);
      void drained;
      this.stopDrain = drained;
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.failAll(new EngineCancelledError("disposed"));
    this.port.onmessage = null;
    if (this.port.onerror !== undefined) this.port.onerror = null;
    this.port.terminate();
  }

  private enqueue(
    fen: string,
    mode: "play" | "analyse",
    limits?: EngineLimits,
    onProgress?: AnalyseProgress,
  ): Promise<{ id: number; fen: string; move: EngineMove | null; score: EngineScore | null; depthSeen: number | null; pv: string[] }> {
    if (this.disposed) return Promise.reject(new EngineCancelledError("disposed"));
    parseFen(fen);
    const mapped = limits?.level === undefined ? null : levelToStockfish(limits.level);
    const skill = limits?.skill ?? mapped?.skill ?? this.defaults.skill;
    let resolve!: (
      value: { id: number; fen: string; move: EngineMove | null; score: EngineScore | null; depthSeen: number | null; pv: string[] },
    ) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<{
      id: number;
      fen: string;
      move: EngineMove | null;
      score: EngineScore | null;
      depthSeen: number | null;
      pv: string[];
    }>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    const id = ++this.nextId;
    this.queue.push({
      id,
      fen,
      mode,
      movetimeMs: limits?.movetimeMs ?? mapped?.movetimeMs ?? this.defaults.movetimeMs,
      depth: limits?.depth ?? this.defaults.depth,
      multipv: mode === "analyse" ? (limits?.multipv ?? this.defaults.multipv) : 1,
      skill,
      elo: limits?.elo ?? null,
      resolve: resolve as (value: never) => void,
      reject,
      // REQ: engine_hints - live analysis progress only makes sense for
      // depth-based searches; play uses a clock, so it stays quiet.
      onProgress: mode === "analyse" ? (onProgress ?? null) : null,
      reportedDepth: 0,
      infos: [],
    });
    this.pump();
    return promise;
  }

  private pump(): void {
    if (this.disposed || this.current !== null || this.queue.length === 0) return;
    if (this.stopDrain !== null) return;
    const task = this.queue.shift();
    if (task === undefined) return;
    this.current = { ...task, generation: this.generation, infos: [] };
    void this.run(this.current);
  }

  private async run(task: PendingTask & { generation: number }): Promise<void> {
    try {
      await this.ensureReady();
    } catch (error) {
      if (this.current === task) this.current = null;
      task.reject(error);
      this.pump();
      return;
    }
    if (this.disposed || this.current !== task) return;
    // Watchdog: a search that never answers (wedged worker, lost reply)
    // must fail loudly instead of hanging the caller forever.
    clearTaskTimeout(task);
    task.timeout = setTimeout(() => {
      if (this.current === task) {
        this.current = null;
        task.reject(
          new EngineTimeoutError(task.mode === "play" ? "bestmove" : "analysis", this.defaults.timeoutMs),
        );
        this.pump();
      }
    }, this.defaults.timeoutMs);
    this.setOption("Skill Level", String(task.skill));
    if (task.elo !== null) {
      this.setOption("UCI_LimitStrength", "true");
      this.setOption("UCI_Elo", String(task.elo));
    } else if (this.sentOptions.get("UCI_LimitStrength") === "true") {
      this.setOption("UCI_LimitStrength", "false");
    }
    if (task.mode === "analyse") this.setOption("MultiPV", String(task.multipv));
    this.port.send("ucinewgame");
    this.port.send(`position fen ${task.fen}`);
    this.port.send(task.mode === "play" ? `go movetime ${task.movetimeMs}` : `go depth ${task.depth}`);
  }

  private setOption(name: string, value: string): void {
    if (this.sentOptions.get(name) === value) return;
    this.sentOptions.set(name, value);
    this.port.send(`setoption name ${name} value ${value}`);
  }

  private ensureReady(): Promise<void> {
    if (this.readyPromise === null) {
      // Register each waiter before sending: a warm engine can answer
      // synchronously, and a late waiter would miss it forever.
      this.readyPromise = (async (): Promise<void> => {
        const uciok = this.waitForLine((line) => line.trim() === "uciok");
        this.port.send("uci");
        await uciok;
        const readyok = this.waitForLine((line) => line.trim() === "readyok");
        this.port.send("isready");
        await readyok;
      })();
      this.readyPromise.catch(() => {
        this.readyPromise = null;
      });
    }
    return this.readyPromise;
  }

  private waitForLine(match: (line: string) => boolean, what = "answer"): Promise<string> {
    if (this.disposed) return Promise.reject(new EngineCancelledError("disposed"));
    return new Promise<string>((resolve, reject) => {
      const waiter = {
        match,
        resolve: (line: string): void => {
          clearTimeout(waiter.timer);
          resolve(line);
        },
        reject: (reason: unknown): void => {
          clearTimeout(waiter.timer);
          reject(reason);
        },
        timer: setTimeout(() => {
          const index = this.lineWaiters.indexOf(waiter);
          if (index >= 0) this.lineWaiters.splice(index, 1);
          reject(new EngineTimeoutError(what, this.defaults.timeoutMs));
        }, this.defaults.timeoutMs),
      };
      this.lineWaiters.push(waiter);
    });
  }

  private handleLine(line: string): void {
    const trimmed = line.trim();
    for (let i = 0; i < this.lineWaiters.length; i++) {
      if (this.lineWaiters[i].match(trimmed)) {
        const [waiter] = this.lineWaiters.splice(i, 1);
        clearTimeout(waiter.timer);
        waiter.resolve(trimmed);
        return;
      }
    }
    const current = this.current;
    if (current === null) return;
    if (trimmed.startsWith("info ")) {
      const entry = parseInfo(trimmed);
      if (entry !== null) {
        current.infos.push(entry);
        if (current.onProgress !== null) {
          const deepest = Math.max(...current.infos.map((e) => e.depth));
          if (deepest > current.reportedDepth) {
            current.reportedDepth = deepest;
            current.onProgress(deepest, current.depth);
          }
        }
      }
      return;
    }
    const best = BESTMOVE_PATTERN.exec(trimmed);
    if (best === null) return;
    this.current = null;
    clearTaskTimeout(current);
    const move = best[1] === "(none)" ? null : parseLan(best[1]);
    const score = current.infos
      .filter((entry) => entry.multipv === 1)
      .sort((a, b) => b.depth - a.depth)[0]?.score ?? null;
    const depthSeen = current.infos.length === 0 ? null : Math.max(...current.infos.map((e) => e.depth));
    const pv: string[] = [];
    for (let n = 1; n <= current.multipv; n++) {
      const line = current.infos
        .filter((entry) => entry.multipv === n)
        .sort((a, b) => b.depth - a.depth)[0];
      if (line !== undefined) pv.push(line.pv.join(" "));
    }
    current.resolve({ id: current.id, fen: current.fen, move, score, depthSeen, pv } as never);
    this.pump();
  }
}
