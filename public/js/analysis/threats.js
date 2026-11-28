// REQ: smart_analysis - null-move threats: what `side` would win if it
// were their move. Checks, captures with winning SEE, mate in 1, and mate
// in 2 (checking first moves whose every reply still allows mate in 1).
// Castling rights are passed through unchanged along the short lines; deep
// replies that would alter them are a documented approximation.
import { allLegalMoves, applyMove, gameStatus, isInCheck } from "../model.js";
import { seeValue } from "./see.js";
import { toSan } from "./san.js";
function opposite(color) {
    return color === "white" ? "black" : "white";
}
function apply(board, move, enPassantTarget, castlingRights) {
    return applyMove(board, move.fromFile, move.fromRow, move.toFile, move.toRow, enPassantTarget, castlingRights);
}
function san(board, move, enPassantTarget, castlingRights) {
    return toSan(board, move, enPassantTarget, castlingRights);
}
/** SANs of moves by `side` that mate immediately. */
export function mateInOneSans(board, side, enPassantTarget, castlingRights) {
    const out = [];
    for (const move of allLegalMoves(board, side, enPassantTarget, castlingRights)) {
        const next = apply(board, move, enPassantTarget, castlingRights);
        if (!isInCheck(next, opposite(side)))
            continue;
        if (gameStatus(next, opposite(side), null, castlingRights).outcome !== "checkmate")
            continue;
        out.push(san(board, move, enPassantTarget, castlingRights));
    }
    return out;
}
export function findThreats(board, side, enPassantTarget, castlingRights) {
    const enemy = opposite(side);
    const checks = [];
    const captures = [];
    const mateIn1 = [];
    const mateIn2 = [];
    const checkingFirstMoves = [];
    for (const move of allLegalMoves(board, side, enPassantTarget, castlingRights)) {
        const target = board[move.toRow][move.toFile];
        const moveSan = san(board, move, enPassantTarget, castlingRights);
        const next = apply(board, move, enPassantTarget, castlingRights);
        const givesCheck = isInCheck(next, enemy);
        if (givesCheck) {
            checks.push(moveSan);
            checkingFirstMoves.push({ move, sans: moveSan });
            if (gameStatus(next, enemy, null, castlingRights).outcome === "checkmate") {
                mateIn1.push(moveSan);
            }
        }
        if (target !== null && target.color === enemy && target.type !== "king") {
            const gain = seeValue(board, move.toFile, move.toRow, side);
            if (gain !== null && gain > 0)
                captures.push({ san: moveSan, see: gain });
        }
    }
    for (const { move, sans } of checkingFirstMoves) {
        const afterFirst = apply(board, move, enPassantTarget, castlingRights);
        const replies = allLegalMoves(afterFirst, enemy, null, castlingRights);
        if (replies.length === 0)
            continue; // stalemate, not a mate in 2
        const mates = replies.every((reply) => {
            const afterReply = apply(afterFirst, reply, null, castlingRights);
            return mateInOneSans(afterReply, side, null, castlingRights).length > 0;
        });
        if (mates)
            mateIn2.push(sans);
    }
    return { checks, captures, mateIn1, mateIn2 };
}
