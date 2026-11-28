// REQ: validation_oracles - independent-oracle validation of move generation
// and FEN handling against https://chessprogramming.org/Perft_Results.
// Promotion-heavy depths differ from the standard full-promotion counts
// because our generator promotes to queen only (model.ts); both numbers are
// cited wherever they differ.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseFen } from "../src/analysis/fen.ts";
import { attackersOf } from "../src/analysis/attacks.ts";
import {
  allLegalMoves,
  applyMove,
  createInitialBoard,
  initialCastlingRights,
  isSquareAttacked,
  toFen,
} from "../src/model.ts";
import type { Board, CastlingRights, Color, Position } from "../src/model.ts";
import { updateCastlingRights } from "../src/controller.ts";

const STARTPOS = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const KIWI = "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1";
const POS3 = "8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1";
const POS4 = "r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1";
const POS5 = "rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8";
const POS6 = "r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 1";
const MANDATORY = "1rbr2k1/1ppqp3/p3n1pb/P3Pp1p/2QP1P2/B4NP1/3N3P/R4RK1 w - - 0 1";

function perft(
  board: Board,
  turn: Color,
  ep: Position | null,
  rights: CastlingRights | null,
  depth: number,
): number {
  if (depth === 0) return 1;
  let nodes = 0;
  const enemy: Color = turn === "white" ? "black" : "white";
  for (const m of allLegalMoves(board, turn, ep, rights)) {
    const next = applyMove(board, m.fromFile, m.fromRow, m.toFile, m.toRow, ep, rights);
    const moved = board[m.fromRow][m.fromFile];
    const doubled = moved?.type === "pawn" && Math.abs(m.toRow - m.fromRow) === 2;
    const nextEp = doubled ? { file: m.toFile, row: (m.fromRow + m.toRow) / 2 } : null;
    nodes += perft(
      next,
      enemy,
      nextEp,
      updateCastlingRights(rights, board, m.fromFile, m.fromRow, m.toFile, m.toRow),
      depth - 1,
    );
  }
  return nodes;
}

function count(fen: string, depth: number): number {
  const pos = parseFen(fen);
  return perft(pos.board, pos.turn, pos.enPassantTarget, pos.castlingRights, depth);
}

describe("perft node counts", () => {
  it("matches the start position", () => {
    assert.equal(count(STARTPOS, 1), 20);
    assert.equal(count(STARTPOS, 2), 400);
    assert.equal(count(STARTPOS, 3), 8902);
  });

  it("matches Kiwipete", () => {
    assert.equal(count(KIWI, 1), 48);
    assert.equal(count(KIWI, 2), 2039);
    assert.equal(count(KIWI, 3), 97862);
  });

  it("matches position 3", () => {
    assert.equal(count(POS3, 1), 14);
    assert.equal(count(POS3, 2), 191);
    assert.equal(count(POS3, 3), 2812);
    assert.equal(count(POS3, 4), 43238);
  });

  it("matches position 4 up to queen-only promotion", () => {
    assert.equal(count(POS4, 1), 6);
    // Standard d2 is 264: 12 promotion moves x 3 missing underpromotions.
    assert.equal(count(POS4, 2), 228);
  });

  it("matches position 5 up to queen-only promotion", () => {
    // Standard d1 is 44: d7xc8 counts 4 promotion choices, ours counts 1.
    assert.equal(count(POS5, 1), 41);
    // Standard d2 is 1486, same queen-only cause.
    assert.equal(count(POS5, 2), 1373);
  });

  it("matches position 6", () => {
    assert.equal(count(POS6, 1), 46);
    assert.equal(count(POS6, 2), 2079);
  });
});

describe("fen handling", () => {
  function epBoard(withHunter: boolean): Board {
    const board = Array.from({ length: 8 }, () =>
      Array.from({ length: 8 }, () => null),
    ) as Board;
    board[0][4] = { type: "king", color: "black" };
    board[7][4] = { type: "king", color: "white" };
    board[4][4] = { type: "pawn", color: "white" }; // e4, just double-stepped
    if (withHunter) board[4][3] = { type: "pawn", color: "black" }; // d4
    return board;
  }

  it("prints the passed-over square only when it can be captured", () => {
    const ep = { file: 4, row: 5 }; // e3
    assert.equal(
      toFen(epBoard(true), "black", null, ep),
      "4k3/8/8/8/3pP3/8/8/4K3 b - e3 0 1",
    );
    assert.equal(
      toFen(epBoard(false), "black", null, ep),
      "4k3/8/8/8/4P3/8/8/4K3 b - - 0 1",
    );
  });

  it("drops the flag when the corner rook is gone", () => {
    const board = createInitialBoard();
    board[7][0] = null; // a1 rook captured
    assert.equal(
      toFen(board, "white", initialCastlingRights(), null),
      "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/1NBQKBNR w Kkq - 0 1",
    );
  });
});

describe("attack agreement", () => {
  it("agrees between geometric attacks and the check primitive", () => {
    // REQ: validation_oracles - control 2: 4 FENs x 64 squares x 2 colors.
    for (const fen of [STARTPOS, KIWI, POS3, MANDATORY]) {
      const { board } = parseFen(fen);
      for (let row = 0; row < 8; row++) {
        for (let file = 0; file < 8; file++) {
          for (const color of ["white", "black"] as const) {
            const geometric = attackersOf(board, file, row, color).length > 0;
            assert.equal(
              isSquareAttacked(board, file, row, color),
              geometric,
              `${fen} ${file},${row} ${color}`,
            );
          }
        }
      }
    }
  });
});
