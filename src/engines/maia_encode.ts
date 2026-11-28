// REQ: maia_engine - Maia3 board encoding, ported from the official
// CSSLab/maia3 implementation (maia3/dataset.py tokenize_board,
// get_historical_tokens with a single current position; maia3/utils.py
// get_all_possible_moves, mirror_move, mirror_square) and the official
// CSSLab browser port (mirrorFEN). Boards with black to move are mirrored
// to white perspective before encoding.
import { allLegalMoves } from "../model.ts";
import { parseFen } from "../analysis/fen.ts";
import { algebraic } from "../analysis/squares.ts";

export const MAIA_VOCAB_SIZE = 4352;
export const MAIA_HISTORY = 8;
export const MAIA_TOKEN_DIM = 12 * MAIA_HISTORY + 1;

const PIECE_ORDER = ["P", "N", "B", "R", "Q", "K", "p", "n", "b", "r", "q", "k"] as const;

export function mirrorSquareUci(square: string): string {
  return `${square[0]}${9 - Number(square.slice(1))}`;
}

export function mirrorMoveUci(moveUci: string): string {
  const start = moveUci.slice(0, 2);
  const end = moveUci.slice(2, 4);
  const promotion = moveUci.length > 4 ? moveUci.slice(4) : "";
  return mirrorSquareUci(start) + mirrorSquareUci(end) + promotion;
}

function swapRankColors(rank: string): string {
  let out = "";
  for (const char of rank) {
    if (char >= "A" && char <= "Z") out += char.toLowerCase();
    else if (char >= "a" && char <= "z") out += char.toUpperCase();
    else out += char;
  }
  return out;
}

function swapCastling(castling: string): string {
  if (castling === "-") return "-";
  const rights = new Set(castling.split(""));
  let out = "";
  if (rights.has("K")) out += "k";
  if (rights.has("Q")) out += "q";
  if (rights.has("k")) out += "K";
  if (rights.has("q")) out += "Q";
  return out === "" ? "-" : out;
}

/** Mirror a FEN to white perspective: flip ranks, swap colors and turn. */
export function mirrorFen(fen: string): string {
  const parts = splitFen(fen);
  const [placement, active, castling, enPassant, halfmove, fullmove] = parts;
  const mirroredPlacement = placement
    .split("/")
    .reverse()
    .map(swapRankColors)
    .join("/");
  return [
    mirroredPlacement,
    active === "w" ? "b" : "w",
    swapCastling(castling),
    enPassant === "-" ? "-" : mirrorSquareUci(enPassant),
    halfmove,
    fullmove,
  ].join(" ");
}

/** All 64x64 from/to pairs in square-major order, then 256 rank-7 promotions. */
export function getAllPossibleMoves(): string[] {
  const files = ["a", "b", "c", "d", "e", "f", "g", "h"];
  const moves: string[] = [];
  for (let rank = 1; rank <= 8; rank++) {
    for (const file of files) {
      for (let targetRank = 1; targetRank <= 8; targetRank++) {
        for (const targetFile of files) {
          moves.push(`${file}${rank}${targetFile}${targetRank}`);
        }
      }
    }
  }
  for (const fileFrom of files) {
    for (const fileTo of files) {
      for (const piece of ["q", "r", "b", "n"]) {
        moves.push(`${fileFrom}7${fileTo}8${piece}`);
      }
    }
  }
  return moves;
}

export function buildMoveIndex(moves: readonly string[]): Map<string, number> {
  return new Map(moves.map((move, index) => [move, index] as const));
}

function splitFen(fen: string): string[] {
  const parts = fen.trim().split(/\s+/);
  if (parts.length !== 6) throw new Error(`Invalid FEN: ${fen}`);
  return parts;
}

