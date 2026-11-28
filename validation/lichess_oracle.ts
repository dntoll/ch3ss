// Oracle helpers for lichess puzzle measurement.
// ORACLE-ONLY: imports model.ts (own rules) — NEVER src/analysis/*.
// UCI/FEN handling + move application ground truth lives here.
import { applyMove, gameStatus, isInCheck } from "../src/model.ts";
import type { Board, CastlingRights, Color, Position } from "../src/model.ts";

const FILES = "abcdefgh";

export interface FenPos {
  board: Board;
  turn: Color;
  castlingRights: CastlingRights;
  enPassantTarget: Position | null;
}

export function parseFenOwn(fen: string): FenPos {
  const parts = fen.trim().split(/\s+/);
  if (parts.length < 4) throw new Error(`bad FEN ${fen}`);
  const [placement, active, castling, ep] = parts;
  const ranks = placement.split("/");
  if (ranks.length !== 8) throw new Error(`bad FEN ranks ${fen}`);
  const lmap: Record<string, "king" | "queen" | "rook" | "bishop" | "knight" | "pawn"> = {
    k: "king", q: "queen", r: "rook", b: "bishop", n: "knight", p: "pawn",
  };
  const board: SquareRow[] = ranks.map((rank) => {
    const row: SquareRow = [];
    for (const ch of rank) {
      if (ch >= "1" && ch <= "8") {
        for (let i = 0; i < Number(ch); i++) row.push(null);
      } else {
        const lower = ch.toLowerCase();
        const t = lmap[lower];
        if (!t) throw new Error(`bad FEN char ${ch}`);
        row.push({ type: t, color: ch === lower ? "black" : "white" });
      }
    }
    if (row.length !== 8) throw new Error(`bad FEN row ${rank}`);
    return row;
  });
  const turn: Color = active === "w" ? "white" : active === "b" ? "black" : (() => { throw new Error("bad turn"); })();
  const castlingRights: CastlingRights = {
    whiteKingside: castling.includes("K"),
    whiteQueenside: castling.includes("Q"),
    blackKingside: castling.includes("k"),
    blackQueenside: castling.includes("q"),
  };
  let enPassantTarget: Position | null = null;
  if (ep !== "-") {
    const f = FILES.indexOf(ep[0]);
    const r = 8 - Number(ep.slice(1));
    if (f < 0 || r < 0 || r > 7) throw new Error(`bad ep ${ep}`);
    enPassantTarget = { file: f, row: r };
  }
  return { board: board as Board, turn, castlingRights, enPassantTarget };
}

type SquareRow = import("../src/model.ts").Square[];

export function parseUci(uci: string): { from: Position; to: Position } {
  const from = { file: FILES.indexOf(uci[0]), row: 8 - Number(uci[1]) };
  const to = { file: FILES.indexOf(uci[2]), row: 8 - Number(uci[3]) };
  return { from, to };
}

export function opposite(c: Color): Color {
  return c === "white" ? "black" : "white";
}

// Apply a UCI string, tracking turn + en-passant target. Castling rights
// passed through unchanged (same documented approximation as threats.ts).
export function applyUci(pos: FenPos, uci: string): FenPos {
  const { from, to } = parseUci(uci);
  const piece = pos.board[from.row][from.file];
  if (!piece) throw new Error(`no piece on ${uci.slice(0, 2)}`);
  const next = applyMove(
    pos.board, from.file, from.row, to.file, to.row,
    pos.enPassantTarget, pos.castlingRights,
  );
  let ep: Position | null = null;
  if (piece.type === "pawn" && Math.abs(to.row - from.row) === 2) {
    ep = { file: from.file, row: (from.row + to.row) / 2 };
  }
  return { board: next, turn: opposite(pos.turn), castlingRights: pos.castlingRights, enPassantTarget: ep };
}

export function isCapture(board: Board, uci: string, ep: Position | null): boolean {
  const { from, to } = parseUci(uci);
  const piece = board[from.row][from.file];
  if (!piece) return false;
  const target = board[to.row][to.file];
  if (target !== null && target.color !== piece.color) return true;
  return piece.type === "pawn" && ep !== null && ep.file === to.file && ep.row === to.row;
}

// Oracle: does this UCI move (by side to move) deliver checkmate per model?
export function matesNow(pos: FenPos, uci: string): boolean {
  const { from, to } = parseUci(uci);
  let next: Board;
  try {
    next = applyMove(pos.board, from.file, from.row, to.file, to.row, pos.enPassantTarget, pos.castlingRights);
  } catch {
    return false;
  }
  if (!isInCheck(next, opposite(pos.turn))) return false;
  return gameStatus(next, opposite(pos.turn), null, pos.castlingRights).outcome === "checkmate";
}

export const alg = (f: number, r: number): string => `${FILES[f]}${8 - r}`;
