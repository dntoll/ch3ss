import {
  BOARD_SIZE,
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
} from "./model.ts";
import type { Board, CastlingRights, Color, ControlCounts, GameOutcome, Move, Position } from "./model.ts";
import { attackSquares } from "./model.ts";
import { engineChooseMove, parseEngineLevel } from "./engine.ts";
import type { EngineChooser, EngineLevel } from "./engine.ts";
import { renderBoard, renderCaptured, renderStatus, renderVersion, statusText } from "./view.ts";
import type { DocumentLike, ElementLike } from "./view.ts";

export type GameMode = "two-player" | "vs-computer";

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
  readonly mode: GameMode;
  readonly humanColor: Color;
  readonly aiLevel: EngineLevel;
  readonly animation: Move[] | null;
  readonly lastMover: Color | null;
  readonly previousControl: ControlCounts | null;
}

// REQ: select_piece, move_piece_ui, en_passant, game_end, flip_board, control_hints, computer_opponent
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
    mode: "two-player",
    humanColor: "white",
    aiLevel: 3,
    animation: null,
    lastMover: null,
    previousControl: null,
  };
}

// REQ: computer_opponent
export function newGame(mode: GameMode, humanColor: Color, aiLevel: EngineLevel = 3): GameState {
  return { ...createGame(), mode, humanColor, aiLevel };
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
function advanceAfterMove(
  state: GameState,
  fromFile: number,
  fromRow: number,
  toFile: number,
  toRow: number,
): GameState {
  const moved = state.board[fromRow][fromFile];
  const doubleStep = moved?.type === "pawn" && Math.abs(toRow - fromRow) === 2;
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
  const previousControl = controlCounts(state.board);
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
    mode: state.mode,
    humanColor: state.humanColor,
    aiLevel: state.aiLevel,
    animation,
    lastMover: state.turn,
    previousControl,
  };
}

// REQ: control_hints
export function changedSquares(current: ControlCounts, previous: ControlCounts): Position[] {
  const changed: Position[] = [];
  for (let row = 0; row < BOARD_SIZE; row++) {
    for (let file = 0; file < BOARD_SIZE; file++) {
      if (
        current.white[row][file] !== previous.white[row][file] ||
        current.black[row][file] !== previous.black[row][file]
      ) {
        changed.push({ file, row });
      }
    }
  }
  return changed;
}

function maskCounts(counts: number[][], keep: ReadonlySet<string>): number[][] {
  return counts.map((rank, row) =>
    rank.map((count, file) => (keep.has(`${file},${row}`) ? count : 0)),
  );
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
      return { ...state, selected: null, legalTargets: [] };
    }
    if (isLegalTarget(state.legalTargets, file, row)) {
      const from = state.selected;
      return advanceAfterMove(state, from.file, from.row, file, row);
    }
    if (piece !== null && piece.color === state.turn) {
      return { ...state, selected: clicked, legalTargets: targets(file, row) };
    }
    return { ...state, selected: null, legalTargets: [] };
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
        mode: state.mode,
        humanColor: state.humanColor,
        aiLevel: state.aiLevel,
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
    // Orientation, auto-flip, hints, mode, side, and level postdate older saves: default them.
    const orientation = save.orientation === "black" ? "black" : "white";
    const autoFlip = save.autoFlip === true;
    const hints = save.hints === true;
    const mode = save.mode === "vs-computer" ? "vs-computer" : "two-player";
    const humanColor = save.humanColor === "black" ? "black" : "white";
    const aiLevel = parseEngineLevel(save.aiLevel);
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
      mode,
      humanColor,
      aiLevel,
      animation: null,
      lastMover: null,
      previousControl: null,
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

export interface StartGameOptions {
  readonly storage?: StorageLike | null;
  readonly statusElement?: ElementLike | null;
  readonly capturedElement?: ElementLike | null;
  readonly newGameElement?: ElementLike | null;
  readonly flipElement?: ElementLike | null;
  readonly autoFlipElement?: ElementLike | null;
  readonly hintsElement?: ElementLike | null;
  readonly modeElement?: ElementLike | null;
  readonly levelElement?: ElementLike | null;
  readonly versionElement?: ElementLike | null;
  readonly computerDelayMs?: number;
  readonly pollIntervalMs?: number;
  readonly getVersion?: () => Promise<string>;
  readonly onNewVersion?: () => void;
}

