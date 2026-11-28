import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  BOARD_SIZE,
  allLegalMoves,
  applyMove,
  attackSquares,
  capturedSummary,
  controlCounts,
  createInitialBoard,
  gameStatus,
  initialCastlingRights,
  isInCheck,
  legalMoves,
  materialScore,
  toFen,
} from "../src/model.ts";
import type { Board } from "../src/model.ts";

// REQ: board_dimensions, starting_position
describe("initial board", () => {
  it("is 8x8", () => {
    const board = createInitialBoard();
    assert.equal(board.length, 8);
    for (const row of board) assert.equal(row.length, 8);
    assert.equal(BOARD_SIZE, 8);
  });

  it("holds 32 pieces, 16 per color", () => {
    const board = createInitialBoard();
    const pieces = board.flat().filter((s) => s !== null);
    assert.equal(pieces.length, 32);
    assert.equal(pieces.filter((p) => p.color === "white").length, 16);
    assert.equal(pieces.filter((p) => p.color === "black").length, 16);
  });

  it("places the black back rank on row 0", () => {
    const row = createInitialBoard()[0].map((s) => (s ? `${s.color}-${s.type}` : null));
    assert.deepEqual(row, [
      "black-rook",
      "black-knight",
      "black-bishop",
      "black-queen",
      "black-king",
      "black-bishop",
      "black-knight",
      "black-rook",
    ]);
  });

  it("places black pawns on row 1 and white pawns on row 6", () => {
    const board = createInitialBoard();
    for (const file of [0, 1, 2, 3, 4, 5, 6, 7]) {
      assert.deepEqual(board[1][file], { type: "pawn", color: "black" });
      assert.deepEqual(board[6][file], { type: "pawn", color: "white" });
    }
  });

  it("places the white back rank on row 7", () => {
    const row = createInitialBoard()[7].map((s) => (s ? `${s.color}-${s.type}` : null));
    assert.deepEqual(row, [
      "white-rook",
      "white-knight",
      "white-bishop",
      "white-queen",
      "white-king",
      "white-bishop",
      "white-knight",
      "white-rook",
    ]);
  });

  it("leaves the middle rows empty", () => {
    const board = createInitialBoard();
    for (const row of [2, 3, 4, 5]) {
      for (const file of [0, 1, 2, 3, 4, 5, 6, 7]) {
        assert.equal(board[row][file], null);
      }
    }
  });
});

// REQ: piece_moves
function emptyBoard(): Board {
  return Array.from({ length: BOARD_SIZE }, () => Array.from({ length: BOARD_SIZE }, () => null));
}

function sortedMoves(moves: { file: number; row: number }[]): string[] {
  return moves.map((m) => `${m.file},${m.row}`).sort();
}

describe("knight moves", () => {
  it("jumps to all 8 squares from the center", () => {
    const board = emptyBoard();
    board[4][3] = { type: "knight", color: "white" }; // d4
    assert.deepEqual(sortedMoves(legalMoves(board, 3, 4)), [
      "1,3",
      "1,5",
      "2,2",
      "2,6",
      "4,2",
      "4,6",
      "5,3",
      "5,5",
    ]);
  });

  it("is blocked by its own pieces but captures the enemy", () => {
    const board = emptyBoard();
    board[4][3] = { type: "knight", color: "white" };
    board[2][2] = { type: "pawn", color: "white" }; // c6: own piece
    board[2][4] = { type: "pawn", color: "black" }; // e6: enemy piece
    const moves = sortedMoves(legalMoves(board, 3, 4));
    assert.ok(!moves.includes("2,2"));
    assert.ok(moves.includes("4,2"));
    assert.equal(moves.length, 7);
  });

  it("is clipped at the corner", () => {
    const board = emptyBoard();
    board[7][1] = { type: "knight", color: "white" }; // b1
    assert.deepEqual(sortedMoves(legalMoves(board, 1, 7)), ["0,5", "2,5", "3,6"]);
  });
});

