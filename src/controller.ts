import { APP_BASE } from "./app_base.ts";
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
import type { CoachDebug } from "./coach.ts";
import { engineChooseMove } from "./engine.ts";
import type { EngineChooser } from "./engine.ts";
import type { EngineLevel } from "./option_parsers.ts";
import { parseChallenge, parseEngineLevel, parseMaiaRating, parseOpponentKind } from "./option_parsers.ts";
import type { AnalyseProgress, Engine } from "./engines/types.ts";
import type { EngineScore } from "./engines/types.ts";
import { coachRowText, fetchSessionFeedback, fetchSessionHint } from "./coach.ts";
import { browserCoachSpeaker } from "./speech.ts";
import type { CoachSpeaker } from "./speech.ts";
import {
  analyzingProgress,
  engineComputerMove,
  evalGraphPoints,
  loadEvalJournal,
  markEnginesUnavailable,
  mixedEngineComputerMove,
  placeholderHints,
  recordEval,
  refreshEngineHints,
  saveEvalJournal,
  stateWithJournalEvals,
} from "./engine_client.ts";
import type { EngineHintDeps } from "./engine_client.ts";
import { chooseRandomMove, snapshotOf } from "./engine_client.ts";
import type { PositionSnapshot } from "./engine_client.ts";
import { feedbackTarget, fetchProfilePayload, profileViewOf, watchForUpdates } from "./session_client.ts";
import { controlOf } from "./analysis/control.ts";
import { diffMove } from "./analysis/diff.ts";
import { findHanging } from "./analysis/hanging.ts";
import { findOverloaded } from "./analysis/overload.ts";
import { findPins } from "./analysis/pins.ts";
import { toSan } from "./analysis/san.ts";
import { algebraic } from "./analysis/squares.ts";
import type { ProfilePayload, ServerAction } from "./session_client.ts";
import { findThreats } from "./analysis/threats.ts";
import { viewPrefsOf } from "./view_prefs.ts";
import { frameOpponentLabel, frameTurnText, renderAdaptiveNote, renderBoard, renderCaptured, renderEngineHints, renderEvalGraph, renderFrameTop, renderIconButton, renderProfile, renderStatus, renderVersion, statusText } from "./view.ts";
import type { BoardArrow, CoachBoardMark, CoachMarkClick, DocumentLike, ElementLike } from "./view.ts";
import { nextCoachMarkId } from "./coach_marks.ts";

export type GameMode = "two-player" | "vs-computer";

// REQ: engine_opponent - which engine answers for the computer side.
// Classic is the bundled js-chess-engine; the others run behind the
// Engine interface in Web Workers.
// REQ: mixed_opponent - the mixed opponent fans out to classic,
// Stockfish and Maia and picks uniformly among their unique suggestions.
// REQ: coach_game - the coach answers through the model in training
// games started from Öva; it is not an engine choice.
export type OpponentKind = "classic" | "stockfish" | "maia" | "maia-adaptive" | "mixed";

// REQ: adaptive_opponent - how far above or below an even game the adaptive
// opponent aims: easier (-200), even (+0), or harder (+200).
export type Challenge = "easier" | "even" | "harder";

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
  readonly showPreview: boolean;
  readonly hoverDiff: HoverDiff | null;
  readonly mode: GameMode;
  readonly humanColor: Color;
  readonly aiLevel: EngineLevel;
  readonly opponent: OpponentKind;
  readonly maiaRating: number;
  // REQ: adaptive_opponent - the adaptive game setup. The level is picked
  // once at game start (baked into maiaRating) and never changes during
  // the game, including across undo and redo.
  readonly adaptive: boolean;
  readonly adaptiveLevel: number | null;
  readonly adaptiveAnchor: number | null;
  readonly adaptiveAdjustment: number;
  readonly adaptiveChallenge: Challenge;
  readonly adaptiveNote: string | null;
  readonly adaptiveSince: number;
  readonly showStockfishHints: boolean;
  readonly showMaiaHints: boolean;
  readonly stockfishHint: string | null;
  readonly maiaHint: string | null;
  readonly hintFen: string | null;
  readonly hintEval: HintEval | null;
  // REQ: coach_feedback - the feedback toggle persists like the engine
  // hint toggles; the feedback itself is transient per position and
  // refetched once the opponent has replied.
  readonly showFeedback: boolean;
  // REQ: opening_names - gates the opening row and the coach prompt
  // additions. New games default to on; old saves without it stay off.
  readonly showOpeningName: boolean;
  // REQ: coach_speech - the read-aloud toggle for coach texts. View
  // setup only: persisted with the other toggles, off by default.
  readonly coachSpeech: boolean;
  readonly feedbackText: string | null;
  readonly feedbackFen: string | null;
  readonly feedbackIsDemo: boolean;
  readonly feedbackDebug: CoachDebug | null;
  readonly coachAdvice: string | null;
  readonly coachFen: string | null;
  readonly coachIsDemo: boolean;
  readonly coachDebug: CoachDebug | null;
  // REQ: coach_hint - which hint level is shown for the live position: 0
  // for none, 1 for the general hint, 2 for the concrete one. Transient
  // like the hint text itself: cleared on move, undo, redo, and new game.
  readonly tipLevel: number;
  readonly animation: Move[] | null;
  readonly lastMove: Move[] | null;
  readonly lastMoveSan: string | null;
  readonly whiteVerdict: string | null;
  readonly blackVerdict: string | null;
  readonly past: PositionSnapshot[];
  readonly future: PositionSnapshot[];
  // REQ: opening_knowledge - the server-owned drill state: family, line,
  // color, abort/continue mode and progress. Null means an ordinary game;
  // the view only renders it. The controller never computes book moves.
  readonly practice: PracticeState | null;
}

