import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { engineChooseMove } from "../src/engine.ts";
import { parseEngineLevel } from "../src/option_parsers.ts";
import { allLegalMoves, applyMove, createInitialBoard } from "../src/model.ts";
import { initialCastlingRights } from "../src/model.ts";

// REQ: computer_opponent
describe("engine move", () => {
  it("returns a legal opening move", () => {
    const board = createInitialBoard();
    const move = engineChooseMove(board, "white", initialCastlingRights(), null, 1);
    assert.ok(move !== null);
    const legal = allLegalMoves(board, "white", null, initialCastlingRights());
    assert.ok(
      legal.some(
        (m) =>
          m.fromFile === move.fromFile &&
          m.fromRow === move.fromRow &&
          m.toFile === move.toFile &&
          m.toRow === move.toRow,
      ),
    );
  });

  it("parses difficulty levels, defaulting to intermediate", () => {
    assert.equal(parseEngineLevel(1), 1);
    assert.equal(parseEngineLevel(5), 5);
    assert.equal(parseEngineLevel(9), 3);
    assert.equal(parseEngineLevel("hard"), 3);
    assert.equal(parseEngineLevel(undefined), 3);
  });

  it("returns null when the side to move has no moves", () => {
    let board = createInitialBoard();
    board = applyMove(board, 5, 6, 5, 5); // f2-f3
    board = applyMove(board, 4, 1, 4, 3); // e7-e5
    board = applyMove(board, 6, 6, 6, 4); // g2-g4
    board = applyMove(board, 3, 0, 7, 4); // Qd8-h4#
    assert.deepEqual(allLegalMoves(board, "white"), []);
    assert.equal(engineChooseMove(board, "white", initialCastlingRights(), null, 1), null);
  });
});
