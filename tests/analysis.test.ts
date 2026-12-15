// REQ: smart_analysis
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseFen } from "../src/analysis/fen.ts";
import { algebraic, lineSquares, parseSquare } from "../src/analysis/squares.ts";
import { toSan } from "../src/analysis/san.ts";
import { attackersOf, buildAttackMap } from "../src/analysis/attacks.ts";
import { effectiveAttackers } from "../src/analysis/effective.ts";
import { seeValue } from "../src/analysis/see.ts";
import { controlOf } from "../src/analysis/control.ts";
import { findHanging } from "../src/analysis/hanging.ts";
import { findThreats } from "../src/analysis/threats.ts";
import { findOverloaded } from "../src/analysis/overload.ts";
import { analyzePosition } from "../src/analysis/analyze.ts";
import { diffAllMoves, diffMove } from "../src/analysis/diff.ts";
import { findPins } from "../src/analysis/pins.ts";
import { findXrays } from "../src/analysis/xray.ts";
import { applyMove, createInitialBoard, isInCheck, legalMoves, toFen } from "../src/model.ts";
import type { Board } from "../src/model.ts";

const MANDATORY = "1rbr2k1/1ppqp3/p3n1pb/P3Pp1p/2QP1P2/B4NP1/3N3P/R4RK1 w - - 0 1";
// Canonical perft positions: https://chessprogramming.org/Perft_Results
const POS4 = "r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1";
const POS5 = "rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8";

function emptyBoard(): Board {
  return Array.from({ length: 8 }, () => Array.from({ length: 8 }, () => null));
}

function san(
  board: Board,
  fromFile: number,
  fromRow: number,
  toFile: number,
  toRow: number,
  enPassantTarget: { file: number; row: number } | null = null,
  castlingRights: {
    whiteKingside: boolean;
    whiteQueenside: boolean;
    blackKingside: boolean;
    blackQueenside: boolean;
  } | null = null,
): string {
  return toSan(board, { fromFile, fromRow, toFile, toRow }, enPassantTarget, castlingRights);
}

describe("fen", () => {
  it("parses the starting position", () => {
    const pos = parseFen("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1");
    assert.equal(pos.turn, "white");
    assert.deepEqual(pos.castlingRights, {
      whiteKingside: true,
      whiteQueenside: true,
      blackKingside: true,
      blackQueenside: true,
    });
    assert.equal(pos.enPassantTarget, null);
    assert.deepEqual(pos.board[0][4], { type: "king", color: "black" });
    assert.deepEqual(pos.board[7][4], { type: "king", color: "white" });
  });

  it("parses the mandatory analysis position", () => {
    const pos = parseFen(MANDATORY);
    assert.equal(pos.turn, "white");
    assert.deepEqual(pos.board[2][4], { type: "knight", color: "black" }); // e6
    assert.deepEqual(pos.board[4][2], { type: "queen", color: "white" }); // c4
    assert.deepEqual(pos.board[0][6], { type: "king", color: "black" }); // g8
    assert.deepEqual(pos.castlingRights, {
      whiteKingside: false,
      whiteQueenside: false,
      blackKingside: false,
      blackQueenside: false,
    });
  });

  it("parses en passant squares and missing castling rights", () => {
    const pos = parseFen("rnbqkbnr/ppp1pppp/8/3pP3/8/8/PPPP1PPP/RNBQKBNR w KQkq d6 0 1");
    assert.deepEqual(pos.enPassantTarget, { file: 3, row: 2 });
  });

  it("drops en passant squares nobody can capture", () => {
    const pos = parseFen("rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1");
    assert.equal(toFen(pos.board, pos.turn, pos.castlingRights, pos.enPassantTarget), "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1");
  });

  it("round-trips through our own FEN writer", () => {
    const fen = "8/8/8/3pP3/8/8/8/8 w - d6 0 1";
    const pos = parseFen(fen);
    assert.equal(toFen(pos.board, pos.turn, pos.castlingRights, pos.enPassantTarget), fen);
  });
});

