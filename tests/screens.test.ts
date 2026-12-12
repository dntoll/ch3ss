import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createGame, saveGame, startGame, startNewGame } from "../src/controller.ts";
import type { GameState } from "../src/controller.ts";
import type { EngineLevel } from "../src/option_parsers.ts";
import { createInitialBoard } from "../src/model.ts";
import type { DocumentLike, ElementLike } from "../src/view.ts";

interface FakeScreen extends ElementLike {
  display: string;
  children: FakeScreen[];
  click(): void;
  setChecked(value: boolean): void;
}

function makeScreen(): FakeScreen {
  const listeners: Record<string, (() => void)[]> = {};
  let html = "";
  const el: FakeScreen = {
    className: "",
    textContent: null,
    get innerHTML(): string {
      return html;
    },
    set innerHTML(value: string) {
      html = value;
      el.children.length = 0;
    },
    checked: false,
    value: "",
    display: "",
    children: [],
    style: {
      setProperty(name: string, value: string): void {
        if (name === "display") el.display = value;
      },
    },
    appendChild(child: unknown): void {
      el.children.push(child as FakeScreen);
    },
    setAttribute(): void {},
    addEventListener(type: string, listener: () => void): void {
      (listeners[type] ??= []).push(listener);
    },
    click(): void {
      for (const listener of listeners.click ?? []) listener();
    },
    setChecked(value: boolean): void {
      el.checked = value;
      for (const listener of listeners.change ?? []) listener();
    },
  };
  return el;
}

function makeDoc(): DocumentLike {
  return {
    createElement: (): ElementLike => makeScreen(),
  };
}

interface Rig {
  stop: () => void;
  screens: Record<"menu" | "setup" | "settings" | "practice" | "about" | "game", FakeScreen>;
  setupButton: FakeScreen;
  continueButton: FakeScreen;
  practiceButton: FakeScreen;
  settingsButton: FakeScreen;
  aboutButton: FakeScreen;
  backButtons: FakeScreen[];
  newGameButton: FakeScreen;
  modeSelect: FakeScreen;
}

function rig(storage?: {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}): Rig {
  const screens = {
    menu: makeScreen(),
    setup: makeScreen(),
    settings: makeScreen(),
    practice: makeScreen(),
    about: makeScreen(),
    game: makeScreen(),
  };
  const setupButton = makeScreen();
  const continueButton = makeScreen();
  const practiceButton = makeScreen();
  const settingsButton = makeScreen();
  const aboutButton = makeScreen();
  const backButtons = [makeScreen(), makeScreen(), makeScreen(), makeScreen(), makeScreen()];
  const newGameButton = makeScreen();
  const modeSelect = makeScreen();
  modeSelect.value = "black";
  const container = makeScreen();
  const stop = startGame(container, makeDoc(), {
    ...(storage ? { storage } : {}),
    menuScreenElement: screens.menu,
    setupScreenElement: screens.setup,
    settingsScreenElement: screens.settings,
    practiceScreenElement: screens.practice,
    aboutScreenElement: screens.about,
    gameScreenElement: screens.game,
    setupButtonElement: setupButton,
    continueButtonElement: continueButton,
    practiceButtonElement: practiceButton,
    settingsButtonElement: settingsButton,
    aboutButtonElement: aboutButton,
    backToMenuElements: backButtons,
    newGameElement: newGameButton,
    modeElement: modeSelect,
  });
  return {
    stop,
    screens,
    setupButton,
    continueButton,
    practiceButton,
    settingsButton,
    aboutButton,
    backButtons,
    newGameButton,
    modeSelect,
  };
}

function memoryStorage(): {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
} {
  const data = new Map<string, string>();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}

