import {
  allLegalMoves,
  applyMove,
  capturedSummary,
  castlingRookMove,
  controlCounts,
  createInitialBoard,
  findKing,
  gameStatus,
  initialCastlingRights,
  legalMoves,
  toFen,
} from "./model.ts";
import type { Board, CastlingRights, Color, GameOutcome, Move, Position } from "./model.ts";
import { engineChooseMove, parseEngineLevel } from "./engine.ts";
import type { EngineChooser, EngineLevel } from "./engine.ts";
import type { AnalyseProgress, BestMoveResult, Engine, EngineLimits, EngineScore } from "./engines/types.ts";
import { coachRequestFor, fetchCoachAdvice } from "./coach.ts";
import {
  describeEval,
  maiaFrequencyWord,
  moveEvalLoss,
  moveVerdict,
} from "./hints/engine_hints.ts";
import { controlOf } from "./analysis/control.ts";
import { diffMove } from "./analysis/diff.ts";
import { findHanging } from "./analysis/hanging.ts";
import { findOverloaded } from "./analysis/overload.ts";
import { findPins } from "./analysis/pins.ts";
import { toSan } from "./analysis/san.ts";
import { algebraic } from "./analysis/squares.ts";
import type { ServerAction } from "./session_client.ts";
import { findThreats } from "./analysis/threats.ts";
import { renderBoard, renderCaptured, renderEngineHints, renderEvalGraph, renderStatus, renderVersion, statusText } from "./view.ts";
import type { BoardArrow, DocumentLike, ElementLike } from "./view.ts";

export type GameMode = "two-player" | "vs-computer";

// REQ: engine_opponent - which engine answers for the computer side.
// Classic is the bundled js-chess-engine; the others run behind the
// Engine interface in Web Workers.
export type OpponentKind = "classic" | "stockfish" | "maia";

export function parseOpponentKind(value: unknown): OpponentKind {
  return value === "stockfish" || value === "maia" ? value : "classic";
}

export function parseMaiaRating(value: unknown): number {
  const rating = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(rating)) return 1500;
  return Math.min(2600, Math.max(600, Math.round(rating)));
}

// REQ: diff_preview - preview of the hovered candidate move: control
// swings, weakened squares, new threat targets, and opened/closed lines.
export interface LineEndpoints {
  readonly from: string;
  readonly to: string;
}

export interface HoverDiff {
  readonly move: string;
  readonly gain: readonly string[];
  readonly lost: readonly string[];
  readonly threats: readonly string[];
  readonly opened: readonly LineEndpoints[];
  readonly closed: readonly LineEndpoints[];
}

export interface HintEval {
  readonly fen: string;
  readonly score: EngineScore | null;
}

// REQ: takeback - a restorable position: the board plus the cached engine
// calculations. UI preferences (toggles, orientation, opponent) live on
// and stay untouched by undo and redo.
export interface PositionSnapshot {
  readonly board: Board;
  readonly turn: Color;
  readonly selected: Position | null;
  readonly legalTargets: Position[];
  readonly enPassantTarget: Position | null;
  readonly castlingRights: CastlingRights;
  readonly status: GameOutcome;
  readonly winner: Color | null;
  readonly inCheck: boolean;
  readonly stockfishHint: string | null;
  readonly maiaHint: string | null;
  readonly hintFen: string | null;
  readonly hintEval: HintEval | null;
  readonly lastMove: Move[] | null;
  readonly lastMoveSan: string | null;
  readonly whiteVerdict: string | null;
  readonly blackVerdict: string | null;
}

export interface GameState {
  readonly board: Board;
  readonly turn: Color;
  readonly selected: Position | null;
  readonly legalTargets: Position[];
  readonly enPassantTarget: Position | null;
  readonly castlingRights: CastlingRights;
  readonly status: GameOutcome;
  readonly winner: Color | null;
  readonly inCheck: boolean;
  readonly orientation: Color;
  readonly autoFlip: boolean;
  readonly hints: boolean;
  readonly smartHints: boolean;
  readonly showPins: boolean;
  readonly showHanging: boolean;
  readonly showThreats: boolean;
  readonly showOverload: boolean;
  readonly hoverDiff: HoverDiff | null;
  readonly mode: GameMode;
  readonly humanColor: Color;
  readonly aiLevel: EngineLevel;
  readonly opponent: OpponentKind;
  readonly maiaRating: number;
  readonly showStockfishHints: boolean;
  readonly showMaiaHints: boolean;
  readonly stockfishHint: string | null;
  readonly maiaHint: string | null;
  readonly hintFen: string | null;
  readonly hintEval: HintEval | null;
  // REQ: coach_teacher - the teacher toggle persists like the engine hint
  // toggles; the advice itself is transient per position and refetched.
  readonly showCoachHints: boolean;
  readonly coachAdvice: string | null;
  readonly coachFen: string | null;
  readonly animation: Move[] | null;
  readonly lastMove: Move[] | null;
  readonly lastMoveSan: string | null;
  readonly whiteVerdict: string | null;
  readonly blackVerdict: string | null;
  readonly past: PositionSnapshot[];
  readonly future: PositionSnapshot[];
}

// REQ: select_piece, move_piece_ui, en_passant, game_end, flip_board, control_hints, computer_opponent, smart_hints, hint_layers, engine_opponent, engine_hints
export function createGame(): GameState {
  return {
    board: createInitialBoard(),
    turn: "white",
    selected: null,
    legalTargets: [],
    enPassantTarget: null,
    castlingRights: initialCastlingRights(),
    status: "playing",
    winner: null,
    inCheck: false,
    orientation: "white",
    autoFlip: false,
    hints: false,
    smartHints: true,
    showPins: true,
    showHanging: true,
    showThreats: false,
    showOverload: false,
    hoverDiff: null,
    mode: "two-player",
    humanColor: "white",
    aiLevel: 3,
    opponent: "classic",
    maiaRating: 1500,
    showStockfishHints: false,
    showMaiaHints: false,
    stockfishHint: null,
    maiaHint: null,
    hintFen: null,
    hintEval: null,
    showCoachHints: false,
    coachAdvice: null,
    coachFen: null,
    animation: null,
    lastMove: null,
    lastMoveSan: null,
    whiteVerdict: null,
    blackVerdict: null,
    past: [],
    future: [],
  };
}

// REQ: computer_opponent
export function newGame(mode: GameMode, humanColor: Color, aiLevel: EngineLevel = 3): GameState {
  return { ...createGame(), mode, humanColor, aiLevel };
}

// REQ: new_game, menu_screens - a new game resets the position but keeps
// every UI preference: toggles, orientation, and the picked opponent.
export interface NewGamePicks {
  readonly mode: GameMode;
  readonly humanColor: Color;
  readonly aiLevel: EngineLevel;
  readonly opponent: OpponentKind;
  readonly maiaRating: number;
}

export function startNewGame(state: GameState, picks: NewGamePicks): GameState {
  const fresh = newGame(picks.mode, picks.humanColor, picks.aiLevel);
  return {
    ...fresh,
    orientation: state.orientation,
    autoFlip: state.autoFlip,
    hints: state.hints,
    smartHints: state.smartHints,
    showPins: state.showPins,
    showHanging: state.showHanging,
    showThreats: state.showThreats,
    showOverload: state.showOverload,
    showStockfishHints: state.showStockfishHints,
    showMaiaHints: state.showMaiaHints,
    showCoachHints: state.showCoachHints,
    opponent: picks.opponent,
    maiaRating: picks.maiaRating,
  };
}

function rookHomeRight(file: number, row: number): keyof CastlingRights | null {
  if (row === 7 && file === 0) return "whiteQueenside";
  if (row === 7 && file === 7) return "whiteKingside";
  if (row === 0 && file === 0) return "blackQueenside";
  if (row === 0 && file === 7) return "blackKingside";
  return null;
}

