// REQ: smart_analysis - per-board memoization. Model boards are immutable
// (every move copies), so pins, x-rays, and the attack map are cached by
// board identity and shared by effective attackers, SEE, and control maps.
import type { Board, Color } from "../model.ts";
import { buildAttackMap, type AttackMap } from "./attacks.ts";
import { findPins, type Pin } from "./pins.ts";
import { findXrays, type Xray } from "./xray.ts";

export interface AnalysisContext {
  attackMap: AttackMap;
  pins: Record<Color, Pin[]>;
  xrays: Record<Color, Xray[]>;
}

const cache = new WeakMap<Board, AnalysisContext>();

export function getContext(board: Board): AnalysisContext {
  const hit = cache.get(board);
  if (hit !== undefined) return hit;
  const ctx: AnalysisContext = {
    attackMap: buildAttackMap(board),
    pins: { white: findPins(board, "white"), black: findPins(board, "black") },
    xrays: { white: [], black: [] },
  };
  ctx.xrays = { white: findXrays(board, "white"), black: findXrays(board, "black") };
  cache.set(board, ctx);
  return ctx;
}
