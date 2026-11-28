import { applyMove, createInitialBoard, legalMoves } from "./model.js";
import { renderBoard } from "./view.js";
// REQ: select_piece, move_piece_ui, en_passant
export function createGame() {
    return {
        board: createInitialBoard(),
        turn: "white",
        selected: null,
        legalTargets: [],
        enPassantTarget: null,
    };
}
function isLegalTarget(targets, file, row) {
    return targets.some((move) => move.file === file && move.row === row);
}
// REQ: select_piece, move_piece_ui, en_passant
export function handleSquareClick(state, file, row) {
    const clicked = { file, row };
    const piece = state.board[row]?.[file] ?? null;
    if (state.selected !== null) {
        if (state.selected.file === file && state.selected.row === row) {
            return { ...state, selected: null, legalTargets: [] };
        }
        if (isLegalTarget(state.legalTargets, file, row)) {
            const moved = state.board[state.selected.row][state.selected.file];
            const doubleStep = moved?.type === "pawn" && Math.abs(row - state.selected.row) === 2;
            return {
                board: applyMove(state.board, state.selected.file, state.selected.row, file, row, state.enPassantTarget),
                turn: state.turn === "white" ? "black" : "white",
                selected: null,
                legalTargets: [],
                enPassantTarget: doubleStep
                    ? { file, row: (state.selected.row + row) / 2 }
                    : null,
            };
        }
        if (piece !== null && piece.color === state.turn) {
            return {
                ...state,
                selected: clicked,
                legalTargets: legalMoves(state.board, file, row, state.enPassantTarget),
            };
        }
        return { ...state, selected: null, legalTargets: [] };
    }
    if (piece !== null && piece.color === state.turn) {
        return {
            ...state,
            selected: clicked,
            legalTargets: legalMoves(state.board, file, row, state.enPassantTarget),
        };
    }
    return state;
}
// REQ: starting_position, select_piece, move_piece_ui, en_passant
export function startGame(container, doc) {
    let state = createGame();
    const render = () => {
        renderBoard(state.board, container, doc, {
            selected: state.selected,
            legalTargets: state.legalTargets,
            onSquareClick(file, row) {
                state = handleSquareClick(state, file, row);
                render();
            },
        });
    };
    render();
}
