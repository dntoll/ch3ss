// REQ: smart_analysis - single-position analysis assembled as plain JSON:
// raw and effective attackers, pins, x-rays, SEE, control, hanging pieces,
// and null-move threats for the side that just moved (the waiting enemy).
import { BOARD_SIZE, gameStatus } from "../model.js";
import { parseFen } from "./fen.js";
import { attackersOf } from "./attacks.js";
import { effectiveAttackers } from "./effective.js";
import { getContext } from "./context.js";
import { seeValue } from "./see.js";
import { buildControlMap } from "./control.js";
import { findHanging } from "./hanging.js";
import { findThreats } from "./threats.js";
import { algebraic } from "./squares.js";
function toInfo(attackers) {
    return attackers.map((a) => ({
        piece: a.piece,
        color: a.color,
        from: algebraic(a.from.file, a.from.row),
    }));
}
function name(s) {
    return algebraic(s.file, s.row);
}
export function analyzePosition(fen) {
    const pos = parseFen(fen);
    const { board } = pos;
    const enemy = pos.turn === "white" ? "black" : "white";
    const status = gameStatus(board, pos.turn, pos.enPassantTarget, pos.castlingRights);
    const ctx = getContext(board);
    const attackMap = ctx.attackMap;
    const attackers = {};
    const effective = {};
    for (let row = 0; row < BOARD_SIZE; row++) {
        for (let file = 0; file < BOARD_SIZE; file++) {
            const square = algebraic(file, row);
            const white = attackMap.white[row][file];
            const black = attackMap.black[row][file];
            if (white.length > 0 || black.length > 0) {
                attackers[square] = { white: toInfo(white), black: toInfo(black) };
            }
            const effWhite = effectiveAttackers(board, file, row, "white");
            const effBlack = effectiveAttackers(board, file, row, "black");
            if (effWhite.length > 0 || effBlack.length > 0) {
                effective[square] = { white: toInfo(effWhite), black: toInfo(effBlack) };
            }
        }
    }
    const pins = ctx.pins.white
        .concat(ctx.pins.black)
        .map((p) => ({
        pinned: name(p.pinned),
        pinner: name(p.pinner),
        target: name(p.target),
        line: p.line.map(name),
        absolute: p.absolute,
    }));
    const xray = ctx.xrays.white
        .concat(ctx.xrays.black)
        .map((x) => ({ slider: name(x.slider), blocker: name(x.blocker), target: name(x.target) }));
    const see = [];
    for (let row = 0; row < BOARD_SIZE; row++) {
        for (let file = 0; file < BOARD_SIZE; file++) {
            if (board[row][file] === null)
                continue;
            see.push({
                square: algebraic(file, row),
                white: seeValue(board, file, row, "white"),
                black: seeValue(board, file, row, "black"),
            });
        }
    }
    return {
        fen,
        turn: pos.turn === "white" ? "w" : "b",
        inCheck: status.inCheck,
        outcome: status.outcome,
        attackers,
        effective,
        pins,
        xray,
        see,
        control: buildControlMap(board),
        hanging: findHanging(board, pos.turn).map(name),
        threats: findThreats(board, enemy, pos.enPassantTarget, pos.castlingRights),
        // stockfish stays undefined until a Phase 3 engine enriches the facts.
    };
}
export { attackersOf };