/** Single-frame (64, 12) tokenization, always white perspective. */
export function tokenizeBoard(fen: string): Float32Array {
  const active = splitFen(fen)[1];
  if (active !== "w" && active !== "b") throw new Error(`Invalid FEN: ${fen}`);
  const perspective = active === "w" ? fen : mirrorFen(fen);
  const placement = perspective.trim().split(/\s+/)[0];
  const ranks = placement.split("/");
  if (ranks.length !== 8) throw new Error(`Invalid FEN: ${fen}`);
  const tokens = new Float32Array(64 * 12);
  for (let rank = 0; rank < 8; rank++) {
    const row = 7 - rank;
    let file = 0;
    for (const char of ranks[rank]) {
      if (char >= "1" && char <= "8") {
        file += Number(char);
      } else {
        const piece = PIECE_ORDER.indexOf(char as (typeof PIECE_ORDER)[number]);
        if (piece < 0 || file >= 8) throw new Error(`Invalid FEN: ${fen}`);
        tokens[(row * 8 + file) * 12 + piece] = 1;
        file += 1;
      }
    }
    if (file !== 8) throw new Error(`Invalid FEN: ${fen}`);
  }
  return tokens;
}

function legalMoveUcis(fen: string): string[] {
  const { board, turn, castlingRights, enPassantTarget } = parseFen(fen);
  const ucis: string[] = [];
  for (const move of allLegalMoves(board, turn, enPassantTarget, castlingRights)) {
    const piece = board[move.fromRow][move.fromFile];
    const promotion =
      piece?.type === "pawn" && (move.toRow === 0 || move.toRow === 7) ? "q" : "";
    ucis.push(
      `${algebraic(move.fromFile, move.fromRow)}${algebraic(move.toFile, move.toRow)}${promotion}`,
    );
  }
  return ucis;
}

export interface MaiaInput {
  /** (64, 97): eight history frames plus one zero ponder column. */
  readonly tokens: Float32Array;
  /** Sorted vocabulary indices of legal moves (underpromotions included). */
  readonly legalMask: readonly number[];
}

/**
 * Full model input for one position: without move history the official
 * implementation repeats the current position (get_historical_tokens pads
 * with the earliest frame) and the ponder column stays zero.
 */
export function encodeMaiaInput(fen: string, vocabulary?: readonly string[]): MaiaInput {
  const moves = vocabulary ?? getAllPossibleMoves();
  const indexOf = buildMoveIndex(moves);
  const active = splitFen(fen)[1];
  if (active !== "w" && active !== "b") throw new Error(`Invalid FEN: ${fen}`);
  const perspective = active === "w" ? fen : mirrorFen(fen);
  const frame = tokenizeBoard(perspective);
  const tokens = new Float32Array(64 * MAIA_TOKEN_DIM);
  for (let square = 0; square < 64; square++) {
    for (let history = 0; history < MAIA_HISTORY; history++) {
      for (let channel = 0; channel < 12; channel++) {
        tokens[square * MAIA_TOKEN_DIM + history * 12 + channel] = frame[square * 12 + channel];
      }
    }
    tokens[square * MAIA_TOKEN_DIM + 96] = 0;
  }
  const mask = new Set<number>();
  for (const uci of legalMoveUcis(perspective)) {
    const promotion = uci.length === 5 ? uci[4] : "";
    if (promotion === "" || promotion === "q") {
      const base = uci.slice(0, 4);
      for (const piece of promotion === "" ? [""] : ["q", "r", "b", "n"]) {
        const index = indexOf.get(base + piece);
        if (index !== undefined) mask.add(index);
      }
    }
  }
  return { tokens, legalMask: [...mask].sort((a, b) => a - b) };
}

/** Vocabulary index back to UCI, mirrored for black to move. */
export function decodeMaiaMove(index: number, blackToMove: boolean, vocabulary: readonly string[]): string {
  const uci = vocabulary[index];
  if (uci === undefined) throw new Error(`Unknown Maia move index: ${index}`);
  return blackToMove ? mirrorMoveUci(uci) : uci;
}

/**
 * First candidate our move generator can actually play. Underpromotion
 * winners map to the queen promotion on the same squares; anything else
 * unplayable yields null so callers fall through to the next candidate.
 */
export function firstPlayableUci<T extends { uci: string }>(
  candidates: readonly T[],
  legalUcis: ReadonlySet<string>,
): string | null {
  for (const candidate of candidates) {
    if (legalUcis.has(candidate.uci)) return candidate.uci;
    if (candidate.uci.length === 5) {
      const queen = `${candidate.uci.slice(0, 4)}q`;
      if (legalUcis.has(queen)) return queen;
    }
  }
  return null;
}
