// REQ: engine_interface, computer_opponent - the existing js-chess-engine
// opponent behind the common Engine interface. It reports no evaluation
// and no human probabilities, so analyse returns the best move with null
// score and empty moveProbs. Synchronous and fast; the threaded variant
// lives in js_worker.ts.
import { engineChooseMove, parseEngineLevel } from "../engine.js";
import { parseFen } from "../analysis/fen.js";
import { algebraic } from "../analysis/squares.js";
import { isPromotionRank } from "./moves.js";
import { EngineCancelledError } from "./types.js";
export class JsChessEngine {
    constructor(defaultLevel = 3) {
        this.kind = "js-chess-engine";
        this.nextId = 0;
        this.disposed = false;
        this.defaultLevel = defaultLevel;
    }
    async bestMove(fen, limits) {
        if (this.disposed)
            throw new EngineCancelledError("disposed");
        const { board, turn, castlingRights, enPassantTarget } = parseFen(fen);
        const move = engineChooseMove(board, turn, castlingRights, enPassantTarget, parseEngineLevel(limits?.level ?? this.defaultLevel));
        const id = ++this.nextId;
        if (move === null)
            return { id, fen, move: null };
        const piece = board[move.fromRow][move.fromFile];
        const promotion = piece?.type === "pawn" && isPromotionRank(move.toRow, piece.color) ? "q" : undefined;
        const engineMove = promotion === undefined
            ? { from: algebraic(move.fromFile, move.fromRow), to: algebraic(move.toFile, move.toRow) }
            : {
                from: algebraic(move.fromFile, move.fromRow),
                to: algebraic(move.toFile, move.toRow),
                promotion,
            };
        return { id, fen, move: engineMove };
    }
    async analyse(fen, limits) {
        const { id, move } = await this.bestMove(fen, limits);
        return {
            id,
            fen,
            best: move,
            score: null,
            depth: null,
            pv: move === null ? [] : [move.from + move.to + (move.promotion ?? "")],
            moveProbs: [],
        };
    }
    stop() {
        // Nothing in flight: the computation is synchronous.
    }
    dispose() {
        this.disposed = true;
    }
}