describe("sliding pieces", () => {
  it("slides the bishop until blocked, capturing the first enemy", () => {
    const board = emptyBoard();
    board[4][3] = { type: "bishop", color: "white" }; // d4
    board[2][1] = { type: "pawn", color: "white" }; // b6 own: blocks
    board[6][5] = { type: "pawn", color: "black" }; // f2 enemy: capturable
    const moves = sortedMoves(legalMoves(board, 3, 4));
    assert.ok(moves.includes("2,3")); // c5
    assert.ok(!moves.includes("1,2")); // b6 own
    assert.ok(moves.includes("5,6")); // f2 capture
    assert.ok(!moves.includes("6,7")); // g1 beyond capture
    assert.ok(moves.includes("0,7")); // a1 along the other diagonal
  });

  it("slides the rook along ranks and files", () => {
    const board = emptyBoard();
    board[4][3] = { type: "rook", color: "black" }; // d4
    board[4][3 + 2] = { type: "pawn", color: "black" }; // f4 own
    board[4][3 - 2] = { type: "pawn", color: "white" }; // b4 enemy
    const moves = sortedMoves(legalMoves(board, 3, 4));
    assert.ok(moves.includes("4,4")); // e4
    assert.ok(!moves.includes("5,4")); // f4 own
    assert.ok(moves.includes("1,4")); // b4 capture
    assert.ok(!moves.includes("0,4")); // a4 beyond capture
    assert.equal(moves.filter((m) => m.endsWith(",4")).length, 3);
    assert.equal(moves.filter((m) => m.startsWith("3,")).length, 7);
  });

  it("combines both for the queen", () => {
    const board = emptyBoard();
    board[4][3] = { type: "queen", color: "white" }; // d4
    assert.equal(legalMoves(board, 3, 4).length, 27);
  });
});

describe("king moves", () => {
  it("steps one square in every direction", () => {
    const board = emptyBoard();
    board[4][4] = { type: "king", color: "white" }; // e4
    assert.equal(legalMoves(board, 4, 4).length, 8);
  });

  it("never captures its own color", () => {
    const board = emptyBoard();
    board[4][4] = { type: "king", color: "white" };
    board[3][3] = { type: "pawn", color: "white" };
    board[3][4] = { type: "pawn", color: "black" };
    // The black pawn on e5 also attacks d4 and f4, so the king cannot
    // step there either.
    const moves = sortedMoves(legalMoves(board, 4, 4));
    assert.ok(!moves.includes("3,3"));
    assert.ok(moves.includes("4,3"));
    assert.deepEqual(moves, ["3,5", "4,3", "4,5", "5,3", "5,5"]);
  });
});

describe("pawn moves", () => {
  it("steps single or double from its starting rank when free", () => {
    const board = emptyBoard();
    board[6][4] = { type: "pawn", color: "white" }; // e2
    assert.deepEqual(sortedMoves(legalMoves(board, 4, 6)), ["4,4", "4,5"]);
  });

  it("steps only single once it has moved", () => {
    const board = emptyBoard();
    board[5][4] = { type: "pawn", color: "white" }; // e3
    assert.deepEqual(sortedMoves(legalMoves(board, 4, 5)), ["4,4"]);
  });

  it("is blocked straight ahead but still captures diagonally", () => {
    const board = emptyBoard();
    board[6][4] = { type: "pawn", color: "white" }; // e2
    board[5][4] = { type: "pawn", color: "black" }; // e3 blocks
    board[5][3] = { type: "pawn", color: "black" }; // d3 enemy
    board[5][5] = { type: "pawn", color: "white" }; // f3 own
    assert.deepEqual(sortedMoves(legalMoves(board, 4, 6)), ["3,5"]);
  });

  it("marches the black pawns downward", () => {
    const board = emptyBoard();
    board[1][4] = { type: "pawn", color: "black" }; // e7
    assert.deepEqual(sortedMoves(legalMoves(board, 4, 1)), ["4,2", "4,3"]);
  });

  it("has no moves on an empty square", () => {
    assert.deepEqual(legalMoves(emptyBoard(), 3, 4), []);
  });
});

