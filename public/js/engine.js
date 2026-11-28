import { ai } from "js-chess-engine";
import { BOARD_SIZE, FILES, toFen } from "./model.js";
function parseEngineMove(move) {
    const from = Object.keys(move)[0];
    const to = move[from];
    return {
        fromFile: FILES.indexOf(from[0].toLowerCase()),
        fromRow: BOARD_SIZE - Number(from.slice(1)),
        toFile: FILES.indexOf(to[0].toLowerCase()),
        toRow: BOARD_SIZE - Number(to.slice(1)),
    };
}
// REQ: computer_opponent
export function engineChooseMove(board, turn, castlingRights, enPassantTarget, level = 3) {
    try {
        const { move } = ai(toFen(board, turn, castlingRights, enPassantTarget), { level });
        return parseEngineMove(move);
    }
    catch {
        return null;
    }
}
