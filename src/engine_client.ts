// REQ: server_analysis - client-side worker-engine play and hint rows.
// This module drives the Stockfish/Maia Web Workers that stay in the
// browser until phase 3 moves them server-side. It imports no analysis
// and no classic motor: positions are fingerprinted with FEN from the
// model, and SAN names come from the server payload's move list.
import { allLegalMoves, toFen } from "./model.ts";
import type { Color, Move } from "./model.ts";
import { parseSquare } from "./analysis/squares.ts";
import type { GameState, OpponentKind } from "./controller.ts";
import type {
  AnalyseProgress,
  BestMoveResult,
  Engine,
  EngineLimits,
  EngineScore,
} from "./engines/types.ts";
import {
  capitalize,
  describeEval,
  maiaFrequencyWord,
  moveEvalLoss,
  moveVerdict,
} from "./hints/engine_hints.ts";
import type { LegalMoveInfo } from "./position_payload.ts";

// REQ: engine_opponent - per-engine play limits for the Engine interface.
export function engineLimitsFor(kind: OpponentKind, state: GameState): EngineLimits {
  if (kind === "stockfish") return { level: state.aiLevel };
  if (kind === "maia") return { elo: state.maiaRating, temperature: 1 };
  return {};
}

// REQ: computer_opponent
export function chooseRandomMove(moves: readonly Move[], random: () => number = Math.random): Move | null {
  if (moves.length === 0) return null;
  return moves[Math.floor(random() * moves.length) % moves.length];
}

// REQ: takeback - a restorable position: the board plus the cached engine
// calculations.
export interface PositionSnapshot {
  readonly board: GameState["board"];
  readonly turn: GameState["turn"];
  readonly selected: GameState["selected"];
  readonly legalTargets: GameState["legalTargets"];
  readonly enPassantTarget: GameState["enPassantTarget"];
  readonly castlingRights: GameState["castlingRights"];
  readonly status: GameState["status"];
  readonly winner: GameState["winner"];
  readonly inCheck: GameState["inCheck"];
  readonly stockfishHint: string | null;
  readonly maiaHint: string | null;
  readonly hintFen: string | null;
  readonly hintEval: GameState["hintEval"];
  readonly lastMove: GameState["lastMove"];
  readonly lastMoveSan: string | null;
  readonly whiteVerdict: string | null;
  readonly blackVerdict: string | null;
}

// REQ: takeback - snapshot the restorable part of a position.
export function snapshotOf(state: GameState): PositionSnapshot {
  return {
    board: state.board,
    turn: state.turn,
    selected: state.selected,
    legalTargets: state.legalTargets,
    enPassantTarget: state.enPassantTarget,
    castlingRights: state.castlingRights,
    status: state.status,
    winner: state.winner,
    inCheck: state.inCheck,
    stockfishHint: state.stockfishHint,
    maiaHint: state.maiaHint,
    hintFen: state.hintFen,
    hintEval: state.hintEval,
    lastMove: state.lastMove,
    lastMoveSan: state.lastMoveSan,
    whiteVerdict: state.whiteVerdict,
    blackVerdict: state.blackVerdict,
  };
}

// REQ: engine_opponent - one computer reply through an Engine, verified
// legal against the position. A stale or failed answer resolves to null
// so the caller can surface the outage instead of playing a wrong move.
export async function engineComputerMove(
  state: GameState,
  engine: Engine,
  random: () => number = Math.random,
): Promise<Move | null> {
  if (state.mode !== "vs-computer" || state.turn === state.humanColor || state.status !== "playing") {
    return null;
  }
  const fen = toFen(state.board, state.turn, state.castlingRights, state.enPassantTarget);
  let result: BestMoveResult | null = null;
  try {
    result = await engine.bestMove(fen, engineLimitsFor(state.opponent, state));
  } catch {
    result = null;
  }
  if (result === null || result.fen !== fen || result.move === null) return null;
  const all = allLegalMoves(state.board, state.turn, state.enPassantTarget, state.castlingRights);
  const from = parseSquare(result.move.from);
  const to = parseSquare(result.move.to);
  const match =
    all.find(
      (move) =>
        move.fromFile === from.file &&
        move.fromRow === from.row &&
        move.toFile === to.file &&
        move.toRow === to.row,
    ) ?? null;
  if (match !== null) return match;
  return chooseRandomMove(all, random);
}

// REQ: engine_hints
export interface EngineHintDeps {
  readonly stockfish?: Engine | null;
  readonly maia?: Engine | null;
  readonly maiaRating?: number;
}

function sanForMove(moves: readonly LegalMoveInfo[], from: string, to: string): string | null {
  return moves.find((move) => move.from === from && move.to === to)?.san ?? null;
}

// REQ: engine_hints - name an engine that cannot answer instead of going
// quiet; a later refresh retries.
export function markEnginesUnavailable(state: GameState): GameState {
  return {
    ...state,
    stockfishHint:
      state.showStockfishHints && state.stockfishHint === null
        ? "Stockfish is unavailable right now"
        : state.stockfishHint,
    maiaHint:
      state.showMaiaHints && state.maiaHint === null ? "Maia is unavailable right now" : state.maiaHint,
  };
}

// REQ: engine_hints - placeholder rows while the first answers load, so an
// enabled hint never looks dead while engines boot or download.
export function placeholderHints(state: GameState): GameState {
  return {
    ...state,
    stockfishHint:
      state.showStockfishHints && state.stockfishHint === null ? "Analyzing…" : state.stockfishHint,
    maiaHint: state.showMaiaHints && state.maiaHint === null ? "Analyzing…" : state.maiaHint,
  };
}

// REQ: engine_hints - progress text for the hint row while Stockfish is
// still searching, so an enabled hint never looks stuck on a slow device.
export function analyzingProgress(depthSeen: number, depthTarget: number): string {
  return `Analyzing… depth ${depthSeen}/${depthTarget}`;
}

