// REQ: engine_interface - LAN move encoding shared by every engine.
import { BOARD_SIZE } from "../model.ts";
import type { Move } from "../model.ts";
import { algebraic, parseSquare } from "../analysis/squares.ts";

const LAN_PATTERN = /^[a-h][1-8][a-h][1-8][qrbn]?$/;

export function toLan(move: Move, promotion?: string | null): string {
  const base = `${algebraic(move.fromFile, move.fromRow)}${algebraic(move.toFile, move.toRow)}`;
  return promotion ? `${base}${promotion}` : base;
}

export function parseLan(text: string): { from: string; to: string; promotion?: string } {
  if (!LAN_PATTERN.test(text)) throw new Error(`Invalid LAN move: ${text}`);
  const from = text.slice(0, 2);
  const to = text.slice(2, 4);
  // Throws on off-board squares; the regex already constrains the shape.
  parseSquare(from);
  parseSquare(to);
  const promotion = text.length === 5 ? text[4] : undefined;
  return promotion === undefined ? { from, to } : { from, to, promotion };
}

export function isPromotionRank(toRow: number, color: "white" | "black"): boolean {
  return color === "white" ? toRow === 0 : toRow === BOARD_SIZE - 1;
}
