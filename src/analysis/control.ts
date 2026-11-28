// REQ: smart_analysis - effective control per square: pin-aware attacker
// counts for both colors plus who wins the square, judged by SEE on a
// hypothetical pawn standing there.
import { BOARD_SIZE } from "../model.ts";
import type { Board, Color } from "../model.ts";
import { effectiveAttackers } from "./effective.ts";
import { seeValue } from "./see.ts";
import { algebraic } from "./squares.ts";

export type ControlWinner = "white" | "black" | "none";

export interface SquareControl {
  square: string;
  white: number;
  black: number;
  winner: ControlWinner;
}

function wouldWin(board: Board, file: number, row: number, side: Color): boolean {
  const enemy: Color = side === "white" ? "black" : "white";
  const gain = seeValue(board, file, row, side, { type: "pawn", color: enemy });
  return gain !== null && gain > 0;
}

export function controlOf(board: Board, file: number, row: number): SquareControl {
  const white = effectiveAttackers(board, file, row, "white").length;
  const black = effectiveAttackers(board, file, row, "black").length;
  const whiteWins = wouldWin(board, file, row, "white");
  const blackWins = wouldWin(board, file, row, "black");
  const winner: ControlWinner = whiteWins && !blackWins ? "white" : blackWins && !whiteWins ? "black" : "none";
  return { square: algebraic(file, row), white, black, winner };
}

export function buildControlMap(board: Board): SquareControl[] {
  const out: SquareControl[] = [];
  for (let row = 0; row < BOARD_SIZE; row++) {
    for (let file = 0; file < BOARD_SIZE; file++) {
      out.push(controlOf(board, file, row));
    }
  }
  return out;
}
