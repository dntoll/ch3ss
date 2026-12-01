// REQ: server_sessions - the client in server mode: moves, undo, redo and
// new games go through the server session as actions, the board adopts the
// returned position, and rejections/unreachable servers keep the last
// known position. Driven through a real session store, not a mock.
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createGame, startGame } from "../src/controller.ts";
import type { GameState } from "../src/controller.ts";
import type { ServerAction } from "../src/session_client.ts";
import type { DocumentLike, ElementLike } from "../src/view.ts";
import type { Engine } from "../src/engines/types.ts";
import { createStore } from "../server/sessions.js";
import type { SessionStore } from "../server/sessions.js";

interface FakeSquare extends ElementLike {
  children: FakeSquare[];
  attrs: Record<string, string>;
  listeners: Record<string, (() => void)[]>;
  styles: Record<string, string>;
  click(): void;
}

interface FakeContainer extends ElementLike {
  squares: FakeSquare[];
}

function makeSquare(): FakeSquare {
  const listeners: Record<string, (() => void)[]> = {};
  const children: FakeSquare[] = [];
  const attrs: Record<string, string> = {};
  const styles: Record<string, string> = {};
  let html = "";
  return {
    className: "",
    textContent: null,
    get innerHTML() {
      return html;
    },
    set innerHTML(value: string) {
      html = value;
      children.length = 0;
    },
    children,
    attrs,
    listeners,
    styles,
    style: { setProperty: (name: string, value: string) => void (styles[name] = value) },
    appendChild: (child: ElementLike) => void children.push(child as FakeSquare),
    setAttribute: (name: string, value: string) => void (attrs[name] = value),
    addEventListener: (type: string, listener: () => void) => void (listeners[type] ??= []).push(listener),
    animate: () => {},
    click: () => void (listeners["click"] ?? []).forEach((listener) => listener()),
  };
}

function makeContainer(): FakeContainer {
  const squares: FakeSquare[] = [];
  let html = "";
  return {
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
    appendChild: (child: ElementLike) => void squares.push(child as FakeSquare),
    setAttribute: () => {},
    addEventListener: () => {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 800 }),
  };
}

function makeDoc(): DocumentLike {
  return { createElement: () => makeSquare() as unknown as ElementLike };
}

function makeCheckbox(): FakeSquare & { checked: boolean; setChecked(v: boolean): void } {
  const el = makeSquare() as FakeSquare & { checked: boolean; setChecked(v: boolean): void };
  el.checked = false;
  el.setChecked = (value: boolean) => {
    el.checked = value;
    for (const listener of el.listeners["change"] ?? []) listener();
  };
  return el;
}

function squareByName(container: FakeContainer, name: string): FakeSquare {
  const found = container.squares.find((sq) => sq.attrs["data-square"] === name);
  assert.ok(found, `missing square ${name}`);
  return found;
}

function pieceOn(container: FakeContainer, name: string): string | null {
  const square = squareByName(container, name);
  return (square.children[0]?.attrs["data-piece"] as string | undefined) ?? null;
}

