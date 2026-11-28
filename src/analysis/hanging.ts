// REQ: smart_analysis - hanging pieces: own pieces the opponent can
// capture with a winning static exchange.
import { BOARD_SIZE } from "../model.ts";
import type { Board, Color, Position } from "../model.ts";
import { seeValue } from "./see.ts";

function opposite(color: Color): Color {
  return color === "white" ? "black" : "white";
}

export function findHanging(board: Board, color: Color): Position[] {
  const enemy = opposite(color);
  const out: Position[] = [];
  for (let row = 0; row < BOARD_SIZE; row++) {
    for (let file = 0; file < BOARD_SIZE; file++) {
      const piece = board[row][file];
      if (piece === null || piece.color !== color || piece.type === "king") continue;
      const gain = seeValue(board, file, row, enemy);
      if (gain !== null && gain > 0) out.push({ file, row });
    }
  }
  return out;
}
