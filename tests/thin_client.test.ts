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
import { buildBook, parseTsv } from "../server/openings.js";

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

  // REQ: mobile_board_layout - the bare turn lives in the frame-top
  // overlay while the game runs, so the status row stays empty.
  it("renders the server position and status", async () => {
    const frameOpponent = makeSquare();
    const frameTurn = makeSquare();
    const { container, status, stop } = await boot({
      frameOpponentElement: frameOpponent,
      frameTurnElement: frameTurn,
    });
    try {
      assert.equal(pieceOn(container, "e2"), "white-pawn");
      assert.equal(statusOf(frameTurn), "White to move");
      assert.ok(statusOf(frameOpponent) !== null);
      assert.equal(statusOf(status), "");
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

  // REQ: computer_opponent - in computer games only the human's pieces
  // are selectable and only on the human's turn: while the computer's
  // reply is pending the board is locked, so the opponent's pieces can
  // never be moved by the human.
  it("locks the board on the computer's turn in vs-computer games", async () => {
    await store.applyAction(id, {
      type: "newGame",
      mode: "vs-computer",
      humanColor: "white",
      aiLevel: 3,
      opponent: "classic",
      maiaRating: 1500,
    });
    // The classic reply waits out the long delay, so the computer's turn
    // stays open while the clicks below land.
    const { container, stop } = await boot({ computerDelayMs: 60000 });
    try {
      squareByName(container, "e2").click();
      squareByName(container, "e4").click();
      await tick();
      assert.equal(
        calls.filter((call) => call.type === "move").length,
        1,
        "the human move is posted",
      );
      squareByName(container, "e7").click();
      await tick();
      assert.ok(
        !squareByName(container, "e7").className.includes("selected"),
        "the computer's pawn is not selectable on its turn",
      );
      squareByName(container, "e5").click();
      await tick();
      assert.equal(
        calls.filter((call) => call.type === "move").length,
        1,
        "no move is posted on the computer's turn",
      );
      assert.equal(pieceOn(container, "e7"), "black-pawn");
      assert.equal(pieceOn(container, "e5"), null);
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
      // The takeback glide itself played above and stays on its kept
      // square; selection and hover below must not add another one.
      const played = totalAnims();
      squareByName(container, "g1").click();
      assert.equal(totalAnims(), played);
      squareByName(container, "f3").hover();
      await tick();
      assert.equal(totalAnims(), played);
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

  // REQ: coach_game - the coach's automatic hint layers survive adoption:
  // the client's view preferences must not wipe what the coach lit.
  it("keeps the coach's automatic hint layers when adopting the reply", async () => {
    const record = await store.get(id);
    assert.ok(record !== null && record.analysis);
    const hints = makeCheckbox();
    const pins = makeCheckbox();
    const container = makeContainer();
    const layered = {
      ...record.state,
      coachGame: true,
      coachLayers: { hints: true, showPins: true, showHanging: false, showThreats: false, showOverload: false },
      hints: true,
      showPins: true,
    };
    const stop = startClientGame(container, makeDoc(), {
      sender: async () => ({ id, state: layered, analysis: record.analysis }) as ServerSession,
      fetchAnalysis: async () => null,
      initial: { id, state: record.state, analysis: record.analysis },
      hintsElement: hints,
      pinsElement: pins,
    });
    try {
      assert.equal(hints.checked, false);
      squareByName(container, "e2").click();
      squareByName(container, "e4").click();
      await tick();
      assert.equal(hints.checked, true);
      assert.equal(pins.checked, true);
    } finally {
      stop();
    }
  });

  // REQ: coach_game - a move by the player clears the board marking but
  // keeps the coach text chips clickable.
  it("clears the board marking on the player's move but keeps the chips", async () => {
    const record = await store.get(id);
    assert.ok(record !== null && record.analysis);
    const advice = "Bra tänkt med e4.";
    const container = makeContainer();
    const engineHints = makeSquare();
    const withAdvice = (state: typeof record.state, fen: string): typeof record.state =>
      ({ ...state, coachAdvice: advice, coachFen: fen, coachIsDemo: false }) as typeof record.state;
    const stop = startClientGame(container, makeDoc(), {
      sender: async (action: ServerAction): Promise<ServerSession | null> => {
        calls.push(action);
        const session = await store.applyAction(id, action);
        assert.ok(session.analysis);
        return { id, state: withAdvice(session.state, session.analysis.fen), analysis: session.analysis };
      },
      fetchAnalysis: async () => null,
      initial: { id, state: withAdvice(record.state, record.analysis.fen), analysis: record.analysis },
      engineHintsElement: engineHints,
    });
    await tick();
    try {
      const chips = (): FakeSquare[] =>
        engineHints.children.flatMap((row) => row.children).filter((child) => child.className === "coach-chip");
      assert.equal(chips().length, 1);
      chips()[0].click();
      assert.ok(squareByName(container, "e4").className.includes("coach-mark"));
      squareByName(container, "e2").click();
      squareByName(container, "e4").click();
      await tick();
      assert.equal(pieceOn(container, "e4"), "white-pawn");
      assert.ok(!squareByName(container, "e4").className.includes("coach-mark"));
      assert.equal(chips().length, 1);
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

  // REQ: menu_screens - the main menu opens the practice menu and its
  // back button returns to the menu.
  it("opens the practice menu from the main menu and goes back", async () => {
    const menu = makeSquare();
    const practice = makeSquare();
    const practiceButton = makeSquare();
    const backButton = makeSquare();
    const { stop } = await boot({
      menuScreenElement: menu,
      practiceScreenElement: practice,
      practiceButtonElement: practiceButton,
      backToMenuElements: [backButton],
    });
    try {
      assert.equal(menu.styles["display"], "block");
      assert.equal(practice.styles["display"], "none");
      practiceButton.click();
      assert.equal(practice.styles["display"], "block");
      assert.equal(menu.styles["display"], "none");
      backButton.click();
      assert.equal(menu.styles["display"], "block");
      assert.equal(practice.styles["display"], "none");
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

  // REQ: adaptive_opponent - a new adaptive game bakes the picked level
  // into maiaRating and shows the level plus its reason, with no
  // internal keys.
  it("shows the picked level and its reason for a new adaptive game", async () => {
    const newGameButton = makeSquare();
    const mode = makeSquare();
    mode.value = "two-player";
    const engine = makeSquare();
    engine.value = "classic";
    const rating = makeSquare();
    rating.value = "1500";
    const challenge = makeSquare();
    challenge.value = "even";
    const note = makeSquare();
    const { stop } = await boot({
      newGameElement: newGameButton,
      modeElement: mode,
      engineElement: engine,
      ratingElement: rating,
      challengeElement: challenge,
      adaptiveNoteElement: note,
    });
    try {
      mode.value = "white";
      engine.value = "maia-adaptive";
      rating.value = "1400";
      newGameButton.click();
      await tick();
      await tick();
      const text = note.textContent ?? "";
      assert.match(text, /Maia 1400/);
      assert.match(text, /för lite data ännu/);
      assert.ok(!text.includes("maia-adaptive"), `no internal opponent key: ${text}`);
      const sent = calls.filter((call) => call.type === "newGame");
      assert.equal(sent.length, 1);
      assert.equal((sent[0] as { challenge?: string }).challenge, "even");
    } finally {
      stop();
    }
  });

  // REQ: adaptive_opponent - giving up asks first; Ja resigns through
  // the server, Fortsätt spela drops it.
  it("confirms before resigning an adaptive game", async () => {
    const newGameButton = makeSquare();
    const mode = makeSquare();
    const engine = makeSquare();
    const rating = makeSquare();
    const challenge = makeSquare();
    const resign = makeSquare();
    const dialog = makeSquare();
    const text = makeSquare();
    const ok = makeSquare();
    const cancel = makeSquare();
    const status = makeSquare();
    const { container, stop } = await boot({
      newGameElement: newGameButton,
      modeElement: mode,
      engineElement: engine,
      ratingElement: rating,
      challengeElement: challenge,
      resignElement: resign,
      confirmDialogElement: dialog,
      confirmTextElement: text,
      confirmOkElement: ok,
      confirmCancelElement: cancel,
      statusElement: status,
      computerDelayMs: 60000,
    });
    try {
      mode.value = "white";
      engine.value = "maia-adaptive";
      rating.value = "1400";
      challenge.value = "even";
      newGameButton.click();
      await tick();
      squareByName(container, "e2").click();
      squareByName(container, "e4").click();
      await tick();
      const resignCount = (): number => calls.filter((call) => call.type === "resign").length;
      resign.click();
      assert.equal(dialog.styles["display"], "block");
      assert.equal(text.textContent, "Ge upp partiet? Det räknas som förlust.");
      assert.equal(resignCount(), 0);
      cancel.click();
      assert.equal(dialog.styles["display"], "none");
      assert.equal(resignCount(), 0);
      resign.click();
      ok.click();
      await tick();
      assert.equal(resignCount(), 1);
      assert.equal(dialog.styles["display"], "none");
      assert.match(status.textContent ?? "", /Resigned/);
    } finally {
      stop();
    }
  });

  // REQ: adaptive_opponent - starting over mid-game with 4+ own moves
  // asks first; Ja abandons through the server, Fortsätt spela keeps it.
  it("confirms before abandoning an adaptive game with a new game", async () => {
    const newGameButton = makeSquare();
    const mode = makeSquare();
    const engine = makeSquare();
    const rating = makeSquare();
    const challenge = makeSquare();
    const dialog = makeSquare();
    const text = makeSquare();
    const ok = makeSquare();
    const cancel = makeSquare();
    // REQ: computer_opponent - the opponent's replies arrive through the
    // client's own computer timer with scripted answers, so the test only
    // ever clicks white moves, never the opponent's pieces.
    const scripted: Array<{ from: string; to: string }> = [
      { from: "e7", to: "e5" },
      { from: "b8", to: "c6" },
      { from: "f8", to: "c5" },
    ];
    store.close();
    store = createStore(path.join(dir, "stub.db"), {
      engines: {
        stockfish: {
          async analyse() {
            return { score: { cp: 20, mate: null }, best: null, lines: [] };
          },
          async play() {
            return { move: null };
          },
        },
        maia: {
          async analyse() {
            return { probs: [] };
          },
          async play() {
            return scripted.shift() ?? null;
          },
        },
      },
    });
    id = (await store.create()).id;
    const { container, stop } = await boot({
      newGameElement: newGameButton,
      modeElement: mode,
      engineElement: engine,
      ratingElement: rating,
      challengeElement: challenge,
      confirmDialogElement: dialog,
      confirmTextElement: text,
      confirmOkElement: ok,
      confirmCancelElement: cancel,
      computerDelayMs: 20,
    });
    const waitForPiece = async (square: string, piece: string | null): Promise<void> => {
      const start = Date.now();
      for (;;) {
        if (pieceOn(container, square) === piece) return;
        if (Date.now() - start > 30000) throw new Error(`timed out waiting for ${piece} on ${square}`);
        await tick();
      }
    };
    const waitForReplies = async (n: number): Promise<void> => {
      const start = Date.now();
      for (;;) {
        if (calls.filter((call) => call.type === "computerMove").length >= n) return;
        if (Date.now() - start > 30000) throw new Error(`timed out waiting for ${n} black replies`);
        await tick();
      }
    };
    const playWhite = async (from: string, to: string, reply: number | null): Promise<void> => {
      squareByName(container, from).click();
      squareByName(container, to).click();
      await tick();
      if (reply !== null) await waitForReplies(reply);
    };
    try {
      mode.value = "white";
      engine.value = "maia-adaptive";
      rating.value = "1400";
      challenge.value = "even";
      newGameButton.click();
      await tick();
      await playWhite("e2", "e4", 1);
      await waitForPiece("e5", "black-pawn");
      await playWhite("g1", "f3", 2);
      await waitForPiece("c6", "black-knight");
      await playWhite("f1", "c4", 3);
      await waitForPiece("c5", "black-bishop");
      await playWhite("d2", "d3", 4);
      await tick();
      const newGameCount = (): number => calls.filter((call) => call.type === "newGame").length;
      assert.equal(newGameCount(), 1);
      newGameButton.click();
      assert.equal(dialog.styles["display"], "block");
      assert.equal(text.textContent, "Partiet pågår. Avbryta och räkna det som förlust?");
      assert.equal(newGameCount(), 1);
      cancel.click();
      assert.equal(dialog.styles["display"], "none");
      assert.equal(newGameCount(), 1);
      newGameButton.click();
      ok.click();
      await tick();
      assert.equal(newGameCount(), 2);
      assert.equal(dialog.styles["display"], "none");
    } finally {
      stop();
    }
  });

  // REQ: adaptive_opponent - the new-game abort dialog lives on the
  // setup screen (not the hidden game view); Ja starts the new game and
  // shows the game view, Fortsätt spela goes back to the ongoing game.
  it("aborts from the setup screen and returns to the game on cancel", async () => {
    const newGameButton = makeSquare();
    const mode = makeSquare();
    const engine = makeSquare();
    const rating = makeSquare();
    const challenge = makeSquare();
    const gameDialog = makeSquare();
    const gameText = makeSquare();
    const gameOk = makeSquare();
    const gameCancel = makeSquare();
    const setupDialog = makeSquare();
    const setupText = makeSquare();
    const setupOk = makeSquare();
    const setupCancel = makeSquare();
    const setupScreen = makeSquare();
    const gameScreen = makeSquare();
    // REQ: computer_opponent - the opponent's replies arrive through the
    // client's own computer timer with scripted answers, so the test only
    // ever clicks white moves, never the opponent's pieces.
    const scripted: Array<{ from: string; to: string }> = [
      { from: "e7", to: "e5" },
      { from: "b8", to: "c6" },
      { from: "f8", to: "c5" },
    ];
    store.close();
    store = createStore(path.join(dir, "stub.db"), {
      engines: {
        stockfish: {
          async analyse() {
            return { score: { cp: 20, mate: null }, best: null, lines: [] };
          },
          async play() {
            return { move: null };
          },
        },
        maia: {
          async analyse() {
            return { probs: [] };
          },
          async play() {
            return scripted.shift() ?? null;
          },
        },
      },
    });
    id = (await store.create()).id;
    const { container, stop } = await boot({
      newGameElement: newGameButton,
      modeElement: mode,
      engineElement: engine,
      ratingElement: rating,
      challengeElement: challenge,
      confirmDialogElement: gameDialog,
      confirmTextElement: gameText,
      confirmOkElement: gameOk,
      confirmCancelElement: gameCancel,
      setupConfirmDialogElement: setupDialog,
      setupConfirmTextElement: setupText,
      setupConfirmOkElement: setupOk,
      setupConfirmCancelElement: setupCancel,
      setupScreenElement: setupScreen,
      gameScreenElement: gameScreen,
      computerDelayMs: 20,
    });
    const waitForPiece = async (square: string, piece: string | null): Promise<void> => {
      const start = Date.now();
      for (;;) {
        if (pieceOn(container, square) === piece) return;
        if (Date.now() - start > 30000) throw new Error(`timed out waiting for ${piece} on ${square}`);
        await tick();
      }
    };
    const waitForReplies = async (n: number): Promise<void> => {
      const start = Date.now();
      for (;;) {
        if (calls.filter((call) => call.type === "computerMove").length >= n) return;
        if (Date.now() - start > 30000) throw new Error(`timed out waiting for ${n} black replies`);
        await tick();
      }
    };
    const playWhite = async (from: string, to: string, reply: number | null): Promise<void> => {
      squareByName(container, from).click();
      squareByName(container, to).click();
      await tick();
      if (reply !== null) await waitForReplies(reply);
    };
    try {
      mode.value = "white";
      engine.value = "maia-adaptive";
      rating.value = "1400";
      challenge.value = "even";
      newGameButton.click();
      await tick();
      await playWhite("e2", "e4", 1);
      await waitForPiece("e5", "black-pawn");
      await playWhite("g1", "f3", 2);
      await waitForPiece("c6", "black-knight");
      await playWhite("f1", "c4", 3);
      await waitForPiece("c5", "black-bishop");
      await playWhite("d2", "d3", 4);
      await tick();
      const newGameCount = (): number => calls.filter((call) => call.type === "newGame").length;
      assert.equal(newGameCount(), 1);
      newGameButton.click();
      assert.equal(setupDialog.styles["display"], "block");
      assert.equal(setupText.textContent, "Partiet pågår. Avbryta och räkna det som förlust?");
      assert.equal(gameDialog.styles["display"], "none");
      assert.equal(newGameCount(), 1);
      setupCancel.click();
      assert.equal(setupDialog.styles["display"], "none");
      assert.equal(newGameCount(), 1);
      assert.equal(gameScreen.styles["display"], "block");
      newGameButton.click();
      assert.equal(setupDialog.styles["display"], "block");
      setupOk.click();
      await tick();
      assert.equal(newGameCount(), 2);
      assert.equal(setupDialog.styles["display"], "none");
      assert.equal(gameScreen.styles["display"], "block");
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

  // REQ: coach_feedback - fake feedback is visibly marked and the debug
  // view shows exactly what the model got and answered.
  it("marks fake answers and shows the debug view", async () => {
    const feedbackHints = makeCheckbox();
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
      const { container, stop } = await boot({
        feedbackHintsElement: feedbackHints,
        coachDebugElement: debugToggle,
        debugPanelElement: panel,
        engineHintsElement: engineHints,
      });
      try {
        // Two-player moves need no engine: after Black's reply it is
        // White's turn again with a White move to comment.
        feedbackHints.setChecked(true);
        squareByName(container, "e2").click();
        squareByName(container, "e4").click();
        await tick();
        squareByName(container, "e7").click();
        squareByName(container, "e5").click();
        await tick();
        await tick();
        const rows = engineHints.children.map((row) => row.textContent ?? "");
        assert.ok(rows.some((text) => text.includes("Bra spelat!")), JSON.stringify(rows));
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

// REQ: opening_names - the row shows the known name with the toggle on
// and nothing with it off; the name never dirties a move, and hint and
// feedback requests carry the toggle.
describe("thin client opening name", () => {
  const BOOK_TSV = ["eco\tname\tpgn", "B00\tKing's Pawn Game\t1. e4", "C20\tKing's Pawn Game\t1. e4 e5"].join(
    "\n",
  );

  let dir: string;
  let store: SessionStore;
  let id: string;
  let calls: ServerAction[];

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "chess-opening-"));
    store = createStore(path.join(dir, "sessions.db"), {
      openings: buildBook(parseTsv(BOOK_TSV)),
    });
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
        return { id, state: session.state, analysis: session.analysis, opening: session.opening };
      } catch {
        return null;
      }
    };
  }

  async function bootOpening(extra: Record<string, unknown> = {}): Promise<{
    container: FakeContainer;
    row: FakeSquare;
    toggle: FakeSquare & { setChecked(v: boolean): void };
    stop: () => void;
  }> {
    const record = await store.get(id);
    assert.ok(record !== null && record.analysis);
    const initial: ServerSession = {
      id,
      state: record.state,
      analysis: record.analysis,
      opening: record.opening,
    };
    const container = makeContainer();
    const row = makeSquare();
    const toggle = makeCheckbox();
    const stop = startClientGame(container, makeDoc(), {
      sender: sender(),
      initial,
      fetchAnalysis: async () => null,
      openingElement: row,
      openingToggleElement: toggle,
      ...(extra as object),
    } as Parameters<typeof startClientGame>[2]);
    await tick();
    return { container, row, toggle, stop };
  }

  it("shows the known name with the toggle on and hides it with the toggle off", async () => {
    const { container, row, toggle, stop } = await bootOpening();
    try {
      assert.equal(row.textContent, "", "no name at the starting position");
      assert.equal(toggle.checked, true, "new games default to on");
      squareByName(container, "e2").click();
      squareByName(container, "e4").click();
      await tick();
      assert.equal(row.textContent, "B00 · King's Pawn Game");
      toggle.setChecked(false);
      assert.equal(row.textContent, "", "toggle off hides the row");
      toggle.setChecked(true);
      assert.equal(row.textContent, "B00 · King's Pawn Game");
    } finally {
      stop();
    }
  });

  it("keeps the toggle across undo and never dirties the move", async () => {
    const undo = makeSquare();
    const { container, row, toggle, stop } = await bootOpening({ undoElement: undo });
    try {
      squareByName(container, "e2").click();
      squareByName(container, "e4").click();
      await tick();
      toggle.setChecked(false);
      assert.equal(row.textContent, "");
      undo.click();
      await tick();
      assert.equal(toggle.checked, false, "toggle survives undo");
      assert.equal(row.textContent, "", "still nothing after undo");
      squareByName(container, "e2").click();
      squareByName(container, "e4").click();
      await tick();
      const moves = calls.filter((call) => call.type === "move");
      assert.ok(moves.length >= 1);
      for (const move of moves) {
        assert.equal(
          (move as { coachShown?: boolean }).coachShown,
          false,
          "the shown name never marks a move as helped",
        );
      }
    } finally {
      stop();
    }
  });

  it("carries the toggle in hint and feedback requests", async () => {
    const seen: { url: string; body: string }[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string, options: { body?: string }) => {
      seen.push({ url: String(url), body: options.body ?? "" });
      return { ok: true, json: async () => ({ text: "Coach!", fake: false }) };
    }) as unknown as typeof fetch;
    try {
      const tip = makeSquare();
      const feedbackHints = makeCheckbox();
      const { container, toggle, stop } = await bootOpening({
        tipElement: tip,
        feedbackHintsElement: feedbackHints,
      });
      try {
        feedbackHints.setChecked(true);
        squareByName(container, "e2").click();
        squareByName(container, "e4").click();
        await tick();
        squareByName(container, "e7").click();
        squareByName(container, "e5").click();
        await tick();
        await tick();
        const feedback = seen.find((call) => call.url.endsWith("/feedback"));
        assert.ok(feedback, "feedback fetched after the reply");
        assert.deepEqual(JSON.parse(feedback.body), {}, "toggle on sends no flag");
        toggle.setChecked(false);
        tip.click();
        await tick();
        const hint = seen.find((call) => call.url.endsWith("/hint"));
        assert.ok(hint, "hint fetched");
        assert.deepEqual(JSON.parse(hint.body), { level: 1, opening: false });
      } finally {
        stop();
      }
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

// REQ: coach_feedback - feedback shows after the opponent replies and
// never marks the next move as helped: the move carries coachShown false
// with feedback on the board, and a failed fetch leaves no row behind.
describe("thin client feedback", () => {
  let dir: string;
  let store: SessionStore;
  let id: string;
  let calls: ServerAction[];

  function stubEngines() {
    return {
      stockfish: {
        async analyse() {
          return {
            score: { cp: 20, mate: null },
            best: { from: "e7", to: "e5" },
            lines: [{ multipv: 3, depth: 10, score: { cp: 20, mate: null }, pv: ["e7e5"] }],
          };
        },
        async play() {
          return { move: { from: "e7", to: "e5" }, score: null };
        },
      },
      maia: {
        async analyse() {
          return { probs: [] };
        },
        async play() {
          return null;
        },
      },
    };
  }

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "chess-feedback-"));
    store = createStore(path.join(dir, "sessions.db"), { engines: stubEngines() });
    id = (await store.create()).id;
    calls = [];
    adoptedPast = [];
  });

  afterEach(() => {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  // Past lengths adopted by the client so far: waiting for them (plus
  // UI-visible squares) means the position is really on the board, not
  // just sent. The sender binds its own store and session id: a computer
  // reply timer that fires after the test must never post into another
  // test's store.
  let adoptedPast: number[] = [];

  function sender(): ThinSender {
    const myStore = store;
    const myId = id;
    return async (action: ServerAction): Promise<ServerSession | null> => {
      calls.push(action);
      try {
        const session = await myStore.applyAction(myId, action);
        adoptedPast.push(session.state.past.length);
        return { id: myId, state: session.state, analysis: session.analysis };
      } catch {
        return null;
      }
    };
  }

  async function bootFeedback(
    extra: Record<string, unknown> = {},
    fetchAnalysis: (fen: string) => Promise<ServerEngineAnalysis | null> = async () => null,
  ): Promise<{ container: FakeContainer; stop: () => void }> {
    const record = await store.get(id);
    assert.ok(record !== null && record.analysis);
    const initial: ServerSession = { id, state: record.state, analysis: record.analysis };
    const container = makeContainer();
    const stop = startClientGame(container, makeDoc(), {
      sender: sender(),
      initial,
      fetchAnalysis,
      ...(extra as object),
    } as Parameters<typeof startClientGame>[2]);
    await tick();
    return { container, stop };
  }

  async function waitFor(label: string, done: () => boolean, timeoutMs = 30000): Promise<void> {
    const start = Date.now();
    for (;;) {
      if (done()) return;
      if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for ${label}`);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }

  // Deterministic opening on the server: no client timers involved. The
  // stubbed Stockfish always answers e7e5.
  async function playOpening(): Promise<void> {
    await store.applyAction(id, {
      type: "newGame",
      mode: "vs-computer",
      humanColor: "white",
      aiLevel: 3,
      opponent: "stockfish",
      maiaRating: 1500,
    });
    await store.applyAction(id, { type: "move", from: "e2", to: "e4" });
    await store.applyAction(id, { type: "computerMove" });
  }

  it("shows feedback after the reply and keeps the next move clean", async () => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () => ({
      ok: true,
      json: async () => ({
        text: "Bra spelat!",
        fake: true,
        debug: { prompt: "P", answer: "Bra spelat!", provider: "fake", cached: false },
      }),
    })) as unknown as typeof fetch;
    try {
      // The opening is played on the server; the client boots straight
      // into the post-reply position, so no timers are involved.
      await playOpening();
      const feedbackHints = makeCheckbox();
      const engineHints = makeSquare();
      const { container, stop } = await bootFeedback({
        feedbackHintsElement: feedbackHints,
        engineHintsElement: engineHints,
      });
      try {
        feedbackHints.setChecked(true);
        await waitFor("feedback row", () =>
          engineHints.children.some((row) => (row.textContent ?? "").includes("Bra spelat!")),
        );
        squareByName(container, "g1").click();
        squareByName(container, "f3").click();
        await waitFor("test move", () => calls.some((call) => call.type === "move"));
        const moves = calls.filter((call) => call.type === "move");
        assert.equal(moves.length, 1);
        assert.equal(
          (moves[0] as { coachShown?: boolean }).coachShown,
          false,
          "feedback never marks a move as helped",
        );
        // Settle the position (the reply to the test move) before stopping,
        // so no computer timer outlives the client.
        await waitFor("quiet", () => adoptedPast.includes(4));
      } finally {
        stop();
      }
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it("leaves no feedback row behind when the fetch fails", async () => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () => ({ ok: false, json: async () => ({}) })) as unknown as typeof fetch;
    try {
      await playOpening();
      const feedbackHints = makeCheckbox();
      const engineHints = makeSquare();
      const { container, stop } = await bootFeedback({
        feedbackHintsElement: feedbackHints,
        engineHintsElement: engineHints,
      });
      try {
        feedbackHints.setChecked(true);
        await new Promise((resolve) => setTimeout(resolve, 300));
        const rows = engineHints.children.map((row) => row.textContent ?? "");
        assert.ok(
          rows.every((text) => !text.includes("Bra spelat!")),
          `no feedback row: ${JSON.stringify(rows)}`,
        );
        squareByName(container, "g1").click();
        squareByName(container, "f3").click();
        await waitFor("test move", () => calls.some((call) => call.type === "move"));
        const moves = calls.filter((call) => call.type === "move");
        assert.equal(moves.length, 1);
        assert.equal(
          (moves[0] as { coachShown?: boolean }).coachShown,
          false,
          "a failed fetch never marks a move as helped",
        );
        await waitFor("quiet", () => adoptedPast.includes(4));
      } finally {
        stop();
      }
    } finally {
      globalThis.fetch = realFetch;
    }
  });
  // REQ: coach_hint - two presses fetch level 1 then level 2, each its
  // own cached call; a shown hint marks the next move as helped.
  it("fetches level 1 then level 2 and marks the next move as helped", async () => {
    const seenLevels: unknown[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (_url: string, options: { body?: string }) => {
      const body = JSON.parse(options.body ?? "{}") as { level?: unknown };
      seenLevels.push(body.level);
      const level = body.level === 2 ? 2 : 1;
      return {
        ok: true,
        json: async () => ({
          text: level === 2 ? "Konkret ledtråd!" : "Allmän ledtråd!",
          fake: false,
          debug: { prompt: `P${level}`, answer: "!", provider: "test", cached: false },
        }),
      };
    }) as unknown as typeof fetch;
    try {
      await playOpening();
      const tipButton = makeSquare();
      const engineHints = makeSquare();
      const { container, stop } = await bootFeedback({
        tipElement: tipButton,
        engineHintsElement: engineHints,
      });
      try {
        assert.equal(tipButton.textContent, "💡"); assert.equal(tipButton.attrs["aria-label"], "Tips");
        assert.equal(tipButton.disabled, false);
        tipButton.click();
        await waitFor("level 1 row", () =>
          engineHints.children.some((row) => (row.textContent ?? "").includes("Allmän ledtråd!")),
        );
        assert.equal(tipButton.textContent, "💡"); assert.equal(tipButton.attrs["aria-label"], "Mer tips");
        tipButton.click();
        await waitFor("level 2 row", () =>
          engineHints.children.some((row) => (row.textContent ?? "").includes("Konkret ledtråd!")),
        );
        assert.deepEqual(seenLevels, [1, 2]);
        assert.equal(tipButton.textContent, "💡"); assert.equal(tipButton.attrs["aria-label"], "Tips visat");
        assert.equal(tipButton.disabled, true);
        squareByName(container, "g1").click();
        squareByName(container, "f3").click();
        await waitFor("test move", () => calls.some((call) => call.type === "move"));
        const moves = calls.filter((call) => call.type === "move");
        assert.equal(moves.length, 1);
        assert.equal(
          (moves[0] as { coachShown?: boolean }).coachShown,
          true,
          "a shown hint marks the move as helped",
        );
        await waitFor("quiet", () => adoptedPast.includes(4));
      } finally {
        stop();
      }
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  // REQ: coach_hint - a requested-but-never-shown hint (failure, or a
  // move before the answer lands) sets nothing and stays clean.
  it("leaves a failed tip behind as nothing and keeps the move clean", async () => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () => ({ ok: false, json: async () => ({}) })) as unknown as typeof fetch;
    try {
      await playOpening();
      const tipButton = makeSquare();
      const engineHints = makeSquare();
      const { container, stop } = await bootFeedback({
        tipElement: tipButton,
        engineHintsElement: engineHints,
      });
      try {
        tipButton.click();
        await new Promise((resolve) => setTimeout(resolve, 300));
        const rows = engineHints.children.map((row) => row.textContent ?? "");
        assert.ok(
          rows.every((text) => !text.includes("ledtråd")),
          `no hint row: ${JSON.stringify(rows)}`,
        );
        squareByName(container, "g1").click();
        squareByName(container, "f3").click();
        await waitFor("test move", () => calls.some((call) => call.type === "move"));
        const moves = calls.filter((call) => call.type === "move");
        assert.equal(
          (moves[0] as { coachShown?: boolean }).coachShown,
          false,
          "a failed tip never marks a move as helped",
        );
        await waitFor("quiet", () => adoptedPast.includes(4));
      } finally {
        stop();
      }
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it("drops a tip answer that lands after the position moved on", async () => {
    let resolveFetch: ((value: unknown) => void) | null = null;
    const realFetch = globalThis.fetch;
    globalThis.fetch = (() =>
      new Promise((resolve) => {
        resolveFetch = resolve;
      }).then(() => ({
        ok: true,
        json: async () => ({
          text: "För sent!",
          fake: false,
          debug: { prompt: "P", answer: "!", provider: "test", cached: false },
        }),
      }))) as unknown as typeof fetch;
    try {
      await playOpening();
      const tipButton = makeSquare();
      const engineHints = makeSquare();
      const { container, stop } = await bootFeedback({
        tipElement: tipButton,
        engineHintsElement: engineHints,
      });
      try {
        tipButton.click();
        squareByName(container, "g1").click();
        squareByName(container, "f3").click();
        await waitFor("test move", () => calls.some((call) => call.type === "move"));
        assert.equal(
          (calls[0] as { coachShown?: boolean }).coachShown,
          false,
          "the move went out before the tip was shown",
        );
        await waitFor("test move adopted", () => adoptedPast.includes(3));
        await tick();
        assert.ok(resolveFetch !== null);
        (resolveFetch as (value: unknown) => void)(null);
        await tick();
        await tick();
        const rows = engineHints.children.map((row) => row.textContent ?? "");
        assert.ok(
          rows.every((text) => !text.includes("För sent!")),
          `aborted tip never shows: ${JSON.stringify(rows)}`,
        );
        await waitFor("quiet", () => adoptedPast.includes(4));
      } finally {
        stop();
      }
    } finally {
      globalThis.fetch = realFetch;
    }
  });

});

// REQ: robustness - the offline banner must be able to show on menus and in
// the game, so every server call (profile on the menus; tips and feedback
// in the game) goes through the injected fetch, which the production
// client wires to the reconnect watch.
describe("thin client server fetch", () => {
  let dir: string;
  let store: import("../server/sessions.js").SessionStore;
  let id: string;

  const localTick = async (): Promise<void> => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  };

  beforeEach(async () => {
    const fs = await import("node:fs");
    const os = await import("node:os");
    const path = await import("node:path");
    const { createStore } = await import("../server/sessions.js");
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "chess-fetch-"));
    store = createStore(path.join(dir, "sessions.db"));
    id = (await store.create()).id;
  });

  afterEach(async () => {
    const fs = await import("node:fs");
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("loads the profile through the injected fetch", async () => {
    const seen: string[] = [];
    const fetchFn = (async (input: string) => {
      seen.push(input);
      return {
        ok: true,
        json: async () => ({
          cleanMoves: 25,
          ratingEstimate: { rating: 1600, uncertainty: 120, moves: 25 },
          skills: {},
        }),
      };
    }) as unknown as typeof fetch;
    const record = await store.get(id);
    assert.ok(record !== null && record.analysis);
    const { startClientGame: start } = await import("../src/client_game.ts");
    const menu = makeSquare();
    const profile = makeSquare();
    const profileButton = makeSquare();
    const target = makeSquare();
    const stop = start(makeContainer(), makeDoc(), {
      sender: async () => null,
      initial: { id, state: record.state, analysis: record.analysis },
      fetchAnalysis: async () => null,
      fetchFn,
      menuScreenElement: menu,
      profileScreenElement: profile,
      profileButtonElement: profileButton,
      profileElement: target,
      backToMenuElements: [],
    } as Parameters<typeof start>[2]);
    try {
      profileButton.click();
      await localTick();
      await localTick();
      assert.ok(
        seen.some((url) => url.includes("/api/profile")),
        `profile load bypassed the injected fetch: ${JSON.stringify(seen)}`,
      );
    } finally {
      stop();
    }
  });

  // REQ: computer_reply_failsafe - a failed computer reply shows a clear
  // error and retries automatically: the first attempt fails, the retry
  // lands the reply, and the game continues without a reload.
  it("shows an error and retries a failed computer reply without a reload", async () => {
    await store.applyAction(id, {
      type: "newGame",
      mode: "vs-computer",
      humanColor: "white",
      aiLevel: 1,
      opponent: "classic",
      maiaRating: 1500,
    });
    const record = await store.get(id);
    assert.ok(record !== null && record.analysis);
    const container = makeContainer();
    const status = makeSquare();
    let computerMoves = 0;
    const flaky: ThinSender = async (action) => {
      if (action.type === "computerMove") {
        computerMoves += 1;
        if (computerMoves === 1) return null;
      }
      try {
        const session = await store.applyAction(id, action);
        return { id, state: session.state, analysis: session.analysis };
      } catch {
        return null;
      }
    };
    const stop = startClientGame(container, makeDoc(), {
      sender: flaky,
      initial: { id, state: record.state, analysis: record.analysis },
      fetchAnalysis: async () => null,
      statusElement: status,
      computerDelayMs: 10,
    });
    try {
      squareByName(container, "e2").click();
      squareByName(container, "e4").click();
      const errorStart = Date.now();
      for (;;) {
        if (status.textContent !== null && status.textContent !== "") break;
        if (Date.now() - errorStart > 10000) throw new Error("timed out waiting for the computer error");
        await tick();
      }
      assert.match(status.textContent ?? "", /misslyckades/);
      const replyStart = Date.now();
      for (;;) {
        if (computerMoves >= 2) break;
        if (Date.now() - replyStart > 30000) throw new Error("timed out waiting for the retried reply");
        await tick();
      }
      await tick();
      assert.equal(statusOf(status), "");
      // The game is alive: white can move again without a reload.
      squareByName(container, "d2").click();
      squareByName(container, "d3").click();
      const moveStart = Date.now();
      for (;;) {
        if (pieceOn(container, "d3") === "white-pawn") break;
        if (Date.now() - moveStart > 10000) throw new Error("timed out waiting for the next white move");
        await tick();
      }
    } finally {
      stop();
    }
  });

  // REQ: computer_reply_failsafe - when every retry fails the error stays
  // visible, but undo still works so the player is never stuck: no reload.
  it("keeps undo working when the computer reply keeps failing", async () => {
    await store.applyAction(id, {
      type: "newGame",
      mode: "vs-computer",
      humanColor: "white",
      aiLevel: 1,
      opponent: "classic",
      maiaRating: 1500,
    });
    const record = await store.get(id);
    assert.ok(record !== null && record.analysis);
    const container = makeContainer();
    const status = makeSquare();
    const undo = makeSquare();
    const down: ThinSender = async (action) => {
      if (action.type === "computerMove") return null;
      try {
        const session = await store.applyAction(id, action);
        return { id, state: session.state, analysis: session.analysis };
      } catch {
        return null;
      }
    };
    const stop = startClientGame(container, makeDoc(), {
      sender: down,
      initial: { id, state: record.state, analysis: record.analysis },
      fetchAnalysis: async () => null,
      statusElement: status,
      undoElement: undo,
      computerDelayMs: 10,
    });
    try {
      squareByName(container, "e2").click();
      squareByName(container, "e4").click();
      const errorStart = Date.now();
      for (;;) {
        if ((status.textContent ?? "").includes("Ångra")) break;
        if (Date.now() - errorStart > 30000) throw new Error("timed out waiting for the persistent computer error");
        await tick();
      }
      undo.click();
      const undoStart = Date.now();
      for (;;) {
        if (pieceOn(container, "e2") === "white-pawn") break;
        if (Date.now() - undoStart > 10000) throw new Error("timed out waiting for undo after the computer error");
        await tick();
      }
    } finally {
      stop();
    }
  });

  it("fetches tips through the injected fetch", async () => {
    const seen: string[] = [];
    const fetchFn = (async (input: string) => {
      seen.push(input);
      return {
        ok: true,
        json: async () => ({ text: "Spela e4.", fake: true, debug: null }),
      };
    }) as unknown as typeof fetch;
    const record = await store.get(id);
    assert.ok(record !== null && record.analysis);
    const { startClientGame: start } = await import("../src/client_game.ts");
    const tip = makeSquare();
    const container = makeContainer();
    const stop = start(container, makeDoc(), {
      sender: async () => null,
      initial: { id, state: record.state, analysis: record.analysis },
      fetchAnalysis: async () => null,
      fetchFn,
      tipElement: tip,
    } as Parameters<typeof start>[2]);
    try {
      tip.click();
      await localTick();
      await localTick();
      assert.ok(
        seen.some((url) => url.includes("/hint")),
        `tip fetch bypassed the injected fetch: ${JSON.stringify(seen)}`,
      );
    } finally {
      stop();
    }
  });
});
