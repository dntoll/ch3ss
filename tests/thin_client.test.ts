// REQ: server_analysis - the thin client renders the server position and
// payload, posts actions for moves/undo/redo/new games, hovers from the
// payload with no network calls, and keeps view preferences across
// adopted positions. Driven through a real session store.
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startClientGame } from "../src/client_game.ts";
import type { ThinSender } from "../src/client_game.ts";
import type { ServerAction, ServerSession } from "../src/session_client.ts";
import type { GameState } from "../src/controller.ts";
import type { ServerEngineAnalysis } from "../src/session_client.ts";
import type { DocumentLike, ElementLike } from "../src/view.ts";
import { createStore } from "../server/sessions.js";
import type { SessionStore } from "../server/sessions.js";

interface FakeSquare extends ElementLike {
  children: FakeSquare[];
  attrs: Record<string, string>;
  listeners: Record<string, (() => void)[]>;
  styles: Record<string, string>;
  anims: unknown[];
  value: string;
  checked: boolean;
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
  const anims: unknown[] = [];
  let html = "";
  return {
    className: "",
    textContent: null,
    value: "",
    checked: false,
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
    anims,
    style: { setProperty: (name: string, value: string) => void (styles[name] = value) },
    appendChild: (child: ElementLike) => void children.push(child as FakeSquare),
    setAttribute: (name: string, value: string) => void (attrs[name] = value),
    addEventListener: (type: string, listener: () => void) => void (listeners[type] ??= []).push(listener),
    animate: () => void anims.push(true),
    click: () => void (listeners["click"] ?? []).forEach((listener) => listener()),
    hover: () => void (listeners["mouseenter"] ?? []).forEach((listener) => listener()),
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

function makeCheckbox(): FakeSquare & { setChecked(v: boolean): void } {
  const el = makeSquare() as FakeSquare & { setChecked(v: boolean): void };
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

function statusOf(status: ElementLike): string | null {
  return status.textContent;
}

const tick = async (): Promise<void> => {
  await new Promise((resolve) => setTimeout(resolve, 20));
};

// REQ: server_analysis
describe("thin client", () => {
  let dir: string;
  let store: SessionStore;
  let id: string;
  let calls: ServerAction[];

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "chess-thin-"));
    store = createStore(path.join(dir, "sessions.db"));
    id = (await store.create()).id;
    calls = [];
  });

