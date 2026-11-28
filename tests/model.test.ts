import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  BOARD_SIZE,
  applyMove,
  createInitialBoard,
  legalMoves,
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
    const moves = sortedMoves(legalMoves(board, 4, 4));
    assert.ok(!moves.includes("3,3"));
    assert.ok(moves.includes("4,3"));
    assert.equal(moves.length, 7);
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