describe("squares", () => {
  it("converts between coordinates and algebraic names", () => {
    assert.equal(algebraic(0, 7), "a1");
    assert.equal(algebraic(7, 0), "h8");
    assert.deepEqual(parseSquare("a1"), { file: 0, row: 7 });
    assert.deepEqual(parseSquare("h8"), { file: 7, row: 0 });
  });

  it("lists squares strictly between two aligned squares", () => {
    assert.deepEqual(lineSquares({ file: 2, row: 4 }, { file: 6, row: 0 }), [
      { file: 3, row: 3 },
      { file: 4, row: 2 },
      { file: 5, row: 1 },
    ]);
    assert.deepEqual(lineSquares({ file: 3, row: 1 }, { file: 3, row: 4 }), [
      { file: 3, row: 2 },
      { file: 3, row: 3 },
    ]);
    assert.deepEqual(lineSquares({ file: 4, row: 4 }, { file: 2, row: 5 }), []);
  });
});

describe("attacks", () => {
  const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

  it("lists geometric attackers including own-occupied squares", () => {
    const board = parseFen(START).board;
    const d3 = attackersOf(board, 3, 5, "white").map(
      (a) => `${a.piece}@${algebraic(a.from.file, a.from.row)}`,
    );
    assert.deepEqual(d3.sort(), ["pawn@c2", "pawn@e2"]);
    assert.deepEqual(attackersOf(board, 4, 4, "white"), []);
  });

  it("builds a full attack map in one sweep", () => {
    const board = parseFen(START).board;
    const map = buildAttackMap(board);
    assert.equal(map.white[5][3].length, 2); // d3
    assert.equal(map.black[2][4].length, 2); // e6
    assert.equal(map.white[4][4].length, 0); // e4
  });
});

describe("pins", () => {
  const MANDATORY = "1rbr2k1/1ppqp3/p3n1pb/P3Pp1p/2QP1P2/B4NP1/3N3P/R4RK1 w - - 0 1";

  it("finds the absolute pin along the diagonal", () => {
    const board = parseFen(MANDATORY).board;
    const pins = findPins(board, "black");
    const e6 = pins.find((p) => p.pinned.file === 4 && p.pinned.row === 2);
    assert.deepEqual(e6, {
      pinned: { file: 4, row: 2 },
      pinner: { file: 2, row: 4 },
      target: { file: 6, row: 0 },
      line: [
        { file: 2, row: 4 },
        { file: 3, row: 3 },
        { file: 4, row: 2 },
        { file: 5, row: 1 },
        { file: 6, row: 0 },
      ],
      absolute: true,
    });
  });

  it("finds relative pins against higher-value pieces", () => {
    const board = emptyBoard();
    board[7][4] = { type: "king", color: "white" }; // Ke1
    board[0][0] = { type: "king", color: "black" }; // Ka8
    board[6][4] = { type: "queen", color: "white" }; // Qe2
    board[5][4] = { type: "rook", color: "white" }; // Re3 pinned to the queen
    board[1][4] = { type: "rook", color: "black" }; // Re7 pins down the file
    const pins = findPins(board, "white");
    assert.equal(pins.length, 1);
    assert.deepEqual(pins[0], {
      pinned: { file: 4, row: 5 },
      pinner: { file: 4, row: 1 },
      target: { file: 4, row: 6 },
      line: [
        { file: 4, row: 1 },
        { file: 4, row: 2 },
        { file: 4, row: 3 },
        { file: 4, row: 4 },
        { file: 4, row: 5 },
        { file: 4, row: 6 },
      ],
      absolute: false,
    });
  });

  it("reports no pins in the starting position", () => {
    const board = parseFen("rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 1").board;
    void board;
    const start = parseFen("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1").board;
    assert.deepEqual(findPins(start, "white"), []);
    assert.deepEqual(findPins(start, "black"), []);
  });

  it("keeps every absolutely pinned piece on its pin line across perft positions", () => {
    // REQ: validation_oracles - control 3: removal-oracle invariant over
    // startpos, Kiwipete, positions 3-6 and the mandatory FEN. Relative pins
    // may legally leave their line, so only absolute pins are constrained.
    const fens = [
      "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
      "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1",
      "8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1",
      POS4,
      POS5,
      "r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 1",
      MANDATORY,
    ];
    for (const fen of fens) {
      const pos = parseFen(fen);
      for (const color of ["white", "black"] as const) {
        for (const pin of findPins(pos.board, color).filter((p) => p.absolute)) {
          const onLine = new Set(pin.line.map((s) => `${s.file},${s.row}`));
          const moves = legalMoves(
            pos.board,
            pin.pinned.file,
            pin.pinned.row,
            pos.enPassantTarget,
            pos.castlingRights,
          );
          for (const m of moves) {
            assert.ok(onLine.has(`${m.file},${m.row}`), `${fen} ${color} pin ${m.file},${m.row} off line`);
          }
        }
      }
    }
  });
});

