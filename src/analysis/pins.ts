// REQ: smart_analysis - absolute pins (to the king) and relative pins
// (to a higher-value piece). The line always runs pinner -> target.
import { BOARD_SIZE, PIECE_VALUES, findKing, isOnBoard } from "../model.ts";
import type { Board, Color, Position } from "../model.ts";
import { lineSquares } from "./squares.ts";

export interface Pin {
  pinned: Position;
  pinner: Position;
  target: Position;
  line: Position[];
  absolute: boolean;
}

const RAYS: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
];

function isSliderAlong(dx: number, dy: number, type: string): boolean {
  const straight = dx === 0 || dy === 0;
  if (type === "queen") return true;
  if (type === "rook") return straight;
  if (type === "bishop") return !straight;
  return false;
}

/** First piece strictly after `from` along (dx, dy), or null. */
function firstBeyond(
  board: Board,
  from: Position,
  dx: number,
  dy: number,
): { file: number; row: number } | null {
  let file = from.file + dx;
  let row = from.row + dy;
  while (isOnBoard(file, row)) {
    if (board[row][file] !== null) return { file, row };
    file += dx;
    row += dy;
  }
  return null;
}

function lineThrough(pinner: Position, target: Position): Position[] {
  const between = lineSquares(pinner, target);
  return [pinner, ...between, target];
}

export function findPins(board: Board, color: Color): Pin[] {
  const pins: Pin[] = [];
  const absolute = new Set<string>();
  const key = (p: Position): string => `${p.file},${p.row}`;

  const king = findKing(board, color);
  if (king !== null) {
    for (const [dx, dy] of RAYS) {
      const first = firstBeyond(board, king, dx, dy);
      if (first === null) continue;
      const candidate = board[first.row][first.file];
      if (candidate === null || candidate.color !== color || candidate.type === "king") continue;
      const second = firstBeyond(board, first, dx, dy);
      if (second === null) continue;
      const slider = board[second.row][second.file];
      if (slider !== null && slider.color !== color && isSliderAlong(dx, dy, slider.type)) {
        pins.push({
          pinned: { ...first },
          pinner: { ...second },
          target: { file: king.file, row: king.row },
          line: lineThrough(second, king),
          absolute: true,
        });
        absolute.add(key(first));
      }
    }
  }

  for (let row = 0; row < BOARD_SIZE; row++) {
    for (let file = 0; file < BOARD_SIZE; file++) {
      const target = board[row][file];
      if (target === null || target.color !== color || target.type === "king") continue;
      const targetValue = PIECE_VALUES[target.type];
      for (const [dx, dy] of RAYS) {
        const first = firstBeyond(board, { file, row }, dx, dy);
        if (first === null) continue;
        const candidate = board[first.row][first.file];
        if (
          candidate === null ||
          candidate.color !== color ||
          candidate.type === "king" ||
          PIECE_VALUES[candidate.type] >= targetValue ||
          absolute.has(key(first))
        ) {
          continue;
        }
        const second = firstBeyond(board, first, dx, dy);
        if (second === null) continue;
        const slider = board[second.row][second.file];
        if (slider !== null && slider.color !== color && isSliderAlong(dx, dy, slider.type)) {
          pins.push({
            pinned: { ...first },
            pinner: { ...second },
            target: { file, row },
            line: lineThrough(second, { file, row }),
          absolute: false,
          });
        }
      }
    }
  }
  return pins;
}
