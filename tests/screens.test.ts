import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { saveGame, startGame } from "../src/controller.ts";
import { createGame } from "../src/controller.ts";
import type { DocumentLike, ElementLike } from "../src/view.ts";

interface FakeScreen extends ElementLike {
  display: string;
  click(): void;
  setChecked(value: boolean): void;
}

function makeScreen(): FakeScreen {
  const listeners: Record<string, (() => void)[]> = {};
  const el: FakeScreen = {
    className: "",
    textContent: null,
    innerHTML: "",
    checked: false,
    value: "",
    display: "",
    style: {
      setProperty(name: string, value: string): void {
        if (name === "display") el.display = value;
      },
    },
    appendChild(): void {},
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
  screens: Record<"menu" | "setup" | "settings" | "about" | "game", FakeScreen>;
  setupButton: FakeScreen;
  continueButton: FakeScreen;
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
    about: makeScreen(),
    game: makeScreen(),
  };
  const setupButton = makeScreen();
  const continueButton = makeScreen();
  const settingsButton = makeScreen();
  const aboutButton = makeScreen();
  const backButtons = [makeScreen(), makeScreen(), makeScreen(), makeScreen()];
  const newGameButton = makeScreen();
  const modeSelect = makeScreen();
  modeSelect.value = "black";
  const container = makeScreen();
  const stop = startGame(container, makeDoc(), {
    ...(storage ? { storage } : {}),
    menuScreenElement: screens.menu,
    setupScreenElement: screens.setup,
    settingsScreenElement: screens.settings,
    aboutScreenElement: screens.about,
    gameScreenElement: screens.game,
    setupButtonElement: setupButton,
    continueButtonElement: continueButton,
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
      assert.equal(r.screens.about.display, "none");
      assert.equal(r.continueButton.display, "none");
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

  it("keeps hint toggles across new games and hints the fresh position", async () => {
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
    const stop = startGame(makeScreen(), makeDoc(), {
      newGameElement: newGameButton,
      modeElement: modeSelect,
      sfHintsElement: sfHints,
      computerDelayMs: 5,
      createEngine: () => engine,
    });
    try {
      sfHints.setChecked(true);
      await new Promise((resolve) => setTimeout(resolve, 30));
      const before = analysed.length;
      assert.ok(before > 0);
      newGameButton.click();
      await new Promise((resolve) => setTimeout(resolve, 30));
      assert.ok(
        analysed.length > before,
        "expected a fresh hint refresh after new game",
      );
    } finally {
      stop();
    }
  });
});
