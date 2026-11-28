// REQ: smart_analysis - effective attackers: geometric attackers minus
// pinned pieces aiming off their pin line, minus kings marching into
// defended squares. X-ray sliders are NOT counted here (the mandatory d4
// case requires exactly one black attacker, the queen on d7, even though
// the rook on d8 x-rays through it); x-rays join the SEE exchange once
// their blocker captures, and are reported as lines. Shared by control
// counts and SEE pools.
import { isSquareAttacked } from "../model.ts";
import type { Board, Color, Position } from "../model.ts";
import { attackersOf, type Attacker } from "./attacks.ts";
import type { Pin } from "./pins.ts";
import { getContext } from "./context.ts";

function onLine(line: Position[], square: Position): boolean {
  return line.some((p) => p.file === square.file && p.row === square.row);
}

function usableFrom(
  board: Board,
  file: number,
  row: number,
  candidates: Attacker[],
  pins: Pin[],
  kingBoard: Board | null = null,
): Attacker[] {
  const target = { file, row };
  const shield = kingBoard ?? board;
  return candidates.filter((attacker) => {
    const pin = pins.find((p) => p.pinned.file === attacker.from.file && p.pinned.row === attacker.from.row);
    if (pin !== undefined && !onLine(pin.line, target)) return false;
    if (attacker.piece === "king") {
      // REQ: smart_analysis - the king only attacks squares nobody defends.
      const enemy: Color = attacker.color === "white" ? "black" : "white";
      if (isSquareAttacked(shield, file, row, enemy)) return false;
    }
    return true;
  });
}

/** Geometric attackers that may legally move to (file, row). */
export function usableDirectAttackers(
  board: Board,
  file: number,
  row: number,
  color: Color,
  pins: Pin[],
  kingBoard: Board | null = null,
): Attacker[] {
  return usableFrom(board, file, row, attackersOf(board, file, row, color), pins, kingBoard);
}

export function effectiveAttackers(board: Board, file: number, row: number, color: Color): Attacker[] {
  const ctx = getContext(board);
  return usableFrom(board, file, row, ctx.attackMap[color][row][file], ctx.pins[color]);
}