describe("xray", () => {
  it("finds sliders behind their own blockers", () => {
    const board = emptyBoard();
    board[7][3] = { type: "queen", color: "white" }; // Qd1
    board[6][3] = { type: "pawn", color: "white" }; // d2 blocks
    board[0][4] = { type: "king", color: "black" }; // Ke8
    board[7][4] = { type: "king", color: "white" }; // Ke1
    const xrays = findXrays(board, "white");
    const toD5 = xrays.filter((x) => x.target.file === 3 && x.target.row === 3);
    assert.ok(toD5.length > 0);
    assert.deepEqual(toD5[0], {
      slider: { file: 3, row: 7 },
      blocker: { file: 3, row: 6 },
      target: { file: 3, row: 3 },
    });
  });

  it("stops xrays at the second blocker", () => {
    const board = emptyBoard();
    board[7][0] = { type: "rook", color: "white" }; // Ra1
    board[6][0] = { type: "pawn", color: "white" }; // a2 blocks
    board[5][0] = { type: "pawn", color: "white" }; // a3 blocks again
    board[0][7] = { type: "king", color: "black" }; // Kh8
    board[6][7] = { type: "king", color: "white" }; // Kh2
    const xrays = findXrays(board, "white");
    const fromA1 = xrays.filter((x) => x.slider.file === 0 && x.slider.row === 7);
    assert.deepEqual(
      fromA1.map((x) => algebraic(x.target.file, x.target.row)),
      ["a3"],
    );
  });
});

describe("effective", () => {
  it("drops the pinned knight on f4 but keeps the bishop", () => {
    const board = parseFen(MANDATORY).board;
    const raw = attackersOf(board, 5, 4, "black").map((a) => a.piece).sort();
    assert.deepEqual(raw, ["bishop", "knight"]);
    const effective = effectiveAttackers(board, 5, 4, "black");
    assert.equal(effective.length, 1);
    assert.equal(effective[0].piece, "bishop");
    assert.deepEqual(effective[0].from, { file: 7, row: 2 });
  });

  it("counts one black attacker and two white defenders on d4", () => {
    const board = parseFen(MANDATORY).board;
    const black = effectiveAttackers(board, 3, 4, "black");
    assert.equal(black.length, 1);
    assert.equal(black[0].piece, "queen");
    const white = effectiveAttackers(board, 3, 4, "white").map((a) => a.piece).sort();
    assert.deepEqual(white, ["knight", "queen"]);
  });

  it("leaves the doubled rook to the x-ray report, not the count", () => {
    const board = emptyBoard();
    board[7][4] = { type: "king", color: "white" };
    board[0][4] = { type: "king", color: "black" };
    board[7][0] = { type: "rook", color: "white" }; // Ra1
    board[6][0] = { type: "rook", color: "white" }; // Ra2 blocks the file
    const direct = attackersOf(board, 0, 2, "white"); // a6
    assert.equal(direct.length, 1);
    // The battery is an x-ray (tested in xray), not a second static attacker:
    // d4-style counts stay with the piece in front, per the mandatory FEN.
    assert.equal(effectiveAttackers(board, 0, 2, "white").length, 1);
    assert.ok(findXrays(board, "white").some((x) => x.target.file === 0 && x.target.row === 2));
  });

  it("bars the king from capturing a defended square", () => {
    const board = emptyBoard();
    board[7][4] = { type: "king", color: "white" }; // Ke1
    board[6][4] = { type: "rook", color: "black" }; // Re2
    board[4][2] = { type: "bishop", color: "black" }; // Bc4 defends e2
    board[0][7] = { type: "king", color: "black" }; // Kh8
    const raw = attackersOf(board, 4, 6, "white");
    assert.ok(raw.some((a) => a.piece === "king"));
    assert.deepEqual(effectiveAttackers(board, 4, 6, "white"), []);
  });
});