// REQ: piece_moves
export function updateCastlingRights(
  rights: CastlingRights,
  board: Board,
  fromFile: number,
  fromRow: number,
  toFile: number,
  toRow: number,
): CastlingRights {
  const moved = board[fromRow][fromFile];
  const captured = board[toRow][toFile];
  const lost = new Set<keyof CastlingRights>();
  if (moved?.type === "king") {
    if (moved.color === "white") {
      lost.add("whiteKingside");
      lost.add("whiteQueenside");
    } else {
      lost.add("blackKingside");
      lost.add("blackQueenside");
    }
  }
  const movedRook = moved?.type === "rook" ? rookHomeRight(fromFile, fromRow) : null;
  if (movedRook !== null) lost.add(movedRook);
  const capturedRook = captured?.type === "rook" ? rookHomeRight(toFile, toRow) : null;
  if (capturedRook !== null) lost.add(capturedRook);
  if (lost.size === 0) return rights;
  return {
    whiteKingside: rights.whiteKingside && !lost.has("whiteKingside"),
    whiteQueenside: rights.whiteQueenside && !lost.has("whiteQueenside"),
    blackKingside: rights.blackKingside && !lost.has("blackKingside"),
    blackQueenside: rights.blackQueenside && !lost.has("blackQueenside"),
  };
}

function isLegalTarget(targets: readonly Position[], file: number, row: number): boolean {
  return targets.some((move) => move.file === file && move.row === row);
}

// REQ: piece_moves, en_passant, game_end
// REQ: server_sessions - shared with the server, which owns the game and
// applies the same transition for validated move actions.
export function advanceAfterMove(
  state: GameState,
  fromFile: number,
  fromRow: number,
  toFile: number,
  toRow: number,
): GameState {
  const moved = state.board[fromRow][fromFile];
  const doubleStep = moved?.type === "pawn" && Math.abs(toRow - fromRow) === 2;
  const playedSan = toSan(
    state.board,
    { fromFile, fromRow, toFile, toRow },
    state.enPassantTarget,
    state.castlingRights,
  );
  const rights = updateCastlingRights(state.castlingRights, state.board, fromFile, fromRow, toFile, toRow);
  const board = applyMove(
    state.board,
    fromFile,
    fromRow,
    toFile,
    toRow,
    state.enPassantTarget,
    state.castlingRights,
  );
  const turn = state.turn === "white" ? "black" : "white";
  const enPassantTarget = doubleStep ? { file: toFile, row: (fromRow + toRow) / 2 } : null;
  const outcome = gameStatus(board, turn, enPassantTarget, rights);
  // REQ: move_animation - the primary flight plus the rook's when castling.
  const animation: Move[] = [{ fromFile, fromRow, toFile, toRow }];
  if (moved?.type === "king") {
    const rook = castlingRookMove(fromFile, fromRow, toFile, toRow);
    if (rook !== null) {
      animation.push({ fromFile: rook.fromFile, fromRow, toFile: rook.toFile, toRow: fromRow });
    }
  }
  return {
    board,
    turn,
    selected: null,
    legalTargets: [],
    enPassantTarget,
    castlingRights: rights,
    status: outcome.outcome,
    winner: outcome.outcome === "checkmate" ? state.turn : null,
    inCheck: outcome.inCheck,
    orientation: state.autoFlip ? turn : state.orientation,
    autoFlip: state.autoFlip,
    hints: state.hints,
    smartHints: state.smartHints,
    showPins: state.showPins,
    showHanging: state.showHanging,
    showThreats: state.showThreats,
    showOverload: state.showOverload,
    hoverDiff: null,
    mode: state.mode,
    humanColor: state.humanColor,
    aiLevel: state.aiLevel,
    opponent: state.opponent,
    maiaRating: state.maiaRating,
    showStockfishHints: state.showStockfishHints,
    showMaiaHints: state.showMaiaHints,
    showCoachHints: state.showCoachHints,
    stockfishHint: null,
    maiaHint: null,
    hintFen: null,
    hintEval: state.hintEval,
    coachAdvice: null,
    coachFen: null,
    animation,
    lastMove: animation,
    lastMoveSan: playedSan,
    whiteVerdict: state.whiteVerdict,
    blackVerdict: state.blackVerdict,
    past: [...state.past, snapshotOf(state)],
    future: [],
  };
}

// REQ: takeback - snapshot the restorable part of a position: the board
// plus the cached engine verdicts, without UI preferences or history.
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

function restoreSnapshot(state: GameState, snapshot: PositionSnapshot): GameState {
  return {
    ...state,
    ...snapshot,
    hoverDiff: null,
    animation: null,
  };
}

function reverseMoves(moves: Move[] | null): Move[] | null {
  if (moves === null) return null;
  return moves.map((move) => ({
    fromFile: move.toFile,
    fromRow: move.toRow,
    toFile: move.fromFile,
    toRow: move.fromRow,
  }));
}

// REQ: takeback - step one move back, keeping the redo branch and the UI
// preferences. The taken-back move glides back via the animation.
export function undoMove(state: GameState): GameState {
  if (state.past.length === 0) return state;
  const previous = state.past[state.past.length - 1];
  return {
    ...restoreSnapshot(state, previous),
    past: state.past.slice(0, -1),
    future: [snapshotOf(state), ...state.future],
    animation: reverseMoves(state.lastMove),
    // REQ: coach_teacher - advice belongs to the undone position; the new
    // position refetches through the normal hint refresh.
    coachAdvice: null,
    coachFen: null,
  };
}

// REQ: takeback - step one move forward along the redo branch.
export function redoMove(state: GameState): GameState {
  if (state.future.length === 0) return state;
  const [next, ...rest] = state.future;
  return {
    ...restoreSnapshot(state, next),
    past: [...state.past, snapshotOf(state)],
    future: rest,
    animation: next.lastMove,
    // REQ: coach_teacher - advice belongs to the redone position; the new
    // position refetches through the normal hint refresh.
    coachAdvice: null,
    coachFen: null,
  };
}

// REQ: takeback - against the computer, regret the whole round: keep
// stepping back until it is the human's turn again (or history runs out),
// so the computer does not instantly reply to its own taken-back move.
export function undoFullMove(state: GameState): GameState {
  let next = undoMove(state);
  while (
    next.mode === "vs-computer" &&
    next.status === "playing" &&
    next.turn !== next.humanColor &&
    next.past.length > 0
  ) {
    next = undoMove(next);
  }
  return next;
}

// REQ: computer_opponent
export function chooseRandomMove(moves: readonly Move[], random: () => number = Math.random): Move | null {
  if (moves.length === 0) return null;
  return moves[Math.floor(random() * moves.length) % moves.length];
}

function sameMove(a: Move, b: Move): boolean {
  return (
    a.fromFile === b.fromFile &&
    a.fromRow === b.fromRow &&
    a.toFile === b.toFile &&
    a.toRow === b.toRow
  );
}

// REQ: computer_opponent
export function maybeComputerMove(
  state: GameState,
  choose: EngineChooser = engineChooseMove,
  random: () => number = Math.random,
): GameState {
  if (state.mode !== "vs-computer" || state.turn === state.humanColor || state.status !== "playing") {
    return state;
  }
  const all = allLegalMoves(state.board, state.turn, state.enPassantTarget, state.castlingRights);
  if (all.length === 0) return state;
  const pick = choose(state.board, state.turn, state.castlingRights, state.enPassantTarget);
  const move = pick !== null && all.some((m) => sameMove(m, pick)) ? pick : chooseRandomMove(all, random);
  if (move === null) return state;
  return advanceAfterMove(state, move.fromFile, move.fromRow, move.toFile, move.toRow);
}

// REQ: engine_opponent - per-engine play limits for the Engine interface.
export function engineLimitsFor(kind: OpponentKind, state: GameState): EngineLimits {
  if (kind === "stockfish") return { level: state.aiLevel };
  if (kind === "maia") return { elo: state.maiaRating, temperature: 1 };
  return {};
}

// REQ: engine_opponent - one computer reply through an Engine. A stale or
// failed answer falls back to the classic synchronous engine so the game
// never stalls on the computer's turn.
export async function engineComputerMove(
  state: GameState,
  engine: Engine,
  fallback: EngineChooser = (board, turn, rights, target) =>
    engineChooseMove(board, turn, rights, target, state.aiLevel),
  random: () => number = Math.random,
): Promise<GameState> {
  if (state.mode !== "vs-computer" || state.turn === state.humanColor || state.status !== "playing") {
    return state;
  }
  const fen = toFen(state.board, state.turn, state.castlingRights, state.enPassantTarget);
  let result: BestMoveResult | null = null;
  try {
    result = await engine.bestMove(fen, engineLimitsFor(state.opponent, state));
  } catch {
    result = null;
  }
  if (result === null || result.fen !== fen || result.move === null) {
    return maybeComputerMove(state, fallback, random);
  }
  const all = allLegalMoves(state.board, state.turn, state.enPassantTarget, state.castlingRights);
  const match = all.find(
    (move) =>
      algebraic(move.fromFile, move.fromRow) === result.move?.from &&
      algebraic(move.toFile, move.toRow) === result.move?.to,
  );
  const move = match ?? chooseRandomMove(all, random);
  if (move === null) return state;
  return advanceAfterMove(state, move.fromFile, move.fromRow, move.toFile, move.toRow);
}

