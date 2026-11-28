// REQ: smart_analysis - overloaded defenders: own pieces that are the
// only effective defender of two or more attacked targets.
import { BOARD_SIZE } from "../model.js";
import { effectiveAttackers } from "./effective.js";
import { algebraic } from "./squares.js";
function opposite(color) {
    return color === "white" ? "black" : "white";
}
/** Targets of `color` attacked by the enemy and defended only by `defender`. */
export function soleDefenses(board, color, defender) {
    const enemy = opposite(color);
    const out = [];
    for (let row = 0; row < BOARD_SIZE; row++) {
        for (let file = 0; file < BOARD_SIZE; file++) {
            const piece = board[row][file];
            if (piece === null || piece.color !== color)
                continue;
            if (file === defender.file && row === defender.row)
                continue;
            if (effectiveAttackers(board, file, row, enemy).length === 0)
                continue;
            const guards = effectiveAttackers(board, file, row, color);
            if (guards.length === 1 && guards[0].from.file === defender.file && guards[0].from.row === defender.row) {
                out.push({ file, row });
            }
        }
    }
    return out;
}
export function findOverloaded(board, color) {
    const out = [];
    for (let row = 0; row < BOARD_SIZE; row++) {
        for (let file = 0; file < BOARD_SIZE; file++) {
            const piece = board[row][file];
            if (piece === null || piece.color !== color)
                continue;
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
