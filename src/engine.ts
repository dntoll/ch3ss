import { ai } from "js-chess-engine";
import { BOARD_SIZE, FILES, toFen } from "./model.ts";
import type { Board, CastlingRights, Color, Move, Position } from "./model.ts";

export type EngineLevel = 1 | 2 | 3 | 4 | 5;

// REQ: computer_opponent
export function parseEngineLevel(value: unknown): EngineLevel {
  return value === 1 || value === 2 || value === 3 || value === 4 || value === 5 ? value : 3;
}

export type EngineChooser = (
  board: Board,
  turn: Color,
  castlingRights: CastlingRights | null,
  enPassantTarget: Position | null,
) => Move | null;

function parseEngineMove(move: Record<string, string>): Move {
  const from = Object.keys(move)[0];
  const to = move[from];
  return {
    fromFile: FILES.indexOf(from[0].toLowerCase()),
    fromRow: BOARD_SIZE - Number(from.slice(1)),
    toFile: FILES.indexOf(to[0].toLowerCase()),
    toRow: BOARD_SIZE - Number(to.slice(1)),
  };
}

// REQ: computer_opponent
export function engineChooseMove(
  board: Board,
  turn: Color,
  castlingRights: CastlingRights | null,
  enPassantTarget: Position | null,
  level: EngineLevel = 3,
): Move | null {
  try {
    const { move } = ai(toFen(board, turn, castlingRights, enPassantTarget), { level });
    return parseEngineMove(move);
  } catch {
    return null;
  }
}
