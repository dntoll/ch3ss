// REQ: server_sessions - types for the plain-JS session store so
// TypeScript callers and tests get checked imports.
import type { GameState } from "../src/controller.ts";
import type { PositionPayload } from "../src/position_payload.ts";

export declare const SESSION_TTL_MS: number;

export interface SessionRecord {
  readonly id: string;
  readonly state: GameState;
  readonly analysis: PositionPayload;
  // REQ: opening_names - the derived opening name for the move history,
  // null when the book is missing or the line left it.
  readonly opening: string | null;
}

export interface EngineMoveUci {
  readonly from: string;
  readonly to: string;
  readonly promotion?: string;
}

export interface EngineScore {
  readonly cp: number;
  readonly mate: number | null;
}

export interface EngineAnalysisLine {
  readonly multipv: number;
  readonly depth: number;
  readonly score: EngineScore | null;
  readonly pv: readonly string[];
}

export interface MaiaScoredMove {
  readonly move: string;
  readonly from: string;
  readonly to: string;
  readonly promotion?: string;
  readonly probability: number;
}

export interface SessionEngineAnalysis {
  readonly fen: string;
  readonly stockfish: {
    readonly score: EngineScore | null;
    readonly best: EngineMoveUci | null;
    readonly lines: readonly EngineAnalysisLine[];
  } | null;
  readonly maia: { readonly probs: readonly MaiaScoredMove[] } | null;
}

export interface EngineBackends {
  readonly stockfish: {
    play(
      fen: string,
      opts?: { skill?: number; movetimeMs?: number },
      signal?: AbortSignal,
    ): Promise<{ move: EngineMoveUci | null; score?: EngineScore | null }>;
    analyse(
      fen: string,
      opts?: { multipv?: number; depth?: number; movetimeMs?: number },
      signal?: AbortSignal,
    ): Promise<SessionEngineAnalysis["stockfish"]>;
    close?(): Promise<void>;
  };
  readonly maia: {
    play(fen: string, opts?: { elo?: number; temperature?: number }): Promise<EngineMoveUci | null>;
    analyse(
      fen: string,
      opts?: { elo?: number; multipv?: number },
    ): Promise<{ probs: readonly MaiaScoredMove[] }>;
    close?(): Promise<void>;
  };
}

export interface SessionCoachAdvice {
  readonly text: string;
  readonly fake: boolean;
  readonly debug: {
    readonly prompt: string;
    readonly answer: string;
    readonly provider: string;
    readonly cached: boolean;
  };
}

export interface SessionStore {
  readonly persistent: boolean;
  create(): Promise<SessionRecord>;
  get(id: string): Promise<SessionRecord | null>;
  applyAction(id: string, action: unknown): Promise<SessionRecord>;
  applyActionNow(id: string, action: unknown): Promise<SessionRecord>;
  engineAnalysis(id: string, options?: { multipv?: number; depth?: number }): Promise<SessionEngineAnalysis>;
  feedbackAdvice(id: string, showOpening?: boolean): Promise<SessionCoachAdvice>;
  hintAdvice(id: string, hintLevel: number, showOpening?: boolean): Promise<SessionCoachAdvice>;
  getProfile(playerId?: string): Promise<Record<string, unknown>>;
  waitForProfile(): Promise<void>;
  retagProfile(playerId?: string): Promise<void>;
  sweep(now?: number): number;
  touchForTest(id: string, updatedAt: number): void;
  close(): Promise<void>;
}

export declare function createStore(
  dbPath: string,
  overrides?: {
    engines?: EngineBackends;
    // REQ: opening_names - injected book rows for tests; undefined loads
    // the generated data file, null plays nameless.
    openings?: { byKey: Map<string, { eco: string; name: string }>; onLine: Set<string>; maxLen: number } | null;
    // REQ: coach_game - injected coach for tests; production uses the
    // real model-backed coach.
    coach?: unknown;
  },
): SessionStore;