describe("see", () => {
  it("gives black a negative SEE for Bxf4 because of gxf4", () => {
    const board = parseFen(MANDATORY).board;
    assert.equal(seeValue(board, 5, 4, "black"), -2);
  });

  it("stops the exchange early when recapturing loses", () => {
    const board = emptyBoard();
    board[7][4] = { type: "king", color: "white" }; // Ke1
    board[0][4] = { type: "king", color: "black" }; // Ke8
    board[5][2] = { type: "knight", color: "white" }; // Nc3
    board[4][3] = { type: "rook", color: "white" }; // Rd4 backs the knight
    board[3][3] = { type: "pawn", color: "black" }; // Pd5
    board[0][3] = { type: "queen", color: "black" }; // Qd8
    // Nxd5 wins the pawn; Qxd5 would hang the queen to Rxd5, so black stops.
    assert.equal(seeValue(board, 3, 3, "white"), 1);
  });

  it("lets the king recapture when the first capturer vacates the only defense", () => {
    // REQ: validation_oracles - oracle class (a): pos5 Bxf7, Kxf7 is legal
    // because the c4 bishop stops defending f7 once it moves there (was +1).
    const board = parseFen(POS5).board;
    assert.equal(seeValue(board, 5, 1, "white"), -2);
  });

  it("lets the king recapture the queen on d1", () => {
    // REQ: validation_oracles - oracle class (a): pos5 black Nxd1, Kxd1 is
    // legal (was 9).
    const board = parseFen(POS5).board;
    assert.equal(seeValue(board, 3, 7, "black"), 6);
  });
});

describe("control", () => {
  it("reports effective counts and the winner on d4", () => {
    const board = parseFen(MANDATORY).board;
    // 2 white defenders beat 1 black attacker, yet neither side can
    // profitably capture a pawn placed there (Nxd4 Qxd4 Qxd4 Rxd4 loses 2),
    // so the SEE verdict is contested.
    assert.deepEqual(controlOf(board, 3, 4), {
      square: "d4",
      white: 2,
      black: 1,
      winner: "none",
    });
  });

  it("names a decisive winner when only one side can profit", () => {
    const board = emptyBoard();
    board[7][1] = { type: "king", color: "white" }; // Kb1
    board[0][6] = { type: "king", color: "black" }; // Kg8
    board[7][0] = { type: "rook", color: "white" }; // Ra1
    board[0][7] = { type: "rook", color: "black" }; // Rh8
    assert.deepEqual(controlOf(board, 0, 3), {
      square: "a5",
      white: 1,
      black: 0,
      winner: "white",
    });
    assert.deepEqual(controlOf(board, 7, 4), {
      square: "h4",
      white: 0,
      black: 1,
      winner: "black",
    });
  });
});

