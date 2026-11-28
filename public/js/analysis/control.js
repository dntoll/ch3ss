// REQ: smart_analysis - effective control per square: pin-aware attacker
// counts for both colors plus who wins the square, judged by SEE on a
// hypothetical pawn standing there.
import { BOARD_SIZE } from "../model.js";
import { effectiveAttackers } from "./effective.js";
import { seeValue } from "./see.js";
import { algebraic } from "./squares.js";
function wouldWin(board, file, row, side) {
    const enemy = side === "white" ? "black" : "white";
    const gain = seeValue(board, file, row, side, { type: "pawn", color: enemy });
    return gain !== null && gain > 0;
}
export function controlOf(board, file, row) {
    const white = effectiveAttackers(board, file, row, "white").length;
    const black = effectiveAttackers(board, file, row, "black").length;
    const whiteWins = wouldWin(board, file, row, "white");
    const blackWins = wouldWin(board, file, row, "black");
    const winner = whiteWins && !blackWins ? "white" : blackWins && !whiteWins ? "black" : "none";
    return { square: algebraic(file, row), white, black, winner };
}
export function buildControlMap(board) {
    const out = [];
    for (let row = 0; row < BOARD_SIZE; row++) {
        for (let file = 0; file < BOARD_SIZE; file++) {
            out.push(controlOf(board, file, row));
        }
    }
    return out;
}
