import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createGame, handleSquareClick, startGame } from "../src/controller.ts";
import type { GameState } from "../src/controller.ts";
import type { DocumentLike, ElementLike } from "../src/view.ts";

interface FakeSquare extends ElementLike {
  children: FakeSquare[];
  attrs: Record<string, string>;
  listeners: Record<string, (() => void)[]>;
  click(): void;
}

interface FakeContainer extends ElementLike {
  squares: FakeSquare[];
}

function makeSquare(): FakeSquare {
  const listeners: Record<string, (() => void)[]> = {};
  const children: FakeSquare[] = [];
  const attrs: Record<string, string> = {};
  const el: FakeSquare = {
    className: "",
    textContent: null,
    innerHTML: "",
    children,
    attrs,
    listeners,
    appendChild(child: ElementLike) {
      children.push(child as FakeSquare);
    },
    setAttribute(name: string, value: string) {
      attrs[name] = value;
    },
    addEventListener(type: string, listener: () => void) {
      (listeners[type] ??= []).push(listener);
    },
    click() {
      for (const listener of listeners["click"] ?? []) listener();
    },
  };
  return el;
}

function makeContainer(): FakeContainer {
  const squares: FakeSquare[] = [];
  let html = "";
  const el: FakeContainer = {
    squares,
    className: "",
    textContent: null,
    get innerHTML() {
      return html;
    },
    set innerHTML(value: string) {
      html = value;
      squares.length = 0;
    },
    appendChild(child: ElementLike) {
      squares.push(child as FakeSquare);
    },
    setAttribute() {},
    addEventListener() {},
  };
  return el;
}

function makeDoc(): DocumentLike {
  return {
    createElement() {
      return makeSquare();
    },
  };
}

function squareByName(container: FakeContainer, name: string): FakeSquare {
  const found = container.squares.find((sq) => sq.attrs["data-square"] === name);
  assert.ok(found, `square ${name} rendered`);
  return found;
}

// REQ: select_piece
describe("selecting pieces", () => {
  it("starts with white to move and nothing selected", () => {
    const game = createGame();
    assert.equal(game.turn, "white");
    assert.equal(game.selected, null);
    assert.deepEqual(game.legalTargets, []);
    assert.equal(game.board.flat().filter((s) => s !== null).length, 32);
  });

  it("selects a white pawn and lists its legal targets", () => {
    const selected = handleSquareClick(createGame(), 4, 6); // e2
    assert.deepEqual(selected.selected, { file: 4, row: 6 });
    assert.deepEqual(selected.legalTargets, [
      { file: 4, row: 5 },
      { file: 4, row: 4 },
    ]);
    assert.equal(selected.turn, "white");
  });

  it("ignores black pieces on white's turn", () => {
    const game = handleSquareClick(createGame(), 4, 1); // e7 black pawn
    assert.equal(game.selected, null);
    assert.deepEqual(game.legalTargets, []);
  });

  it("moves the selection to another own piece", () => {
    let game = handleSquareClick(createGame(), 4, 6); // e2
    game = handleSquareClick(game, 1, 7); // b1 knight
    assert.deepEqual(game.selected, { file: 1, row: 7 });
    assert.deepEqual(
      game.legalTargets.map((m) => `${m.file},${m.row}`).sort(),
      ["0,5", "2,5"],
    );
  });

  it("clears the selection on an empty non-target square", () => {
    let game = handleSquareClick(createGame(), 1, 7); // b1 knight
    game = handleSquareClick(game, 4, 4); // e4: empty, not a knight target
    assert.equal(game.selected, null);
    assert.deepEqual(game.legalTargets, []);
  });

  it("deselects when the selected square is clicked again", () => {
    let game = handleSquareClick(createGame(), 4, 6); // e2
    game = handleSquareClick(game, 4, 6);
    assert.equal(game.selected, null);
    assert.deepEqual(game.legalTargets, []);
  });
});

