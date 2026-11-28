// REQ: smart_analysis - algebraic square helpers shared by the analysis module.
import { FILES, isOnBoard } from "../model.js";
export function algebraic(file, row) {
    return `${FILES[file]}${8 - row}`;
}
export function parseSquare(name) {
    const file = FILES.indexOf(name[0]?.toLowerCase() ?? "");
    const row = 8 - Number(name.slice(1));
    if (!isOnBoard(file, row))
        throw new Error(`Invalid square: ${name}`);
    return { file, row };
}
/** Squares strictly between two aligned squares (same rank, file, or diagonal); [] otherwise. */
export function lineSquares(from, to) {
    const deltaFile = to.file - from.file;
    const deltaRow = to.row - from.row;
    const distance = Math.max(Math.abs(deltaFile), Math.abs(deltaRow));
    if (distance === 0)
        return [];
    if (deltaFile !== 0 && deltaRow !== 0 && Math.abs(deltaFile) !== Math.abs(deltaRow))
        return [];
    const stepFile = Math.sign(deltaFile);
    const stepRow = Math.sign(deltaRow);
    const squares = [];
    for (let i = 1; i < distance; i++) {
        squares.push({ file: from.file + i * stepFile, row: from.row + i * stepRow });
    }
    return squares;
}
export function sameSquare(a, b) {
    return a.file === b.file && a.row === b.row;
}