// REQ: engine_hints
export interface EngineHintDeps {
  readonly stockfish?: Engine | null;
  readonly maia?: Engine | null;
  readonly maiaRating?: number;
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

function sanForUci(state: GameState, from: string, to: string): string | null {
  for (const move of allLegalMoves(
    state.board,
    state.turn,
    state.enPassantTarget,
    state.castlingRights,
  )) {
    if (algebraic(move.fromFile, move.fromRow) === from && algebraic(move.toFile, move.toRow) === to) {
      return toSan(state.board, move, state.enPassantTarget, state.castlingRights);
    }
  }
  return null;
}

function capitalize(word: string): string {
  return word.length === 0 ? word : word[0].toUpperCase() + word.slice(1);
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
// engine failures keep the previous strings.
export async function refreshEngineHints(
  state: GameState,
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
            : (sanForUci(state, analysis.best.from, analysis.best.to) ??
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
          sanForUci(state, top.move.from, top.move.to) ??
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

export interface ThreatArrow {
  readonly from: string;
  readonly to: string;
  readonly san: string;
  readonly see: number;
}

// REQ: hint_layers - the enemy's best captures as arrows, matched from
// threat SANs back to moves. Capped so the board stays readable.
export function threatArrows(
  board: Board,
  side: Color,
  enPassantTarget: Position | null,
  castlingRights: CastlingRights | null,
  limit = 3,
): ThreatArrow[] {
  const threats = findThreats(board, side, enPassantTarget, castlingRights);
  const bySan = new Map<string, Move>();
  for (const move of allLegalMoves(board, side, enPassantTarget, castlingRights)) {
    bySan.set(toSan(board, move, enPassantTarget, castlingRights), move);
  }
  const out: ThreatArrow[] = [];
  for (const capture of [...threats.captures].sort((a, b) => b.see - a.see).slice(0, limit)) {
    const move = bySan.get(capture.san);
    if (move === undefined) continue;
    out.push({
      from: algebraic(move.fromFile, move.fromRow),
      to: algebraic(move.toFile, move.toRow),
      san: capture.san,
      see: capture.see,
    });
  }
  return out;
}

function lineEndpoints(line: string): LineEndpoints {
  const squares = line.split("-");
  return { from: squares[0], to: squares[squares.length - 1] };
}

// REQ: diff_preview - preview a candidate move hovered while its piece is
// selected. Returns the state untouched when the hover changes nothing, so
// callers can skip the re-render.
export function hoverCandidate(state: GameState, file: number, row: number): GameState {
  if (state.selected === null || state.status !== "playing") {
    return state.hoverDiff === null ? state : { ...state, hoverDiff: null };
  }
  const matching = state.legalTargets.some((move) => move.file === file && move.row === row);
  if (!matching) {
    return state.hoverDiff === null ? state : { ...state, hoverDiff: null };
  }
  const from = algebraic(state.selected.file, state.selected.row);
  const to = algebraic(file, row);
  if (state.hoverDiff?.move === `${from}${to}`) return state;
  const mover = state.turn;
  const victim: Color = mover === "white" ? "black" : "white";
  const fen = toFen(state.board, mover, state.castlingRights, state.enPassantTarget);
  const facts = diffMove(fen, from, to);
  const gain = facts.controlSwing.filter((s) => s.after === mover && s.before !== mover).map((s) => s.square);
  const lost = new Set([
    ...facts.controlSwing.filter((s) => s.before === mover && s.after !== mover).map((s) => s.square),
    ...facts.droppedDefenses,
    ...facts.becameHanging,
  ]);
  const next = applyMove(
    state.board,
    state.selected.file,
    state.selected.row,
    file,
    row,
    state.enPassantTarget,
    state.castlingRights,
  );
  const moved = state.board[state.selected.row][state.selected.file];
  const doubled = moved?.type === "pawn" && Math.abs(row - state.selected.row) === 2;
  const nextEp = doubled ? { file, row: (state.selected.row + row) / 2 } : null;
  const nextRights = updateCastlingRights(state.castlingRights, state.board, state.selected.file, state.selected.row, file, row);
  const sanToSquare = new Map<string, string>();
  for (const move of allLegalMoves(next, victim, nextEp, nextRights)) {
    sanToSquare.set(toSan(next, move, nextEp, nextRights), algebraic(move.toFile, move.toRow));
  }
  const threatSans = [
    ...facts.newThreats.checks,
    ...facts.newThreats.captures.map((c) => c.san),
    ...facts.newThreats.mateIn1,
    ...facts.newThreats.mateIn2,
  ];
  const threats = [...new Set(threatSans.map((san) => sanToSquare.get(san)).filter((s) => s !== undefined))];
  return {
    ...state,
    hoverDiff: {
      move: `${from}${to}`,
      gain,
      lost: [...lost],
      threats,
      opened: facts.linesOpened.map(lineEndpoints),
      closed: facts.linesClosed.map(lineEndpoints),
    },
  };
}

// REQ: select_piece, move_piece_ui, en_passant, game_end, computer_opponent
export function handleSquareClick(state: GameState, file: number, row: number): GameState {
  if (state.status !== "playing") return state;
  if (state.mode === "vs-computer" && state.turn !== state.humanColor) return state;
  const clicked = { file, row };
  const piece = state.board[row]?.[file] ?? null;
  const targets = (atFile: number, atRow: number): Position[] =>
    legalMoves(state.board, atFile, atRow, state.enPassantTarget, state.castlingRights);

  if (state.selected !== null) {
    if (state.selected.file === file && state.selected.row === row) {
      return { ...state, selected: null, legalTargets: [], hoverDiff: null };
    }
    if (isLegalTarget(state.legalTargets, file, row)) {
      const from = state.selected;
      return advanceAfterMove(state, from.file, from.row, file, row);
    }
    if (piece !== null && piece.color === state.turn) {
      return { ...state, selected: clicked, legalTargets: targets(file, row), hoverDiff: null };
    }
    return { ...state, selected: null, legalTargets: [], hoverDiff: null };
  }

  if (piece !== null && piece.color === state.turn) {
    return { ...state, selected: clicked, legalTargets: targets(file, row) };
  }
  return state;
}

// REQ: session_persistence
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

// REQ: new_game
export function clearSave(storage: StorageLike): void {
  try {
    storage.removeItem(SAVE_KEY);
  } catch {
    // Storage unavailable: nothing to clear.
  }
}

const SAVE_KEY = "chess-game-v2";

export function saveGame(state: GameState, storage: StorageLike): void {
  try {
    storage.setItem(
      SAVE_KEY,
      JSON.stringify({
        board: state.board,
        turn: state.turn,
        enPassantTarget: state.enPassantTarget,
        castlingRights: state.castlingRights,
        orientation: state.orientation,
        autoFlip: state.autoFlip,
        hints: state.hints,
        smartHints: state.smartHints,
        showPins: state.showPins,
        showHanging: state.showHanging,
        showThreats: state.showThreats,
        showOverload: state.showOverload,
        mode: state.mode,
        humanColor: state.humanColor,
        aiLevel: state.aiLevel,
        opponent: state.opponent,
        maiaRating: state.maiaRating,
        showStockfishHints: state.showStockfishHints,
        showMaiaHints: state.showMaiaHints,
        showCoachHints: state.showCoachHints,
        stockfishHint: state.stockfishHint,
        maiaHint: state.maiaHint,
        hintFen: state.hintFen,
        hintEval: state.hintEval,
        whiteVerdict: state.whiteVerdict,
        blackVerdict: state.blackVerdict,
        lastMove: state.lastMove,
        lastMoveSan: state.lastMoveSan,
        past: state.past,
        future: state.future,
      }),
    );
  } catch {
    // Storage unavailable: the game continues in memory.
  }
}

const PIECE_TYPES = ["king", "queen", "rook", "bishop", "knight", "pawn"] as const;

function isValidPosition(value: unknown): value is Position {
  if (typeof value !== "object" || value === null) return false;
  const { file, row } = value as Record<string, unknown>;
  return (
    Number.isInteger(file) &&
    Number.isInteger(row) &&
    (file as number) >= 0 &&
    (file as number) < 8 &&
    (row as number) >= 0 &&
    (row as number) < 8
  );
}

function isValidCastlingRights(value: unknown): value is CastlingRights {
  if (typeof value !== "object" || value === null) return false;
  const rights = value as Record<string, unknown>;
  return ["whiteKingside", "whiteQueenside", "blackKingside", "blackQueenside"].every(
    (key) => typeof rights[key] === "boolean",
  );
}

function isValidBoard(board: unknown): board is Board {
  if (!Array.isArray(board) || board.length !== 8) return false;
  for (const rank of board) {
    if (!Array.isArray(rank) || rank.length !== 8) return false;
    for (const square of rank) {
      if (square === null) continue;
      if (typeof square !== "object" || square === null) return false;
      const { type, color } = square as Record<string, unknown>;
      if (!(PIECE_TYPES as readonly unknown[]).includes(type)) return false;
      if (color !== "white" && color !== "black") return false;
    }
  }
  return true;
}

function isValidSave(
  data: unknown,
): data is {
  board: Board;
  turn: Color;
  enPassantTarget: Position | null;
  castlingRights: CastlingRights;
} {
  if (typeof data !== "object" || data === null) return false;
  const { board, turn, enPassantTarget, castlingRights } = data as Record<string, unknown>;
  if (turn !== "white" && turn !== "black") return false;
  if (enPassantTarget !== null && !isValidPosition(enPassantTarget)) return false;
  if (!isValidCastlingRights(castlingRights)) return false;
  return isValidBoard(board);
}

function isValidMove(value: unknown): value is Move {
  if (typeof value !== "object" || value === null) return false;
  const move = value as Record<string, unknown>;
  return (
    Number.isInteger(move.fromFile) &&
    Number.isInteger(move.fromRow) &&
    Number.isInteger(move.toFile) &&
    Number.isInteger(move.toRow) &&
    (move.fromFile as number) >= 0 &&
    (move.fromFile as number) < 8 &&
    (move.fromRow as number) >= 0 &&
    (move.fromRow as number) < 8 &&
    (move.toFile as number) >= 0 &&
    (move.toFile as number) < 8 &&
    (move.toRow as number) >= 0 &&
    (move.toRow as number) < 8
  );
}

function isValidHintEval(value: unknown): value is HintEval | null {
  if (value === null) return true;
  if (typeof value !== "object") return false;
  const eval_ = value as Record<string, unknown>;
  if (typeof eval_.fen !== "string") return false;
  if (eval_.score === null) return true;
  if (typeof eval_.score !== "object" || eval_.score === null) return false;
  const score = eval_.score as Record<string, unknown>;
  if (typeof score.cp !== "number") return false;
  return score.mate === null || typeof score.mate === "number";
}

function isValidSnapshot(value: unknown): value is PositionSnapshot {
  if (typeof value !== "object" || value === null) return false;
  const snapshot = value as Record<string, unknown>;
  if (snapshot.turn !== "white" && snapshot.turn !== "black") return false;
  if (!isValidBoard(snapshot.board)) return false;
  if (snapshot.enPassantTarget !== null && !isValidPosition(snapshot.enPassantTarget)) return false;
  if (!isValidCastlingRights(snapshot.castlingRights)) return false;
  if (snapshot.selected !== null && !isValidPosition(snapshot.selected)) return false;
  if (!Array.isArray(snapshot.legalTargets) || !snapshot.legalTargets.every(isValidPosition)) {
    return false;
  }
  if (
    snapshot.status !== "playing" &&
    snapshot.status !== "checkmate" &&
    snapshot.status !== "stalemate"
  ) {
    return false;
  }
  if (snapshot.winner !== null && snapshot.winner !== "white" && snapshot.winner !== "black") {
    return false;
  }
  if (typeof snapshot.inCheck !== "boolean") return false;
  for (const key of [
    "stockfishHint",
    "maiaHint",
    "hintFen",
    "lastMoveSan",
    "whiteVerdict",
    "blackVerdict",
  ] as const) {
    if (snapshot[key] !== null && typeof snapshot[key] !== "string") return false;
  }
  if (!isValidHintEval(snapshot.hintEval)) return false;
  if (snapshot.lastMove !== null && (!Array.isArray(snapshot.lastMove) || !snapshot.lastMove.every(isValidMove))) {
    return false;
  }
  return true;
}

function validHistory(value: unknown): PositionSnapshot[] {
  if (!Array.isArray(value)) return [];
  const snapshots: PositionSnapshot[] = [];
  for (const entry of value) {
    if (!isValidSnapshot(entry)) return [];
    snapshots.push(entry);
  }
  return snapshots;
}

// REQ: session_persistence, game_end, flip_board, control_hints, computer_opponent
export function loadGame(storage: StorageLike): GameState | null {
  let raw: string | null;
  try {
    raw = storage.getItem(SAVE_KEY);
  } catch {
    return null;
  }
  if (raw === null) return null;
  try {
    const data: unknown = JSON.parse(raw);
    if (!isValidSave(data)) return null;
    const save = data as Record<string, unknown>;
    // Orientation, auto-flip, hints, layers, mode, side, and level postdate
    // older saves: default them (layers to their default-on/off values).
    const orientation = save.orientation === "black" ? "black" : "white";
    const autoFlip = save.autoFlip === true;
    const hints = save.hints === true;
    const smartHints = save.smartHints !== false;
    const showPins = save.showPins !== false;
    const showHanging = save.showHanging !== false;
    const showThreats = save.showThreats === true;
    const showOverload = save.showOverload === true;
    const mode = save.mode === "vs-computer" ? "vs-computer" : "two-player";
    const humanColor = save.humanColor === "black" ? "black" : "white";
    const aiLevel = parseEngineLevel(save.aiLevel);
    const opponent = parseOpponentKind(save.opponent);
    const maiaRating = parseMaiaRating(save.maiaRating);
    const showStockfishHints = save.showStockfishHints === true;
    const showMaiaHints = save.showMaiaHints === true;
    const showCoachHints = save.showCoachHints === true;
    const lastMove =
      Array.isArray(save.lastMove) && save.lastMove.every(isValidMove)
        ? (save.lastMove as Move[])
        : null;
    const lastMoveSan = typeof save.lastMoveSan === "string" ? save.lastMoveSan : null;
    const stockfishHint = typeof save.stockfishHint === "string" ? save.stockfishHint : null;
    const maiaHint = typeof save.maiaHint === "string" ? save.maiaHint : null;
    const hintFen = typeof save.hintFen === "string" ? save.hintFen : null;
    const hintEval = isValidHintEval(save.hintEval) ? save.hintEval : null;
    const whiteVerdict = typeof save.whiteVerdict === "string" ? save.whiteVerdict : null;
    const blackVerdict = typeof save.blackVerdict === "string" ? save.blackVerdict : null;
    const outcome = gameStatus(data.board, data.turn, data.enPassantTarget, data.castlingRights);
    return {
      board: data.board,
      turn: data.turn,
      selected: null,
      legalTargets: [],
      enPassantTarget: data.enPassantTarget,
      castlingRights: data.castlingRights,
      status: outcome.outcome,
      winner: outcome.outcome === "checkmate" ? (data.turn === "white" ? "black" : "white") : null,
      inCheck: outcome.inCheck,
      orientation,
      autoFlip,
      hints,
      smartHints,
      showPins,
      showHanging,
      showThreats,
      showOverload,
      hoverDiff: null,
      mode,
      humanColor,
      aiLevel,
      opponent,
      maiaRating,
      showStockfishHints,
      showMaiaHints,
      showCoachHints,
      coachAdvice: null,
      coachFen: null,
      stockfishHint,
      maiaHint,
      hintFen,
      hintEval,
      animation: null,
      lastMove,
      lastMoveSan,
      whiteVerdict,
      blackVerdict,
      past: validHistory(save.past),
      future: validHistory(save.future),
    };
  } catch {
    return null;
  }
}

// REQ: auto_reload
export async function fetchVersion(versionUrl = "/version"): Promise<string> {
  const response = await fetch(versionUrl, { cache: "no-store" });
  const data = (await response.json()) as { version: string };
  return data.version;
}

// REQ: auto_reload
export async function checkForUpdate(
  currentVersion: string | null,
  getVersion: () => Promise<string>,
): Promise<{ changed: boolean; latest: string | null }> {
  try {
    const latest = await getVersion();
    return { changed: currentVersion !== null && latest !== currentVersion, latest };
  } catch {
    return { changed: false, latest: null };
  }
}

export interface UpdateWatcherOptions {
  readonly getVersion: () => Promise<string>;
  readonly onNewVersion: () => void;
  readonly onVersion?: (version: string) => void;
  readonly pollIntervalMs: number;
}

// REQ: auto_reload
export function watchForUpdates(options: UpdateWatcherOptions): () => void {
  let currentVersion: string | null = null;
  let active = true;
  const poll = async (): Promise<void> => {
    if (!active) return;
    const { changed, latest } = await checkForUpdate(currentVersion, options.getVersion);
    if (!active) return;
    if (latest !== null) {
      currentVersion = latest;
      options.onVersion?.(latest);
    }
    if (changed) {
      active = false;
      clearInterval(timer);
      options.onNewVersion();
    }
  };
  const timer = setInterval(poll, options.pollIntervalMs);
  return () => {
    active = false;
    clearInterval(timer);
  };
}

// REQ: smart_hints - perspective-mapped attacker counts from the
// analysis module (pin- and king-aware).
export function smartControlCounts(
  board: Board,
  perspective: Color,
): { own: number[][]; enemy: number[][] } {
  const own = Array.from({ length: 8 }, () => Array<number>(8).fill(0));
  const enemy = Array.from({ length: 8 }, () => Array<number>(8).fill(0));
  for (let row = 0; row < 8; row++) {
    for (let file = 0; file < 8; file++) {
      const square = controlOf(board, file, row);
      own[row][file] = perspective === "white" ? square.white : square.black;
      enemy[row][file] = perspective === "white" ? square.black : square.white;
    }
  }
  return { own, enemy };
}

function rawControlCounts(
  board: Board,
  perspective: Color,
): { own: number[][]; enemy: number[][] } {
  const counts = controlCounts(board);
  return perspective === "white"
    ? { own: counts.white, enemy: counts.black }
    : { own: counts.black, enemy: counts.white };
}

export interface StartGameOptions {
  readonly storage?: StorageLike | null;
  // REQ: server_sessions - when set, game-changing actions are sent to the
  // server, which validates them and returns the complete new position to
  // render. A null answer means the server rejected the action or cannot
  // be reached: the board keeps showing the last known position.
  readonly serverSend?: ((action: ServerAction) => Promise<GameState | null>) | null;
  // REQ: server_sessions - authoritative position fetched from the server
  // before boot (page reload adopts the server truth over the local cache).
  readonly initialState?: GameState | null;
  readonly statusElement?: ElementLike | null;
  readonly capturedElement?: ElementLike | null;
  readonly newGameElement?: ElementLike | null;
  readonly flipElement?: ElementLike | null;
  readonly autoFlipElement?: ElementLike | null;
  readonly hintsElement?: ElementLike | null;
  readonly smartHintsElement?: ElementLike | null;
  readonly pinsElement?: ElementLike | null;
  readonly hangingElement?: ElementLike | null;
  readonly threatsElement?: ElementLike | null;
  readonly overloadElement?: ElementLike | null;
  readonly modeElement?: ElementLike | null;
  readonly levelElement?: ElementLike | null;
  readonly engineElement?: ElementLike | null;
  readonly ratingElement?: ElementLike | null;
  readonly sfHintsElement?: ElementLike | null;
  readonly maiaHintsElement?: ElementLike | null;
  readonly coachHintsElement?: ElementLike | null;
  readonly engineHintsElement?: ElementLike | null;
  readonly engineGraphElement?: ElementLike | null;
  readonly menuScreenElement?: ElementLike | null;
  readonly setupScreenElement?: ElementLike | null;
  readonly settingsScreenElement?: ElementLike | null;
  readonly aboutScreenElement?: ElementLike | null;
  readonly gameScreenElement?: ElementLike | null;
  readonly setupButtonElement?: ElementLike | null;
  readonly continueButtonElement?: ElementLike | null;
  readonly settingsButtonElement?: ElementLike | null;
  readonly aboutButtonElement?: ElementLike | null;
  readonly backToMenuElements?: readonly ElementLike[] | null;
  readonly undoElement?: ElementLike | null;
  readonly redoElement?: ElementLike | null;
  readonly createEngine?: (kind: OpponentKind) => Engine | null;
  readonly stopEngines?: () => void;
  readonly versionElement?: ElementLike | null;
  readonly computerDelayMs?: number;
  readonly pollIntervalMs?: number;
  readonly getVersion?: () => Promise<string>;
  readonly onNewVersion?: () => void;
}

// REQ: menu_screens - one visible screen at a time; every screen except
// the main menu can go back to it. Continue is hidden without a running
// (saved) game.
export type ScreenName = "menu" | "setup" | "settings" | "about" | "game";

// REQ: server_sessions - view-only preferences stay on the client: they
// are reapplied over every server-provided position so adopting the
// authoritative state never flips the user's toggles or board orientation.
function viewPrefsOf(state: GameState): {
  readonly orientation: Color;
  readonly autoFlip: boolean;
  readonly hints: boolean;
  readonly smartHints: boolean;
  readonly showPins: boolean;
  readonly showHanging: boolean;
  readonly showThreats: boolean;
  readonly showOverload: boolean;
  readonly showStockfishHints: boolean;
  readonly showMaiaHints: boolean;
  readonly showCoachHints: boolean;
} {
  return {
    orientation: state.orientation,
    autoFlip: state.autoFlip,
    hints: state.hints,
    smartHints: state.smartHints,
    showPins: state.showPins,
    showHanging: state.showHanging,
    showThreats: state.showThreats,
    showOverload: state.showOverload,
    showStockfishHints: state.showStockfishHints,
    showMaiaHints: state.showMaiaHints,
    showCoachHints: state.showCoachHints,
  };
}

// REQ: starting_position, select_piece, move_piece_ui, en_passant, session_persistence, auto_reload, game_end, turn_display, captured_pieces, new_game, flip_board, control_hints, computer_opponent
export function startGame(container: ElementLike, doc: DocumentLike, options?: StartGameOptions): () => void {
  // REQ: server_sessions - boot from the server truth when the caller
  // fetched it, but keep the locally stored view preferences on top.
  const cached = options?.storage ? loadGame(options.storage) : null;
  let state = options?.initialState ?? cached ?? createGame();
  if (options?.initialState && cached) {
    state = { ...state, ...viewPrefsOf(cached) };
  }
  // REQ: menu_screens
  const screens: Record<ScreenName, ElementLike | null | undefined> = {
    menu: options?.menuScreenElement,
    setup: options?.setupScreenElement,
    settings: options?.settingsScreenElement,
    about: options?.aboutScreenElement,
    game: options?.gameScreenElement,
  };
  const hasScreens = Object.values(screens).some((el) => el !== null && el !== undefined);
  const updateContinueButton = (): void => {
    if (options?.continueButtonElement === null || options?.continueButtonElement === undefined) return;
    const running = options?.storage ? loadGame(options.storage) !== null : true;
    options.continueButtonElement.style?.setProperty("display", running ? "" : "none");
  };
  const showScreen = (name: ScreenName): void => {
    if (!hasScreens) return;
    for (const [key, element] of Object.entries(screens) as [ScreenName, ElementLike | null | undefined][]) {
      // Inline block, never "": "" would fall back to the stylesheet,
      // which hides every screen except the menu.
      element?.style?.setProperty("display", key === name ? "block" : "none");
    }
    if (name === "menu") updateContinueButton();
  };
  // REQ: engine_hints - analysis results keyed by position and settings,
  // so undo/redo/reload reuse finished answers instead of refetching, and
  // concurrent refreshes for the same spot share one engine call.
  interface CachedHint {
    stockfishHint: string | null;
    maiaHint: string | null;
    hintEval: HintEval | null;
    whiteVerdict: string | null;
    blackVerdict: string | null;
  }
  const hintCache = new Map<string, CachedHint>();
  const inflightHints = new Map<string, Promise<GameState>>();
  const hintKey = (fen: string, level: EngineLevel, rating: number): string =>
    `${fen}|L${level}|M${rating}`;
  const hintFlightKey = (fen: string, level: EngineLevel, rating: number): string =>
    `${hintKey(fen, level, rating)}|S${state.showStockfishHints ? 1 : 0}|H${state.showMaiaHints ? 1 : 0}`;
  let computerTimer: ReturnType<typeof setTimeout> | undefined;
  const persist = (): void => {
    if (options?.storage) saveGame(state, options.storage);
  };
  // REQ: server_sessions - adopt a server-validated position: the
  // authoritative game plus the client's own view preferences. A null
  // answer means the action was rejected or the server is unreachable, so
  // the board keeps the last known position instead of diverging.
  const adoptServerState = (next: GameState): void => {
    state = {
      ...next,
      ...viewPrefsOf(state),
      selected: null,
      legalTargets: [],
      hoverDiff: null,
      animation: next.animation,
    };
  };
  const engineFor = (kind: OpponentKind): Engine | null =>
    kind === "classic" ? null : (options?.createEngine?.(kind) ?? null);
  // REQ: engine_opponent - worker engines answer asynchronously; a stale
  // answer (the position moved on) is dropped by fen comparison.
  const scheduleEngineMove = (engine: Engine): void => {
    if (computerTimer !== undefined) {
      clearTimeout(computerTimer);
      computerTimer = undefined;
    }
    engine.stop();
    const fen = toFen(state.board, state.turn, state.castlingRights, state.enPassantTarget);
    const pending = state;
    computerTimer = setTimeout(
      () => {
        computerTimer = undefined;
        void engineComputerMove(pending, engine).then((next) => {
          if (
            next === pending ||
            toFen(state.board, state.turn, state.castlingRights, state.enPassantTarget) !== fen
          ) {
            return;
          }
          commitComputerReply(next);
        });
      },
      options?.computerDelayMs ?? 400,
    );
  };
  const scheduleComputerMove = (): void => {
    if (computerTimer !== undefined) {
      clearTimeout(computerTimer);
      computerTimer = undefined;
    }
    if (state.mode === "vs-computer" && state.turn !== state.humanColor && state.status === "playing") {
      if (state.opponent !== "classic") {
        const engine = engineFor(state.opponent);
        if (engine !== null) {
          scheduleEngineMove(engine);
          return;
        }
      }
      const choose: EngineChooser = (board, turn, rights, target) =>
        engineChooseMove(board, turn, rights, target, state.aiLevel);
      computerTimer = setTimeout(
        () => {
          computerTimer = undefined;
          commitComputerReply(maybeComputerMove(state, choose));
        },
        options?.computerDelayMs ?? 400,
      );
    }
  };
  // REQ: server_sessions - in server mode the computer's reply is posted
  // as a regular move action so the server history never misses a move.
  // The reply was computed from the live position, so the server accepts
  // it like any legal move; if the post fails the locally computed reply
  // still shows and the next action resynchronises.
  const commitComputerReply = (next: GameState): void => {
    const sender = options?.serverSend ?? null;
    const primary = sender !== null && next !== state ? (next.lastMove?.[0] ?? null) : null;
    if (sender === null || primary === null) {
      state = next;
      persist();
      render();
      state = { ...state, animation: null };
      refreshHints();
      return;
    }
    void sender({
      type: "move",
      from: algebraic(primary.fromFile, primary.fromRow),
      to: algebraic(primary.toFile, primary.toRow),
    }).then((adopted) => {
      if (adopted !== null) adoptServerState(adopted);
      else state = next;
      persist();
      render();
      state = { ...state, animation: null };
      refreshHints();
    });
  };
  // REQ: coach_teacher - fetch the teacher answer for the live position.
  // The teacher comments on analysed positions, so this runs after the
  // engine hints land (and on the bare position when they are off). Stale
  // answers are dropped by fen comparison; failures keep previous advice.
  let coachFlight: string | null = null;
  const refreshCoach = (): void => {
    if (!state.showCoachHints || state.status !== "playing") return;
    const fen = toFen(state.board, state.turn, state.castlingRights, state.enPassantTarget);
    if (state.coachFen === fen && state.coachAdvice !== null) return;
    if (coachFlight === fen) return;
    coachFlight = fen;
    const request = coachRequestFor(
      fen,
      state.turn === "white" ? "w" : "b",
      state.lastMoveSan,
      state.stockfishHint,
      state.maiaHint,
    );
    void fetchCoachAdvice(request).then((text) => {
      if (coachFlight === fen) coachFlight = null;
      if (text === null) return;
      if (toFen(state.board, state.turn, state.castlingRights, state.enPassantTarget) !== fen) {
        return;
      }
      state = { ...state, coachAdvice: text, coachFen: fen, animation: null };
      render();
    });
  };
  // REQ: engine_hints - refresh the hint rows after every position change.
  // Finished answers are cached by position so undo, redo and reload reuse
  // them instead of refetching; late answers land in the cache too, and
  // concurrent refreshes for the same spot share one engine call. Late
  // answers for a previous position are dropped by fen comparison.
  const refreshHints = (): void => {
    if (!state.showStockfishHints && !state.showMaiaHints) {
      refreshCoach();
      return;
    }
    if (state.status !== "playing") return;
    const fen = toFen(state.board, state.turn, state.castlingRights, state.enPassantTarget);
    if (state.hintFen === fen) return;
    const key = hintKey(fen, state.aiLevel, state.maiaRating);
    const cached = hintCache.get(key);
    if (
      cached !== undefined &&
      (!state.showStockfishHints || cached.stockfishHint !== null) &&
      (!state.showMaiaHints || cached.maiaHint !== null)
    ) {
      state = {
        ...state,
        stockfishHint: cached.stockfishHint,
        maiaHint: cached.maiaHint,
        hintEval: cached.hintEval,
        whiteVerdict: cached.whiteVerdict,
        blackVerdict: cached.blackVerdict,
        hintFen: fen,
        animation: null,
      };
      persist();
      render();
      refreshCoach();
      return;
    }
    let deps: { stockfish: Engine | null; maia: Engine | null };
    try {
      deps = {
        stockfish: state.showStockfishHints ? engineFor("stockfish") : null,
        maia: state.showMaiaHints ? engineFor("maia") : null,
      };
    } catch (error) {
      console.error("engine hint setup failed", error);
      state = markEnginesUnavailable(state);
      persist();
      render();
      refreshCoach();
      return;
    }
    if (deps.stockfish === null && deps.maia === null) return;
    state = placeholderHints(state);
    render();
    const pending = state;
    const flightKey = hintFlightKey(fen, pending.aiLevel, pending.maiaRating);
    let request = inflightHints.get(flightKey);
    if (request === undefined) {
      // Live search progress: rewrite the Stockfish row as the depth
      // deepens, but only while this position is still on the board.
      // No persist here (localStorage churn); the finish persists, and
      // animation stays null so the move animation never replays.
      const onProgress: AnalyseProgress = (depthSeen, depthTarget) => {
        if (toFen(state.board, state.turn, state.castlingRights, state.enPassantTarget) !== fen) {
          return;
        }
        if (state.hintFen === fen) return;
        state = { ...state, stockfishHint: analyzingProgress(depthSeen, depthTarget), animation: null };
        render();
      };
      request = refreshEngineHints(pending, deps, onProgress);
      inflightHints.set(flightKey, request);
      const settle = (): void => {
        if (inflightHints.get(flightKey) === request) inflightHints.delete(flightKey);
      };
      void request.then(
        (next) => {
          settle();
          if (next.hintFen === fen) {
            hintCache.set(key, {
              stockfishHint: next.stockfishHint,
              maiaHint: next.maiaHint,
              hintEval: next.hintEval,
              whiteVerdict: next.whiteVerdict,
              blackVerdict: next.blackVerdict,
            });
          }
        },
        () => {
          settle();
        },
      );
    }
    void request.then(
      (next) => {
        // Merge only the hint fields: the answer may resolve after undo,
        // redo or a new move, and must never clobber the live history.
        if (next.hintFen !== fen) return;
        if (toFen(state.board, state.turn, state.castlingRights, state.enPassantTarget) !== fen) {
          return;
        }
        state = {
          ...state,
          stockfishHint: next.stockfishHint,
          maiaHint: next.maiaHint,
          hintFen: next.hintFen,
          hintEval: next.hintEval,
          whiteVerdict: next.whiteVerdict,
          blackVerdict: next.blackVerdict,
          animation: null,
        };
        persist();
        render();
        refreshCoach();
      },
      (error: unknown) => {
        console.error("engine hint refresh failed", error);
        if (toFen(state.board, state.turn, state.castlingRights, state.enPassantTarget) !== fen) {
          return;
        }
        state = markEnginesUnavailable(state);
        persist();
        render();
        refreshCoach();
      },
    );
  };
  const render = (): void => {
    const checkedKing = state.inCheck ? findKing(state.board, state.turn) : null;
    // REQ: control_hints, smart_hints - hints always use the human's point
    // of view against the computer, even on the computer's turn.
    const perspective = state.mode === "vs-computer" ? state.humanColor : state.turn;
    const enemy: Color = perspective === "white" ? "black" : "white";
    // REQ: smart_hints - effective analysis counts by default, raw
    // geometric counts behind the smart toggle.
    const counts = !state.hints
      ? null
      : state.smartHints
        ? smartControlCounts(state.board, perspective)
        : rawControlCounts(state.board, perspective);
    // REQ: hint_layers - pins, hanging pieces, and best-capture arrows.
    // Each layer renders on its own switch, independently of Hints;
    // diff arrows join while hovering.
    const arrows: BoardArrow[] = [];
    if (state.showPins) {
      for (const color of ["white", "black"] as const) {
        for (const pin of findPins(state.board, color)) {
          arrows.push({
            from: algebraic(pin.pinner.file, pin.pinner.row),
            to: algebraic(pin.target.file, pin.target.row),
            kind: pin.absolute ? "pin-absolute" : "pin-relative",
          });
        }
      }
    }
    if (state.showThreats) {
      for (const threat of threatArrows(state.board, enemy, state.enPassantTarget, state.castlingRights)) {
        arrows.push({ from: threat.from, to: threat.to, kind: "threat" });
      }
    }
    if (state.hoverDiff !== null) {
      for (const line of state.hoverDiff.opened) {
        arrows.push({ from: line.from, to: line.to, kind: "line-opened" });
      }
      for (const line of state.hoverDiff.closed) {
        arrows.push({ from: line.from, to: line.to, kind: "line-closed" });
      }
    }
    renderBoard(state.board, container, doc, {
      selected: state.selected,
      legalTargets: state.legalTargets,
      check: checkedKing,
      orientation: state.orientation,
      animation: state.animation,
      lastMove: state.lastMove,
      control: counts,
      arrows,
      hanging:
        state.showHanging
          ? findHanging(state.board, perspective).map((s) => algebraic(s.file, s.row))
          : [],
      overloaded:
        state.showOverload
          ? findOverloaded(state.board, perspective).map((o) => o.piece)
          : [],
      diff:
        state.hoverDiff === null
          ? null
          : {
              gain: [...state.hoverDiff.gain],
              lost: [...state.hoverDiff.lost],
              threats: [...state.hoverDiff.threats],
            },
      onSquareClick(file, row) {
        // REQ: server_sessions - a click on a legal target is a move
        // action for the server; selection and clearing stay local and
        // need no roundtrip.
        const sender = options?.serverSend ?? null;
        const from = state.selected;
        if (
          sender !== null &&
          from !== null &&
          state.legalTargets.some((move) => move.file === file && move.row === row)
        ) {
          const action: ServerAction = {
            type: "move",
            from: algebraic(from.file, from.row),
            to: algebraic(file, row),
          };
          void sender(action).then((next) => {
            if (next === null) {
              console.warn("server action failed; keeping the last known position");
              return;
            }
            adoptServerState(next);
            persist();
            render();
            state = { ...state, animation: null };
            scheduleComputerMove();
            refreshHints();
          });
          return;
        }
        state = { ...handleSquareClick(state, file, row), hoverDiff: null };
        persist();
        render();
        state = { ...state, animation: null };
        scheduleComputerMove();
        refreshHints();
      },
      onSquareHover(file, row) {
        const next = hoverCandidate(state, file, row);
        if (next !== state) {
          state = next;
          render();
        }
      },
    });
    if (options?.statusElement) {
      renderStatus(
        options.statusElement,
        statusText({
          outcome: state.status,
          winner: state.winner,
          turn: state.turn,
          inCheck: state.inCheck,
        }),
      );
    }
    if (options?.capturedElement) {
      renderCaptured(options.capturedElement, doc, capturedSummary(state.board));
    }
    if (options?.undoElement) {
      options.undoElement.disabled = state.past.length === 0;
    }
    if (options?.redoElement) {
      options.redoElement.disabled = state.future.length === 0;
    }
    if (options?.engineGraphElement) {
      renderEvalGraph(
        options.engineGraphElement,
        doc,
        state.showStockfishHints ? evalGraphPoints(state) : [],
      );
    }
    if (options?.engineHintsElement) {
      renderEngineHints(
        options.engineHintsElement,
        doc,
        state.showStockfishHints || state.showMaiaHints || state.showCoachHints
          ? {
              stockfish: state.showStockfishHints ? state.stockfishHint : null,
              maia: state.showMaiaHints ? state.maiaHint : null,
              coach: state.showCoachHints ? state.coachAdvice : null,
            }
          : { stockfish: null, maia: null, coach: null },
      );
    }
    if (options?.autoFlipElement) {
      options.autoFlipElement.checked = state.autoFlip;
    }
    if (options?.hintsElement) {
      options.hintsElement.checked = state.hints;
    }
    if (options?.smartHintsElement) {
      options.smartHintsElement.checked = state.smartHints;
    }
    if (options?.pinsElement) {
      options.pinsElement.checked = state.showPins;
    }
    if (options?.hangingElement) {
      options.hangingElement.checked = state.showHanging;
    }
    if (options?.threatsElement) {
      options.threatsElement.checked = state.showThreats;
    }
    if (options?.overloadElement) {
      options.overloadElement.checked = state.showOverload;
    }
  };
  const syncModeElement = (): void => {
    if (options?.modeElement) {
      options.modeElement.value = state.mode === "two-player" ? "two-player" : state.humanColor;
    }
  };
  const syncLevelElement = (): void => {
    if (options?.levelElement) {
      options.levelElement.value = String(state.aiLevel);
    }
  };
  // REQ: engine_opponent, engine_hints
  const syncEngineElement = (): void => {
    if (options?.engineElement) {
      options.engineElement.value = state.opponent;
    }
  };
  const syncRatingElement = (): void => {
    if (options?.ratingElement) {
      options.ratingElement.value = String(state.maiaRating);
    }
  };
  const syncEngineHintToggles = (): void => {
    if (options?.sfHintsElement) {
      options.sfHintsElement.checked = state.showStockfishHints;
    }
    if (options?.maiaHintsElement) {
      options.maiaHintsElement.checked = state.showMaiaHints;
    }
    if (options?.coachHintsElement) {
      options.coachHintsElement.checked = state.showCoachHints;
    }
  };
  // REQ: control_hints
  if (options?.hintsElement) {
    const checkbox = options.hintsElement;
    checkbox.addEventListener("change", () => {
      state = { ...state, hints: checkbox.checked === true };
      persist();
      render();
    });
  }
  // REQ: smart_hints, hint_layers - one toggle per smart layer.
  const layerToggles: [ElementLike | null | undefined, (on: boolean) => Partial<GameState>][] = [
    [options?.smartHintsElement, (on) => ({ smartHints: on })],
    [options?.pinsElement, (on) => ({ showPins: on })],
    [options?.hangingElement, (on) => ({ showHanging: on })],
    [options?.threatsElement, (on) => ({ showThreats: on })],
    [options?.overloadElement, (on) => ({ showOverload: on })],
  ];
  for (const [element, patch] of layerToggles) {
    if (element === null || element === undefined) continue;
    const checkbox = element;
    checkbox.addEventListener("change", () => {
      state = { ...state, ...patch(checkbox.checked === true) };
      persist();
      render();
    });
  }
  // REQ: flip_board
  if (options?.flipElement) {
    const button = options.flipElement;
    button.addEventListener("click", () => {
      state = {
        ...state,
        orientation: state.orientation === "white" ? "black" : "white",
      };
      persist();
      render();
    });
  }
  if (options?.autoFlipElement) {
    const checkbox = options.autoFlipElement;
    checkbox.addEventListener("change", () => {
      const autoFlip = checkbox.checked === true;
      state = {
        ...state,
        autoFlip,
        orientation: autoFlip ? state.turn : state.orientation,
      };
      persist();
      render();
    });
  }
  // REQ: menu_screens - navigation between menu, setup, settings, about,
  // and game. The new-game button starts play on the game screen.
  if (options?.setupButtonElement) {
    const button = options.setupButtonElement;
    button.addEventListener("click", () => showScreen("setup"));
  }
  if (options?.continueButtonElement) {
    const button = options.continueButtonElement;
    button.addEventListener("click", () => showScreen("game"));
  }
  if (options?.settingsButtonElement) {
    const button = options.settingsButtonElement;
    button.addEventListener("click", () => showScreen("settings"));
  }
  if (options?.aboutButtonElement) {
    const button = options.aboutButtonElement;
    button.addEventListener("click", () => showScreen("about"));
  }
  for (const button of options?.backToMenuElements ?? []) {
    button.addEventListener("click", () => showScreen("menu"));
  }
  // REQ: takeback - step back and forth through the move history. Undoing
  // against the computer takes back the whole round so it is the human's
  // turn again; redoing hands a fresh reply to the computer if needed.
  if (options?.undoElement) {
    const button = options.undoElement;
    button.addEventListener("click", () => {
      // REQ: server_sessions - undo is a server action; against the
      // computer the whole round is taken back, mirroring undoFullMove.
      const sender = options?.serverSend ?? null;
      if (sender !== null) {
        void (async () => {
          let next = await sender({ type: "undo" });
          while (
            next !== null &&
            next.mode === "vs-computer" &&
            next.status === "playing" &&
            next.turn !== next.humanColor &&
            next.past.length > 0
          ) {
            next = await sender({ type: "undo" });
          }
          if (next === null) {
            console.warn("server action failed; keeping the last known position");
            return;
          }
          options?.stopEngines?.();
          adoptServerState(next);
          persist();
          render();
          refreshHints();
        })();
        return;
      }
      const next = undoFullMove(state);
      if (next === state) return;
      options?.stopEngines?.();
      state = next;
      persist();
      render();
      refreshHints();
    });
  }
  if (options?.redoElement) {
    const button = options.redoElement;
    button.addEventListener("click", () => {
      // REQ: server_sessions - redo is a server action.
      const sender = options?.serverSend ?? null;
      if (sender !== null) {
        void sender({ type: "redo" }).then((next) => {
          if (next === null) {
            console.warn("server action failed; keeping the last known position");
            return;
          }
          options?.stopEngines?.();
          adoptServerState(next);
          persist();
          render();
          scheduleComputerMove();
          refreshHints();
        });
        return;
      }
      const next = redoMove(state);
      if (next === state) return;
      options?.stopEngines?.();
      state = next;
      persist();
      render();
      scheduleComputerMove();
      refreshHints();
    });
  }
  render();
  syncModeElement();
  syncLevelElement();
  syncEngineElement();
  syncRatingElement();
  syncEngineHintToggles();
  showScreen("menu");
  // REQ: computer_opponent
  if (options?.levelElement) {
    const select = options.levelElement;
    select.addEventListener("change", () => {
      state = { ...state, aiLevel: parseEngineLevel(Number(select.value)) };
      persist();
      render();
      // REQ: server_sessions - the server owns the level; mirror it there.
      void options?.serverSend?.({ type: "settings", patch: { aiLevel: state.aiLevel } });
    });
  }
  // REQ: new_game, computer_opponent
  if (options?.newGameElement) {
    const button = options.newGameElement;
    button.addEventListener("click", () => {
      const selection = options.modeElement?.value;
      const humanColor: Color = selection === "black" ? "black" : "white";
      const mode: GameMode = selection === "two-player" || selection === undefined ? "two-player" : "vs-computer";
      // REQ: server_sessions - a new game is a server action.
      const sender = options?.serverSend ?? null;
      if (sender !== null) {
        void sender({
          type: "newGame",
          mode,
          humanColor,
          aiLevel: parseEngineLevel(Number(options.levelElement?.value)),
          opponent: options?.engineElement
            ? parseOpponentKind(options.engineElement.value)
            : state.opponent,
          maiaRating: options?.ratingElement
            ? parseMaiaRating(options.ratingElement.value)
            : state.maiaRating,
        }).then((next) => {
          if (next === null) {
            console.warn("server action failed; keeping the last known position");
            return;
          }
          options?.stopEngines?.();
          adoptServerState(next);
          persist();
          render();
          syncModeElement();
          syncLevelElement();
          syncEngineElement();
          syncRatingElement();
          showScreen("game");
          scheduleComputerMove();
          refreshHints();
        });
        return;
      }
      state = startNewGame(state, {
        mode,
        humanColor,
        aiLevel: parseEngineLevel(Number(options.levelElement?.value)),
        opponent: options?.engineElement ? parseOpponentKind(options.engineElement.value) : state.opponent,
        maiaRating: options?.ratingElement ? parseMaiaRating(options.ratingElement.value) : state.maiaRating,
      });
      options?.stopEngines?.();
      if (options?.storage) clearSave(options.storage);
      render();
      syncModeElement();
      syncLevelElement();
      syncEngineElement();
      syncRatingElement();
      showScreen("game");
      scheduleComputerMove();
      refreshHints();
    });
  }
  // REQ: engine_opponent
  if (options?.engineElement) {
    const select = options.engineElement;
    select.addEventListener("change", () => {
      options?.stopEngines?.();
      // A new engine answers differently: drop cached strings and refetch.
      state = {
        ...state,
        opponent: parseOpponentKind(select.value),
        stockfishHint: null,
        maiaHint: null,
        hintFen: null,
      };
      persist();
      render();
      // REQ: server_sessions - the server owns the opponent choice.
      void options?.serverSend?.({ type: "settings", patch: { opponent: state.opponent } });
      scheduleComputerMove();
      refreshHints();
    });
  }
  // REQ: engine_opponent
  if (options?.ratingElement) {
    const select = options.ratingElement;
    select.addEventListener("change", () => {
      // A new rating changes Maia's answers: refetch on the same position.
      state = { ...state, maiaRating: parseMaiaRating(select.value), hintFen: null };
      persist();
      render();
      // REQ: server_sessions - the server owns the rating.
      void options?.serverSend?.({ type: "settings", patch: { maiaRating: state.maiaRating } });
      refreshHints();
    });
  }
  // REQ: engine_hints
  const hintToggles: [ElementLike | null | undefined, (on: boolean) => Partial<GameState>][] = [
    [options?.sfHintsElement, (on) => ({ showStockfishHints: on })],
    [options?.maiaHintsElement, (on) => ({ showMaiaHints: on })],
  ];
  for (const [element, patch] of hintToggles) {
    if (element === null || element === undefined) continue;
    const checkbox = element;
    checkbox.addEventListener("change", () => {
      const on = checkbox.checked === true;
      state = { ...state, ...patch(on) };
      // Toggling refetches: enabling needs the newly enabled engine, and
      // disabling clears everything so no stale row survives.
      state = {
        ...state,
        stockfishHint: on ? state.stockfishHint : null,
        maiaHint: on ? state.maiaHint : null,
        hintFen: null,
      };
      persist();
      render();
      refreshHints();
    });
  }
  // REQ: coach_teacher - the teacher toggle only gates its own row: other
  // hint rows keep their strings, and the advice refetches per position.
  if (options?.coachHintsElement) {
    const checkbox = options.coachHintsElement;
    checkbox.addEventListener("change", () => {
      const on = checkbox.checked === true;
      state = {
        ...state,
        showCoachHints: on,
        coachAdvice: on ? state.coachAdvice : null,
        coachFen: on ? state.coachFen : null,
      };
      persist();
      render();
      refreshCoach();
    });
  }
  scheduleComputerMove();
  // Fetch hints for a loaded game whose saved analysis was never stored.
  refreshHints();
  const stop = (): void => {
    if (computerTimer !== undefined) {
      clearTimeout(computerTimer);
      computerTimer = undefined;
    }
  };
  if (options?.getVersion && options?.onNewVersion && options?.pollIntervalMs) {
    const versionElement = options.versionElement ?? null;
    const stopWatching = watchForUpdates({
      getVersion: options.getVersion,
      onNewVersion: options.onNewVersion,
      onVersion: versionElement ? (version) => renderVersion(versionElement, version) : undefined,
      pollIntervalMs: options.pollIntervalMs,
    });
    return () => {
      stop();
      stopWatching();
    };
  }
  return stop;
}
