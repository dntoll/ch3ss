// REQ: smart_analysis - geometric attack enumeration shared by the
// analysis module. No legality filtering: pins, checks and blocking beyond
// the first occupied square are handled by consumers.
import { BOARD_SIZE, attackSquares } from "../model.js";
/** Geometric attackers of one square: any piece whose attack squares include it. */
export function attackersOf(board, file, row, color) {
    const out = [];
    for (let r = 0; r < BOARD_SIZE; r++) {
        for (let f = 0; f < BOARD_SIZE; f++) {
            const piece = board[r][f];
            if (piece === null || piece.color !== color)
                continue;
            for (const square of attackSquares(board, f, r)) {
                if (square.file === file && square.row === row) {
                    out.push({ piece: piece.type, color, from: { file: f, row: r } });
                    break;
                }
            }
        }
    }
    return out;
}
/** One sweep producing every square's geometric attackers for both colors. */
export function buildAttackMap(board) {
    const empty = () => Array.from({ length: BOARD_SIZE }, () => Array.from({ length: BOARD_SIZE }, () => []));
    const map = { white: empty(), black: empty() };
    for (let row = 0; row < BOARD_SIZE; row++) {
        for (let file = 0; file < BOARD_SIZE; file++) {
            const piece = board[row][file];
            if (piece === null)
                continue;
            for (const square of attackSquares(board, file, row)) {
                map[piece.color][square.row][square.file].push({
                    piece: piece.type,
                    color: piece.color,
                    from: { file, row },
                });
            }
        }
    }
    return map;
}