// REQ: move_piece_ui
describe("moving pieces", () => {
  it("moves to a legal target and passes the turn to black", () => {
    let game = handleSquareClick(createGame(), 4, 6); // e2
    game = handleSquareClick(game, 4, 4); // e4
    assert.deepEqual(game.board[4][4], { type: "pawn", color: "white" });
    assert.equal(game.board[6][4], null);
    assert.equal(game.selected, null);
    assert.deepEqual(game.legalTargets, []);
    assert.equal(game.turn, "black");
  });

  it("lets black reply after white moves", () => {
    let game = handleSquareClick(createGame(), 4, 6); // e2-e4
    game = handleSquareClick(game, 4, 4);
    game = handleSquareClick(game, 4, 1); // e7 pawn now selectable
    assert.deepEqual(game.selected, { file: 4, row: 1 });
    game = handleSquareClick(game, 4, 3); // e7-e5
    assert.deepEqual(game.board[3][4], { type: "pawn", color: "black" });
    assert.equal(game.turn, "white");
  });

  it("captures the enemy on a legal target", () => {
    let game = handleSquareClick(createGame(), 4, 6); // e2-e4
    game = handleSquareClick(game, 4, 4);
    game = handleSquareClick(game, 3, 1); // d7-d5
    game = handleSquareClick(game, 3, 3);
    game = handleSquareClick(game, 4, 4); // exd5
    game = handleSquareClick(game, 3, 3);
    assert.deepEqual(game.board[3][3], { type: "pawn", color: "white" });
    assert.equal(game.turn, "black");
  });
});

// REQ: en_passant
describe("en passant through clicks", () => {
  function play(moves: [number, number, number, number][]): GameState {
    let game = createGame();
    for (const [fromFile, fromRow, toFile, toRow] of moves) {
      game = handleSquareClick(game, fromFile, fromRow);
      game = handleSquareClick(game, toFile, toRow);
    }
    return game;
  }

  it("tracks the passed square after a double-step", () => {
    let game = handleSquareClick(createGame(), 4, 6);
    game = handleSquareClick(game, 4, 4); // e2-e4
    assert.deepEqual(game.enPassantTarget, { file: 4, row: 5 });
  });

  it("clears the target when the reply is not a double-step", () => {
    let game = play([[4, 6, 4, 4]]); // e2-e4
    game = handleSquareClick(game, 0, 1);
    game = handleSquareClick(game, 0, 2); // a7-a6
    assert.equal(game.enPassantTarget, null);
  });

  it("captures en passant on the very next move", () => {
    let game = play([
      [4, 6, 4, 4], // e2-e4
      [6, 0, 5, 2], // Ng8-f6
      [4, 4, 4, 3], // e4-e5
      [3, 1, 3, 3], // d7-d5
    ]);
    game = handleSquareClick(game, 4, 3); // select e5
    assert.ok(game.legalTargets.some((m) => m.file === 3 && m.row === 2));
    game = handleSquareClick(game, 3, 2); // exd6 e.p.
    assert.deepEqual(game.board[2][3], { type: "pawn", color: "white" });
    assert.equal(game.board[3][3], null);
    assert.equal(game.board[3][4], null);
    assert.equal(game.enPassantTarget, null);
    assert.equal(game.turn, "black");
  });
});

// REQ: select_piece, move_piece_ui
describe("startGame", () => {
  it("renders 64 clickable squares and plays e2-e4 through clicks", () => {
    const container = makeContainer();
    startGame(container, makeDoc());
    assert.equal(container.squares.length, 64);
    for (const square of container.squares) {
      assert.equal(square.listeners["click"]?.length, 1);
    }

    squareByName(container, "e2").click();
    assert.match(squareByName(container, "e2").className, /selected/);
    assert.match(squareByName(container, "e4").className, /legal-move/);

    squareByName(container, "e4").click();
    const bySquare = new Map(container.squares.map((sq) => [sq.attrs["data-square"], sq]));
    assert.equal(bySquare.get("e4")!.children[0].attrs["data-piece"], "white-pawn");
    assert.doesNotMatch(bySquare.get("e2")!.className, /selected/);
  });
});
