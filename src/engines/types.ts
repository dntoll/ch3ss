// REQ: engine_interface - the common engine contract. Stockfish and Maia
// sit behind this interface so the UI and hints never care which engine
// answers. Moves are language-neutral LAN (e2e4, promotion suffix q/r/b/n).
import type { EngineLevel } from "../option_parsers.ts";

export type EngineKind = "js-chess-engine" | "stockfish" | "maia";

export interface EngineMove {
  readonly from: string;
  readonly to: string;
  readonly promotion?: string;
}

export interface ScoredMove {
  readonly move: EngineMove;
  readonly probability: number;
}

export interface EngineScore {
  /** Centipawns from the side-to-move's perspective (UCI convention). */
  readonly cp: number;
  /** Signed distance to mate in moves, or null when no mate is seen. */
  readonly mate: number | null;
}

export interface BestMoveResult {
  readonly id: number;
  readonly fen: string;
  readonly move: EngineMove | null;
}

export interface EngineAnalysis {
  readonly id: number;
  readonly fen: string;
  readonly best: EngineMove | null;
  /** Stockfish fills this; engines without an evaluation report null. */
  readonly score: EngineScore | null;
  /** Search depth in plies; null when the engine reports none. */
  readonly depth: number | null;
  /** Principal variation lines as LAN strings; Stockfish MultiPV first. */
  readonly pv: readonly string[];
  /** Most likely human moves with probabilities; Maia fills this. */
  readonly moveProbs: readonly ScoredMove[];
}

export interface EngineLimits {
  readonly level?: number;
  readonly elo?: number;
  readonly skill?: number;
  readonly movetimeMs?: number;
  readonly depth?: number;
  readonly multipv?: number;
  readonly topK?: number;
  /** Sampling temperature for human-like engines (Maia); 0 = argmax. */
  readonly temperature?: number;
}

export type { EngineLevel };

export class EngineCancelledError extends Error {
  constructor(reason: string) {
    super(`Engine request cancelled: ${reason}`);
    this.name = "EngineCancelledError";
  }
}

/** Awaiting an engine answer took longer than the configured timeout. */
export class EngineTimeoutError extends Error {
  constructor(what: string, timeoutMs: number) {
    super(`Engine ${what} timed out after ${timeoutMs}ms`);
    this.name = "EngineTimeoutError";
  }
}

// REQ: engine_interface - live search progress for the analysing UI.
// Stockfish reports deepening `info depth` lines while it searches; the
// callback fires with (deepest depth seen so far, target depth) so the
// hint row can show that work is happening. One-shot engines ignore it.
export type AnalyseProgress = (depthSeen: number, depthTarget: number) => void;

export interface Engine {
  readonly kind: EngineKind;
  bestMove(fen: string, limits?: EngineLimits): Promise<BestMoveResult>;
  analyse(fen: string, limits?: EngineLimits, onProgress?: AnalyseProgress): Promise<EngineAnalysis>;
  /** Abort ongoing calculations; pending promises reject as cancelled. */
  stop(): void;
  /** Abort everything and release the engine for good. */
  dispose(): void;
}