// REQ: opening_knowledge - the drill as the clients see it. Owned and
// advanced by the server; both clients render it and start it from
// Settings, and neither computes book moves itself.
export type PracticeMode = "avbryt" | "fortsatt";

export type PracticeStatus = "ongoing" | "done-complete" | "done-deviation" | "aborted";

export interface PracticeAttempt {
  readonly bookHit: boolean;
  readonly expectedSan: string | null;
  readonly playedSan: string | null;
}

export interface PracticeState {
  readonly familyId: string;
  readonly familyName: string;
  readonly lineKey: string;
  readonly lineName: string;
  readonly sans: readonly string[];
  readonly playerColor: Color;
  readonly mode: PracticeMode;
  readonly totalPlayerPlies: number;
  readonly playerPliesDone: number;
  readonly status: PracticeStatus;
  readonly lastAttempt: PracticeAttempt | null;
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
    showPreview: false,
    hoverDiff: null,
    mode: "two-player",
    humanColor: "white",
    aiLevel: 3,
    opponent: "classic",
    maiaRating: 1500,
    adaptive: false,
    adaptiveLevel: null,
    adaptiveAnchor: null,
    adaptiveAdjustment: 0,
    adaptiveChallenge: "even",
    adaptiveNote: null,
    adaptiveSince: 0,
    showStockfishHints: false,
    showMaiaHints: false,
    stockfishHint: null,
    maiaHint: null,
    hintFen: null,
    hintEval: null,
    showFeedback: false,
    showOpeningName: true,
    coachSpeech: false,
    feedbackText: null,
    feedbackFen: null,
    feedbackIsDemo: false,
    feedbackDebug: null,
    coachAdvice: null,
    coachFen: null,
    coachIsDemo: false,
    coachDebug: null,
    tipLevel: 0,
    practice: null,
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
// REQ: new_game, computer_opponent, flip_board - a new computer game opens
// from the human's side at once (Black from Black's view, White from
// White's); two-player keeps the current orientation. Auto turn is
// untouched: it only re-orients after moves.
export interface NewGamePicks {
  readonly mode: GameMode;
  readonly humanColor: Color;
  readonly aiLevel: EngineLevel;
  readonly opponent: OpponentKind;
  readonly maiaRating: number;
  readonly challenge?: Challenge;
}

// The adaptive setup resolved on the server at game start: the picked
// level is already baked into maiaRating, so every engine path keeps
// working unchanged. Local reference games cannot resolve it and play
// on the manual rating instead.
export interface AdaptiveStart {
  readonly active: boolean;
  readonly level: number | null;
  readonly anchor: number | null;
  readonly adjustment: number;
  readonly note: string | null;
  readonly since: number;
}

const INACTIVE_ADAPTIVE: AdaptiveStart = {
  active: false,
  level: null,
  anchor: null,
  adjustment: 0,
  note: null,
  since: 0,
};

export function startNewGame(
  state: GameState,
  picks: NewGamePicks,
  adaptive: AdaptiveStart = INACTIVE_ADAPTIVE,
): GameState {
  const fresh = newGame(picks.mode, picks.humanColor, picks.aiLevel);
  return {
    ...fresh,
    orientation: picks.mode === "vs-computer" ? picks.humanColor : state.orientation,
    autoFlip: state.autoFlip,
    hints: state.hints,
    smartHints: state.smartHints,
    showPins: state.showPins,
    showHanging: state.showHanging,
    showThreats: state.showThreats,
    showOverload: state.showOverload,
    showPreview: state.showPreview,
    showStockfishHints: state.showStockfishHints,
    showMaiaHints: state.showMaiaHints,
    showFeedback: state.showFeedback,
    showOpeningName: state.showOpeningName,
    opponent: picks.opponent,
    maiaRating: picks.maiaRating,
    adaptive: adaptive.active,
    adaptiveLevel: adaptive.level,
    adaptiveAnchor: adaptive.anchor,
    adaptiveAdjustment: adaptive.adjustment,
    adaptiveChallenge: picks.challenge ?? "even",
    adaptiveNote: adaptive.note,
    adaptiveSince: adaptive.since,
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
    // REQ: opening_knowledge - a move keeps the drill; the server
    // advances and ends it, the client never recomputes it.
    practice: state.practice ?? null,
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
    showPreview: state.showPreview,
    hoverDiff: null,
    mode: state.mode,
    humanColor: state.humanColor,
    aiLevel: state.aiLevel,
    opponent: state.opponent,
    maiaRating: state.maiaRating,
    adaptive: state.adaptive,
    adaptiveLevel: state.adaptiveLevel,
    adaptiveAnchor: state.adaptiveAnchor,
    adaptiveAdjustment: state.adaptiveAdjustment,
    adaptiveChallenge: state.adaptiveChallenge,
    adaptiveNote: state.adaptiveNote,
    adaptiveSince: state.adaptiveSince,
    showStockfishHints: state.showStockfishHints,
    showMaiaHints: state.showMaiaHints,
    showFeedback: state.showFeedback,
    showOpeningName: state.showOpeningName,
    coachSpeech: state.coachSpeech,
    feedbackText: null,
    feedbackFen: null,
    feedbackIsDemo: false,
    feedbackDebug: null,
    stockfishHint: null,
    maiaHint: null,
    hintFen: null,
    hintEval: state.hintEval,
    coachAdvice: null,
    coachFen: null,
    coachIsDemo: false,
    coachDebug: null,
    tipLevel: 0,
    animation,
    lastMove: animation,
    lastMoveSan: playedSan,
    whiteVerdict: state.whiteVerdict,
    blackVerdict: state.blackVerdict,
    past: [...state.past, snapshotOf(state)],
    future: [],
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
    // REQ: coach_feedback - feedback belongs to the undone position; the
    // new position refetches through the normal feedback refresh.
    feedbackText: null,
    feedbackFen: null,
    feedbackIsDemo: false,
    feedbackDebug: null,
    coachAdvice: null,
    coachFen: null,
    coachIsDemo: false,
    coachDebug: null,
    tipLevel: 0,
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
    // REQ: coach_feedback - feedback belongs to the redone position; the
    // new position refetches through the normal feedback refresh.
    feedbackText: null,
    feedbackFen: null,
    feedbackIsDemo: false,
    feedbackDebug: null,
    coachAdvice: null,
    coachFen: null,
    coachIsDemo: false,
    coachDebug: null,
    tipLevel: 0,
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
  // REQ: computer_opponent - in computer games only the human's own
  // pieces are selectable; in two-player games either side to move is.
  const isOwnPiece = (color: Color): boolean =>
    state.mode === "two-player" ? color === state.turn : color === state.humanColor;

  if (state.selected !== null) {
    if (state.selected.file === file && state.selected.row === row) {
      return { ...state, selected: null, legalTargets: [], hoverDiff: null };
    }
    if (isLegalTarget(state.legalTargets, file, row)) {
      const from = state.selected;
      return advanceAfterMove(state, from.file, from.row, file, row);
    }
    if (piece !== null && isOwnPiece(piece.color)) {
      return { ...state, selected: clicked, legalTargets: targets(file, row), hoverDiff: null };
    }
    return { ...state, selected: null, legalTargets: [], hoverDiff: null };
  }

  if (piece !== null && isOwnPiece(piece.color)) {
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
        showPreview: state.showPreview,
        mode: state.mode,
        humanColor: state.humanColor,
        aiLevel: state.aiLevel,
        opponent: state.opponent,
        maiaRating: state.maiaRating,
        adaptive: state.adaptive,
        adaptiveLevel: state.adaptiveLevel,
        adaptiveAnchor: state.adaptiveAnchor,
        adaptiveAdjustment: state.adaptiveAdjustment,
        adaptiveChallenge: state.adaptiveChallenge,
        adaptiveNote: state.adaptiveNote,
        adaptiveSince: state.adaptiveSince,
        showStockfishHints: state.showStockfishHints,
        showMaiaHints: state.showMaiaHints,
        showFeedback: state.showFeedback,
        showOpeningName: state.showOpeningName,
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
    // REQ: coach_game - the old engine opponent "coach" is gone: a
    // locally saved coach game cannot continue and loads as no game.
    if (save.opponent === "coach") return null;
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
    const showPreview = save.showPreview === true;
    const mode = save.mode === "vs-computer" ? "vs-computer" : "two-player";
    const humanColor = save.humanColor === "black" ? "black" : "white";
    const aiLevel = parseEngineLevel(save.aiLevel);
    const opponent = parseOpponentKind(save.opponent);
    const maiaRating = parseMaiaRating(save.maiaRating);
    // REQ: adaptive_opponent - the challenge postdates older saves, which
    // default to an even game. The adaptive setup restores with validation
    // so a reloaded adaptive game still records its result; old saves
    // predate the fields and load as manual games.
    const adaptiveChallenge = parseChallenge(save.adaptiveChallenge);
    const adaptiveLevel =
      save.adaptive === true && typeof save.adaptiveLevel === "number" ? save.adaptiveLevel : null;
    const adaptiveAnchor =
      save.adaptiveAnchor === null || save.adaptiveAnchor === undefined
        ? null
        : typeof save.adaptiveAnchor === "number"
          ? save.adaptiveAnchor
          : null;
    const adaptiveAdjustment = typeof save.adaptiveAdjustment === "number" ? save.adaptiveAdjustment : 0;
    const adaptiveNote = typeof save.adaptiveNote === "string" ? save.adaptiveNote : null;
    const adaptiveSince = typeof save.adaptiveSince === "number" ? save.adaptiveSince : 0;
    const showStockfishHints = save.showStockfishHints === true;
    const showMaiaHints = save.showMaiaHints === true;
    // REQ: coach_feedback - old saves with the coach toggle on get
    // feedback on; a missing field stays off like other new toggles.
    const showFeedback =
      save.showFeedback === true || (save.showFeedback === undefined && save.showCoachHints === true);
    // REQ: opening_names - old saves without the toggle stay off.
    const showOpeningName = save.showOpeningName === true;
    // REQ: coach_speech - old saves without the toggle stay silent.
    const coachSpeech = save.coachSpeech === true;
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
      showPreview,
      hoverDiff: null,
      mode,
      humanColor,
      aiLevel,
      opponent,
      maiaRating,
      adaptive: adaptiveLevel !== null,
      adaptiveLevel,
      adaptiveAnchor,
      adaptiveAdjustment,
      adaptiveChallenge,
      adaptiveNote,
      adaptiveSince,
      showStockfishHints,
      showMaiaHints,
      showFeedback,
      showOpeningName,
      coachSpeech,
      feedbackText: null,
      feedbackFen: null,
      feedbackIsDemo: false,
      feedbackDebug: null,
      coachAdvice: null,
      coachFen: null,
      coachIsDemo: false,
      coachDebug: null,
      tipLevel: 0,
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
      practice: null,
    };
  } catch {
    return null;
  }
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
  // REQ: coach_feedback - the session id the feedback and hint endpoints
  // answer for. Without one the rows name the missing session instead.
  readonly teacherSessionId?: string | null;
  // REQ: server_sessions - when set, game-changing actions are sent to the
  // server, which validates them and returns the complete new position to
  // render. A null answer means the server rejected the action or cannot
  // be reached: the board keeps showing the last known position.
  readonly serverSend?: ((action: ServerAction) => Promise<GameState | null>) | null;
  // REQ: server_sessions - authoritative position fetched from the server
  // before boot (page reload adopts the server truth over the local cache).
  readonly initialState?: GameState | null;
  readonly statusElement?: ElementLike | null;
  // REQ: mobile_board_layout - the frame-top overlay elements: the top
  // player on the left, the bare turn on the right.
  readonly frameOpponentElement?: ElementLike | null;
  readonly frameTurnElement?: ElementLike | null;
  readonly capturedElement?: ElementLike | null;
  readonly newGameElement?: ElementLike | null;
  readonly flipElement?: ElementLike | null;
  readonly autoFlipElement?: ElementLike | null;
  // REQ: coach_hint - the Tips button in the game view.
  readonly tipElement?: ElementLike | null;
  readonly hintsElement?: ElementLike | null;
  readonly previewElement?: ElementLike | null;
  readonly smartHintsElement?: ElementLike | null;
  readonly pinsElement?: ElementLike | null;
  readonly hangingElement?: ElementLike | null;
  readonly threatsElement?: ElementLike | null;
  readonly overloadElement?: ElementLike | null;
  readonly modeElement?: ElementLike | null;
  readonly levelElement?: ElementLike | null;
  readonly engineElement?: ElementLike | null;
  readonly ratingElement?: ElementLike | null;
  // REQ: adaptive_opponent - the challenge picker in the game view.
  readonly challengeElement?: ElementLike | null;
  // REQ: adaptive_opponent - the picked level and its reason, shown once
  // at game start.
  readonly adaptiveNoteElement?: ElementLike | null;
  readonly sfHintsElement?: ElementLike | null;
  readonly maiaHintsElement?: ElementLike | null;
  readonly feedbackHintsElement?: ElementLike | null;
  // REQ: coach_speech - the read-aloud toggle in Settings plus an
  // injectable voice so tests can listen without audio.
  readonly speechToggleElement?: ElementLike | null;
  readonly speaker?: CoachSpeaker | null;
  readonly engineHintsElement?: ElementLike | null;
  readonly engineGraphElement?: ElementLike | null;
  readonly resignElement?: ElementLike | null;
  readonly confirmDialogElement?: ElementLike | null;
  readonly confirmTextElement?: ElementLike | null;
  readonly confirmOkElement?: ElementLike | null;
  readonly confirmCancelElement?: ElementLike | null;
  // REQ: adaptive_opponent - the new-game abort confirmation on the setup
  // screen, next to the New game button. Falls back to the game-view
  // dialog elements when not wired (tests, old callers).
  readonly setupConfirmDialogElement?: ElementLike | null;
  readonly setupConfirmTextElement?: ElementLike | null;
  readonly setupConfirmOkElement?: ElementLike | null;
  readonly setupConfirmCancelElement?: ElementLike | null;
  readonly menuScreenElement?: ElementLike | null;
  readonly setupScreenElement?: ElementLike | null;
  readonly settingsScreenElement?: ElementLike | null;
  // REQ: menu_screens - the practice menu groups one section per
  // exercise type, starting with the opening drill.
  readonly practiceScreenElement?: ElementLike | null;
  readonly aboutScreenElement?: ElementLike | null;
  readonly gameScreenElement?: ElementLike | null;
  readonly profileScreenElement?: ElementLike | null;
  readonly setupButtonElement?: ElementLike | null;
  readonly continueButtonElement?: ElementLike | null;
  // REQ: menu_screens - the main menu opens the practice menu.
  readonly practiceButtonElement?: ElementLike | null;
  readonly settingsButtonElement?: ElementLike | null;
  readonly aboutButtonElement?: ElementLike | null;
  readonly profileButtonElement?: ElementLike | null;
  readonly profileElement?: ElementLike | null;
  readonly getProfile?: () => Promise<ProfilePayload | null>;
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
// (saved) game. The practice screen groups one section per exercise type,
// starting with the opening drill, so more exercises can be added without
// changing the menu structure.
export type ScreenName = "menu" | "setup" | "settings" | "practice" | "about" | "game" | "profile";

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
    practice: options?.practiceScreenElement,
    about: options?.aboutScreenElement,
    game: options?.gameScreenElement,
    profile: options?.profileScreenElement,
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
  // REQ: coach_speech - finished coach texts are read aloud while the
  // setting is on. Several parts join into one utterance so the voice
  // never interrupts itself between them.
  const speaker = options?.speaker ?? browserCoachSpeaker();
  const speakCoachTexts = (...texts: readonly (string | null)[]): void => {
    if (!state.coachSpeech) return;
    const combined = texts
      .filter((text): text is string => text !== null && text.trim() !== "")
      .join(" ");
    speaker.speak(combined);
  };
  // REQ: eval_graph - journal fen->score for the sparkline in server mode:
  // the server clears per-position hint data on every action. Local mode
  // keeps its snapshot-carried evals untouched.
  const evalJournal = loadEvalJournal(options?.storage);
  // REQ: server_sessions - adopt a server-validated position: the
  // authoritative game plus the client's own view preferences. A null
  // answer means the action was rejected or the server is unreachable, so
  // the board keeps the last known position instead of diverging.
  // REQ: coach_game - a coach reply keeps the layers the coach lit: the
  // client's view preferences must not wipe the automatic hints.
  const adoptServerState = (next: GameState): void => {
    const prefs = viewPrefsOf(state);
    const incoming = next as GameState & {
      coachGame?: unknown;
      coachLayers?: unknown;
      hints?: boolean;
      showPins?: boolean;
      showHanging?: boolean;
      showThreats?: boolean;
      showOverload?: boolean;
    };
    const layers =
      incoming.coachGame === true &&
      incoming.coachLayers !== null &&
      incoming.coachLayers !== undefined
        ? {
            hints: incoming.hints ?? prefs.hints,
            showPins: incoming.showPins ?? prefs.showPins,
            showHanging: incoming.showHanging ?? prefs.showHanging,
            showThreats: incoming.showThreats ?? prefs.showThreats,
            showOverload: incoming.showOverload ?? prefs.showOverload,
          }
        : null;
    state = {
      ...next,
      ...prefs,
      ...(layers ?? {}),
      selected: null,
      legalTargets: [],
      hoverDiff: null,
      animation: next.animation,
    };
  };
  const engineFor = (kind: OpponentKind): Engine | null =>
    kind === "classic" ? null : (options?.createEngine?.(kind) ?? null);
  // REQ: engine_opponent - worker engines answer asynchronously; a stale
  // answer (the position moved on) is dropped by fen comparison. A failed
  // answer names the outage instead of stalling or playing a wrong move.
  const settleEngineMove = (pending: GameState, fen: string, move: Move | null): void => {
    if (toFen(state.board, state.turn, state.castlingRights, state.enPassantTarget) !== fen) {
      return;
    }
    const sender = options?.serverSend ?? null;
    if (move === null) {
      if (sender === null) {
        // Local classic fallback keeps the game moving, as before.
        state = maybeComputerMove(pending, chooseClassic());
        persist();
        render();
        state = { ...state, animation: null };
        refreshHints();
      } else {
        state = markEnginesUnavailable(state);
        render();
      }
      return;
    }
    if (sender !== null) {
      // REQ: server_sessions - the reply is posted as a regular move
      // so the server history never misses a move.
      void sender({
        type: "move",
        from: algebraic(move.fromFile, move.fromRow),
        to: algebraic(move.toFile, move.toRow),
      }).then((adopted) => {
        if (adopted !== null) adoptServerState(adopted);
        else state = advanceAfterMove(pending, move.fromFile, move.fromRow, move.toFile, move.toRow);
        persist();
        render();
        state = { ...state, animation: null };
        refreshHints();
      });
      return;
    }
    state = advanceAfterMove(pending, move.fromFile, move.fromRow, move.toFile, move.toRow);
    persist();
    render();
    state = { ...state, animation: null };
    refreshHints();
  };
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
        void engineComputerMove(pending, engine).then((move) => {
          settleEngineMove(pending, fen, move);
        });
      },
      options?.computerDelayMs ?? 400,
    );
  };
  // REQ: mixed_opponent - a local mixed reply pools the worker Stockfish,
  // the worker Maia and the classic chooser. Missing workers only shrink
  // the pool; settling reuses the single-engine path.
  const scheduleMixedMove = (stockfish: Engine | null, maia: Engine | null): void => {
    if (computerTimer !== undefined) {
      clearTimeout(computerTimer);
      computerTimer = undefined;
    }
    stockfish?.stop();
    maia?.stop();
    const fen = toFen(state.board, state.turn, state.castlingRights, state.enPassantTarget);
    const pending = state;
    computerTimer = setTimeout(
      () => {
        computerTimer = undefined;
        void mixedEngineComputerMove(pending, { stockfish, maia }, chooseClassic()).then((move) => {
          settleEngineMove(pending, fen, move);
        });
      },
      options?.computerDelayMs ?? 400,
    );
  };
  const chooseClassic = (): EngineChooser => {
    const level = state.aiLevel;
    return (board, turn, rights, target) => engineChooseMove(board, turn, rights, target, level);
  };
  const scheduleComputerMove = (): void => {
    if (computerTimer !== undefined) {
      clearTimeout(computerTimer);
      computerTimer = undefined;
    }
    if (state.mode === "vs-computer" && state.turn !== state.humanColor && state.status === "playing") {
      if (state.opponent === "classic") {
        const sender = options?.serverSend ?? null;
        if (sender !== null) {
          // REQ: server_analysis - the classic reply is computed on the server.
          void sender({ type: "computerMove" }).then((adopted) => {
            if (adopted === null) {
              console.warn("server action failed; keeping the last known position");
              return;
            }
            adoptServerState(adopted);
            persist();
            render();
            state = { ...state, animation: null };
            refreshHints();
          });
          return;
        }
        const choose = chooseClassic();
        computerTimer = setTimeout(
          () => {
            computerTimer = undefined;
            state = maybeComputerMove(state, choose);
            persist();
            render();
            state = { ...state, animation: null };
            refreshHints();
          },
          options?.computerDelayMs ?? 400,
        );
        return;
      }
      // REQ: mixed_opponent - a local mixed game pools the worker engines
      // with the classic chooser instead of playing one engine.
      if (state.opponent === "mixed") {
        scheduleMixedMove(engineFor("stockfish"), engineFor("maia"));
        return;
      }
      // REQ: adaptive_opponent - a local adaptive game plays on the manual
      // rating with a plain Maia engine; the level stays baked in.
      const engine = engineFor(state.opponent === "maia-adaptive" ? "maia" : state.opponent);
      if (engine !== null) {
        scheduleEngineMove(engine);
      }
    }
  };
  // REQ: coach_feedback - fetch post-move feedback once the opponent
  // has replied: the prompt never contains client text and never any
  // facts about the current position. Stale answers are dropped by fen
  // comparison; failures keep previous feedback, which never marks the
  // move as helped. Without a session id there is nothing to ask: the
  // row names the missing session instead.
  let feedbackFlight: string | null = null;
  const refreshFeedback = (): void => {
    if (!state.showFeedback || !feedbackTarget(state)) return;
    const fen = toFen(state.board, state.turn, state.castlingRights, state.enPassantTarget);
    if (state.feedbackFen === fen && state.feedbackText !== null) return;
    if (feedbackFlight === fen) return;
    feedbackFlight = fen;
    const sessionId = options?.teacherSessionId ?? null;
    if (sessionId === null) {
      feedbackFlight = null;
      state = {
        ...state,
        feedbackText: "Feedback needs a server session.",
        feedbackFen: fen,
        feedbackIsDemo: false,
        feedbackDebug: null,
        animation: null,
      };
      render();
      return;
    }
    void fetchSessionFeedback(fetch, sessionId, APP_BASE, 60000, state.showOpeningName).then((answer) => {
      if (feedbackFlight === fen) feedbackFlight = null;
      if (answer === null) return;
      if (toFen(state.board, state.turn, state.castlingRights, state.enPassantTarget) !== fen) {
        return;
      }
      state = {
        ...state,
        feedbackText: answer.text,
        feedbackFen: fen,
        feedbackIsDemo: answer.fake,
        feedbackDebug: answer.debug,
        animation: null,
      };
      render();
      speakCoachTexts(answer.text);
    });
  };
  // REQ: coach_hint - the Tips button: enabled on the player's turn when
  // a session can answer. The label follows the shown hint level (Tips,
  // then Mer tips, then Tips visat and disabled). A shown hint marks the
  // move as helped; a requested-but-never-shown hint (failure, abort, or
  // a position change mid-flight) sets nothing and stays clean.
  let tipFlight: string | null = null;
  const tipFen = (): string =>
    toFen(state.board, state.turn, state.castlingRights, state.enPassantTarget);
  const tipShownLevel = (): number =>
    state.coachAdvice !== null && state.coachFen === tipFen() ? state.tipLevel : 0;
  const tipAvailable = (): boolean =>
    (options?.serverSend ?? null) !== null || (options?.teacherSessionId ?? null) !== null;
  const syncTipButton = (): void => {
    const button = options?.tipElement;
    if (button === null || button === undefined) return;
    const shown = tipShownLevel();
    const playable =
      state.status === "playing" &&
      (state.mode === "two-player" || state.turn === state.humanColor);
    // REQ: compact_controls - the tip button keeps its symbol; the level
    // goes to the accessible name so the row stays one line.
    renderIconButton(button, "💡", shown >= 2 ? "Tips visat" : shown === 1 ? "Mer tips" : "Tips");
    button.disabled = !(playable && tipAvailable() && shown < 2);
  };
  // REQ: engine_hints - refresh the hint rows after every position change.
  // Finished answers are cached by position so undo, redo and reload reuse
  // them instead of refetching; late answers land in the cache too, and
  // concurrent refreshes for the same spot share one engine call. Late
  // answers for a previous position are dropped by fen comparison.
  const refreshHints = (): void => {
    refreshFeedback();
    if (!state.showStockfishHints && !state.showMaiaHints) {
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
      refreshFeedback();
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
      refreshFeedback();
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
      const moveList = allLegalMoves(
        pending.board,
        pending.turn,
        pending.enPassantTarget,
        pending.castlingRights,
      ).map((move) => ({
        from: algebraic(move.fromFile, move.fromRow),
        to: algebraic(move.toFile, move.toRow),
        san: toSan(pending.board, move, pending.enPassantTarget, pending.castlingRights),
      }));
      request = refreshEngineHints(pending, moveList, deps, onProgress);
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
        if (options?.serverSend != null && next.hintEval !== null) {
          recordEval(evalJournal, fen, next.hintEval.score);
          saveEvalJournal(options?.storage, evalJournal);
        }
        persist();
        render();
        refreshFeedback();
      },
      (error: unknown) => {
        console.error("engine hint refresh failed", error);
        if (toFen(state.board, state.turn, state.castlingRights, state.enPassantTarget) !== fen) {
          return;
        }
        state = markEnginesUnavailable(state);
        persist();
        render();
        refreshFeedback();
      },
    );
  };
  // REQ: coach_game - the single active coach-text marking: one click
  // replaces the previous marking with the chip's own color, and
  // clicking the active chip again clears it. Local view state only.
  let activeCoachMarkKey: string | null = null;
  let activeCoachMark: CoachBoardMark | null = null;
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
    // REQ: coach_game - clicking a coach-text chip replaces the board
    // marking; clicking it again clears it.
    const onCoachMark = (mark: CoachMarkClick): void => {
      const next = nextCoachMarkId(activeCoachMarkKey, mark.key);
      activeCoachMarkKey = next;
      activeCoachMark = next === null ? null : { squares: mark.squares, color: mark.color };
      render();
    };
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
    // REQ: move_animation - the flight plays once: consume it here so no
    // later selection, hover, hint or takeback render replays it.
    const flight = state.animation;
    state = { ...state, animation: null };
    renderBoard(state.board, container, doc, {
      selected: state.selected,
      legalTargets: state.legalTargets,
      check: checkedKing,
      orientation: state.orientation,
      animation: flight,
      lastMove: state.lastMove,
      control: counts,
      coachMark: activeCoachMark,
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
          // REQ: player_profile - report which help layers and tips were
          // visible in the position; a shown hint (never shown feedback)
          // marks the move as helped so the server can mark it unclean.
          const moveFlags = {
            hints: state.hints,
            smartHints: state.smartHints,
            showPins: state.showPins,
            showHanging: state.showHanging,
            showThreats: state.showThreats,
            showOverload: state.showOverload,
            showStockfishHints: state.showStockfishHints,
            showMaiaHints: state.showMaiaHints,
            hoverShown: state.hoverDiff !== null,
          };
          const coachShown =
            state.coachAdvice !== null &&
            state.coachFen ===
              toFen(state.board, state.turn, state.castlingRights, state.enPassantTarget);
          const action: ServerAction = {
            type: "move",
            from: algebraic(from.file, from.row),
            to: algebraic(file, row),
            flags: moveFlags,
            coachShown,
          };
          // REQ: coach_game - the player's move clears the board marking
          // at once; the text chips stay clickable.
          activeCoachMarkKey = null;
          activeCoachMark = null;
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
        // REQ: coach_game - the player's move clears the board marking
        // at once; the text chips stay clickable.
        const playedMove =
          state.selected !== null &&
          state.legalTargets.some((target) => target.file === file && target.row === row);
        state = { ...handleSquareClick(state, file, row), hoverDiff: null };
        if (playedMove) {
          activeCoachMarkKey = null;
          activeCoachMark = null;
        }
        persist();
        render();
        state = { ...state, animation: null };
        scheduleComputerMove();
        refreshHints();
      },
      onSquareHover(file, row) {
        // REQ: diff_preview - with the preview setting off, hovering never
        // previews; selection and legal-target dots are unaffected.
        if (!state.showPreview) {
          if (state.hoverDiff !== null) {
            state = { ...state, hoverDiff: null };
            render();
          }
          return;
        }
        const next = hoverCandidate(state, file, row);
        if (next !== state) {
          state = next;
          render();
        }
      },
    });
    if (options?.frameOpponentElement && options?.frameTurnElement) {
      // REQ: mobile_board_layout - the left field follows the flip: it
      // always names the player shown on top; the right names the bare
      // turn. Rendering only, no game logic.
      const top = state.orientation === "black" ? "white" : "black";
      renderFrameTop(
        options.frameOpponentElement,
        options.frameTurnElement,
        frameOpponentLabel(state, top),
        frameTurnText(state.turn),
      );
    }
    if (options?.statusElement) {
      // REQ: mobile_board_layout - the row under the board shows only
      // check and the final result; while the game runs it stays empty
      // so it takes no space.
      const ended = state.status !== "playing";
      renderStatus(
        options.statusElement,
        ended || state.inCheck
          ? statusText({
              outcome: state.status,
              winner: state.winner,
              turn: state.turn,
              inCheck: state.inCheck,
            })
          : "",
      );
    }
    if (options?.capturedElement) {
      renderCaptured(options.capturedElement, doc, capturedSummary(state.board));
    }
    if (options?.adaptiveNoteElement) {
      renderAdaptiveNote(options.adaptiveNoteElement, state.adaptiveNote);
    }
    if (options?.undoElement) {
      options.undoElement.disabled = state.past.length === 0;
    }
    if (options?.redoElement) {
      options.redoElement.disabled = state.future.length === 0;
    }
    if (options?.engineGraphElement) {
      // REQ: robustness - reserve graph space while its hints are on so
      // the first analysed position never pushes the board down.
      options.engineGraphElement.className = state.showStockfishHints ? "graph-on" : "";
      renderEvalGraph(
        options.engineGraphElement,
        doc,
        // REQ: eval_graph - plot journaled scores in server mode: the
        // server clears per-position hint data on every action.
        state.showStockfishHints
          ? evalGraphPoints(
              options?.serverSend != null ? stateWithJournalEvals(state, evalJournal) : state,
            )
          : [],
      );
    }
    if (options?.engineHintsElement) {
      // REQ: robustness - reserve hint-row space while any hint row is on
      // so rows arriving after each move never move the board.
      // REQ: coach_hint - the box opens for a shown hint too: hints have
      // no toggle of their own, so a visible level-1 or level-2 answer is
      // what keeps the box (and its coach row) on screen.
      options.engineHintsElement.className =
        state.showStockfishHints || state.showMaiaHints || state.showFeedback || state.coachAdvice !== null
          ? "hints-on"
          : "";
      renderEngineHints(
        options.engineHintsElement,
        doc,
        state.showStockfishHints || state.showMaiaHints || state.showFeedback || state.coachAdvice !== null
          ? {
              stockfish: state.showStockfishHints ? state.stockfishHint : null,
              maia: state.showMaiaHints ? state.maiaHint : null,
              coach: coachRowText(state.coachAdvice, state.coachIsDemo),
              feedback: state.showFeedback
                ? coachRowText(state.feedbackText, state.feedbackIsDemo)
                : null,
            }
          : { stockfish: null, maia: null, coach: null, feedback: null },
        { onMark: onCoachMark, activeKey: activeCoachMarkKey },
      );
    }
    if (options?.autoFlipElement) {
      options.autoFlipElement.checked = state.autoFlip;
    }
    syncTipButton();
    if (options?.hintsElement) {
      options.hintsElement.checked = state.hints;
    }
    // REQ: diff_preview - the preview toggle mirrors the setting.
    if (options?.previewElement) {
      options.previewElement.checked = state.showPreview;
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
  // REQ: adaptive_opponent - the challenge picker follows the game.
  const syncChallengeElement = (): void => {
    if (options?.challengeElement) {
      options.challengeElement.value = state.adaptiveChallenge;
    }
  };
  const syncEngineHintToggles = (): void => {
    if (options?.sfHintsElement) {
      options.sfHintsElement.checked = state.showStockfishHints;
    }
    if (options?.maiaHintsElement) {
      options.maiaHintsElement.checked = state.showMaiaHints;
    }
    if (options?.feedbackHintsElement) {
      options.feedbackHintsElement.checked = state.showFeedback;
    }
    if (options?.speechToggleElement) {
      options.speechToggleElement.checked = state.coachSpeech;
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
  // REQ: diff_preview - the preview is a setting, off by default.
  if (options?.previewElement) {
    const checkbox = options.previewElement;
    checkbox.addEventListener("change", () => {
      state = { ...state, showPreview: checkbox.checked === true, hoverDiff: null };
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
  // REQ: coach_hint - one press fetches the general hint, the next press
  // the concrete one, each its own cached call. The server owns the prompt;
  // the client only names the level.
  if (options?.tipElement) {
    const button = options.tipElement;
    button.addEventListener("click", () => {
      const fen = tipFen();
      const shown = tipShownLevel();
      if (shown >= 2) return;
      const level = shown + 1;
      const sessionId = options?.teacherSessionId ?? null;
      if (sessionId === null) return;
      const flight = `${fen}|${level}`;
      if (tipFlight === flight) return;
      tipFlight = flight;
      void fetchSessionHint(fetch, sessionId, level, APP_BASE, 60000, state.showOpeningName).then((answer) => {
        if (tipFlight === flight) tipFlight = null;
        if (answer === null) return;
        if (tipFen() !== fen) return;
        state = {
          ...state,
          coachAdvice: answer.text,
          coachFen: fen,
          coachIsDemo: answer.fake,
          coachDebug: answer.debug,
          tipLevel: level,
          animation: null,
        };
        render();
        speakCoachTexts(answer.text);
      });
    });
  }
  // REQ: menu_screens - navigation between menu, setup, practice,
  // settings, about, and game. The new-game button starts play on the
  // game screen.
  if (options?.setupButtonElement) {
    const button = options.setupButtonElement;
    button.addEventListener("click", () => showScreen("setup"));
  }
  if (options?.continueButtonElement) {
    const button = options.continueButtonElement;
    button.addEventListener("click", () => showScreen("game"));
  }
  if (options?.practiceButtonElement) {
    const button = options.practiceButtonElement;
    button.addEventListener("click", () => showScreen("practice"));
  }
  if (options?.settingsButtonElement) {
    const button = options.settingsButtonElement;
    button.addEventListener("click", () => showScreen("settings"));
  }
  if (options?.aboutButtonElement) {
    const button = options.aboutButtonElement;
    button.addEventListener("click", () => showScreen("about"));
  }
  // REQ: player_profile - the menu opens the profile page, which loads
  // /api/profile and renders it read-only.
  // REQ: profile_history - the game store doubles as the graph selection
  // store so the checkbox choice survives reloads.
  if (options?.profileButtonElement) {
    const button = options.profileButtonElement;
    const loadProfile = options.getProfile ?? fetchProfilePayload;
    button.addEventListener("click", () => {
      showScreen("profile");
      if (options?.profileElement) {
        const target = options.profileElement;
        const historyStorage = options?.storage ?? null;
        void loadProfile().then(
          (payload) =>
            renderProfile(target, doc, payload === null ? null : profileViewOf(payload), historyStorage),
          () => renderProfile(target, doc, null, historyStorage),
        );
      }
    });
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
  syncChallengeElement();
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
          challenge: options?.challengeElement
            ? parseChallenge(options.challengeElement.value)
            : state.adaptiveChallenge,
        }).then((next) => {
          if (next === null) {
            console.warn("server action failed; keeping the last known position");
            return;
          }
          options?.stopEngines?.();
          adoptServerState(next);
          // REQ: new_game, computer_opponent, flip_board - a new computer
          // game opens from the human's side: the server owns the fresh
          // orientation, not the stale client view. Auto turn is untouched.
          if (next.mode === "vs-computer") {
            state = { ...state, orientation: next.orientation };
          }
          persist();
          render();
          syncModeElement();
          syncLevelElement();
          syncEngineElement();
          syncRatingElement();
          syncChallengeElement();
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
        challenge: options?.challengeElement ? parseChallenge(options.challengeElement.value) : state.adaptiveChallenge,
      });
      options?.stopEngines?.();
      if (options?.storage) clearSave(options.storage);
      render();
      syncModeElement();
      syncLevelElement();
      syncEngineElement();
      syncRatingElement();
      syncChallengeElement();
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
  // REQ: coach_feedback - the feedback toggle only gates its own row:
  // other hint rows keep their strings, and feedback refetches once the
  // opponent has replied.
  if (options?.feedbackHintsElement) {
    const checkbox = options.feedbackHintsElement;
    checkbox.addEventListener("change", () => {
      const on = checkbox.checked === true;
      state = {
        ...state,
        showFeedback: on,
        feedbackText: on ? state.feedbackText : null,
        feedbackFen: on ? state.feedbackFen : null,
        feedbackIsDemo: on ? state.feedbackIsDemo : false,
        feedbackDebug: on ? state.feedbackDebug : null,
      };
      persist();
      render();
      refreshFeedback();
    });
  }
  // REQ: coach_speech - the read-aloud toggle persists like the other
  // view settings; turning it off stops the voice at once.
  if (options?.speechToggleElement) {
    const checkbox = options.speechToggleElement;
    checkbox.addEventListener("change", () => {
      const on = checkbox.checked === true;
      state = { ...state, coachSpeech: on };
      persist();
      render();
      if (!on) speaker.stop();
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
