// REQ: smart_analysis - absolute pins (to the king) and relative pins
// (to a higher-value piece). The line always runs pinner -> target.
import { BOARD_SIZE, PIECE_VALUES, findKing, isOnBoard } from "../model.js";
import { lineSquares } from "./squares.js";
const RAYS = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
];
function isSliderAlong(dx, dy, type) {
    const straight = dx === 0 || dy === 0;
    if (type === "queen")
        return true;
    if (type === "rook")
        return straight;
    if (type === "bishop")
        return !straight;
    return false;
}
/** First piece strictly after `from` along (dx, dy), or null. */
function firstBeyond(board, from, dx, dy) {
    let file = from.file + dx;
    let row = from.row + dy;
    while (isOnBoard(file, row)) {
        if (board[row][file] !== null)
            return { file, row };
        file += dx;
        row += dy;
    }
    return null;
}
function lineThrough(pinner, target) {
    const between = lineSquares(pinner, target);
    return [pinner, ...between, target];
}
export function findPins(board, color) {
    const pins = [];
    const absolute = new Set();
    const key = (p) => `${p.file},${p.row}`;
    const king = findKing(board, color);
    if (king !== null) {
        for (const [dx, dy] of RAYS) {
            const first = firstBeyond(board, king, dx, dy);
            if (first === null)
                continue;
            const candidate = board[first.row][first.file];
            if (candidate === null || candidate.color !== color || candidate.type === "king")
                continue;
            const second = firstBeyond(board, first, dx, dy);
            if (second === null)
                continue;
            const slider = board[second.row][second.file];
            if (slider !== null && slider.color !== color && isSliderAlong(dx, dy, slider.type)) {
                pins.push({
                    pinned: { ...first },
                    pinner: { ...second },
                    target: { file: king.file, row: king.row },
                    line: lineThrough(second, king),
                    absolute: true,
                });
                absolute.add(key(first));
            }
        }
    }
    for (let row = 0; row < BOARD_SIZE; row++) {
        for (let file = 0; file < BOARD_SIZE; file++) {
            const target = board[row][file];
            if (target === null || target.color !== color || target.type === "king")
                continue;
            const targetValue = PIECE_VALUES[target.type];
            for (const [dx, dy] of RAYS) {
                const first = firstBeyond(board, { file, row }, dx, dy);
                if (first === null)
                    continue;
                const candidate = board[first.row][first.file];
                if (candidate === null ||
                    candidate.color !== color ||
                    candidate.type === "king" ||
                    PIECE_VALUES[candidate.type] >= targetValue ||
                    absolute.has(key(first))) {
                    continue;
                }
                const second = firstBeyond(board, first, dx, dy);
                if (second === null)
                    continue;
                const slider = board[second.row][second.file];
                if (slider !== null && slider.color !== color && isSliderAlong(dx, dy, slider.type)) {
                    pins.push({
                        pinned: { ...first },
                        pinner: { ...second },
                        target: { file, row },
                        line: lineThrough(second, { file, row }),
                        absolute: false,
                    });
                }
            }
        }
    }
    return pins;
}