function memoryStorage(): {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
} {
  const data = new Map<string, string>();
  return {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
}

const tick = async (): Promise<void> => {
  await new Promise((resolve) => setTimeout(resolve, 20));
};

describe("server-driven game", () => {
  let dir: string;
  let store: SessionStore;
  let id: string;
  let actions: unknown[];

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "chess-server-game-"));
    store = createStore(path.join(dir, "sessions.db"));
    id = (await store.create()).id;
    actions = [];
  });

  afterEach(() => {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function serverSend(action: ServerAction): Promise<GameState | null> {
    actions.push(action);
    return store.applyAction(id, action).then(
      (session) => session.state,
      () => null,
    );
  }

  it("posts a move action and renders the returned position", async () => {
    const container = makeContainer();
    startGame(container, makeDoc(), { serverSend });
    squareByName(container, "e2").click();
    squareByName(container, "e4").click();
    await tick();
    // REQ: player_profile - the move carries which help layers and tips
    // were visible (defaults: pins and hanging on) and whether a hint
    // had been shown, so the server can mark it clean or not.
    assert.deepEqual(actions, [
      {
        type: "move",
        from: "e2",
        to: "e4",
        flags: {
          hints: false,
          smartHints: true,
          showPins: true,
          showHanging: true,
          showThreats: false,
          showOverload: false,
          showStockfishHints: false,
          showMaiaHints: false,
          hoverShown: false,
        },
        coachShown: false,
      },
    ]);
    assert.equal(pieceOn(container, "e4"), "white-pawn");
    assert.equal(pieceOn(container, "e2"), null);
  });

  it("keeps the last known position when the server rejects or is down", async () => {
    const container = makeContainer();
    const stop = startGame(container, makeDoc(), {
      serverSend: async () => null,
    });
    try {
      squareByName(container, "e2").click();
      squareByName(container, "e4").click();
      await tick();
      assert.equal(pieceOn(container, "e2"), "white-pawn");
      assert.equal(pieceOn(container, "e4"), null);
    } finally {
      stop();
    }
  });

  it("posts undo and redo and renders each answer", async () => {
    const container = makeContainer();
    const undo = makeSquare();
    const redo = makeSquare();
    startGame(container, makeDoc(), { serverSend, undoElement: undo, redoElement: redo });
    squareByName(container, "e2").click();
    squareByName(container, "e4").click();
    await tick();
    assert.equal(pieceOn(container, "e4"), "white-pawn");
    undo.click();
    await tick();
    assert.equal(pieceOn(container, "e2"), "white-pawn");
    assert.equal(pieceOn(container, "e4"), null);
    redo.click();
    await tick();
    assert.equal(pieceOn(container, "e4"), "white-pawn");
    assert.deepEqual(
      actions.map((action) => (action as { type: string }).type),
      ["move", "undo", "redo"],
    );
  });

  it("keeps the client's view preferences across adopted positions", async () => {
    const container = makeContainer();
    const hints = makeCheckbox();
    startGame(container, makeDoc(), { serverSend, hintsElement: hints });
    hints.setChecked(true);
    squareByName(container, "e2").click();
    squareByName(container, "e4").click();
    await tick();
    assert.equal(pieceOn(container, "e4"), "white-pawn");
    assert.equal(hints.checked, true);
  });

  // REQ: eval_graph - the reference client journals analysed positions
  // too, so the sparkline keeps history even though the server clears
  // per-position hint data on every action.
  it("plots every analysed position in the graph", async () => {
    const engineGraph = makeSquare();
    const sfHints = makeCheckbox();
    const fakeEngine: Engine = {
      kind: "stockfish",
      bestMove: async (fen: string) => ({ id: 1, fen, move: null }),
      analyse: async (fen: string) => ({
        id: 1,
        fen,
        best: null,
        score: { cp: 25, mate: null },
        depth: 12,
        pv: [],
        moveProbs: [],
      }),
      stop: () => {},
      dispose: () => {},
    };
    const container = makeContainer();
    const stop = startGame(container, makeDoc(), {
      serverSend,
      engineGraphElement: engineGraph,
      sfHintsElement: sfHints,
      createEngine: () => fakeEngine,
    });
    try {
      sfHints.setChecked(true);
      await tick();
      await tick();
      squareByName(container, "e2").click();
      squareByName(container, "e4").click();
      await tick();
      await tick();
      squareByName(container, "e7").click();
      squareByName(container, "e5").click();
      await tick();
      await tick();
      const dots = (engineGraph.innerHTML.match(/<circle/g) ?? []).length;
      assert.ok(dots >= 2, `expected history dots, got ${dots}`);
    } finally {
      stop();
    }
  });

  // REQ: new_game, computer_opponent, flip_board - a new server game
  // opens from the human's side at once; two-player keeps the current
  // view. Auto turn stays as it was.
  it("starts a new server game from the human side and leaves auto turn alone", async () => {
    const asBlack = await store.applyAction(id, {
      type: "newGame",
      mode: "vs-computer",
      humanColor: "black",
    });
    assert.equal(asBlack.state.orientation, "black");
    assert.equal(asBlack.state.autoFlip, false);
    const asWhite = await store.applyAction(id, {
      type: "newGame",
      mode: "vs-computer",
      humanColor: "white",
    });
    assert.equal(asWhite.state.orientation, "white");
    assert.equal(asWhite.state.autoFlip, false);
    // Two-player keeps the view the last game left behind.
    await store.applyAction(id, { type: "newGame", mode: "vs-computer", humanColor: "black" });
    const pvp = await store.applyAction(id, { type: "newGame", mode: "two-player" });
    assert.equal(pvp.state.orientation, "black");
    assert.equal(pvp.state.autoFlip, false);
  });

  it("boots from the server truth with local view preferences on top", async () => {
    await store.applyAction(id, { type: "move", from: "e2", to: "e4" });
    const serverState = (await store.get(id))?.state;
    assert.ok(serverState);
    const storage = memoryStorage();
    const cached = { ...createGame(), hints: true };
    const { saveGame } = await import("../src/controller.ts");
    saveGame(cached, storage);
    const container = makeContainer();
    startGame(container, makeDoc(), { storage, initialState: serverState ?? null });
    // Server truth wins for the position ...
    assert.equal(pieceOn(container, "e4"), "white-pawn");
    // ... while the locally stored hints toggle survives underneath.
    assert.ok((storage.getItem("chess-game-v2") ?? "").includes('"hints":true'));
  });
});