// REQ: en_passant
describe("en passant", () => {
  it("lets a white pawn capture a double-stepped neighbor", () => {
    const board = emptyBoard();
    board[3][4] = { type: "pawn", color: "white" }; // e5
    board[3][3] = { type: "pawn", color: "black" }; // d5, just double-stepped
    const moves = legalMoves(board, 4, 3, { file: 3, row: 2 }); // d6
    assert.ok(moves.some((m) => m.file === 3 && m.row === 2));
  });

  it("lets a black pawn capture a double-stepped neighbor", () => {
    const board = emptyBoard();
    board[4][4] = { type: "pawn", color: "black" }; // e4
    board[4][3] = { type: "pawn", color: "white" }; // d4, just double-stepped
    const moves = legalMoves(board, 4, 4, { file: 3, row: 5 }); // d3
    assert.ok(moves.some((m) => m.file === 3 && m.row === 5));
  });

  it("is unavailable without a target square", () => {
    const board = emptyBoard();
    board[3][4] = { type: "pawn", color: "white" }; // e5
    board[3][3] = { type: "pawn", color: "black" }; // d5
    assert.ok(!legalMoves(board, 4, 3).some((m) => m.file === 3 && m.row === 2));
  });

  it("ignores a target square the pawn cannot reach", () => {
    const board = emptyBoard();
    board[3][4] = { type: "pawn", color: "white" }; // e5
    const moves = legalMoves(board, 4, 3, { file: 0, row: 2 }); // far away
    assert.ok(!moves.some((m) => m.file === 0 && m.row === 2));
  });

  it("removes the double-stepped pawn on capture", () => {
    const board = emptyBoard();
    board[3][4] = { type: "pawn", color: "white" }; // e5
    board[3][3] = { type: "pawn", color: "black" }; // d5
    const next = applyMove(board, 4, 3, 3, 2, { file: 3, row: 2 });
    assert.deepEqual(next[2][3], { type: "pawn", color: "white" });
    assert.equal(next[3][3], null);
    assert.equal(next[3][4], null);
  });

  it("rejects an en passant capture once the target has expired", () => {
    const board = emptyBoard();
    board[3][4] = { type: "pawn", color: "white" }; // e5
    board[3][3] = { type: "pawn", color: "black" }; // d5
    assert.throws(() => applyMove(board, 4, 3, 3, 2));
  });
});

// REQ: game_end
describe("check", () => {
  it("spots a queen giving check along the file", () => {
    const board = emptyBoard();
    board[7][4] = { type: "king", color: "white" }; // e1
    board[6][4] = { type: "queen", color: "black" }; // e2
    assert.equal(isInCheck(board, "white"), true);
    assert.equal(isInCheck(board, "black"), false);
  });

  it("spots knight and pawn checks", () => {
    const knightBoard = emptyBoard();
    knightBoard[7][4] = { type: "king", color: "white" }; // e1
    knightBoard[5][3] = { type: "knight", color: "black" }; // d3 attacks e1
    assert.equal(isInCheck(knightBoard, "white"), true);
    const pawnBoard = emptyBoard();
    pawnBoard[7][4] = { type: "king", color: "white" }; // e1
    pawnBoard[6][3] = { type: "pawn", color: "black" }; // d2 attacks e1
    assert.equal(isInCheck(pawnBoard, "white"), true);
  });

  it("is not check when a piece blocks the line", () => {
    const board = emptyBoard();
    board[7][4] = { type: "king", color: "white" }; // e1
    board[0][4] = { type: "queen", color: "black" }; // e8
    board[6][4] = { type: "pawn", color: "white" }; // e2 blocks
    assert.equal(isInCheck(board, "white"), false);
    board[6][4] = null;
    assert.equal(isInCheck(board, "white"), true);
  });
});

// REQ: piece_moves
describe("king safety", () => {
  it("pins a piece to the king: the rook holds the file or moves away", () => {
    const board = emptyBoard();
    board[7][4] = { type: "king", color: "white" }; // e1
    board[6][4] = { type: "rook", color: "white" }; // e2
    board[0][4] = { type: "rook", color: "black" }; // e8
    assert.deepEqual(sortedMoves(legalMoves(board, 4, 6)), [
      "4,0",
      "4,1",
      "4,2",
      "4,3",
      "4,4",
      "4,5",
    ]);
  });

  it("forbids the king from stepping into check", () => {
    const board = emptyBoard();
    board[7][4] = { type: "king", color: "white" }; // e1
    board[0][4] = { type: "rook", color: "black" }; // e8 covers the e-file
    assert.deepEqual(sortedMoves(legalMoves(board, 4, 7)), ["3,6", "3,7", "5,6", "5,7"]);
  });

  it("lets the king take an undefended checker", () => {
    const board = emptyBoard();
    board[7][4] = { type: "king", color: "white" }; // e1
    board[6][4] = { type: "rook", color: "black" }; // e2 gives check
    assert.deepEqual(sortedMoves(legalMoves(board, 4, 7)), ["3,7", "4,6", "5,7"]);
  });
});

