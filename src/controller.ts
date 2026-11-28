import { applyMove, createInitialBoard, legalMoves } from "./model.ts";
import type { Board, Color, Position } from "./model.ts";
import { renderBoard } from "./view.ts";
import type { DocumentLike, ElementLike } from "./view.ts";

export interface GameState {
  readonly board: Board;
  readonly turn: Color;
  readonly selected: Position | null;
  readonly legalTargets: Position[];
  readonly enPassantTarget: Position | null;
}

// REQ: select_piece, move_piece_ui, en_passant
export function createGame(): GameState {
  return {
    board: createInitialBoard(),
    turn: "white",
    selected: null,
    legalTargets: [],
    enPassantTarget: null,
  };
}

function isLegalTarget(targets: readonly Position[], file: number, row: number): boolean {
  return targets.some((move) => move.file === file && move.row === row);
}

// REQ: select_piece, move_piece_ui, en_passant
export function handleSquareClick(state: GameState, file: number, row: number): GameState {
  const clicked = { file, row };
  const piece = state.board[row]?.[file] ?? null;

  if (state.selected !== null) {
    if (state.selected.file === file && state.selected.row === row) {
      return { ...state, selected: null, legalTargets: [] };
    }
    if (isLegalTarget(state.legalTargets, file, row)) {
      const moved = state.board[state.selected.row][state.selected.file];
      const doubleStep = moved?.type === "pawn" && Math.abs(row - state.selected.row) === 2;
      return {
        board: applyMove(
          state.board,
          state.selected.file,
          state.selected.row,
          file,
          row,
          state.enPassantTarget,
        ),
        turn: state.turn === "white" ? "black" : "white",
        selected: null,
        legalTargets: [],
        enPassantTarget: doubleStep
          ? { file, row: (state.selected.row + row) / 2 }
          : null,
      };
    }
    if (piece !== null && piece.color === state.turn) {
      return {
        ...state,
        selected: clicked,
        legalTargets: legalMoves(state.board, file, row, state.enPassantTarget),
      };
    }
    return { ...state, selected: null, legalTargets: [] };
  }

  if (piece !== null && piece.color === state.turn) {
    return {
      ...state,
      selected: clicked,
      legalTargets: legalMoves(state.board, file, row, state.enPassantTarget),
    };
  }
  return state;
}

// REQ: session_persistence
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const SAVE_KEY = "chess-game-v1";

export function saveGame(state: GameState, storage: StorageLike): void {
  try {
    storage.setItem(
      SAVE_KEY,
      JSON.stringify({
        board: state.board,
        turn: state.turn,
        enPassantTarget: state.enPassantTarget,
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

function isValidSave(data: unknown): data is { board: Board; turn: Color; enPassantTarget: Position | null } {
  if (typeof data !== "object" || data === null) return false;
  const { board, turn, enPassantTarget } = data as Record<string, unknown>;
  if (turn !== "white" && turn !== "black") return false;
  if (enPassantTarget !== null && !isValidPosition(enPassantTarget)) return false;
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

// REQ: session_persistence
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
    return {
      board: data.board,
      turn: data.turn,
      selected: null,
      legalTargets: [],
      enPassantTarget: data.enPassantTarget,
    };
  } catch {
    return null;
  }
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
    if (latest !== null) currentVersion = latest;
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
  readonly pollIntervalMs?: number;
  readonly getVersion?: () => Promise<string>;
  readonly onNewVersion?: () => void;
}

// REQ: starting_position, select_piece, move_piece_ui, en_passant, session_persistence, auto_reload
export function startGame(container: ElementLike, doc: DocumentLike, options?: StartGameOptions): () => void {
  let state = options?.storage ? (loadGame(options.storage) ?? createGame()) : createGame();
  const persist = (): void => {
    if (options?.storage) saveGame(state, options.storage);
  };
  const render = (): void => {
    renderBoard(state.board, container, doc, {
      selected: state.selected,
      legalTargets: state.legalTargets,
      onSquareClick(file, row) {
        state = handleSquareClick(state, file, row);
        persist();
        render();
      },
    });
  };
  render();
  if (options?.getVersion && options?.onNewVersion && options?.pollIntervalMs) {
    return watchForUpdates({
      getVersion: options.getVersion,
      onNewVersion: options.onNewVersion,
      pollIntervalMs: options.pollIntervalMs,
    });
  }
  return () => {};
}
