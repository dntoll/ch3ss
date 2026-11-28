// REQ: smart_analysis - parse FEN into the analysis position shape.
import { BOARD_SIZE } from "../model.js";
import { parseSquare } from "./squares.js";
const FEN_PIECE = {
    k: { type: "king", color: "black" },
    q: { type: "queen", color: "black" },
    r: { type: "rook", color: "black" },
    b: { type: "bishop", color: "black" },
    n: { type: "knight", color: "black" },
    p: { type: "pawn", color: "black" },
    K: { type: "king", color: "white" },
    Q: { type: "queen", color: "white" },
    R: { type: "rook", color: "white" },
    B: { type: "bishop", color: "white" },
    N: { type: "knight", color: "white" },
    P: { type: "pawn", color: "white" },
};
export function parseFen(fen) {
    const parts = fen.trim().split(/\s+/);
    if (parts.length < 4)
        throw new Error(`Invalid FEN: ${fen}`);
    const [placement, active, castling, enPassant] = parts;
    const ranks = placement.split("/");
    if (ranks.length !== BOARD_SIZE)
        throw new Error(`Invalid FEN: ${fen}`);
    const board = [];
    for (const rank of ranks) {
        const row = [];
        for (const char of rank) {
            if (char >= "1" && char <= "8") {
                for (let i = 0; i < Number(char); i++)
                    row.push(null);
            }
            else {
                const found = FEN_PIECE[char];
                if (found === undefined)
                    throw new Error(`Invalid FEN: ${fen}`);
                row.push({ type: found.type, color: found.color });
            }
        }
        if (row.length !== BOARD_SIZE)
            throw new Error(`Invalid FEN: ${fen}`);
        board.push(row);
    }
    if (active !== "w" && active !== "b")
        throw new Error(`Invalid FEN: ${fen}`);
    if (!/^(-|[KQkq]+)$/.test(castling))
        throw new Error(`Invalid FEN: ${fen}`);
    const castlingRights = {
        whiteKingside: castling.includes("K"),
        whiteQueenside: castling.includes("Q"),
        blackKingside: castling.includes("k"),
        blackQueenside: castling.includes("q"),
    };
    return {
        board: board,
        turn: active === "w" ? "white" : "black",
        castlingRights,
        enPassantTarget: enPassant === "-" ? null : parseSquare(enPassant),
    };
}