// REQ: piece_moves
describe("castling", () => {
  function castlingBoard(): Board {
    const board = emptyBoard();
    board[7][4] = { type: "king", color: "white" }; // e1
    board[7][7] = { type: "rook", color: "white" }; // h1
    board[7][0] = { type: "rook", color: "white" }; // a1
    board[0][4] = { type: "king", color: "black" }; // e8
    return board;
  }

  it("offers both sides when the path is clear", () => {
    const moves = sortedMoves(legalMoves(castlingBoard(), 4, 7, null, initialCastlingRights()));
    assert.ok(moves.includes("6,7")); // O-O lands on g1
    assert.ok(moves.includes("2,7")); // O-O-O lands on c1
  });

  it("needs the squares between king and rook to be empty", () => {
    const board = castlingBoard();
    board[7][5] = { type: "bishop", color: "white" }; // f1 blocks kingside
    board[7][3] = { type: "queen", color: "white" }; // d1 blocks queenside
    const moves = sortedMoves(legalMoves(board, 4, 7, null, initialCastlingRights()));
    assert.ok(!moves.includes("6,7"));
    assert.ok(!moves.includes("2,7"));
  });

  it("refuses while in check or crossing an attacked square", () => {
    const transit = castlingBoard();
    transit[0][5] = { type: "rook", color: "black" }; // Rf8 attacks f1
    const transitMoves = sortedMoves(legalMoves(transit, 4, 7, null, initialCastlingRights()));
    assert.ok(!transitMoves.includes("6,7"));
    assert.ok(transitMoves.includes("2,7"));
    const checked = castlingBoard();
    checked[6][4] = { type: "queen", color: "black" }; // Qe2 gives check
    const checkedMoves = sortedMoves(legalMoves(checked, 4, 7, null, initialCastlingRights()));
    assert.ok(!checkedMoves.includes("6,7"));
    assert.ok(!checkedMoves.includes("2,7"));
  });

  it("needs an unmoved rook still on its corner", () => {
    const board = castlingBoard();
    board[7][7] = null; // h1 rook was captured
    const moves = sortedMoves(legalMoves(board, 4, 7, null, initialCastlingRights()));
    assert.ok(!moves.includes("6,7"));
    assert.ok(moves.includes("2,7"));
    const lost = { ...initialCastlingRights(), whiteKingside: false };
    const lostMoves = sortedMoves(legalMoves(castlingBoard(), 4, 7, null, lost));
    assert.ok(!lostMoves.includes("6,7"));
    assert.ok(lostMoves.includes("2,7"));
  });

  it("moves the rook next to the king", () => {
    const rights = initialCastlingRights();
    const kingside = applyMove(castlingBoard(), 4, 7, 6, 7, null, rights);
    assert.deepEqual(kingside[7][6], { type: "king", color: "white" });
    assert.deepEqual(kingside[7][5], { type: "rook", color: "white" });
    assert.equal(kingside[7][7], null);
    assert.equal(kingside[7][4], null);
    const queenside = applyMove(castlingBoard(), 4, 7, 2, 7, null, rights);
    assert.deepEqual(queenside[7][2], { type: "king", color: "white" });
    assert.deepEqual(queenside[7][3], { type: "rook", color: "white" });
    assert.equal(queenside[7][0], null);
    assert.equal(queenside[7][4], null);
  });
});

// REQ: control_hints
describe("attack squares", () => {
  it("lists knight jumps and pawn diagonals", () => {
    const knightBoard = emptyBoard();
    knightBoard[4][4] = { type: "knight", color: "white" }; // e4
    assert.deepEqual(sortedMoves(attackSquares(knightBoard, 4, 4)), [
      "2,3",
      "2,5",
      "3,2",
      "3,6",
      "5,2",
      "5,6",
      "6,3",
      "6,5",
    ]);
    const pawnBoard = emptyBoard();
    pawnBoard[6][4] = { type: "pawn", color: "white" }; // e2
    assert.deepEqual(sortedMoves(attackSquares(pawnBoard, 4, 6)), ["3,5", "5,5"]);
  });

  it("slides through to the first blocker, including it", () => {
    const board = emptyBoard();
    board[7][0] = { type: "rook", color: "white" }; // a1
    board[5][0] = { type: "pawn", color: "white" }; // a3 own
    board[7][1] = { type: "pawn", color: "black" }; // b1 enemy
    assert.deepEqual(sortedMoves(attackSquares(board, 0, 7)), ["0,5", "0,6", "1,7"]);
  });
});

