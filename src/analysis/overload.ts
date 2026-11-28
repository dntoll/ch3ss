// REQ: smart_analysis - overloaded defenders: own pieces that are the
// only effective defender of two or more attacked targets.
import { BOARD_SIZE } from "../model.ts";
import type { Board, Color, Position } from "../model.ts";
import { effectiveAttackers } from "./effective.ts";
import { algebraic } from "./squares.ts";
import type { OverloadedDefender } from "./facts.ts";

function opposite(color: Color): Color {
  return color === "white" ? "black" : "white";
}

/** Targets of `color` attacked by the enemy and defended only by `defender`. */
export function soleDefenses(board: Board, color: Color, defender: Position): Position[] {
  const enemy = opposite(color);
  const out: Position[] = [];
  for (let row = 0; row < BOARD_SIZE; row++) {
    for (let file = 0; file < BOARD_SIZE; file++) {
      const piece = board[row][file];
      if (piece === null || piece.color !== color) continue;
      if (file === defender.file && row === defender.row) continue;
      if (effectiveAttackers(board, file, row, enemy).length === 0) continue;
      const guards = effectiveAttackers(board, file, row, color);
      if (guards.length === 1 && guards[0].from.file === defender.file && guards[0].from.row === defender.row) {
        out.push({ file, row });
      }
    }
  }
  return out;
}

export function findOverloaded(board: Board, color: Color): OverloadedDefender[] {
  const out: OverloadedDefender[] = [];
  for (let row = 0; row < BOARD_SIZE; row++) {
    for (let file = 0; file < BOARD_SIZE; file++) {
      const piece = board[row][file];
      if (piece === null || piece.color !== color) continue;
      const defends = soleDefenses(board, color, { file, row });
      if (defends.length >= 2) {
        out.push({
          piece: algebraic(file, row),
          defends: defends.map((s) => algebraic(s.file, s.row)),
        });
      }
    }
  }
  return out;
}