describe("hanging", () => {
  it("flags an undefended pawn attacked with a winning SEE", () => {
    const board = emptyBoard();
    board[7][4] = { type: "king", color: "white" }; // Ke1
    board[0][0] = { type: "king", color: "black" }; // Ka8
    board[4][3] = { type: "pawn", color: "white" }; // Pd4
    board[1][3] = { type: "queen", color: "black" }; // Qd7
    assert.deepEqual(
      findHanging(board, "white").map((s) => algebraic(s.file, s.row)),
      ["d4"],
    );
    assert.deepEqual(findHanging(board, "black"), []);
  });

  it("does not flag f4 in the mandatory position", () => {
    const board = parseFen(MANDATORY).board;
    const hanging = findHanging(board, "white").map((s) => algebraic(s.file, s.row));
    assert.ok(!hanging.includes("f4"));
  });

  it("does not flag an equal trade as hanging", () => {
    const board = emptyBoard();
    board[7][4] = { type: "king", color: "white" }; // Ke1
    board[0][0] = { type: "king", color: "black" }; // Ka8
    board[4][3] = { type: "pawn", color: "white" }; // Pd4
    board[5][2] = { type: "pawn", color: "white" }; // Pc3
    board[3][4] = { type: "pawn", color: "black" }; // Pe5
    // exd4 cxd4 nets nothing, so d4 hangs for neither side.
    assert.deepEqual(
      findHanging(board, "white").map((s) => algebraic(s.file, s.row)),
      [],
    );
  });
});

describe("threats", () => {
  it("finds mate in 1 with check and mate lists", () => {
    const board = parseFen("k7/8/1QK5/8/8/8/8/8 w - - 0 1").board;
    const threats = findThreats(board, "white", null, null);
    assert.ok(threats.mateIn1.includes("Qb7#"));
    assert.ok(threats.checks.includes("Qb7#"));
  });

  it("gives black Qxd4+ after white plays Ng5", () => {
    const pos = parseFen(MANDATORY);
    const after = applyMove(pos.board, 5, 5, 6, 3); // Nf3-g5
    const threats = findThreats(after, "black", null, null);
    assert.ok(threats.checks.includes("Qxd4+"));
  });
});

describe("oracle contracts", () => {
  it("excludes the relatively pinned pawn though dxc8 is legal", () => {
    // REQ: validation_oracles - oracle class (b): relative pins count only
    // along their line by design, while legalMoves allows them (king safe).
    const pos = parseFen(POS5);
    const moves = legalMoves(pos.board, 3, 1, pos.enPassantTarget, pos.castlingRights);
    assert.ok(moves.some((m) => m.file === 2 && m.row === 0));
    assert.deepEqual(effectiveAttackers(pos.board, 2, 0, "white"), []);
  });

  it("lists static attackers in check positions without legality filtering", () => {
    // REQ: validation_oracles - documented scope: control pools are
    // turn-agnostic; pos4 white is in check from Bb6, yet Bb4 still counts.
    const pos = parseFen(POS4);
    assert.equal(isInCheck(pos.board, "white"), true);
    const a5 = effectiveAttackers(pos.board, 0, 3, "white");
    assert.ok(a5.some((a) => a.from.file === 1 && a.from.row === 4));
    const bb4 = legalMoves(pos.board, 1, 4, pos.enPassantTarget, pos.castlingRights);
    assert.deepEqual(
      bb4.map((m) => `${m.file},${m.row}`),
      ["2,3"],
    );
  });

  it("reports the Qd7-Ne6 battery while its removal exposes check", () => {
    // REQ: validation_oracles - the x-ray is real even though the battery
    // cannot recapture while the pin holds the line shut.
    const pos = parseFen(MANDATORY);
    assert.ok(
      findXrays(pos.board, "black").some(
        (x) =>
          x.slider.file === 3 &&
          x.slider.row === 1 &&
          x.blocker.file === 4 &&
          x.blocker.row === 2 &&
          x.target.file === 5 &&
          x.target.row === 3,
      ),
    );
    const removed = pos.board.map((rank) => rank.slice());
    removed[2][4] = null;
    assert.equal(isInCheck(removed, "black"), true);
  });

  it("matches the null-move oracle threat sets on the mandatory position", () => {
    // REQ: validation_oracles - control 8: brute-force oracle over legal
    // moves, side swapped.
    const pos = parseFen(MANDATORY);
    assert.deepEqual(findThreats(pos.board, "black", pos.enPassantTarget, pos.castlingRights), {
      checks: ["Qxd4+"],
      captures: [],
      mateIn1: [],
      mateIn2: [],
    });
  });

  it("keeps Qxd4+ as a checking capture after Ng5", () => {
    // REQ: validation_oracles - control 8/10: Qxd4+ was already a check
    // before Ng5; it becomes a capturing threat once d4 loses its defender.
    const pos = parseFen(MANDATORY);
    const after = applyMove(pos.board, 5, 5, 6, 3, pos.enPassantTarget, pos.castlingRights);
    assert.deepEqual(findThreats(after, "black", null, null), {
      checks: ["Qxd4+"],
      captures: [{ san: "Qxd4+", see: 1 }],
      mateIn1: [],
      mateIn2: [],
    });
  });

  it("names Qb7# and Qa6+ on the mate fixture", () => {
    // REQ: validation_oracles - control 8: oracle-confirmed mate lists.
    const board = parseFen("k7/8/1QK5/8/8/8/8/8 w - - 0 1").board;
    const threats = findThreats(board, "white", null, null);
    assert.deepEqual(threats.mateIn1, ["Qb7#"]);
    assert.deepEqual(threats.mateIn2, ["Qa6+"]);
  });

  it("matches the oracle overload sets on the mandatory position", () => {
    // REQ: validation_oracles - control 9: sole-effective-defender oracle.
    const board = parseFen(MANDATORY).board;
    assert.deepEqual(findOverloaded(board, "white"), []);
    assert.deepEqual(findOverloaded(board, "black"), [{ piece: "d7", defends: ["c7", "e7", "e6"] }]);
  });
});

