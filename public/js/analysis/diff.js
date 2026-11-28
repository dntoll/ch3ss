// REQ: smart_analysis - move diffs: analyze the position before and after
// a move and report what changed. Pin/x-ray lines are compared as full
// dash-joined square strings (e.g. "c4-d5-e6-f7-g8"); an opened line appears
// only after the move, a closed one only before. seeDelta is the SEE net
// for a capture on the target square (0 for quiet moves).
import { BOARD_SIZE, allLegalMoves, applyMove, gameStatus, } from "../model.js";
import { parseFen } from "./fen.js";
import { effectiveAttackers } from "./effective.js";
import { getContext } from "./context.js";
import { seeValue } from "./see.js";
import { buildControlMap } from "./control.js";
import { findHanging } from "./hanging.js";
import { findThreats } from "./threats.js";
import { toSan } from "./san.js";
import { algebraic, parseSquare } from "./squares.js";
function opposite(color) {
    return color === "white" ? "black" : "white";
}
function name(s) {
    return algebraic(s.file, s.row);
}
function pinLine(p) {
    return p.line.map(name).join("-");
}
function xrayLine(board, slider, target) {
    const dx = Math.sign(target.file - slider.file);
    const dy = Math.sign(target.row - slider.row);
    const squares = [name(slider)];
    let file = slider.file + dx;
    let row = slider.row + dy;
    while (file !== target.file || row !== target.row) {
        const piece = board[row]?.[file];
        if (piece === undefined)
            break;
        squares.push(algebraic(file, row));
        file += dx;
        row += dy;
    }
    squares.push(name(target));
    return squares.join("-");
}
function allLines(board) {
    const ctx = getContext(board);
    const lines = new Set();
    for (const color of ["white", "black"]) {
        for (const p of ctx.pins[color])
            lines.add(pinLine(p));
        for (const x of ctx.xrays[color])
            lines.add(xrayLine(board, x.slider, x.target));
    }
    return lines;
}
function toPinInfo(p) {
    return {
        pinned: name(p.pinned),
        pinner: name(p.pinner),
        target: name(p.target),
        line: p.line.map(name),
        absolute: p.absolute,
    };
}
function nextRights(rights, board, move) {
    if (rights === null)
        return null;
    const piece = board[move.fromRow][move.fromFile];
    const captured = board[move.toRow][move.toFile];
    const home = (color) => (color === "white" ? BOARD_SIZE - 1 : 0);
    const lost = (color, corner) => (move.fromFile === corner && move.fromRow === home(color)) ||
        (move.toFile === corner && move.toRow === home(color));
    const clear = (color) => (piece?.type === "king" && piece.color === color) ||
        (piece?.type === "rook" && piece.color === color && (lost(color, 0) || lost(color, 7))) ||
        (captured?.type === "rook" && captured.color === color && (lost(color, 0) || lost(color, 7)));
    if (piece?.color === "white" && clear("white") && clear("black")) {
        return { whiteKingside: false, whiteQueenside: false, blackKingside: false, blackQueenside: false };
    }
    return {
        whiteKingside: rights.whiteKingside && !clear("white"),
        whiteQueenside: rights.whiteQueenside && !clear("white"),
        blackKingside: rights.blackKingside && !clear("black"),
        blackQueenside: rights.blackQueenside && !clear("black"),
    };
}
function subtractThreats(after, before, keepChecks) {
    const isNew = (san) => keepChecks.has(san) ||
        (!before.checks.includes(san) &&
            !before.captures.some((c) => c.san === san) &&
            !before.mateIn1.includes(san) &&
            !before.mateIn2.includes(san));
    return {
        checks: after.checks.filter(isNew),
        captures: after.captures.filter((c) => isNew(c.san)),
        mateIn1: after.mateIn1.filter(isNew),
        mateIn2: after.mateIn2.filter(isNew),
    };
}
function resolveMove(fen, from, to) {
    const pos = parseFen(fen);
    const a = parseSquare(from);
    const b = parseSquare(to);
    const move = allLegalMoves(pos.board, pos.turn, pos.enPassantTarget, pos.castlingRights).find((m) => m.fromFile === a.file && m.fromRow === a.row && m.toFile === b.file && m.toRow === b.row);
    if (move === undefined)
        throw new Error(`Illegal move: ${from}-${to} in ${fen}`);
    return { pos, move };
}
function beforeContext(board, mover, victim, enPassantTarget, castlingRights) {
    const ctx = getContext(board);
    const pins = ctx.pins.white.concat(ctx.pins.black);
    return {
        pinsPinned: new Set(pins.map((p) => name(p.pinned))),
        lines: allLines(board),
        hanging: new Set(findHanging(board, mover).map(name)),
        control: buildControlMap(board),
        threats: findThreats(board, victim, enPassantTarget, castlingRights),
    };
}
function diffWithBefore(board, move, mover, victim, enPassantTarget, castlingRights, before) {
    const san = toSan(board, move, enPassantTarget, castlingRights);
    const target = board[move.toRow][move.toFile];
    const next = applyMove(board, move.fromFile, move.fromRow, move.toFile, move.toRow, enPassantTarget, castlingRights);
    const moved = board[move.fromRow][move.fromFile];
    const doubled = moved?.type === "pawn" && Math.abs(move.toRow - move.fromRow) === 2;
    const nextEp = doubled ? { file: move.fromFile, row: (move.fromRow + move.toRow) / 2 } : null;
    const afterRights = nextRights(castlingRights, board, move);
    const status = gameStatus(next, victim, nextEp, afterRights);
    const ctxAfter = getContext(next);
    const pinsAfter = ctxAfter.pins.white.concat(ctxAfter.pins.black);
    const beforePinned = before.pinsPinned;
    const afterPinned = new Set(pinsAfter.map((p) => name(p.pinned)));
    const linesBefore = before.lines;
    const linesAfter = allLines(next);
    const hangingBefore = before.hanging;
    const hangingAfter = new Set(findHanging(next, mover).map(name));
    const controlBefore = before.control;
    const controlAfter = buildControlMap(next);
    const controlSwing = [];
    for (let i = 0; i < controlBefore.length; i++) {
        if (controlBefore[i].winner !== controlAfter[i].winner) {
            controlSwing.push({
                square: controlBefore[i].square,
                before: controlBefore[i].winner,
                after: controlAfter[i].winner,
            });
        }
    }
    const droppedDefenses = [];
    for (let row = 0; row < BOARD_SIZE; row++) {
        for (let file = 0; file < BOARD_SIZE; file++) {
            const beforePiece = board[row][file];
            const afterPiece = next[row][file];
            if (afterPiece === null || beforePiece?.color !== afterPiece.color)
                continue;
            const beforeCount = effectiveAttackers(board, file, row, afterPiece.color).length;
            const afterCount = effectiveAttackers(next, file, row, afterPiece.color).length;
            if (afterCount < beforeCount)
                droppedDefenses.push(algebraic(file, row));
        }
    }
    const victimThreatsBefore = before.threats;
    const victimThreatsAfter = findThreats(next, victim, nextEp, afterRights);
    // A check that captures on a square that just lost defense is a new threat
    // in substance even when the same SAN checked before (e.g. Qxd4+ after Ng5).
    const dropped = new Set(droppedDefenses);
    const keepChecks = new Set(allLegalMoves(next, victim, nextEp, afterRights)
        .filter((m) => dropped.has(algebraic(m.toFile, m.toRow)))
        .map((m) => toSan(next, m, nextEp, afterRights))
        .filter((san) => victimThreatsAfter.checks.includes(san)));
    return {
        san,
        from: algebraic(move.fromFile, move.fromRow),
        to: algebraic(move.toFile, move.toRow),
        isCheck: status.inCheck,
        isMate: status.outcome === "checkmate",
        breaksPins: [...beforePinned].filter((s) => !afterPinned.has(s)),
        createsPins: pinsAfter.filter((p) => !beforePinned.has(name(p.pinned))).map(toPinInfo),
        droppedDefenses,
        becameHanging: [...hangingAfter].filter((s) => !hangingBefore.has(s)),
        rescued: [...hangingBefore].filter((s) => !hangingAfter.has(s)),
        linesOpened: [...linesAfter].filter((l) => !linesBefore.has(l)),
        linesClosed: [...linesBefore].filter((l) => !linesAfter.has(l)),
        newThreats: subtractThreats(victimThreatsAfter, victimThreatsBefore, keepChecks),
        seeDelta: target !== null && target.color === victim ? (seeValue(board, move.toFile, move.toRow, mover) ?? 0) : 0,
        controlSwing,
    };
}
export function diffMove(fen, from, to) {
    const { pos, move } = resolveMove(fen, from, to);
    const mover = pos.turn;
    const victim = opposite(mover);
    const before = beforeContext(pos.board, mover, victim, pos.enPassantTarget, pos.castlingRights);
    return diffWithBefore(pos.board, move, mover, victim, pos.enPassantTarget, pos.castlingRights, before);
}
export function diffAllMoves(fen) {
    const pos = parseFen(fen);
    const mover = pos.turn;
    const victim = opposite(mover);
    const before = beforeContext(pos.board, mover, victim, pos.enPassantTarget, pos.castlingRights);
    return allLegalMoves(pos.board, mover, pos.enPassantTarget, pos.castlingRights).map((m) => diffWithBefore(pos.board, m, mover, victim, pos.enPassantTarget, pos.castlingRights, before));
}