// REQ: computer_opponent
describe("all legal moves", () => {
  it("lists every white opening move", () => {
    const moves = allLegalMoves(createInitialBoard(), "white");
    assert.equal(moves.length, 20);
    for (const move of moves) {
      assert.ok(move.fromRow === 6 || move.fromRow === 7);
    }
  });

  it("returns no moves for the checkmated side", () => {
    let board = createInitialBoard();
    board = applyMove(board, 5, 6, 5, 5); // f2-f3
    board = applyMove(board, 4, 1, 4, 3); // e7-e5
    board = applyMove(board, 6, 6, 6, 4); // g2-g4
    board = applyMove(board, 3, 0, 7, 4); // Qd8-h4#
    assert.deepEqual(allLegalMoves(board, "white"), []);
    assert.ok(allLegalMoves(board, "black").length > 0);
  });
});

// REQ: game_end
describe("game outcome", () => {
  it("reports a fresh game as playing with no check", () => {
    assert.deepEqual(gameStatus(createInitialBoard(), "white"), {
      outcome: "playing",
      inCheck: false,
    });
  });

  it("detects fool's mate", () => {
    let board = createInitialBoard();
    board = applyMove(board, 5, 6, 5, 5); // f2-f3
    board = applyMove(board, 4, 1, 4, 3); // e7-e5
    board = applyMove(board, 6, 6, 6, 4); // g2-g4
    board = applyMove(board, 3, 0, 7, 4); // Qd8-h4#
    assert.deepEqual(gameStatus(board, "white"), { outcome: "checkmate", inCheck: true });
  });

  it("detects stalemate", () => {
    const board = emptyBoard();
    board[0][7] = { type: "king", color: "black" }; // h8
    board[1][5] = { type: "queen", color: "white" }; // f7
    board[2][4] = { type: "king", color: "white" }; // e6
    assert.deepEqual(gameStatus(board, "black"), { outcome: "stalemate", inCheck: false });
  });

  it("reports check with an escape as still playing", () => {
    const board = emptyBoard();
    board[7][4] = { type: "king", color: "white" }; // e1
    board[6][4] = { type: "queen", color: "black" }; // e2, undefended
    assert.deepEqual(gameStatus(board, "white"), { outcome: "playing", inCheck: true });
  });
});

// REQ: captured_pieces
describe("captured pieces", () => {
  it("reports nothing captured at the start", () => {
    assert.deepEqual(capturedSummary(createInitialBoard()), {
      white: [],
      black: [],
      whiteScore: 0,
      blackScore: 0,
      lead: 0,
    });
  });

  it("lists a captured pawn after exd5", () => {
    let board = createInitialBoard();
    board = applyMove(board, 4, 6, 4, 4); // e2-e4
    board = applyMove(board, 3, 1, 3, 3); // d7-d5
    board = applyMove(board, 4, 4, 3, 3); // exd5
    const summary = capturedSummary(board);
    assert.deepEqual(summary.white, ["pawn"]);
    assert.deepEqual(summary.black, []);
    assert.equal(summary.whiteScore, 1);
    assert.equal(summary.blackScore, 0);
    assert.equal(summary.lead, 1);
  });

  it("scores the pieces by standard values", () => {
    assert.equal(materialScore([]), 0);
    assert.equal(materialScore(["pawn"]), 1);
    assert.equal(materialScore(["knight", "bishop"]), 6);
    assert.equal(materialScore(["rook", "queen"]), 14);
  });

  it("counts a promotion without phantom captures", () => {
    const board = createInitialBoard();
    board[1][0] = null; // black a-pawn gone
    board[0][0] = null; // black a-rook gone
    board[6][0] = null; // white a-pawn leaves a2
    board[1][0] = { type: "pawn", color: "white" }; // ... for a7
    const promoted = applyMove(board, 0, 1, 0, 0); // axa8=Q
    assert.deepEqual(promoted[0][0], { type: "queen", color: "white" });
    const summary = capturedSummary(promoted);
    assert.deepEqual(summary.white, ["rook", "pawn"]);
    assert.deepEqual(summary.black, []);
    assert.equal(summary.lead, 6);
  });

  it("clamps extra queens instead of counting negative captures", () => {
    const board = createInitialBoard();
    board[5][4] = { type: "queen", color: "black" }; // e3: a second black queen
    const summary = capturedSummary(board);
    assert.deepEqual(summary.white, []);
    assert.deepEqual(summary.black, []);
    assert.equal(summary.lead, 0);
  });
});

