import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createInitialBoard } from "../src/model.ts";
import { parseFen } from "../src/analysis/fen.ts";
import {
  advanceAfterMove,
  clearSave,
  createGame,
  handleSquareClick,
  loadGame,
  maybeComputerMove,
  newGame,
  saveGame,
  startGame,
  startNewGame,
  updateCastlingRights,
} from "../src/controller.ts";
import { chooseRandomMove } from "../src/engine_client.ts";
import {
  checkForUpdate,
  fetchVersion,
  watchForUpdates,
} from "../src/session_client.ts";
import type { GameState } from "../src/controller.ts";
import type { DocumentLike, ElementLike } from "../src/view.ts";

interface FakeCheckbox extends FakeSquare {
  checked: boolean;
  setChecked(value: boolean): void;
}

function makeCheckbox(): FakeCheckbox {
  const el = makeSquare() as FakeCheckbox;
  el.checked = false;
  el.setChecked = (value: boolean) => {
    el.checked = value;
    for (const listener of el.listeners["change"] ?? []) listener();
  };
  return el;
}

function setSelectValue(select: ElementLike, value: string): void {
  select.value = value;
  for (const listener of (select as FakeSquare).listeners["change"] ?? []) listener();
}

interface FakeSquare extends ElementLike {
  children: FakeSquare[];
  attrs: Record<string, string>;
  listeners: Record<string, (() => void)[]>;
  animations: { keyframes: { transform?: string }[]; options?: { duration?: number; easing?: string } }[];
  styles: Record<string, string>;
  click(): void;
  hover(): void;
}

interface FakeContainer extends ElementLike {
  squares: FakeSquare[];
}