// REQ: menu_screens
describe("menu screens", () => {
  it("opens on the main menu with continue hidden and no running game", () => {
    const r = rig(memoryStorage());
    try {
      assert.equal(r.screens.menu.display, "block");
      assert.equal(r.screens.game.display, "none");
      assert.equal(r.screens.setup.display, "none");
      assert.equal(r.screens.settings.display, "none");
      assert.equal(r.screens.practice.display, "none");
      assert.equal(r.screens.about.display, "none");
      assert.equal(r.continueButton.display, "none");
    } finally {
      r.stop();
    }
  });

  it("opens the practice menu from the main menu and goes back", () => {
    const r = rig(memoryStorage());
    try {
      r.practiceButton.click();
      assert.equal(r.screens.practice.display, "block");
      assert.equal(r.screens.menu.display, "none");
      r.backButtons[4].click();
      assert.equal(r.screens.menu.display, "block");
      assert.equal(r.screens.practice.display, "none");
    } finally {
      r.stop();
    }
  });

  it("navigates between menu and every screen", () => {
    const r = rig(memoryStorage());
    try {
      r.setupButton.click();
      assert.equal(r.screens.setup.display, "block");
      assert.equal(r.screens.menu.display, "none");
      r.backButtons[0].click();
      assert.equal(r.screens.menu.display, "block");
      r.settingsButton.click();
      assert.equal(r.screens.settings.display, "block");
      r.backButtons[1].click();
      assert.equal(r.screens.about.display, "none");
      r.aboutButton.click();
      assert.equal(r.screens.about.display, "block");
      r.backButtons[2].click();
      assert.equal(r.screens.menu.display, "block");
    } finally {
      r.stop();
    }
  });

  it("offers continue when a game is running and opens the game", () => {
    const storage = memoryStorage();
    saveGame(createGame(), storage);
    const r = rig(storage);
    try {
      assert.equal(r.continueButton.display, "");
      r.continueButton.click();
      assert.equal(r.screens.game.display, "block");
      assert.equal(r.screens.menu.display, "none");
      r.backButtons[3].click();
      assert.equal(r.screens.menu.display, "block");
    } finally {
      r.stop();
    }
  });

  it("starts a new game from the setup screen and shows the game", () => {
    const r = rig(memoryStorage());
    try {
      r.setupButton.click();
      r.newGameButton.click();
      assert.equal(r.screens.game.display, "block");
      assert.equal(r.screens.setup.display, "none");
    } finally {
      r.stop();
    }
  });

  it("keeps every setting across new games and resets only the position", () => {
    const customized: GameState = {
      ...createGame(),
      orientation: "black",
      autoFlip: true,
      hints: true,
      smartHints: false,
      showPins: false,
      showHanging: true,
      showThreats: true,
      showOverload: true,
      showStockfishHints: true,
      showMaiaHints: true,
      stockfishHint: "old",
      opponent: "maia",
      maiaRating: 1800,
    };
    const aiLevel = 5 as EngineLevel;
    const next = startNewGame(customized, {
      mode: "vs-computer",
      humanColor: "black",
      aiLevel,
      opponent: "stockfish",
      maiaRating: 2000,
    });
    assert.deepEqual(next.board, createInitialBoard());
    assert.equal(next.turn, "white");
    assert.equal(next.status, "playing");
    assert.equal(next.mode, "vs-computer");
    assert.equal(next.humanColor, "black");
    assert.equal(next.aiLevel, 5);
    assert.equal(next.opponent, "stockfish");
    assert.equal(next.maiaRating, 2000);
    assert.equal(next.orientation, "black");
    assert.equal(next.autoFlip, true);
    assert.equal(next.hints, true);
    assert.equal(next.smartHints, false);
    assert.equal(next.showPins, false);
    assert.equal(next.showHanging, true);
    assert.equal(next.showThreats, true);
    assert.equal(next.showOverload, true);
    assert.equal(next.showStockfishHints, true);
    assert.equal(next.showMaiaHints, true);
    assert.equal(next.stockfishHint, null);
    assert.equal(next.maiaHint, null);
    assert.equal(next.hintFen, null);
  });

  // REQ: new_game, computer_opponent, flip_board - a new computer game
  // opens from the human's side at once; two-player keeps the current
  // view. Auto turn is untouched: it only re-orients after moves.
  it("starts computer games from the human side and keeps two-player orientation", () => {
    const picks = (mode: GameState["mode"], humanColor: GameState["humanColor"]) => ({
      mode,
      humanColor,
      aiLevel: 3 as EngineLevel,
      opponent: "classic" as const,
      maiaRating: 1500,
    });
    const fromWhite: GameState = { ...createGame(), orientation: "white", autoFlip: true };
    const asBlack = startNewGame(fromWhite, picks("vs-computer", "black"));
    assert.equal(asBlack.orientation, "black");
    assert.equal(asBlack.autoFlip, true);
    const fromBlack: GameState = { ...createGame(), orientation: "black", autoFlip: true };
    const asWhite = startNewGame(fromBlack, picks("vs-computer", "white"));
    assert.equal(asWhite.orientation, "white");
    assert.equal(asWhite.autoFlip, true);
    const pvpWhite: GameState = { ...createGame(), orientation: "white", autoFlip: false };
    assert.equal(startNewGame(pvpWhite, picks("two-player", "white")).orientation, "white");
    const pvpBlack: GameState = { ...createGame(), orientation: "black", autoFlip: false };
    const kept = startNewGame(pvpBlack, picks("two-player", "white"));
    assert.equal(kept.orientation, "black");
    assert.equal(kept.autoFlip, false);
  });

  it("reuses the cached start position after a new game instead of refetching", async () => {
    const analysed: string[] = [];
    const engine = {
      kind: "stockfish" as const,
      bestMove: async (fen: string) => ({ id: 1, fen, move: null }),
      analyse: async (fen: string) => {
        analysed.push(fen);
        return {
          id: 1,
          fen,
          best: null,
          score: { cp: 20, mate: null },
          depth: 12,
          pv: ["e2e4"],
          moveProbs: [],
        };
      },
      stop: () => {},
      dispose: () => {},
    };
    const sfHints = makeScreen();
    const newGameButton = makeScreen();
    const modeSelect = makeScreen();
    modeSelect.value = "two-player";
    const engineHints = makeScreen();
    const stop = startGame(makeScreen(), makeDoc(), {
      newGameElement: newGameButton,
      modeElement: modeSelect,
      sfHintsElement: sfHints,
      engineHintsElement: engineHints,
      computerDelayMs: 5,
      createEngine: () => engine,
    });
    try {
      sfHints.setChecked(true);
      await new Promise((resolve) => setTimeout(resolve, 30));
      assert.equal(analysed.length, 1);
      newGameButton.click();
      await new Promise((resolve) => setTimeout(resolve, 30));
      assert.equal(analysed.length, 1);
      assert.ok(
        engineHints.children.some((row) =>
          (row.textContent ?? "").includes("White is slightly better"),
        ),
      );
    } finally {
      stop();
    }
  });

  it("fetches once on load when hints are on with nothing cached", async () => {
    const data = new Map<string, string>();
    data.set(
      "chess-game-v2",
      JSON.stringify({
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
        mode: "two-player",
        humanColor: "white",
        aiLevel: 3,
        opponent: "classic",
        maiaRating: 1500,
        showStockfishHints: true,
      }),
    );
    const storage = {
      getItem: (key: string): string | null => data.get(key) ?? null,
      setItem: (key: string, value: string): void => void data.set(key, value),
      removeItem: (key: string): void => void data.delete(key),
    };
    const analysed: string[] = [];
    const engine = {
      kind: "stockfish" as const,
      bestMove: async (fen: string) => ({ id: 1, fen, move: null }),
      analyse: async (fen: string) => {
        analysed.push(fen);
        return {
          id: 1,
          fen,
          best: null,
          score: { cp: 20, mate: null },
          depth: 12,
          pv: ["e2e4"],
          moveProbs: [],
        };
      },
      stop: () => {},
      dispose: () => {},
    };
    const engineHints = makeScreen();
    const stop = startGame(makeScreen(), makeDoc(), {
      storage,
      engineHintsElement: engineHints,
      computerDelayMs: 5,
      createEngine: () => engine,
    });
    try {
      await new Promise((resolve) => setTimeout(resolve, 30));
      assert.equal(analysed.length, 1);
      assert.ok(
        engineHints.children.some((row) =>
          (row.textContent ?? "").includes("White is slightly better"),
        ),
      );
    } finally {
      stop();
    }
  });
});