  afterEach(() => {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function sender(): ThinSender {
    return async (action: ServerAction): Promise<ServerSession | null> => {
      calls.push(action);
      try {
        const session = await store.applyAction(id, action);
        return { id, state: session.state, analysis: session.analysis };
      } catch {
        return null;
      }
    };
  }

  async function boot(
    extra: Record<string, unknown> = {},
    fetchAnalysis: (fen: string) => Promise<ServerEngineAnalysis | null> = async () => null,
  ): Promise<{
    container: FakeContainer;
    status: FakeSquare;
    stop: () => void;
  }> {
    const record = await store.get(id);
    assert.ok(record !== null && record.analysis);
    const initial: ServerSession = { id, state: record.state, analysis: record.analysis };
    const container = makeContainer();
    const status = makeSquare();
    const stop = startClientGame(container, makeDoc(), {
      sender: sender(),
      initial,
      fetchAnalysis,
      statusElement: status,
      ...(extra as object),
    } as Parameters<typeof startClientGame>[2]);
    await tick();
    return { container, status, stop };
  }

  it("renders the server position and status", async () => {
    const { container, status, stop } = await boot();
    try {
      assert.equal(pieceOn(container, "e2"), "white-pawn");
      assert.equal(statusOf(status), "White to move.");
    } finally {
      stop();
    }
  });

  it("posts a move action and renders the adopted answer", async () => {
    const { container, stop } = await boot();
    try {
      squareByName(container, "e2").click();
      squareByName(container, "e4").click();
      await tick();
      // REQ: player_profile - the move carries which help layers and tips
      // were visible (defaults: pins and hanging on) and whether coach
      // advice had been shown, so the server can mark it clean or not.
      assert.deepEqual(calls, [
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
    } finally {
      stop();
    }
  });

  it("reports a shown preview in the move flags only when the setting is on", async () => {
    const off = await boot();
    try {
      squareByName(off.container, "e2").click();
      squareByName(off.container, "e4").hover();
      await tick();
      squareByName(off.container, "e4").click();
      await tick();
      assert.equal(calls[calls.length - 1].type, "move");
      assert.equal((calls[calls.length - 1] as { flags?: { hoverShown?: boolean } }).flags?.hoverShown, false);
    } finally {
      off.stop();
    }
    const preview = makeSquare();
    (preview as unknown as { setChecked(v: boolean): void }).setChecked = (value: boolean) => {
      preview.checked = value;
      for (const listener of preview.listeners.change ?? []) listener();
    };
    const on = await boot({ previewElement: preview });
    try {
      (preview as unknown as { setChecked(v: boolean): void }).setChecked(true);
      squareByName(on.container, "e7").click(); // black to move after the first part
      squareByName(on.container, "e5").hover();
      await tick();
      squareByName(on.container, "e5").click();
      await tick();
      assert.equal(calls[calls.length - 1].type, "move");
      assert.equal((calls[calls.length - 1] as { flags?: { hoverShown?: boolean } }).flags?.hoverShown, true);
      assert.equal((calls[calls.length - 1] as { from?: string }).from, "e7");
    } finally {
      on.stop();
    }
  });

  it("does not replay the takeback animation on later selection or hover", async () => {
    function totalAnims(): number {
      const visit = (node: FakeSquare): number =>
        node.anims.length + node.children.reduce((sum, child) => sum + visit(child), 0);
      return container.squares.reduce((sum, square) => sum + visit(square), 0);
    }
    const undo = makeSquare();
    const { container, stop } = await boot({ undoElement: undo });
    try {
      squareByName(container, "e2").click();
      squareByName(container, "e4").click();
      await tick();
      undo.click();
      await tick();
      squareByName(container, "g1").click();
      assert.equal(totalAnims(), 0);
      squareByName(container, "f3").hover();
      await tick();
      assert.equal(totalAnims(), 0);
    } finally {
      stop();
    }
  });

  it("hovers from the payload with no network calls", async () => {
    const { container, stop } = await boot();
    try {
      squareByName(container, "e2").click();
      assert.equal(calls.length, 0);
      squareByName(container, "e4").hover();
      await tick();
      assert.equal(calls.length, 0);
      assert.equal(pieceOn(container, "e4"), null);
    } finally {
      stop();
    }
  });

  it("posts undo and renders the answer", async () => {
    const undo = makeSquare();
    const { container, stop } = await boot({ undoElement: undo });
    try {
      squareByName(container, "e2").click();
      squareByName(container, "e4").click();
      await tick();
      assert.equal(pieceOn(container, "e4"), "white-pawn");
      undo.click();
      await tick();
      assert.deepEqual(calls.map((call) => call.type), ["move", "undo"]);
      assert.equal(pieceOn(container, "e2"), "white-pawn");
      assert.equal(pieceOn(container, "e4"), null);
    } finally {
      stop();
    }
  });

  it("keeps view preferences across adopted positions", async () => {
    const hints = makeCheckbox();
    const { container, stop } = await boot({ hintsElement: hints });
    try {
      hints.setChecked(true);
      squareByName(container, "e2").click();
      squareByName(container, "e4").click();
      await tick();
      assert.equal(pieceOn(container, "e4"), "white-pawn");
      assert.equal(hints.checked, true);
    } finally {
      stop();
    }
  });

  it("keeps the last known position when the server cannot be reached", async () => {
    const record = await store.get(id);
    assert.ok(record !== null && record.analysis);
    const container = makeContainer();
    const stop = startClientGame(container, makeDoc(), {
      sender: async () => null,
      fetchAnalysis: async () => null,
      initial: { id, state: record.state, analysis: record.analysis },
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

  it("navigates menu screens and starts a new game through the server", async () => {
    const menu = makeSquare();
    const setup = makeSquare();
    const gameScreen = makeSquare();
    const setupButton = makeSquare();
    const newGameButton = makeSquare();
    const mode = makeSquare();
    mode.value = "two-player";
    const { container, stop } = await boot({
      menuScreenElement: menu,
      setupScreenElement: setup,
      gameScreenElement: gameScreen,
      setupButtonElement: setupButton,
      newGameElement: newGameButton,
      modeElement: mode,
    });
    try {
      assert.equal(menu.styles["display"], "block");
      assert.equal(setup.styles["display"], "none");
      setupButton.click();
      assert.equal(setup.styles["display"], "block");
      assert.equal(menu.styles["display"], "none");
      newGameButton.click();
      await tick();
      const last = calls[calls.length - 1];
      assert.equal(last?.type, "newGame");
      assert.equal(gameScreen.styles["display"], "block");
      assert.equal(pieceOn(container, "e2"), "white-pawn");
    } finally {
      stop();
    }
  });

  // REQ: new_game, computer_opponent, flip_board - a new server game
  // shows the board from the human's side at once; Auto turn stays as
  // it was.
  it("shows a new server game from the human side and leaves auto turn alone", async () => {
    const newGameButton = makeSquare();
    const mode = makeSquare();
    mode.value = "two-player";
    const autoFlip = makeCheckbox();
    const { container, stop } = await boot({
      newGameElement: newGameButton,
      modeElement: mode,
      autoFlipElement: autoFlip,
    });
    mode.value = "black";
    try {
      const firstSquare = (): string | undefined => container.squares[0]?.attrs["data-square"];
      assert.equal(firstSquare(), "a8");
      newGameButton.click();
      await tick();
      assert.equal(firstSquare(), "h1");
      assert.equal(autoFlip.checked, false);
      mode.value = "white";
      newGameButton.click();
      await tick();
      assert.equal(firstSquare(), "a8");
      assert.equal(autoFlip.checked, false);
    } finally {
      stop();
    }
  });

  it("opens the profile page from the menu and renders it read-only", async () => {
    const menu = makeSquare();
    const profile = makeSquare();
    const profileButton = makeSquare();
    const target = makeSquare();
    const { stop } = await boot({
      menuScreenElement: menu,
      profileScreenElement: profile,
      profileButtonElement: profileButton,
      backToMenuElements: [],
      profileElement: target,
      getProfile: async () => ({
        cleanMoves: 25,
        ratingEstimate: { rating: 1600, uncertainty: 120, moves: 25 },
        skills: {},
      }),
    });
    try {
      const dump = (el: FakeSquare): string =>
        (el.textContent ?? "") + el.children.map(dump).join(" ");
      profileButton.click();
      await tick();
      await tick();
      assert.equal(profile.styles["display"], "block");
      assert.equal(menu.styles["display"], "none");
      assert.ok(dump(target).includes("Spelarprofil"), "profile heading renders");
      assert.ok(dump(target).includes("1600"), "rating renders");
    } finally {
      stop();
    }
  });

  it("renders server engine hints without worker engines", async () => {
    const engineHints = makeSquare();
    const sfHints = makeCheckbox();
    const { stop } = await boot(
      {
        engineHintsElement: engineHints,
        sfHintsElement: sfHints,
      },
      async (fen: string) => ({
        fen,
        stockfish: {
          score: { cp: 30, mate: null },
          best: { from: "e2", to: "e4" },
          lines: [],
        },
        maia: null,
      }),
    );
    try {
      sfHints.setChecked(true);
      await tick();
      await tick();
      const rows = engineHints.children.map((row) => row.textContent ?? "");
      assert.ok(
        rows.some((text) => text.includes("Best for White: e4")),
        `hint rows: ${JSON.stringify(rows)}`,
      );
    } finally {
      stop();
    }
  });

  it("marks fake answers and shows the debug view", async () => {
    const coachHints = makeCheckbox();
    const debugToggle = makeCheckbox();
    const panel = makeSquare();
    const engineHints = makeSquare();
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () => ({
      ok: true,
      json: async () => ({
        text: "Bra spelat!",
        fake: true,
        debug: { prompt: "PROMPT-XYZ", answer: "Bra spelat!", provider: "fake", cached: false },
      }),
    })) as unknown as typeof fetch;
    try {
      const { stop } = await boot({
        coachHintsElement: coachHints,
        coachDebugElement: debugToggle,
        debugPanelElement: panel,
        engineHintsElement: engineHints,
      });
      try {
        coachHints.setChecked(true);
        await tick();
        await tick();
        const rows = engineHints.children.map((row) => row.textContent ?? "");
        assert.ok(rows.some((text) => text.includes("(demo – no AI key)")), JSON.stringify(rows));
        assert.equal(panel.textContent, "");
        debugToggle.setChecked(true);
        assert.match(panel.textContent ?? "", /PROMPT-XYZ/);
        assert.match(panel.textContent ?? "", /provider: fake/i);
      } finally {
        stop();
      }
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  // REQ: eval_graph - the sparkline keeps every analysed position, not
  // just the latest: the server clears per-position hint data on each
  // action, so the client journals fen->score itself.
  it("plots every analysed position in the graph", async () => {
    const engineGraph = makeSquare();
    const sfHints = makeCheckbox();
    const { container, stop } = await boot(
      {
        engineGraphElement: engineGraph,
        sfHintsElement: sfHints,
      },
      async (fen: string) => ({
        fen,
        stockfish: {
          score: { cp: 30, mate: null },
          best: { from: "e2", to: "e4" },
          lines: [],
        },
        maia: null,
      }),
    );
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
      assert.ok(dots >= 2, `expected history dots, got ${dots}: ${engineGraph.innerHTML.slice(0, 200)}`);
    } finally {
      stop();
    }
  });

  it("refuses to boot without an analysis payload", () => {
    const record = { id, state: null as unknown as GameState };
    assert.throws(() =>
      startClientGame(makeContainer(), makeDoc(), {
        sender: sender(),
        fetchAnalysis: async () => null,
        initial: record as ServerSession,
      }),
    );
  });

  // REQ: robustness - reserved layout space appears with the toggles so the
  // page never jumps when hint content loads after a move.
  it("reserves hint and graph space only while hints are enabled", async () => {
    const engineHints = makeSquare();
    const engineGraph = makeSquare();
    const sfHints = makeCheckbox();
    const { stop } = await boot({
      engineHintsElement: engineHints,
      engineGraphElement: engineGraph,
      sfHintsElement: sfHints,
    });
    try {
      assert.equal(engineHints.className, "");
      assert.equal(engineGraph.className, "");
      sfHints.setChecked(true);
      assert.equal(engineHints.className, "hints-on");
      assert.equal(engineGraph.className, "graph-on");
      sfHints.setChecked(false);
      assert.equal(engineHints.className, "");
      assert.equal(engineGraph.className, "");
    } finally {
      stop();
    }
  });

  // REQ: robustness - a click gets immediate feedback: the selection and
  // hover preview clear synchronously instead of lingering until the
  // server answers.
  it("clears the selection immediately when a move is posted", async () => {
    const { container, stop } = await boot();
    try {
      squareByName(container, "e2").click();
      assert.match(squareByName(container, "e2").className, /selected/);
      squareByName(container, "e4").click();
      assert.equal(calls.length, 1);
      assert.ok(!squareByName(container, "e2").className.includes("selected"));
      assert.ok(
        !container.squares.some((square) => square.className.includes("legal-move")),
        "no legal targets linger while the server answers",
      );
      await tick();
      assert.equal(pieceOn(container, "e4"), "white-pawn");
    } finally {
      stop();
    }
  });
});