describe("overload", () => {
  it("flags a knight that solely defends two attacked pawns", () => {
    const board = emptyBoard();
    board[7][6] = { type: "king", color: "white" }; // Kg1
    board[0][0] = { type: "king", color: "black" }; // Ka8
    board[6][3] = { type: "knight", color: "white" }; // Nd2
    board[5][1] = { type: "pawn", color: "white" }; // Pb3
    board[5][5] = { type: "pawn", color: "white" }; // Pf3
    board[4][2] = { type: "bishop", color: "black" }; // Bc4 x-rays b3
    board[4][6] = { type: "bishop", color: "black" }; // Bg4 x-rays f3
    const overloaded = findOverloaded(board, "white");
    assert.equal(overloaded.length, 1);
    assert.equal(overloaded[0].piece, "d2");
    assert.deepEqual(overloaded[0].defends.sort(), ["b3", "f3"]);
  });
});

describe("analyze", () => {
  it("builds JSON facts for the mandatory position", () => {
    const facts = analyzePosition(MANDATORY);
    assert.equal(facts.turn, "w");
    assert.equal(facts.inCheck, false);
    assert.equal(facts.outcome, "playing");
    assert.ok(facts.pins.some((p) => p.pinned === "e6" && p.absolute));
    const f4 = facts.control.find((c) => c.square === "f4");
    // Pg3 directly; the Rf1 and Qc4 batteries count as x-rays, not attackers.
    assert.deepEqual(f4, { square: "f4", white: 1, black: 1, winner: "none" });
    const f4see = facts.see.find((s) => s.square === "f4");
    assert.equal(f4see?.black, -2);
    assert.deepEqual(JSON.parse(JSON.stringify(facts)), facts);
  });
});

