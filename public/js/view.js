import { BOARD_SIZE } from "./model.js";
const FILES = "abcdefgh";
const GLYPHS = {
    king: { white: "♔", black: "♚" },
    queen: { white: "♕", black: "♛" },
    rook: { white: "♖", black: "♜" },
    bishop: { white: "♗", black: "♝" },
    knight: { white: "♘", black: "♞" },
    pawn: { white: "♙", black: "♟" },
};
// REQ: square_shading
export function isLightSquare(file, row) {
    return (file + row) % 2 === 0;
}
export function squareName(file, row) {
    return `${FILES[file]}${BOARD_SIZE - row}`;
}
// REQ: piece_identification
export function glyphFor(piece) {
    return GLYPHS[piece.type][piece.color];
}
function labelFor(piece) {
    return `${piece.color} ${piece.type}`;
}
function isSelected(selected, file, row) {
    return selected !== null && selected !== undefined && selected.file === file && selected.row === row;
}
function isLegalTarget(targets, file, row) {
    return targets?.some((move) => move.file === file && move.row === row) ?? false;
}
// REQ: game_end
export function statusText(game) {
    if (game.outcome === "checkmate") {
        const winner = game.winner === "white" ? "White" : "Black";
        return `Checkmate! ${winner} wins.`;
    }
    if (game.outcome === "stalemate")
        return "Stalemate — draw.";
    const mover = game.turn === "white" ? "White" : "Black";
    return game.inCheck ? `${mover} to move — check!` : `${mover} to move.`;
}
// REQ: game_end
export function renderStatus(element, text) {
    element.textContent = text;
}
// REQ: select_piece, move_piece_ui, piece_identification, square_shading, game_end
export function renderBoard(board, container, doc, options) {
    container.innerHTML = "";
    for (let row = 0; row < BOARD_SIZE; row++) {
        for (let file = 0; file < BOARD_SIZE; file++) {
            const square = doc.createElement("div");
            const classes = [`square ${isLightSquare(file, row) ? "light" : "dark"}`];
            if (isSelected(options?.selected, file, row))
                classes.push("selected");
            if (isLegalTarget(options?.legalTargets, file, row))
                classes.push("legal-move");
            if (isSelected(options?.check, file, row))
                classes.push("check");
            square.className = classes.join(" ");
            square.setAttribute("data-square", squareName(file, row));
            const piece = board[row][file];
            if (piece !== null) {
                const glyph = doc.createElement("span");
                glyph.className = `piece ${piece.color}`;
                glyph.textContent = glyphFor(piece);
                glyph.setAttribute("data-piece", `${piece.color}-${piece.type}`);
                glyph.setAttribute("aria-label", labelFor(piece));
                square.appendChild(glyph);
            }
            if (options?.onSquareClick !== undefined) {
                const clickedFile = file;
                const clickedRow = row;
                square.addEventListener("click", () => options.onSquareClick(clickedFile, clickedRow));
            }
            container.appendChild(square);
        }
    }
}
