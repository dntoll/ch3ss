// REQ: engine_interface, computer_opponent - the existing js-chess-engine
// opponent behind the common Engine interface. It reports no evaluation
// and no human probabilities, so analyse returns the best move with null
// score and empty moveProbs. Synchronous and fast; the threaded variant
// lives in js_worker.ts.
import { engineChooseMove } from "../engine.ts";
import { parseEngineLevel } from "../option_parsers.ts";
import { parseFen } from "../analysis/fen.ts";
import { algebraic } from "../analysis/squares.ts";
import { isPromotionRank, toLan } from "./moves.ts";
import { EngineCancelledError } from "./types.ts";
import type {
  BestMoveResult,
  Engine,
  EngineAnalysis,
  EngineKind,
  EngineLimits,
  EngineMove,
} from "./types.ts";

export class JsChessEngine implements Engine {
  readonly kind: EngineKind = "js-chess-engine";
  private readonly defaultLevel: number;
  private nextId = 0;
  private disposed = false;

  constructor(defaultLevel = 3) {
    this.defaultLevel = defaultLevel;
  }

  async bestMove(fen: string, limits?: EngineLimits): Promise<BestMoveResult> {
    if (this.disposed) throw new EngineCancelledError("disposed");
    const { board, turn, castlingRights, enPassantTarget } = parseFen(fen);
    const move = engineChooseMove(
      board,
      turn,
      castlingRights,
      enPassantTarget,
      parseEngineLevel(limits?.level ?? this.defaultLevel),
    );
    const id = ++this.nextId;
    if (move === null) return { id, fen, move: null };
    const piece = board[move.fromRow][move.fromFile];
    const promotion =
      piece?.type === "pawn" && isPromotionRank(move.toRow, piece.color) ? "q" : undefined;
    const engineMove: EngineMove =
      promotion === undefined
        ? { from: algebraic(move.fromFile, move.fromRow), to: algebraic(move.toFile, move.toRow) }
        : {
            from: algebraic(move.fromFile, move.fromRow),
            to: algebraic(move.toFile, move.toRow),
            promotion,
          };
    return { id, fen, move: engineMove };
  }

  async analyse(fen: string, limits?: EngineLimits): Promise<EngineAnalysis> {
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

  stop(): void {
    // Nothing in flight: the computation is synchronous.
  }

  dispose(): void {
    this.disposed = true;
  }
}