// REQ: starting_position, select_piece, move_piece_ui, en_passant, session_persistence, auto_reload, game_end, turn_display, captured_pieces, new_game, flip_board, control_hints, computer_opponent
export function startGame(container: ElementLike, doc: DocumentLike, options?: StartGameOptions): () => void {
  let state = options?.storage ? (loadGame(options.storage) ?? createGame()) : createGame();
  let computerTimer: ReturnType<typeof setTimeout> | undefined;
  const persist = (): void => {
    if (options?.storage) saveGame(state, options.storage);
  };
  const scheduleComputerMove = (): void => {
    if (computerTimer !== undefined) {
      clearTimeout(computerTimer);
      computerTimer = undefined;
    }
    if (state.mode === "vs-computer" && state.turn !== state.humanColor && state.status === "playing") {
      const choose: EngineChooser = (board, turn, rights, target) =>
        engineChooseMove(board, turn, rights, target, state.aiLevel);
      computerTimer = setTimeout(
        () => {
          computerTimer = undefined;
          state = maybeComputerMove(state, choose);
          persist();
          render();
          state = { ...state, animation: null };
        },
        options?.computerDelayMs ?? 400,
      );
    }
  };
  const render = (): void => {
    const checkedKing = state.inCheck ? findKing(state.board, state.turn) : null;
    const counts = state.hints ? controlCounts(state.board) : null;
    // REQ: control_hints - hints always use the human's point of view
    // against the computer, even on the computer's turn.
    const perspective = state.mode === "vs-computer" ? state.humanColor : state.turn;
    let own: number[][] | null = null;
    let enemy: number[][] | null = null;
    if (counts !== null) {
      const mine = perspective === "white" ? counts.white : counts.black;
      const theirs = perspective === "white" ? counts.black : counts.white;
      if (state.selected !== null) {
        // A selected piece spotlights its own reach.
        const keep = new Set(
          attackSquares(state.board, state.selected.file, state.selected.row).map(
            (square) => `${square.file},${square.row}`,
          ),
        );
        own = maskCounts(mine, keep);
        enemy = maskCounts(theirs, keep);
      } else if (
        state.lastMover !== null &&
        state.lastMover !== perspective &&
        state.previousControl !== null
      ) {
        // After the opponent's move, show only what changed.
        const keep = new Set(
          changedSquares(counts, state.previousControl).map(
            (square) => `${square.file},${square.row}`,
          ),
        );
        own = maskCounts(mine, keep);
        enemy = maskCounts(theirs, keep);
      } else {
        own = mine;
        enemy = theirs;
      }
    }
    renderBoard(state.board, container, doc, {
      selected: state.selected,
      legalTargets: state.legalTargets,
      check: checkedKing,
      orientation: state.orientation,
      animation: state.animation,
      control: own === null || enemy === null ? null : { own, enemy },
      onSquareClick(file, row) {
        state = handleSquareClick(state, file, row);
        persist();
        render();
        state = { ...state, animation: null };
        scheduleComputerMove();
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
    if (options?.autoFlipElement) {
      options.autoFlipElement.checked = state.autoFlip;
    }
    if (options?.hintsElement) {
      options.hintsElement.checked = state.hints;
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
  // REQ: control_hints
  if (options?.hintsElement) {
    const checkbox = options.hintsElement;
    checkbox.addEventListener("change", () => {
      state = { ...state, hints: checkbox.checked === true };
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
  render();
  syncModeElement();
  syncLevelElement();
  // REQ: computer_opponent
  if (options?.levelElement) {
    const select = options.levelElement;
    select.addEventListener("change", () => {
      state = { ...state, aiLevel: parseEngineLevel(Number(select.value)) };
      persist();
      render();
    });
  }
  // REQ: new_game, computer_opponent
  if (options?.newGameElement) {
    const button = options.newGameElement;
    button.addEventListener("click", () => {
      const selection = options.modeElement?.value;
      const humanColor: Color = selection === "black" ? "black" : "white";
      const mode: GameMode = selection === "two-player" || selection === undefined ? "two-player" : "vs-computer";
      state = newGame(mode, humanColor, parseEngineLevel(Number(options.levelElement?.value)));
      if (options?.storage) clearSave(options.storage);
      render();
      syncModeElement();
      syncLevelElement();
      scheduleComputerMove();
    });
  }
  scheduleComputerMove();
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