// REQ: engine_hints - refresh the toggleable engine hint rows. Pure facts
// in, rendered strings out; stale answers (wrong fen) are ignored and
// engine failures keep the previous strings. SAN names come from the
// payload move list so no analysis code is needed.
export async function refreshEngineHints(
  state: GameState,
  moves: readonly LegalMoveInfo[],
  deps: EngineHintDeps,
  onProgress?: AnalyseProgress,
): Promise<GameState> {
  if ((!state.showStockfishHints && !state.showMaiaHints) || state.status !== "playing") {
    return state;
  }
  const fen = toFen(state.board, state.turn, state.castlingRights, state.enPassantTarget);
  if (state.hintFen === fen) return state;
  let { stockfishHint, maiaHint, hintEval, whiteVerdict, blackVerdict } = state;
  let fetched = false;
  if (state.showStockfishHints && deps.stockfish) {
    try {
      // Analysis always runs at full strength: Skill Level and Elo limits
      // deliberately weaken and randomise play, which would make both the
      // verdict baseline and the recommended move unreliable.
      const analysis = await deps.stockfish.analyse(
        fen,
        {
          skill: 20,
          multipv: 1,
          depth: 12,
        },
        onProgress,
      );
      if (analysis.fen === fen && analysis.score !== null) {
        const words = describeEval(analysis.score, state.turn === "white" ? "w" : "b");
        const previous =
          state.hintEval !== null && state.hintEval.fen !== fen ? state.hintEval.score : null;
        const verdict = moveVerdict(moveEvalLoss(previous, analysis.score));
        if (verdict !== null && state.lastMoveSan !== null) {
          const mover = state.turn === "white" ? "black" : "white";
          const sentence = `${capitalize(mover)} ${state.lastMoveSan}: ${verdict}`;
          if (mover === "white") whiteVerdict = sentence;
          else blackVerdict = sentence;
        }
        const bestSan =
          analysis.best === null
            ? null
            : (sanForMove(moves, analysis.best.from, analysis.best.to) ??
              `${analysis.best.from}${analysis.best.to}${analysis.best.promotion ?? ""}`);
        const parts: string[] = [];
        if (whiteVerdict !== null) parts.push(whiteVerdict);
        if (blackVerdict !== null) parts.push(blackVerdict);
        parts.push(words);
        if (bestSan !== null) {
          parts.push(`Best for ${state.turn === "white" ? "White" : "Black"}: ${bestSan}`);
        }
        stockfishHint = parts.join(". ") + ".";
        hintEval = { fen, score: analysis.score };
        fetched = true;
      }
    } catch {
      // Keep the previous hint strings when the engine fails, but say so
      // when there is nothing to keep.
      if (stockfishHint === null) stockfishHint = "Stockfish is unavailable right now";
      console.warn("stockfish hint refresh failed");
    }
  }
  if (state.showMaiaHints && deps.maia) {
    try {
      const rating = deps.maiaRating ?? state.maiaRating;
      const analysis = await deps.maia.analyse(fen, { elo: rating, multipv: 3 });
      const top = analysis.moveProbs[0];
      if (analysis.fen === fen && top !== undefined) {
        const san =
          sanForMove(moves, top.move.from, top.move.to) ??
          `${top.move.from}${top.move.to}${top.move.promotion ?? ""}`;
        const percent = Math.round(top.probability * 100);
        maiaHint = `${capitalize(maiaFrequencyWord(top.probability))} players at ${rating} play ${san} (${percent}%)`;
        fetched = true;
      }
    } catch {
      if (maiaHint === null) maiaHint = "Maia is unavailable right now";
      console.warn("maia hint refresh failed");
    }
  }
  // A hint answer always arrives after the move animation played: never
  // replay it when the rows render. Only advance hintFen on an answer so a
  // failure retries instead of going quiet.
  return {
    ...state,
    stockfishHint,
    maiaHint,
    hintFen: fetched ? fen : state.hintFen,
    hintEval,
    whiteVerdict,
    blackVerdict,
    animation: null,
  };
}

// REQ: eval_graph - white-perspective eval points, one per analysed
// position, for the sparkline above the board. Mate is pegged past the
// centipawn clamp; positions without a fresh analysis leave gaps.
export const EVAL_GRAPH_CLAMP = 1000;
export const EVAL_GRAPH_MATE = 1200;

export function graphValueForScore(score: EngineScore | null, turn: Color): number | null {
  if (score === null) return null;
  if (score.mate !== null) {
    const sign = score.mate > 0 ? 1 : -1;
    return (turn === "white" ? sign : -sign) * EVAL_GRAPH_MATE;
  }
  const value = turn === "white" ? score.cp : -score.cp;
  return Math.min(EVAL_GRAPH_CLAMP, Math.max(-EVAL_GRAPH_CLAMP, value));
}

export function evalGraphPoints(state: GameState): (number | null)[] {
  // REQ: eval_graph - from the human player's point of view against the
  // computer (up is good for you), else White's.
  const perspective: Color = state.mode === "vs-computer" ? state.humanColor : "white";
  const snapshots = [...state.past, snapshotOf(state)];
  return snapshots.map((snapshot) => {
    if (snapshot.hintEval === null) return null;
    const fen = toFen(snapshot.board, snapshot.turn, snapshot.castlingRights, snapshot.enPassantTarget);
    if (snapshot.hintEval.fen !== fen || snapshot.hintEval.score === null) return null;
    const value = graphValueForScore(snapshot.hintEval.score, snapshot.turn);
    if (value === null) return null;
    const oriented = perspective === "white" ? value : -value;
    return oriented === 0 ? 0 : oriented;
  });
}
