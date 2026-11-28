// REQ: smart_analysis - Standard Algebraic Notation built on our own rules:
// disambiguation via legal moves, +/# via the resulting position.
import { BOARD_SIZE, FILES, allLegalMoves, applyMove, gameStatus } from "../model.ts";
import type { Board, CastlingRights, Color, Move, Position } from "../model.ts";
import { algebraic } from "./squares.ts";

const PIECE_LETTER: Record<string, string> = {
  king: "K",
  queen: "Q",
  rook: "R",
  bishop: "B",
  knight: "N",
};

function opposite(color: Color): Color {
  return color === "white" ? "black" : "white";
}

export function toSan(
  board: Board,
  move: Move,
  enPassantTarget: Position | null = null,
  castlingRights: CastlingRights | null = null,
): string {
  const piece = board[move.fromRow][move.fromFile];
  if (piece === null) throw new Error("No piece on the source square");
  let text: string;
  if (piece.type === "king" && Math.abs(move.toFile - move.fromFile) === 2) {
    text = move.toFile > move.fromFile ? "O-O" : "O-O-O";
  } else if (piece.type === "pawn") {
    const capture = move.fromFile !== move.toFile;
    text = (capture ? FILES[move.fromFile] + "x" : "") + algebraic(move.toFile, move.toRow);
    if (move.toRow === 0 || move.toRow === BOARD_SIZE - 1) text += "=Q";
  } else {
    const letter = PIECE_LETTER[piece.type];
    const rivals = allLegalMoves(board, piece.color, enPassantTarget, castlingRights).filter(
      (m) =>
        board[m.fromRow][m.fromFile]?.type === piece.type &&
        (m.fromFile !== move.fromFile || m.fromRow !== move.fromRow) &&
        m.toFile === move.toFile &&
        m.toRow === move.toRow,
    );
    let disambiguation = "";
    if (rivals.length > 0) {
      const sameFile = rivals.some((m) => m.fromFile === move.fromFile);
      const sameRank = rivals.some((m) => m.fromRow === move.fromRow);
      if (!sameFile) disambiguation = FILES[move.fromFile];
      else if (!sameRank) disambiguation = String(BOARD_SIZE - move.fromRow);
      else disambiguation = FILES[move.fromFile] + String(BOARD_SIZE - move.fromRow);
    }
    const target = board[move.toRow][move.toFile];
    const capture = target !== null && target.color !== piece.color;
    text = letter + disambiguation + (capture ? "x" : "") + algebraic(move.toFile, move.toRow);
  }
  const next = applyMove(
    board,
    move.fromFile,
    move.fromRow,
    move.toFile,
    move.toRow,
    enPassantTarget,
    castlingRights,
  );
  const outcome = gameStatus(next, opposite(piece.color), null, castlingRights);
  if (outcome.outcome === "checkmate") return text + "#";
  if (outcome.inCheck) return text + "+";
  return text;
}
