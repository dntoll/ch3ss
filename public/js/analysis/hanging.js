// REQ: smart_analysis - hanging pieces: own pieces the opponent can
// capture with a winning static exchange.
import { BOARD_SIZE } from "../model.js";
import { seeValue } from "./see.js";
function opposite(color) {
    return color === "white" ? "black" : "white";
}
export function findHanging(board, color) {
    const enemy = opposite(color);
    const out = [];
    for (let row = 0; row < BOARD_SIZE; row++) {
        for (let file = 0; file < BOARD_SIZE; file++) {
            const piece = board[row][file];
            if (piece === null || piece.color !== color || piece.type === "king")
                continue;
            const gain = seeValue(board, file, row, enemy);
            if (gain !== null && gain > 0)
                out.push({ file, row });
        }
    }
    return out;
}
