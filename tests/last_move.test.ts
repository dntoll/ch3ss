import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createInitialBoard } from "../src/model.ts";
import {
  createGame,
  handleSquareClick,
  loadGame,
  newGame,
  saveGame,
} from "../src/controller.ts";
import type { GameState } from "../src/controller.ts";
import { renderBoard } from "../src/view.ts";
import type { DocumentLike, ElementLike } from "../src/view.ts";

interface FakeSquare {
  className: string;
  textContent: string | null;
  children: FakeSquare[];
  appendChild(child: FakeSquare): void;
  setAttribute(): void;
  addEventListener(): void;
}

function makeSquare(): FakeSquare {
  return {
    className: "",
    textContent: null,
    children: [],
    appendChild(child: FakeSquare): void {
      (this as FakeSquare).children.push(child);
    },
    setAttribute(): void {},
    addEventListener(): void {},
  };
}

function makeBoardHarness(): { container: FakeSquare; doc: DocumentLike } {
  const container = makeSquare();
  let html = "";
  Object.defineProperty(container, "innerHTML", {
    get: () => html,
    set: (value: string) => {
      html = value;
      container.children.length = 0;
    },
    enumerable: true,
    configurable: true,
  });
  const doc: DocumentLike = {
    createElement: (): ElementLike => makeSquare() as unknown as ElementLike,
  };
  return { container, doc };
}

function playedE2E4(): GameState {
  let state = createGame();
  state = handleSquareClick(state, 4, 6);
  state = handleSquareClick(state, 4, 4);
  return state;
}

// REQ: last_move_highlight
describe("last move highlight", () => {
  it("marks the from and to squares of the latest move", () => {
    const state = playedE2E4();
    assert.deepEqual(state.lastMove, [{ fromFile: 4, fromRow: 6, toFile: 4, toRow: 4 }]);
    const { container, doc } = makeBoardHarness();
    renderBoard(createInitialBoard(), container as unknown as ElementLike, doc, {
      lastMove: state.lastMove,
    });
    const marked = (container.children as FakeSquare[]).filter((square) =>
      square.className.includes("last-move"),
    );
    assert.equal(marked.length, 2);
  });

  it("keeps light and dark squares apart under the last-move tint", () => {
    const css = readFileSync(join(process.cwd(), "styles.css"), "utf8");
    const rule = css.match(/\.square\.last-move\s*{([^}]*)}/);
    assert.ok(rule, "missing .square.last-move rule");
    assert.match(rule[1], /background-image/);
    assert.doesNotMatch(rule[1], /background-color/);
    assert.match(rule[1], /0\.45/, "last-move tint strength");
  });

  it("keeps the control hints translucent", () => {
    const css = readFileSync(join(process.cwd(), "styles.css"), "utf8");
    for (const name of ["controls-own", "controls-enemy", "controls-both"]) {
      const rule = css.match(new RegExp(`\\.square\\.${name}\\s*{([^}]*)}`));
      assert.ok(rule, `missing .square.${name} rule`);
      assert.match(rule[1], /0\.1[^0-9]/, `${name} tint should stay subtle`);
    }
  });

  it("follows every move, clears on new game, and survives reload", () => {
    const afterWhite = playedE2E4();
    let state = handleSquareClick(afterWhite, 4, 1);
    state = handleSquareClick(state, 4, 3);
    assert.deepEqual(state.lastMove, [{ fromFile: 4, fromRow: 1, toFile: 4, toRow: 3 }]);
    assert.equal(newGame("two-player", "white").lastMove, null);
    const data = new Map<string, string>();
    const storage = {
      getItem: (key: string): string | null => data.get(key) ?? null,
      setItem: (key: string, value: string): void => void data.set(key, value),
      removeItem: (key: string): void => void data.delete(key),
    };
    saveGame(afterWhite, storage);
    assert.deepEqual(loadGame(storage)?.lastMove, [{ fromFile: 4, fromRow: 6, toFile: 4, toRow: 4 }]);
    assert.equal(loadGame(storage)?.lastMoveSan, "e4");
  });
});
