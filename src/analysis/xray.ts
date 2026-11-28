// REQ: smart_analysis - x-ray attackers: sliders behind exactly one
// own-color piece on the same line. Absolutely pinned sliders are skipped.
import { BOARD_SIZE, isOnBoard } from "../model.ts";
import type { Board, Color, Position } from "../model.ts";
import { findPins } from "./pins.ts";

export interface Xray {
  slider: Position;
  blocker: Position;
  target: Position;
}

const SLIDER_DIRS: Record<string, ReadonlyArray<readonly [number, number]>> = {
  rook: [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ],
  bishop: [
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
  ],
  queen: [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
  ],
};

export function findXrays(board: Board, color: Color): Xray[] {
  const out: Xray[] = [];
  const pinned = new Set(
    findPins(board, color)
      .filter((pin) => pin.absolute)
      .map((pin) => `${pin.pinned.file},${pin.pinned.row}`),
  );
  for (let row = 0; row < BOARD_SIZE; row++) {
    for (let file = 0; file < BOARD_SIZE; file++) {
      const piece = board[row][file];
      if (piece === null || piece.color !== color) continue;
      const dirs = SLIDER_DIRS[piece.type];
      if (dirs === undefined || pinned.has(`${file},${row}`)) continue;
      for (const [dx, dy] of dirs) {
        const first = stepToPiece(board, file, row, dx, dy);
        if (first === null || board[first.row][first.file]?.color !== color) continue;
        let target = { file: first.file + dx, row: first.row + dy };
        while (isOnBoard(target.file, target.row)) {
          out.push({
            slider: { file, row },
            blocker: { ...first },
            target: { ...target },
          });
          if (board[target.row][target.file] !== null) break;
          target = { file: target.file + dx, row: target.row + dy };
        }
      }
    }
  }
  return out;
}

function stepToPiece(
  board: Board,
  file: number,
  row: number,
  dx: number,
  dy: number,
): Position | null {
  let f = file + dx;
  let r = row + dy;
  while (isOnBoard(f, r)) {
    if (board[r][f] !== null) return { file: f, row: r };
    f += dx;
    r += dy;
  }
  return null;
}