function makeSquare(): FakeSquare {
  const listeners: Record<string, (() => void)[]> = {};
  const children: FakeSquare[] = [];
  const attrs: Record<string, string> = {};
  const styles: Record<string, string> = {};
  const animations: FakeSquare["animations"] = [];
  const el: FakeSquare = {
    className: "",
    textContent: null,
    innerHTML: "",
    children,
    attrs,
    listeners,
    animations,
    styles,
    style: {
      setProperty(name: string, value: string) {
        styles[name] = value;
      },
    },
    appendChild(child: ElementLike) {
      children.push(child as FakeSquare);
    },
    setAttribute(name: string, value: string) {
      attrs[name] = value;
    },
    addEventListener(type: string, listener: () => void) {
      (listeners[type] ??= []).push(listener);
    },
    animate(keyframes, options) {
      animations.push({ keyframes, options });
    },
    click() {
      for (const listener of listeners["click"] ?? []) listener();
    },
    hover() {
      for (const listener of listeners["mouseenter"] ?? []) listener();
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
    getBoundingClientRect() {
      return { left: 0, top: 0, width: 800, height: 800 };
    },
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

function memoryStorage(): {
  store: Record<string, string>;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
} {
  const store: Record<string, string> = {};
  return {
    store,
    getItem: (key: string) => (key in store ? store[key] : null),
    setItem: (key: string, value: string) => {
      store[key] = value;
    },
    removeItem: (key: string) => {
      delete store[key];
    },
  };
}

// REQ: session_persistence
describe("saving and restoring the game", () => {

  it("round-trips the position through storage", () => {
    let game = handleSquareClick(createGame(), 4, 6);
    game = handleSquareClick(game, 4, 4); // e2-e4
    const storage = memoryStorage();
    saveGame(game, storage);
    const restored = loadGame(storage);
    assert.deepEqual(restored?.board, game.board);
    assert.equal(restored?.turn, "black");
    assert.deepEqual(restored?.enPassantTarget, { file: 4, row: 5 });
    assert.deepEqual(restored?.castlingRights, game.castlingRights);
    assert.equal(restored?.selected, null);
    assert.deepEqual(restored?.legalTargets, []);
    assert.equal(restored?.status, "playing");
  });

  // REQ: adaptive_opponent - the adaptive setup and challenge survive a
  // reload; old saves without them default to an even manual game.
  it("round-trips the adaptive setup through storage", () => {
    const game: GameState = {
      ...createGame(),
      adaptive: true,
      adaptiveLevel: 1400,
      adaptiveAnchor: 1400,
      adaptiveAdjustment: 200,
      adaptiveChallenge: "harder",
      adaptiveNote: "Maia 1400 – vald efter din profil (cirka 1400, 64 rena drag).",
      adaptiveSince: 42,
    };
    const storage = memoryStorage();
    saveGame(game, storage);
    const restored = loadGame(storage);
    assert.equal(restored?.adaptive, true);
    assert.equal(restored?.adaptiveLevel, 1400);
    assert.equal(restored?.adaptiveAnchor, 1400);
    assert.equal(restored?.adaptiveAdjustment, 200);
    assert.equal(restored?.adaptiveChallenge, "harder");
    assert.equal(restored?.adaptiveNote, "Maia 1400 – vald efter din profil (cirka 1400, 64 rena drag).");
    assert.equal(restored?.adaptiveSince, 42);
  });

  it("defaults old saves to an even manual game", () => {
    const storage = memoryStorage();
    saveGame(createGame(), storage);
    const raw = JSON.parse(storage.store["chess-game-v2"] as string) as Record<string, unknown>;
    for (const key of [
      "adaptive",
      "adaptiveLevel",
      "adaptiveAnchor",
      "adaptiveAdjustment",
      "adaptiveChallenge",
      "adaptiveNote",
      "adaptiveSince",
    ]) {
      delete raw[key];
    }
    storage.store["chess-game-v2"] = JSON.stringify(raw);
    const restored = loadGame(storage);
    assert.equal(restored?.adaptiveChallenge, "even");
    assert.equal(restored?.adaptive, false);
    assert.equal(restored?.adaptiveLevel, null);
    assert.equal(restored?.adaptiveNote, null);
  });

  it("starts fresh when nothing or garbage is stored", () => {
    const empty = memoryStorage();
    assert.equal(loadGame(empty), null);
    const corrupt = memoryStorage();
    corrupt.store["chess-game-v2"] = "not json{";
    assert.equal(loadGame(corrupt), null);
    const wrongShape = memoryStorage();
    wrongShape.store["chess-game-v2"] = JSON.stringify({ turn: "purple" });
    assert.equal(loadGame(wrongShape), null);
    const badRights = memoryStorage();
    const game = handleSquareClick(handleSquareClick(createGame(), 4, 6), 4, 4);
    saveGame(game, badRights);
    badRights.store["chess-game-v2"] = JSON.stringify({
      ...JSON.parse(badRights.store["chess-game-v2"]),
      castlingRights: { whiteKingside: "yes" },
    });
    assert.equal(loadGame(badRights), null);
  });

  it("restores the saved position when the game starts", () => {
    let game = handleSquareClick(createGame(), 4, 6);
    game = handleSquareClick(game, 4, 4); // e2-e4
    const storage = memoryStorage();
    saveGame(game, storage);
    const container = makeContainer();
    startGame(container, makeDoc(), { storage });
    const bySquare = new Map(container.squares.map((sq) => [sq.attrs["data-square"], sq]));
    assert.equal(bySquare.get("e4")!.children[0].attrs["data-piece"], "white-pawn");
    assert.equal(bySquare.get("e2")!.children.length, 0);
  });

  it("persists every move so a reload resumes the game", () => {
    const storage = memoryStorage();
    const container = makeContainer();
    startGame(container, makeDoc(), { storage });
    squareByName(container, "e2").click();
    squareByName(container, "e4").click();
    const restored = loadGame(storage);
    assert.deepEqual(restored?.board[4][4], { type: "pawn", color: "white" });
    assert.equal(restored?.turn, "black");
  });

  it("keeps playing in memory when storage throws", () => {
    const fail = (): never => {
      throw new Error("storage unavailable");
    };
    const storage = { getItem: fail, setItem: fail, removeItem: fail };
    const game = handleSquareClick(handleSquareClick(createGame(), 4, 6), 4, 4);
    assert.doesNotThrow(() => saveGame(game, storage));
    assert.doesNotThrow(() => clearSave(storage));
    assert.equal(loadGame(storage), null);
  });
});

// REQ: opening_names - new games default to showing the name, old
// saves without the field stay off, and the toggle rides along with
// new games, moves, and storage like the other view toggles.
describe("opening name toggle", () => {
  const picks = {
    mode: "two-player" as const,
    humanColor: "white" as const,
    aiLevel: 3 as const,
    opponent: "classic" as const,
    maiaRating: 1500,
  };

  it("defaults new games to on", () => {
    assert.equal(createGame().showOpeningName, true);
    assert.equal(newGame("two-player", "white").showOpeningName, true);
    assert.equal(startNewGame(createGame(), picks).showOpeningName, true);
  });

  it("carries the toggle across new games and moves", () => {
    const off = startNewGame({ ...createGame(), showOpeningName: false }, picks);
    assert.equal(off.showOpeningName, false);
    const moved = advanceAfterMove(off, 4, 6, 4, 4);
    assert.equal(moved.showOpeningName, false);
    assert.equal(startNewGame(moved, picks).showOpeningName, false);
    assert.equal(startNewGame(createGame(), picks).showOpeningName, true);
  });

  it("round-trips through storage and defaults old saves to off", () => {
    const storage = memoryStorage();
    saveGame({ ...createGame(), showOpeningName: false }, storage);
    assert.equal(loadGame(storage)?.showOpeningName, false);
    saveGame(createGame(), storage);
    const raw = JSON.parse(storage.store["chess-game-v2"] as string) as Record<string, unknown>;
    delete raw.showOpeningName;
    storage.store["chess-game-v2"] = JSON.stringify(raw);
    assert.equal(loadGame(storage)?.showOpeningName, false);
  });
});

// REQ: auto_reload
describe("fetching the client version", () => {
  it("polls uncached so a new version is always seen", async () => {
    const seen: (RequestInit | undefined)[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
      seen.push(init);
      assert.equal(url, "/version");
      return { json: async () => ({ version: "abc123" }) };
    }) as typeof fetch;
    try {
      assert.equal(await fetchVersion(), "abc123");
      assert.deepEqual(seen, [{ cache: "no-store" }]);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

// REQ: auto_reload
describe("detecting a new client version", () => {
  it("reports a change only when the version differs", async () => {
    assert.deepEqual(await checkForUpdate("aaa", async () => "bbb"), {
      changed: true,
      latest: "bbb",
    });
    assert.deepEqual(await checkForUpdate("aaa", async () => "aaa"), {
      changed: false,
      latest: "aaa",
    });
    assert.deepEqual(await checkForUpdate(null, async () => "aaa"), {
      changed: false,
      latest: "aaa",
    });
  });

  it("treats a failed version fetch as no change", async () => {
    assert.deepEqual(
      await checkForUpdate("aaa", async () => {
        throw new Error("offline");
      }),
      { changed: false, latest: null },
    );
  });

  it("reloads once the polled version changes", async () => {
    let version = "aaa";
    let reloaded = 0;
    const stop = watchForUpdates({
      getVersion: async () => version,
      onNewVersion: () => {
        reloaded += 1;
      },
      pollIntervalMs: 5,
    });
    try {
      await new Promise((resolve) => setTimeout(resolve, 15));
      assert.equal(reloaded, 0);
      version = "bbb";
      await new Promise((resolve) => setTimeout(resolve, 25));
      assert.equal(reloaded, 1);
    } finally {
      stop();
    }
  });

  it("reports every polled version and stays silent on failure", async () => {
    const seen: string[] = [];
    let version: string | null = "aaa";
    const stop = watchForUpdates({
      getVersion: async () => {
        if (version === null) throw new Error("offline");
        return version;
      },
      onNewVersion: () => {},
      onVersion: (latest) => {
        seen.push(latest);
      },
      pollIntervalMs: 5,
    });
    try {
      await new Promise((resolve) => setTimeout(resolve, 15));
      assert.ok(seen.length > 0 && seen.every((v) => v === "aaa"));
      version = null;
      const count = seen.length;
      await new Promise((resolve) => setTimeout(resolve, 15));
      assert.equal(seen.length, count);
    } finally {
      stop();
    }
  });

  it("shows the polled version in the footer", async () => {
    let version = "aaa";
    const footer = makeStatusElement();
    const stop = startGame(makeContainer(), makeDoc(), {
      versionElement: footer,
      getVersion: async () => version,
      onNewVersion: () => {},
      pollIntervalMs: 5,
    });
    try {
      await new Promise((resolve) => setTimeout(resolve, 20));
      assert.equal(footer.textContent, "v aaa");
      version = "bbb";
      await new Promise((resolve) => setTimeout(resolve, 20));
      assert.equal(footer.textContent, "v bbb");
    } finally {
      stop();
    }
  });
});

// REQ: piece_moves
describe("castling rights", () => {
  it("starts with full rights and a live game", () => {
    const game = createGame();
    assert.deepEqual(game.castlingRights, {
      whiteKingside: true,
      whiteQueenside: true,
      blackKingside: true,
      blackQueenside: true,
    });
    assert.equal(game.status, "playing");
    assert.equal(game.winner, null);
    assert.equal(game.inCheck, false);
  });

  it("clears both rights when the king moves", () => {
    const rights = updateCastlingRights(
      createGame().castlingRights,
      createGame().board,
      4,
      7,
      4,
      6,
    );
    assert.deepEqual(rights, {
      whiteKingside: false,
      whiteQueenside: false,
      blackKingside: true,
      blackQueenside: true,
    });
  });

  it("clears one side when a corner rook moves or is captured", () => {
    const game = createGame();
    const moved = updateCastlingRights(game.castlingRights, game.board, 0, 7, 0, 5);
    assert.equal(moved.whiteQueenside, false);
    assert.equal(moved.whiteKingside, true);
    const board = createGame().board.map((rank) => rank.slice());
    board[6][0] = { type: "rook", color: "black" };
    const captured = updateCastlingRights(game.castlingRights, board, 0, 6, 0, 7);
    assert.equal(captured.whiteQueenside, false);
    assert.equal(captured.whiteKingside, true);
  });

  it("keeps rights on unrelated moves", () => {
    const game = createGame();
    const rights = updateCastlingRights(game.castlingRights, game.board, 4, 6, 4, 4);
    assert.equal(rights, game.castlingRights);
  });
});

// REQ: game_end
describe("ending the game", () => {
  function play(moves: [number, number, number, number][]): GameState {
    let game = createGame();
    for (const [fromFile, fromRow, toFile, toRow] of moves) {
      game = handleSquareClick(game, fromFile, fromRow);
      game = handleSquareClick(game, toFile, toRow);
    }
    return game;
  }

  it("castles kingside through clicks and clears the rights", () => {
    const game = play([
      [6, 7, 5, 5], // Ng1-f3
      [4, 1, 4, 3], // e7-e5
      [4, 6, 4, 5], // e2-e3
      [1, 0, 2, 2], // Nb8-c6
      [5, 7, 2, 4], // Bf1-c4
      [6, 0, 5, 2], // Ng8-f6
      [4, 7, 6, 7], // O-O
    ]);
    assert.deepEqual(game.board[7][6], { type: "king", color: "white" });
    assert.deepEqual(game.board[7][5], { type: "rook", color: "white" });
    assert.equal(game.castlingRights.whiteKingside, false);
    assert.equal(game.castlingRights.whiteQueenside, false);
    assert.equal(game.status, "playing");
    assert.equal(game.turn, "black");
  });

  it("ends fool's mate, announces black, and ignores further moves", () => {
    const status = makeStatusElement();
    const container = makeContainer();
    startGame(container, makeDoc(), { statusElement: status });
    for (const [fromFile, fromRow, toFile, toRow] of [
      [5, 6, 5, 5], // f2-f3
      [4, 1, 4, 3], // e7-e5
      [6, 6, 6, 4], // g2-g4
      [3, 0, 7, 4], // Qd8-h4#
    ]) {
      squareByName(container, nameOf(fromFile, fromRow)).click();
      squareByName(container, nameOf(toFile, toRow)).click();
    }
    assert.match(status.textContent ?? "", /Black/);
    const before = container.squares.map((sq) => sq.className).join("|");
    squareByName(container, "e2").click();
    squareByName(container, "e4").click();
    const after = container.squares.map((sq) => sq.className).join("|");
    assert.equal(after, before);
  });

  it("reloads a finished game with its outcome intact", () => {
    let game = play([
      [5, 6, 5, 5],
      [4, 1, 4, 3],
      [6, 6, 6, 4],
      [3, 0, 7, 4],
    ]);
    assert.equal(game.status, "checkmate");
    const storage = memoryStorage();
    saveGame(game, storage);
    const restored = loadGame(storage);
    assert.equal(restored?.status, "checkmate");
    assert.equal(restored?.winner, "black");
    assert.equal(restored?.inCheck, true);
  });
});

function nameOf(file: number, row: number): string {
  return `${"abcdefgh"[file]}${8 - row}`;
}

function makeSelect(initial: string): ElementLike {
  const el: ElementLike = makeSquare();
  el.value = initial;
  return el;
}

// REQ: adaptive_opponent - the game view names the picked level and its
// reason, and the challenge picker follows the game.
describe("adaptive game note", () => {
  it("shows the picked level note and syncs the challenge on boot", () => {
    const container = makeContainer();
    const note = makeSquare();
    const challenge = makeSelect("even");
    const game: GameState = {
      ...createGame(),
      mode: "vs-computer",
      opponent: "maia-adaptive",
      maiaRating: 1400,
      adaptive: true,
      adaptiveLevel: 1400,
      adaptiveAnchor: 1400,
      adaptiveAdjustment: 0,
      adaptiveChallenge: "harder",
      adaptiveNote: "Maia 1400 – vald efter din profil (cirka 1400, 64 rena drag).",
      adaptiveSince: 7,
    };
    startGame(container, makeDoc(), { initialState: game, adaptiveNoteElement: note, challengeElement: challenge });
    assert.equal(note.textContent, "Maia 1400 – vald efter din profil (cirka 1400, 64 rena drag).");
    assert.equal(challenge.value, "harder");
  });

  it("hides the note for manual games", () => {
    const container = makeContainer();
    const note = makeSquare();
    note.textContent = "stale";
    startGame(container, makeDoc(), { initialState: createGame(), adaptiveNoteElement: note });
    assert.equal(note.textContent, "");
  });
});

// REQ: captured_pieces
describe("captured panel wiring", () => {
  it("shows captures and scores after exd5", () => {
    const container = makeContainer();
    const captured = makeContainer();
    startGame(container, makeDoc(), { capturedElement: captured });
    assert.equal(captured.squares[2].textContent, "Even");
    squareByName(container, "e2").click();
    squareByName(container, "e4").click();
    squareByName(container, "d7").click();
    squareByName(container, "d5").click();
    squareByName(container, "e4").click();
    squareByName(container, "d5").click();
    const whiteRow = captured.squares[0];
    const glyphs = whiteRow.children.filter((child) => child.attrs["data-piece"] !== undefined);
    assert.deepEqual(
      glyphs.map((glyph) => glyph.attrs["data-piece"]),
      ["black-pawn"],
    );
    assert.equal(captured.squares[2].textContent, "White +1");
  });
});

function makeStatusElement(): ElementLike {
  return {
    className: "",
    textContent: null,
    innerHTML: "",
    appendChild() {},
    setAttribute() {},
    addEventListener() {},
  };
}

// REQ: new_game
describe("starting a new game", () => {
  function makeButton(): FakeSquare {
    return makeSquare();
  }

  // REQ: mobile_board_layout - the bare turn lives in the frame-top
  // overlay while the game runs, so the status row stays empty.
  it("resets the board, turn, status, and saved game", () => {
    const storage = memoryStorage();
    const container = makeContainer();
    const status = makeStatusElement();
    const frameOpponent = makeStatusElement();
    const frameTurn = makeStatusElement();
    const newGameButton = makeButton();
    startGame(container, makeDoc(), {
      storage,
      statusElement: status,
      frameOpponentElement: frameOpponent,
      frameTurnElement: frameTurn,
      newGameElement: newGameButton,
    });
    squareByName(container, "e2").click();
    squareByName(container, "e4").click();
    assert.notEqual(loadGame(storage), null);
    newGameButton.click();
    const bySquare = new Map(container.squares.map((sq) => [sq.attrs["data-square"], sq]));
    assert.equal(bySquare.get("e2")!.children[0].attrs["data-piece"], "white-pawn");
    assert.equal(bySquare.get("e4")!.children.length, 0);
    assert.equal(frameTurn.textContent, "White to move");
    assert.equal(status.textContent, "");
    assert.equal(loadGame(storage), null);
  });

  // REQ: new_game, computer_opponent, flip_board - a new computer game
  // shows the board from the human's side at once; two-player keeps the
  // manual view. Auto turn stays as it was.
  it("shows a new computer game from the human side and leaves auto turn alone", () => {
    const container = makeContainer();
    const select = makeSelect("two-player");
    const button = makeButton();
    const flip = makeButton();
    const autoFlip = makeCheckbox();
    const firstSquare = (): string | undefined => container.squares[0]?.attrs["data-square"];
    const stop = startGame(container, makeDoc(), {
      newGameElement: button,
      modeElement: select,
      flipElement: flip,
      autoFlipElement: autoFlip,
      computerDelayMs: 5,
    });
    try {
      assert.equal(firstSquare(), "a8");
      select.value = "black";
      button.click();
      assert.equal(firstSquare(), "h1");
      assert.equal(autoFlip.checked, false);
      select.value = "white";
      button.click();
      assert.equal(firstSquare(), "a8");
      assert.equal(autoFlip.checked, false);
      flip.click();
      assert.equal(firstSquare(), "h1");
      select.value = "two-player";
      button.click();
      assert.equal(firstSquare(), "h1");
      assert.equal(autoFlip.checked, false);
    } finally {
      stop();
    }
  });
});

// REQ: flip_board
describe("turning the board", () => {
  function firstSquare(container: FakeContainer): string | undefined {
    return container.squares[0]?.attrs["data-square"];
  }

  it("starts from white's point of view without auto turn", () => {
    assert.equal(createGame().orientation, "white");
    assert.equal(createGame().autoFlip, false);
  });

  it("turns the board around when the button is clicked", () => {
    const container = makeContainer();
    const button = makeSquare();
    startGame(container, makeDoc(), { flipElement: button });
    assert.equal(firstSquare(container), "a8");
    button.click();
    assert.equal(firstSquare(container), "h1");
    assert.equal(container.squares[63]?.attrs["data-square"], "a8");
    button.click();
    assert.equal(firstSquare(container), "a8");
  });

  it("follows the turn when auto turn is on", () => {
    const container = makeContainer();
    const checkbox = makeCheckbox();
    startGame(container, makeDoc(), { autoFlipElement: checkbox });
    checkbox.setChecked(true);
    squareByName(container, "e2").click();
    squareByName(container, "e4").click();
    assert.equal(firstSquare(container), "h1");
    squareByName(container, "e7").click();
    squareByName(container, "e5").click();
    assert.equal(firstSquare(container), "a8");
  });

  it("leaves a manual view alone when auto turn is off", () => {
    const container = makeContainer();
    const button = makeSquare();
    startGame(container, makeDoc(), { flipElement: button });
    button.click();
    squareByName(container, "e2").click();
    squareByName(container, "e4").click();
    assert.equal(firstSquare(container), "h1");
  });

  it("restores orientation and auto turn from the save", () => {
    const storage = memoryStorage();
    const container = makeContainer();
    const checkbox = makeCheckbox();
    startGame(container, makeDoc(), { storage, autoFlipElement: checkbox });
    checkbox.setChecked(true);
    squareByName(container, "e2").click();
    squareByName(container, "e4").click();
    const fresh = makeContainer();
    const freshBox = makeCheckbox();
    startGame(fresh, makeDoc(), { storage, autoFlipElement: freshBox });
    assert.equal(firstSquare(fresh), "h1");
    assert.equal(freshBox.checked, true);
  });

  it("loads saves from before orientation was stored", () => {
    const storage = memoryStorage();
    storage.store["chess-game-v2"] = JSON.stringify({
      board: createInitialBoard(),
      turn: "white",
      enPassantTarget: null,
      castlingRights: {
        whiteKingside: true,
        whiteQueenside: true,
        blackKingside: true,
        blackQueenside: true,
      },
    });
    const restored = loadGame(storage);
    assert.equal(restored?.orientation, "white");
    assert.equal(restored?.autoFlip, false);
  });
});

// REQ: control_hints
// REQ: coach_game - a move by the player clears the board marking but
// keeps the coach text chips clickable.
describe("coach text marks", () => {
  function chipFor(box: FakeSquare, squares: string): FakeSquare | undefined {
    return box.children
      .flatMap((row) => row.children)
      .find((child) => child.className === "coach-chip" && child.attrs["data-squares"] === squares);
  }

  it("clears the board marking on the player's move but keeps the chips", async () => {
    const realFetch = globalThis.fetch;
    (globalThis as unknown as { fetch: unknown }).fetch = async (url: unknown) => {
      if (typeof url === "string" && url.includes("/hint")) {
        return { ok: true, json: async () => ({ text: "Bra tänkt med e4.", fake: true }) };
      }
      return realFetch(url as string);
    };
    const container = makeContainer();
    const engineHints = makeSquare();
    const tip = makeSquare();
    const stop = startGame(container, makeDoc(), {
      engineHintsElement: engineHints,
      tipElement: tip,
      teacherSessionId: "test-session",
    });
    try {
      tip.click();
      await new Promise((resolve) => setTimeout(resolve, 50));
      const chip = chipFor(engineHints, "e4");
      assert.ok(chip, "e4 chip rendered");
      chip.click();
      assert.match(squareByName(container, "e4").className, /coach-mark/);
      squareByName(container, "e2").click();
      squareByName(container, "e4").click();
      assert.doesNotMatch(squareByName(container, "e4").className, /coach-mark/);
      assert.ok(chipFor(engineHints, "e4"), "e4 chip still clickable");
    } finally {
      (globalThis as unknown as { fetch: unknown }).fetch = realFetch;
      stop();
    }
  });
});

describe("control hints wiring", () => {
  function squareClasses(container: FakeContainer, name: string): string {
    return squareByName(container, name).className;
  }

  function countTexts(container: FakeContainer, name: string): string[] {
    return squareByName(container, name)
      .children.filter((child) => child.className.startsWith("control-count"))
      .map((child) => child.textContent ?? "")
      .sort();
  }

  it("is off by default", () => {
    assert.equal(createGame().hints, false);
  });

  it("tints squares the side to move attacks with attacker counts", () => {
    const container = makeContainer();
    const checkbox = makeCheckbox();
    startGame(container, makeDoc(), { hintsElement: checkbox });
    checkbox.setChecked(true);
    assert.match(squareClasses(container, "d3"), /controls-own/);
    assert.deepEqual(countTexts(container, "d3"), ["(2/0)"]);
    assert.match(squareClasses(container, "e6"), /controls-enemy/);
    assert.deepEqual(countTexts(container, "e6"), ["(0/2)"]);
    assert.doesNotMatch(squareClasses(container, "e4"), /controls/);
    assert.deepEqual(countTexts(container, "e4"), []);
  });

  it("clears the tints when hints are turned off", () => {
    const container = makeContainer();
    const checkbox = makeCheckbox();
    startGame(container, makeDoc(), { hintsElement: checkbox });
    checkbox.setChecked(true);
    assert.match(squareClasses(container, "d3"), /controls-own/);
    checkbox.setChecked(false);
    assert.doesNotMatch(squareClasses(container, "d3"), /controls/);
    assert.deepEqual(countTexts(container, "d3"), []);
  });

  it("follows the side to move in player vs player", () => {
    const container = makeContainer();
    const checkbox = makeCheckbox();
    const stop = startGame(container, makeDoc(), { hintsElement: checkbox });
    try {
      checkbox.setChecked(true);
      squareByName(container, "e2").click();
      squareByName(container, "e4").click(); // now black to move
      assert.match(squareClasses(container, "d3"), /controls-enemy/);
      assert.deepEqual(countTexts(container, "d3"), ["(0/2)"]);
    } finally {
      stop();
    }
  });

  it("keeps hints on the human side on the computer's turn", () => {
    const storage = memoryStorage();
    let game = newGame("vs-computer", "white");
    game = { ...game, hints: true };
    game = handleSquareClick(game, 4, 6);
    game = handleSquareClick(game, 4, 4); // e4, now black (computer) to move
    saveGame(game, storage);
    const container = makeContainer();
    const stop = startGame(container, makeDoc(), { storage });
    try {
      assert.match(squareClasses(container, "d3"), /controls-own/);
      assert.deepEqual(countTexts(container, "d3"), ["(2/0)"]);
    } finally {
      stop();
    }
  });

  it("restores hints from the save", () => {
    const storage = memoryStorage();
    const container = makeContainer();
    const checkbox = makeCheckbox();
    startGame(container, makeDoc(), { storage, hintsElement: checkbox });
    checkbox.setChecked(true);
    squareByName(container, "e2").click();
    squareByName(container, "e4").click();
    const fresh = makeContainer();
    const freshBox = makeCheckbox();
    startGame(fresh, makeDoc(), { storage, hintsElement: freshBox });
    assert.equal(freshBox.checked, true);
    assert.match(squareByName(fresh, "d3").className, /controls-enemy/);
  });

  it("loads saves from before hints existed", () => {
    const storage = memoryStorage();
    storage.store["chess-game-v2"] = JSON.stringify({
      board: createInitialBoard(),
      turn: "black",
      enPassantTarget: null,
      castlingRights: {
        whiteKingside: true,
        whiteQueenside: true,
        blackKingside: true,
        blackQueenside: true,
      },
    });
    const restored = loadGame(storage);
    assert.equal(restored?.hints, false);
  });
});

// REQ: computer_opponent
describe("computer opponent", () => {
  it("creates games with the chosen mode and side", () => {
    const pvp = newGame("two-player", "white");
    assert.equal(pvp.mode, "two-player");
    assert.equal(pvp.humanColor, "white");
    assert.equal(pvp.aiLevel, 3);
    const asBlack = newGame("vs-computer", "black", 5);
    assert.equal(asBlack.mode, "vs-computer");
    assert.equal(asBlack.humanColor, "black");
    assert.equal(asBlack.aiLevel, 5);
    assert.equal(asBlack.turn, "white");
    assert.equal(asBlack.status, "playing");
  });

  it("ignores human clicks on the computer's turn", () => {
    let game = newGame("vs-computer", "white");
    game = handleSquareClick(game, 4, 6);
    game = handleSquareClick(game, 4, 4); // e4, now black (computer) to move
    assert.equal(handleSquareClick(game, 4, 1), game); // clicking e7 does nothing
  });

  // REQ: computer_opponent - the opponent's pieces are never selectable
  // in computer games: neither on the human's turn nor while the
  // computer is to move.
  it("never selects the opponent's pieces in vs-computer games", () => {
    const asWhite = newGame("vs-computer", "white");
    const blackPiece = handleSquareClick(asWhite, 4, 1); // e7 on white's turn
    assert.equal(blackPiece.selected, null);
    assert.deepEqual(blackPiece.legalTargets, []);
    const asBlack = newGame("vs-computer", "black"); // white (computer) to move
    assert.equal(handleSquareClick(asBlack, 4, 6), asBlack);
    assert.equal(handleSquareClick(asBlack, 4, 1), asBlack);
  });

  it("replies with a legal move", () => {
    let game = newGame("vs-computer", "white");
    game = handleSquareClick(game, 4, 6);
    game = handleSquareClick(game, 4, 4); // e4
    const reply = maybeComputerMove(game, () => null, () => 0);
    assert.equal(reply.turn, "white");
    assert.equal(reply.status, "playing");
    assert.notDeepEqual(reply.board, game.board);
    assert.equal(reply.board.flat().filter((s) => s !== null).length, 32);
  });

  it("prefers the engine move when it is legal", () => {
    let game = newGame("vs-computer", "white");
    game = handleSquareClick(game, 4, 6);
    game = handleSquareClick(game, 4, 4); // e4
    const reply = maybeComputerMove(
      game,
      () => ({ fromFile: 4, fromRow: 1, toFile: 4, toRow: 3 }), // e7-e5
      () => 0,
    );
    assert.deepEqual(reply.board[3][4], { type: "pawn", color: "black" });
    assert.equal(reply.turn, "white");
  });

  it("falls back to random when the engine suggests an illegal move", () => {
    let game = newGame("vs-computer", "white");
    game = handleSquareClick(game, 4, 6);
    game = handleSquareClick(game, 4, 4); // e4
    const reply = maybeComputerMove(
      game,
      () => ({ fromFile: 4, fromRow: 6, toFile: 4, toRow: 5 }), // e2-e3: empty origin
      () => 0,
    );
    assert.equal(reply.turn, "white");
    assert.notDeepEqual(reply.board, game.board);
  });

  it("picks among moves using the injected random source", () => {
    assert.equal(chooseRandomMove([], Math.random), null);
    const two = [
      { fromFile: 4, fromRow: 6, toFile: 4, toRow: 5 },
      { fromFile: 4, fromRow: 6, toFile: 4, toRow: 4 },
    ];
    assert.deepEqual(chooseRandomMove(two, () => 0), two[0]);
    assert.deepEqual(chooseRandomMove(two, () => 0.999), two[1]);
  });

  it("does nothing when the game is over or not its turn", () => {
    const mated = { ...createGame(), status: "checkmate" as const, mode: "vs-computer" as const, turn: "black" as const };
    assert.equal(maybeComputerMove(mated), mated);
    const humanTurn = newGame("vs-computer", "white");
    assert.equal(maybeComputerMove(humanTurn), humanTurn);
  });
});

// REQ: computer_opponent, new_game
describe("mode selection", () => {
  it("syncs the mode dropdown with new and restored games", () => {
    const select = makeSelect("two-player");
    startGame(makeContainer(), makeDoc(), { modeElement: select });
    assert.equal(select.value, "two-player");
    const storage = memoryStorage();
    saveGame(newGame("vs-computer", "black"), storage);
    const restored = makeSelect("two-player");
    startGame(makeContainer(), makeDoc(), { storage, modeElement: restored });
    assert.equal(restored.value, "black");
  });

  it("starts the chosen side and the computer opens for black", async () => {
    const container = makeContainer();
    const select = makeSelect("two-player");
    const button = makeSquare();
    const stop = startGame(container, makeDoc(), {
      newGameElement: button,
      modeElement: select,
      computerDelayMs: 5,
    });
    try {
      select.value = "black"; // the player picks a side, then starts
      button.click(); // new game vs computer as black
      assert.equal(select.value, "black");
      await new Promise((resolve) => setTimeout(resolve, 25));
      squareByName(container, "e7").click(); // black to move, human to play
      assert.match(squareByName(container, "e7").className, /selected/);
    } finally {
      stop();
    }
  });

  it("replies automatically after a human move", async () => {
    const storage = memoryStorage();
    let game = newGame("vs-computer", "white");
    game = handleSquareClick(game, 4, 6);
    game = handleSquareClick(game, 4, 4); // e4
    const before = JSON.stringify(game.board);
    saveGame(game, storage);
    const stop = startGame(makeContainer(), makeDoc(), { storage, computerDelayMs: 5 });
    try {
      await new Promise((resolve) => setTimeout(resolve, 25));
      const restored = loadGame(storage);
      assert.equal(restored?.turn, "white");
      assert.notEqual(JSON.stringify(restored?.board), before);
    } finally {
      stop();
    }
  });

  it("syncs, changes, and persists the difficulty", async () => {
    const storage = memoryStorage();
    const select = makeSelect("two-player");
    const level = makeSelect("3");
    const button = makeSquare();
    const container = makeContainer();
    const stop = startGame(container, makeDoc(), {
      storage,
      modeElement: select,
      levelElement: level,
      newGameElement: button,
      computerDelayMs: 5,
    });
    try {
      assert.equal(level.value, "3");
      select.value = "white";
      setSelectValue(level, "1");
      button.click();
      squareByName(container, "e2").click();
      squareByName(container, "e4").click();
      await new Promise((resolve) => setTimeout(resolve, 25));
      const restored = loadGame(storage);
      assert.equal(restored?.aiLevel, 1);
      assert.equal(restored?.turn, "white");
    } finally {
      stop();
    }
  });

  it("loads saves with bad difficulty as intermediate", () => {
    const storage = memoryStorage();
    storage.store["chess-game-v2"] = JSON.stringify({
      board: createInitialBoard(),
      turn: "white",
      enPassantTarget: null,
      castlingRights: {
        whiteKingside: true,
        whiteQueenside: true,
        blackKingside: true,
        blackQueenside: true,
      },
      orientation: "white",
      autoFlip: false,
      hints: false,
      mode: "vs-computer",
      humanColor: "white",
      aiLevel: 9,
    });
    assert.equal(loadGame(storage)?.aiLevel, 3);
  });

  it("persists mode and side, defaulting older saves", () => {
    const storage = memoryStorage();
    saveGame(newGame("vs-computer", "black"), storage);
    const restored = loadGame(storage);
    assert.equal(restored?.mode, "vs-computer");
    assert.equal(restored?.humanColor, "black");
    storage.store["chess-game-v2"] = JSON.stringify({
      board: createInitialBoard(),
      turn: "white",
      enPassantTarget: null,
      castlingRights: {
        whiteKingside: true,
        whiteQueenside: true,
        blackKingside: true,
        blackQueenside: true,
      },
      orientation: "white",
      autoFlip: false,
      hints: false,
    });
    assert.equal(loadGame(storage)?.mode, "two-player");
    assert.equal(loadGame(storage)?.humanColor, "white");
  });
});

// REQ: move_animation
describe("move animation state", () => {
  it("starts with no pending animation", () => {
    assert.equal(createGame().animation, null);
  });

  it("records the flight on a normal move", () => {
    let game = newGame("vs-computer", "white");
    game = handleSquareClick(game, 4, 6);
    game = handleSquareClick(game, 4, 4); // e2-e4
    assert.deepEqual(game.animation, [{ fromFile: 4, fromRow: 6, toFile: 4, toRow: 4 }]);
  });

  it("records both flights when castling", () => {
    let game = newGame("two-player", "white");
    for (const [fromFile, fromRow, toFile, toRow] of [
      [6, 7, 5, 5], // Ng1-f3
      [4, 1, 4, 3], // e7-e5
      [4, 6, 4, 5], // e2-e3
      [1, 0, 2, 2], // Nb8-c6
      [5, 7, 2, 4], // Bf1-c4
      [6, 0, 5, 2], // Ng8-f6
      [4, 7, 6, 7], // O-O
    ]) {
      game = handleSquareClick(game, fromFile, fromRow);
      game = handleSquareClick(game, toFile, toRow);
    }
    assert.deepEqual(game.animation, [
      { fromFile: 4, fromRow: 7, toFile: 6, toRow: 7 },
      { fromFile: 7, fromRow: 7, toFile: 5, toRow: 7 },
    ]);
  });
});

// REQ: move_animation
describe("move animation playback", () => {
  function glyphAnimations(container: FakeContainer, square: string): number {
    const glyph = squareByName(container, square).children.find(
      (child) => child.attrs["data-piece"] !== undefined,
    );
    return glyph?.animations.length ?? 0;
  }

  it("animates the move once, not on later renders", () => {
    const container = makeContainer();
    const stop = startGame(container, makeDoc(), {});
    try {
      squareByName(container, "e2").click();
      squareByName(container, "e4").click();
      assert.equal(glyphAnimations(container, "e4"), 1);
      // Kept squares remember the glide; later renders must add none.
      squareByName(container, "e7").click();
      assert.equal(glyphAnimations(container, "e4"), 1);
      assert.equal(glyphAnimations(container, "e7"), 0);
    } finally {
      stop();
    }
  });

  it("does not replay the takeback animation on later selection or hover", () => {
    function totalGlyphAnimations(): number {
      let total = 0;
      const visit = (node: FakeSquare): void => {
        total += node.animations.length;
        for (const child of node.children) visit(child);
      };
      for (const square of container.squares) visit(square);
      return total;
    }
    const container = makeContainer();
    const undo = makeSquare();
    const stop = startGame(container, makeDoc(), { undoElement: undo });
    try {
      squareByName(container, "e2").click();
      squareByName(container, "e4").click();
      undo.click();
      // The takeback glide itself played above and stays on its kept
      // square; selection and hover below must not add another one.
      const played = totalGlyphAnimations();
      squareByName(container, "g1").click();
      assert.equal(totalGlyphAnimations(), played);
      squareByName(container, "f3").hover();
      assert.equal(totalGlyphAnimations(), played);
    } finally {
      stop();
    }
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

// REQ: smart_hints, hint_layers, diff_preview
describe("smart hints", () => {
  const MANDATORY = "1rbr2k1/1ppqp3/p3n1pb/P3Pp1p/2QP1P2/B4NP1/3N3P/R4RK1 w - - 0 1";
  const HANGING = "k7/8/8/3q4/3P4/8/8/4K3 w - - 0 1";
  const OVERLOAD = "k7/8/8/8/2b3b1/1P3P2/3N4/6K1 w - - 0 1";

  function countTexts(container: FakeContainer, name: string): string[] {
    return squareByName(container, name)
      .children.filter((child) => child.className.startsWith("control-count"))
      .map((child) => child.textContent ?? "")
      .sort();
  }

  function storageFor(fen: string): ReturnType<typeof memoryStorage> {
    const storage = memoryStorage();
    const pos = parseFen(fen);
    storage.store["chess-game-v2"] = JSON.stringify({
      board: pos.board,
      turn: pos.turn,
      enPassantTarget: pos.enPassantTarget,
      castlingRights: pos.castlingRights,
      orientation: "white",
      autoFlip: false,
      hints: true,
      showPreview: true,
      mode: "two-player",
      humanColor: "white",
      aiLevel: 3,
    });
    return storage;
  }

  function arrowsOf(container: FakeContainer): { from: string; to: string; kind: string }[] {
    const layer = container.squares.find((sq) => sq.className.includes("arrow-layer"));
    if (layer === undefined) return [];
    return layer.children.map((a) => ({
      from: a.attrs["data-from"],
      to: a.attrs["data-to"],
      kind: a.className,
    }));
  }

  it("layers default to pins and hanging on, threats and overload off", () => {
    const game = createGame();
    assert.equal(game.smartHints, true);
    assert.equal(game.showPins, true);
    assert.equal(game.showHanging, true);
    assert.equal(game.showThreats, false);
    assert.equal(game.showOverload, false);
    assert.equal(game.hoverDiff, null);
  });

  it("shows effective counts that drop the pinned knight", () => {
    const container = makeContainer();
    startGame(container, makeDoc(), { storage: storageFor(MANDATORY) });
    assert.deepEqual(countTexts(container, "d4"), ["(2/1)"]);
  });

  it("restores raw counts behind the smart toggle", () => {
    const container = makeContainer();
    const smart = makeCheckbox();
    const stop = startGame(container, makeDoc(), { storage: storageFor(MANDATORY), smartHintsElement: smart });
    try {
      assert.deepEqual(countTexts(container, "d4"), ["(2/1)"]);
      smart.setChecked(false);
      assert.deepEqual(countTexts(container, "d4"), ["(2/2)"]);
      smart.setChecked(true);
      assert.deepEqual(countTexts(container, "d4"), ["(2/1)"]);
    } finally {
      stop();
    }
  });

  it("draws the absolute pin arrow by default", () => {
    const container = makeContainer();
    startGame(container, makeDoc(), { storage: storageFor(MANDATORY) });
    const arrows = arrowsOf(container);
    assert.ok(
      arrows.some((a) => a.from === "c4" && a.to === "g8" && a.kind.includes("pin-absolute")),
      `expected c4-g8 pin arrow, got ${JSON.stringify(arrows)}`,
    );
  });

  it("hides pins when the pins layer is off", () => {
    const container = makeContainer();
    const pins = makeCheckbox();
    const stop = startGame(container, makeDoc(), { storage: storageFor(MANDATORY), pinsElement: pins });
    try {
      assert.ok(arrowsOf(container).length > 0);
      pins.setChecked(false);
      assert.deepEqual(arrowsOf(container), []);
    } finally {
      stop();
    }
  });

  it("marks hanging pieces and stays quiet without them", () => {
    const hanging = makeContainer();
    startGame(hanging, makeDoc(), { storage: storageFor(HANGING) });
    assert.match(squareByName(hanging, "d4").className, /hanging/);
    const calm = makeContainer();
    startGame(calm, makeDoc(), { storage: storageFor(OVERLOAD) });
    assert.doesNotMatch(squareByName(calm, "b3").className, /hanging/);
  });

  it("shows the enemy's best capture when threats are on", () => {
    const container = makeContainer();
    const threats = makeCheckbox();
    const stop = startGame(container, makeDoc(), { storage: storageFor(HANGING), threatsElement: threats });
    try {
      assert.deepEqual(arrowsOf(container), []);
      threats.setChecked(true);
      const arrows = arrowsOf(container);
      assert.ok(
        arrows.some((a) => a.from === "d5" && a.to === "d4" && a.kind.includes("threat")),
        `expected d5-d4 threat arrow, got ${JSON.stringify(arrows)}`,
      );
    } finally {
      stop();
    }
  });

  it("marks overloaded defenders only when that layer is on", () => {
    const container = makeContainer();
    const overload = makeCheckbox();
    const stop = startGame(container, makeDoc(), { storage: storageFor(OVERLOAD), overloadElement: overload });
    try {
      assert.doesNotMatch(squareByName(container, "d2").className, /overloaded/);
      overload.setChecked(true);
      assert.match(squareByName(container, "d2").className, /overloaded/);
    } finally {
      stop();
    }
  });

  it("previews the hovered candidate move and clears it", () => {
    const container = makeContainer();
    const stop = startGame(container, makeDoc(), { storage: storageFor(MANDATORY) });
    try {
      squareByName(container, "f3").click(); // select the knight
      squareByName(container, "g5").hover(); // hover Ng5
      assert.match(squareByName(container, "d4").className, /diff-lost/);
      assert.match(squareByName(container, "d4").className, /diff-threat/);
      const arrows = arrowsOf(container);
      assert.ok(
        arrows.some((a) => a.from === "h6" && a.to === "d2" && a.kind.includes("line-closed")),
        `expected closed h6-d2 line, got ${JSON.stringify(arrows)}`,
      );
      assert.ok(
        arrows.some((a) => a.from === "f1" && a.to === "f5" && a.kind.includes("line-opened")),
        `expected opened f1-f5 line, got ${JSON.stringify(arrows)}`,
      );
      squareByName(container, "a3").hover(); // not a target: preview clears
      assert.doesNotMatch(squareByName(container, "d4").className, /diff-/);
    } finally {
      stop();
    }
  });

  it("persists the smart switches and defaults old saves", () => {
    const storage = memoryStorage();
    const container = makeContainer();
    const smart = makeCheckbox();
    const threats = makeCheckbox();
    const stop = startGame(container, makeDoc(), { storage, smartHintsElement: smart, threatsElement: threats });
    try {
      smart.setChecked(false);
      threats.setChecked(true);
    } finally {
      stop();
    }
    const saved = JSON.parse(storage.store["chess-game-v2"]);
    assert.equal(saved.smartHints, false);
    assert.equal(saved.showThreats, true);
    const fresh = makeContainer();
    const freshSmart = makeCheckbox();
    const freshThreats = makeCheckbox();
    const stop2 = startGame(fresh, makeDoc(), { storage, smartHintsElement: freshSmart, threatsElement: freshThreats });
    try {
      assert.equal(freshSmart.checked, false);
      assert.equal(freshThreats.checked, true);
    } finally {
      stop2();
    }
    const legacy = memoryStorage();
    legacy.store["chess-game-v2"] = JSON.stringify({
      board: createInitialBoard(),
      turn: "white",
      enPassantTarget: null,
      castlingRights: {
        whiteKingside: true,
        whiteQueenside: true,
        blackKingside: true,
        blackQueenside: true,
      },
    });
    assert.equal(loadGame(legacy)?.smartHints, true);
    assert.equal(loadGame(legacy)?.showThreats, false);
    assert.equal(loadGame(legacy)?.showPreview, false);
  });
});

// REQ: hint_layers - each layer renders on its own switch, without the
// master Hints toggle. Only the control tints stay behind Hints.
describe("independent hint layers", () => {
  const MANDATORY = "1rbr2k1/1ppqp3/p3n1pb/P3Pp1p/2QP1P2/B4NP1/3N3P/R4RK1 w - - 0 1";
  const HANGING = "k7/8/8/3q4/3P4/8/8/4K3 w - - 0 1";
  const OVERLOAD = "k7/8/8/8/2b3b1/1P3P2/3N4/6K1 w - - 0 1";

  function storageWith(fen: string, patch: Record<string, unknown>): ReturnType<typeof memoryStorage> {
    const storage = memoryStorage();
    const pos = parseFen(fen);
    storage.store["chess-game-v2"] = JSON.stringify({
      board: pos.board,
      turn: pos.turn,
      enPassantTarget: pos.enPassantTarget,
      castlingRights: pos.castlingRights,
      orientation: "white",
      autoFlip: false,
      hints: false,
      mode: "two-player",
      humanColor: "white",
      aiLevel: 3,
      ...patch,
    });
    return storage;
  }

  function arrowsOf(container: FakeContainer): { from: string; to: string; kind: string }[] {
    const layer = container.squares.find((sq) => sq.className.includes("arrow-layer"));
    if (layer === undefined) return [];
    return layer.children.map((a) => ({
      from: a.attrs["data-from"],
      to: a.attrs["data-to"],
      kind: a.className,
    }));
  }

  it("shows no hover preview when the preview setting is off", () => {
    const container = makeContainer();
    const stop = startGame(container, makeDoc(), { storage: storageWith(MANDATORY, { hints: true }) });
    try {
      squareByName(container, "f3").click(); // select the knight
      assert.match(squareByName(container, "g5").className, /legal-move/);
      squareByName(container, "g5").hover(); // hover Ng5
      assert.doesNotMatch(squareByName(container, "d4").className, /diff-/);
      assert.deepEqual(
        arrowsOf(container).filter((arrow) => arrow.kind.includes("line-")),
        [],
      );
    } finally {
      stop();
    }
  });

  it("persists the preview switch and reads it back", () => {
    const storage = memoryStorage();
    const container = makeContainer();
    const preview = makeCheckbox();
    const stop = startGame(container, makeDoc(), { storage, previewElement: preview });
    try {
      assert.equal(preview.checked, false);
      preview.setChecked(true);
    } finally {
      stop();
    }
    assert.equal(JSON.parse(storage.store["chess-game-v2"]).showPreview, true);
    const fresh = makeContainer();
    const freshPreview = makeCheckbox();
    const stop2 = startGame(fresh, makeDoc(), { storage, previewElement: freshPreview });
    try {
      assert.equal(freshPreview.checked, true);
    } finally {
      stop2();
    }
  });

  it("draws pin arrows while Hints is off", () => {
    const container = makeContainer();
    const stop = startGame(container, makeDoc(), { storage: storageWith(MANDATORY, {}) });
    try {
      assert.ok(
        arrowsOf(container).some(
          (a) => a.from === "c4" && a.to === "g8" && a.kind.includes("pin-absolute"),
        ),
        `expected c4-g8 pin arrow, got ${JSON.stringify(arrowsOf(container))}`,
      );
    } finally {
      stop();
    }
  });

  it("marks hanging pieces while Hints is off", () => {
    const container = makeContainer();
    const stop = startGame(container, makeDoc(), { storage: storageWith(HANGING, {}) });
    try {
      assert.match(squareByName(container, "d4").className, /hanging/);
    } finally {
      stop();
    }
  });

  it("draws threat arrows while Hints is off", () => {
    const container = makeContainer();
    const stop = startGame(container, makeDoc(), { storage: storageWith(HANGING, { showThreats: true }) });
    try {
      assert.ok(
        arrowsOf(container).some((a) => a.from === "d5" && a.to === "d4" && a.kind.includes("threat")),
        `expected d5-d4 threat arrow, got ${JSON.stringify(arrowsOf(container))}`,
      );
    } finally {
      stop();
    }
  });

  it("marks overloaded defenders while Hints is off", () => {
    const container = makeContainer();
    const stop = startGame(container, makeDoc(), { storage: storageWith(OVERLOAD, { showOverload: true }) });
    try {
      assert.match(squareByName(container, "d2").className, /overloaded/);
    } finally {
      stop();
    }
  });

  it("keeps the control tints behind the Hints toggle", () => {
    const container = makeContainer();
    const stop = startGame(container, makeDoc(), { storage: storageWith(MANDATORY, {}) });
    try {
      assert.doesNotMatch(squareByName(container, "d4").className, /controls-/);
    } finally {
      stop();
    }
  });
});
