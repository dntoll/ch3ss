// REQ: smart_analysis - static exchange evaluation: net gain for the side
// that starts capturing on a square. Least valuable attacker first, pinned
// pieces excluded off their pin line, x-ray sliders joining once their
// blocker captures, kings last (they cannot be recaptured). Either side may
// stop when continuing loses, which is also the early cutoff.
import { PIECE_VALUES } from "../model.ts";
import type { Board, Color, PieceType, Position } from "../model.ts";
import type { Xray } from "./xray.ts";
import { usableDirectAttackers } from "./effective.ts";
import { getContext } from "./context.ts";

export interface SeeVictim {
  type: PieceType;
  color: Color;
}

interface Entry {
  value: number;
  piece: PieceType;
  from: Position;
}

const KING_SORT_VALUE = 1000;

function orderValue(type: PieceType): number {
  return type === "king" ? KING_SORT_VALUE : PIECE_VALUES[type];
}

function opposite(color: Color): Color {
  return color === "white" ? "black" : "white";
}

/**
 * Net material gain for `attacker` capturing on (file, row). The first
 * capture is forced; afterwards either side stops when it loses material.
 * Returns null when there is nothing to win (no usable attacker, or the
 * victim is a king, which can never be captured).
 */
export function seeValue(
  board: Board,
  file: number,
  row: number,
  attacker: Color,
  victimOverride?: SeeVictim | null,
): number | null {
  const square = board[row][file];
  const victim: SeeVictim | null =
    victimOverride ?? (square === null ? null : { type: square.type, color: square.color });
  if (victim === null || victim.type === "king" || victim.color === attacker) return null;

  const ctx = getContext(board);
  const pools: Record<Color, Entry[]> = { white: [], black: [] };
  for (const color of ["white", "black"] as const) {
    pools[color] = usableDirectAttackers(board, file, row, color, ctx.pins[color])
      .map((a) => ({ value: orderValue(a.piece), piece: a.piece, from: a.from }))
      .sort((a, b) => a.value - b.value || a.from.row - b.from.row || a.from.file - b.from.file);
  }
  if (pools[attacker].length === 0) return null;
  // REQ: validation_oracles - the first capturer vacates its square, so a
  // king recapture is legal when that capturer was the only defender: kings
  // sort last, so the cheapest entry is the first capturer regardless of the
  // static king filter. Rebuild both pools judging kings against the board
  // with the first capturer's origin emptied.
  const first = pools[attacker][0];
  const opened = board.map((rank) => rank.slice());
  opened[first.from.row][first.from.file] = null;
  for (const color of ["white", "black"] as const) {
    pools[color] = usableDirectAttackers(board, file, row, color, ctx.pins[color], opened)
      .map((a) => ({ value: orderValue(a.piece), piece: a.piece, from: a.from }))
      .sort((a, b) => a.value - b.value || a.from.row - b.from.row || a.from.file - b.from.file);
  }
  const hidden = ctx.xrays.white
    .concat(ctx.xrays.black)
    .filter((x) => x.target.file === file && x.target.row === row);
  return captureNode(board, PIECE_VALUES[victim.type], attacker, pools, hidden, new Set(), true);
}

/** Squares already spent in this exchange line, so x-ray pieces join once. */
function release(
  board: Board,
  hidden: Xray[],
  pools: Record<Color, Entry[]>,
  used: Set<string>,
  side: Color,
  from: Position,
): void {
  for (const x of hidden) {
    if (x.blocker.file !== from.file || x.blocker.row !== from.row) continue;
    const piece = board[x.slider.row]?.[x.slider.file];
    if (piece === null || piece === undefined || piece.color !== side) continue;
    const key = `${x.slider.file},${x.slider.row}`;
    if (used.has(key)) continue;
    if (pools[side].some((e) => e.from.file === x.slider.file && e.from.row === x.slider.row)) {
      continue;
    }
    pools[side].push({ value: orderValue(piece.type), piece: piece.type, from: { ...x.slider } });
    pools[side].sort((a, b) => a.value - b.value);
  }
}

/** Exchange node value for `side` to move; declines when it loses. */
function captureNode(
  board: Board,
  victimValue: number,
  side: Color,
  pools: Record<Color, Entry[]>,
  hidden: Xray[],
  used: Set<string>,
  forced: boolean,
): number {
  const pool = pools[side];
  if (pool.length === 0) return 0;
  const [first, ...rest] = pool;
  const next: Record<Color, Entry[]> = { ...pools, [side]: rest };
  used.add(`${first.from.file},${first.from.row}`);
  release(board, hidden, next, used, side, first.from);
  // Capturing with the king ends the exchange: kings cannot be recaptured.
  const reply =
    first.piece === "king"
      ? 0
      : captureNode(board, first.value, opposite(side), next, hidden, used, false);
  const value = victimValue - reply;
  return forced ? value : Math.max(0, value);
}