describe("diff", () => {
  it("breaks the e6 pin when white blocks the diagonal with d5", () => {
    const facts = diffMove(MANDATORY, "d4", "d5");
    assert.ok(facts.breaksPins.includes("e6"));
    assert.ok(facts.linesClosed.includes("c4-d5-e6-f7-g8"));
    assert.equal(facts.from, "d4");
    assert.equal(facts.to, "d5");
    // REQ: validation_oracles - control 10: full oracle line set.
    assert.deepEqual(facts.linesClosed, [
      "c4-d4-e4",
      "c4-d4-e4-f4",
      "c4-d5-e6-f7-g8",
      "d8-d7-d6-d5-d4",
    ]);
    assert.deepEqual([...facts.breaksPins].sort(), ["d4", "e6"]);
  });

  it("drops a d4 defender and hands black Qxd4+ after Ng5", () => {
    const facts = diffMove(MANDATORY, "f3", "g5");
    assert.ok(facts.droppedDefenses.includes("d4"));
    assert.ok(facts.newThreats.checks.includes("Qxd4+"));
    assert.equal(facts.isCheck, false);
    assert.equal(facts.isMate, false);
    // REQ: validation_oracles - control 10: full oracle threat set.
    assert.deepEqual([...facts.droppedDefenses].sort(), ["d2", "d4", "g1", "h2"]);
    assert.deepEqual(facts.newThreats, {
      checks: ["Qxd4+"],
      captures: [{ san: "Qxd4+", see: 1 }],
      mateIn1: [],
      mateIn2: [],
    });
  });

  it("diffs every legal move well within a generous load-tolerant bound", () => {
    // Load-tolerant bound, not a performance benchmark: idle runs take
    // ~0.3 s but full-suite load has pushed this past 2.9 s, so the limit
    // only catches real pathologies (minutes), never machine load.
    const start = Date.now();
    const diffs = diffAllMoves(MANDATORY);
    const elapsed = Date.now() - start;
    assert.ok(diffs.length > 20);
    assert.ok(elapsed < 15000, `took ${elapsed}ms`);
  });
});

describe("san", () => {
  it("names quiet pawn moves and captures", () => {
    assert.equal(san(createInitialBoard(), 4, 6, 4, 4), "e4");
    const board = applyMove(createInitialBoard(), 4, 6, 4, 4);
    const black = applyMove(board, 3, 1, 3, 3);
    assert.equal(san(black, 4, 4, 3, 3), "exd5");
  });

  it("disambiguates with file, rank, or both", () => {
    const knights = emptyBoard();
    knights[7][1] = { type: "knight", color: "white" }; // b1
    knights[5][5] = { type: "knight", color: "white" }; // f3
    knights[0][4] = { type: "king", color: "black" };
    knights[7][4] = { type: "king", color: "white" };
    assert.equal(san(knights, 1, 7, 3, 6), "Nbd2");
    const sameFile = emptyBoard();
    sameFile[7][1] = { type: "knight", color: "white" }; // b1
    sameFile[3][1] = { type: "knight", color: "white" }; // b5
    sameFile[0][4] = { type: "king", color: "black" };
    sameFile[7][4] = { type: "king", color: "white" };
    assert.equal(san(sameFile, 1, 7, 2, 5), "N1c3");
  });

  it("marks castling, promotion, check, and mate", () => {
    const castle = emptyBoard();
    castle[7][4] = { type: "king", color: "white" };
    castle[7][7] = { type: "rook", color: "white" };
    castle[0][4] = { type: "king", color: "black" };
    assert.equal(
      san(castle, 4, 7, 6, 7, null, {
        whiteKingside: true,
        whiteQueenside: false,
        blackKingside: false,
        blackQueenside: false,
      }),
      "O-O",
    );
    const promote = emptyBoard();
    promote[1][0] = { type: "pawn", color: "white" }; // a7
    promote[0][7] = { type: "king", color: "black" }; // h8
    promote[7][4] = { type: "king", color: "white" }; // e1
    assert.equal(san(promote, 0, 1, 0, 0), "a8=Q+");
    let scholar = createInitialBoard();
    for (const [ff, fr, tf, tr] of [
      [4, 6, 4, 4],
      [4, 1, 4, 3],
      [3, 7, 7, 3],
      [1, 0, 2, 2],
      [5, 7, 2, 4],
      [6, 0, 5, 2],
    ] as const) {
      scholar = applyMove(scholar, ff, fr, tf, tr);
    }
    assert.equal(san(scholar, 7, 3, 5, 1), "Qxf7#");
  });
});