// REQ: control_hints
describe("control counts", () => {
  it("counts pawn attacks on the starting position", () => {
    const { white, black } = controlCounts(createInitialBoard());
    assert.equal(white[5][3], 2); // d3 attacked by the c2 and e2 pawns
    assert.equal(black[2][4], 2); // e6 attacked by the d7 and f7 pawns
    assert.equal(white[4][4], 0); // e4 attacked by nothing yet
    assert.equal(black[4][4], 0);
  });

  it("adds up multiple attackers on one square", () => {
    const board = emptyBoard();
    board[5][2] = { type: "knight", color: "white" }; // c3
    board[5][4] = { type: "knight", color: "white" }; // e3
    const { white } = controlCounts(board);
    assert.equal(white[3][3], 2); // d5 attacked by both knights
  });

  it("slides attacks through to the first blocker", () => {
    const board = emptyBoard();
    board[0][4] = { type: "rook", color: "black" }; // e8
    const { black, white } = controlCounts(board);
    assert.equal(black[4][4], 1); // e4 in the rook's line
    assert.equal(black[0][4], 0); // the rook does not attack its own square
    assert.deepEqual(white.flat().every((count) => count === 0), true);
  });
});

// REQ: computer_opponent
describe("FEN export", () => {
  it("exports the starting position", () => {
    assert.equal(
      toFen(createInitialBoard(), "white", initialCastlingRights(), null),
      "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
    );
  });

  it("exports the side to move and an en passant square", () => {
    const board = emptyBoard();
    board[3][4] = { type: "pawn", color: "white" }; // e5
    board[3][3] = { type: "pawn", color: "black" }; // d5
    assert.equal(
      toFen(board, "white", null, { file: 3, row: 2 }),
      "8/8/8/3pP3/8/8/8/8 w - d6 0 1",
    );
  });

  it("omits an en passant square nobody can take", () => {
    const board = emptyBoard();
    board[4][4] = { type: "pawn", color: "white" }; // e4
    assert.equal(toFen(board, "black", null, { file: 4, row: 5 }), "8/8/8/8/4P3/8/8/8 b - - 0 1");
  });

  it("drops castling rights without a corner rook", () => {
    const board = createInitialBoard();
    board[7][7] = null; // h1 rook gone
    assert.equal(
      toFen(board, "white", initialCastlingRights(), null),
      "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBN1 w Qkq - 0 1",
    );
  });
});

describe("applyMove", () => {
  it("moves the piece and leaves its origin empty", () => {
    const board = createInitialBoard();
    const next = applyMove(board, 4, 6, 4, 4); // e2-e4
    assert.equal(next[6][4], null);
    assert.deepEqual(next[4][4], { type: "pawn", color: "white" });
  });

  it("captures the enemy on the target square", () => {
    const board = emptyBoard();
    board[4][3] = { type: "bishop", color: "white" };
    board[6][5] = { type: "pawn", color: "black" };
    const next = applyMove(board, 3, 4, 5, 6);
    assert.deepEqual(next[6][5], { type: "bishop", color: "white" });
    assert.equal(next[4][3], null);
  });

  it("promotes a pawn reaching the far rank to a queen", () => {
    const white = emptyBoard();
    white[1][0] = { type: "pawn", color: "white" }; // a7
    assert.deepEqual(applyMove(white, 0, 1, 0, 0)[0][0], { type: "queen", color: "white" });
    const black = emptyBoard();
    black[6][0] = { type: "pawn", color: "black" }; // a2
    assert.deepEqual(applyMove(black, 0, 6, 0, 7)[7][0], { type: "queen", color: "black" });
  });

  it("rejects illegal targets and keeps the original board untouched", () => {
    const board = createInitialBoard();
    const snapshot = JSON.stringify(board);
    assert.throws(() => applyMove(board, 4, 6, 5, 6)); // e2-f2 sideways
    assert.throws(() => applyMove(board, 0, 6, 0, 3)); // a2-a5 triple
    assert.equal(JSON.stringify(board), snapshot);
  });
});
