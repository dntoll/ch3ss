import { buildAttackMap } from "./attacks.js";
import { findPins } from "./pins.js";
import { findXrays } from "./xray.js";
const cache = new WeakMap();
export function getContext(board) {
    const hit = cache.get(board);
    if (hit !== undefined)
        return hit;
    const ctx = {
        attackMap: buildAttackMap(board),
        pins: { white: findPins(board, "white"), black: findPins(board, "black") },
        xrays: { white: [], black: [] },
    };
    ctx.xrays = { white: findXrays(board, "white"), black: findXrays(board, "black") };
    cache.set(board, ctx);
    return ctx;
}
