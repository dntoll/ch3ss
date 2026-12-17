// REQ: coach_pause - the pause control for the training game: a symbol
// button near Tips, only in coach games, keeping "⏸" visible while the
// accessible name toggles "Pausa coaching" and "Återuppta coaching".
// Pausing stops only automatic coaching (the
// coachComment step and the talking reply become one silent engine/book
// move), manual Tips always works, in-flight answers are dropped, and a
// new game starts unpaused. The settings feedback toggle belongs to
// normal games only: it is hidden in coach games and never fetches
// there.
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startClientGame } from "../src/client_game.ts";
import type { ThinSender } from "../src/client_game.ts";
import type { ServerAction, ServerSession } from "../src/session_client.ts";
import type { DocumentLike, ElementLike } from "../src/view.ts";
import { createStore } from "../server/sessions.js";
import type { SessionStore } from "../server/sessions.js";

interface FakeSquare extends ElementLike {
  children: FakeSquare[];
  attrs: Record<string, string>;
  listeners: Record<string, (() => void)[]>;
  styles: Record<string, string>;
  value: string;
  checked: boolean;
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
    style: { setProperty: (name: string, value: string) => void (styles[name] = value) },
    appendChild: (child: ElementLike) => void children.push(child as FakeSquare),
    setAttribute: (name: string, value: string) => void (attrs[name] = value),
    addEventListener: (type: string, listener: () => void) => void (listeners[type] ??= []).push(listener),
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

function squareByName(container: FakeContainer, name: string): FakeSquare {
  const found = container.squares.find((sq) => sq.attrs["data-square"] === name);
  assert.ok(found, `missing square ${name}`);
  return found;
}

function pieceOn(container: FakeContainer, name: string): string | null {
  const square = squareByName(container, name);
  return (square.children[0]?.attrs["data-piece"] as string | undefined) ?? null;
}

function boardSnapshot(container: FakeContainer): string {
  return container.squares
    .map((square) => `${square.attrs["data-square"]}:${square.children[0]?.attrs["data-piece"] ?? "-"}`)
    .sort()
    .join(" ");
}

const tick = async (): Promise<void> => {
  await new Promise((resolve) => setTimeout(resolve, 20));
};

async function waitFor(label: string, done: () => boolean, timeoutMs = 30000): Promise<void> {
  const start = Date.now();
  for (;;) {
    if (done()) return;
    if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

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

function coachStub() {
  return {
    async setup() {
      return { humanColor: "white", lineKey: null, focus: "Se matt", fake: true, debug: null };
    },
    async chooseMove() {
      return {
        from: "e7",
        to: "e5",
        comment: "Jag tar plats i centrum.",
        watch: "Se upp för vad e5-bonden hotar.",
        layers: [],
        fake: true,
        debug: null,
      };
    },
    async feedback() {
      return { text: "Bra tänkt med e4.", fake: true, debug: null };
    },
    async hint() {
      return { text: "Titta på centrum.", fake: true, debug: null };
    },
  };
}

describe("coach pause", () => {
  let dir: string;
  let store: SessionStore;
  let id: string;
  let seen: ServerAction[];
  let savedDelay: string | undefined;

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "chess-coach-pause-"));
    savedDelay = process.env.COACH_MOVE_DELAY_MS;
    process.env.COACH_MOVE_DELAY_MS = "0";
    store = createStore(path.join(dir, "sessions.db"), {
      engines: stubEngines(),
      coach: coachStub(),
    });
    id = (await store.create()).id;
    seen = [];
  });

  afterEach(() => {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
    if (savedDelay === undefined) delete process.env.COACH_MOVE_DELAY_MS;
    else process.env.COACH_MOVE_DELAY_MS = savedDelay;
  });

  function sender(): ThinSender {
    const myStore = store;
    const myId = id;
    return async (action: ServerAction): Promise<ServerSession | null> => {
      seen.push(action);
      try {
        const session = await myStore.applyAction(myId, action);
        assert.ok(session.analysis);
        return { id: myId, state: session.state, analysis: session.analysis };
      } catch {
        return null;
      }
    };
  }

  async function bootCoach(extra: Record<string, unknown> = {}): Promise<{
    container: FakeContainer;
    pause: FakeSquare;
    stop: () => void;
  }> {
    const started = await store.applyAction(id, {
      type: "newGame",
      mode: "vs-computer",
      humanColor: "white",
      aiLevel: 3,
      maiaRating: 1500,
      coach: true,
    });
    assert.ok(started.analysis);
    const initial: ServerSession = { id, state: started.state, analysis: started.analysis };
    const container = makeContainer();
    const pause = makeSquare();
    const stop = startClientGame(container, makeDoc(), {
      sender: sender(),
      initial,
      fetchAnalysis: async () => null,
      coachPauseElement: pause,
      ...(extra as object),
    } as Parameters<typeof startClientGame>[2]);
    await tick();
    return { container, pause, stop };
  }

  it("shows the pause button only in coach games", async () => {
    const record = await store.get(id);
    assert.ok(record !== null && record.analysis);
    const normal = makeSquare();
    const normalStop = startClientGame(makeContainer(), makeDoc(), {
      sender: sender(),
      initial: { id, state: record.state, analysis: record.analysis },
      fetchAnalysis: async () => null,
      coachPauseElement: normal,
    } as Parameters<typeof startClientGame>[2]);
    await tick();
    try {
      assert.equal(normal.textContent, "⏸"); assert.equal(normal.attrs["aria-label"], "Pausa coaching");
      assert.equal(normal.styles["display"], "none", "no pause control outside coach games");
    } finally {
      normalStop();
    }
    const { pause, stop } = await bootCoach();
    try {
      assert.equal(pause.textContent, "⏸"); assert.equal(pause.attrs["aria-label"], "Pausa coaching");
      assert.equal(pause.styles["display"], "", "pause control visible in coach games");
    } finally {
      stop();
    }
  });

  it("pauses automatic coaching into a silent reply and resumes it", async () => {
    const { container, pause, stop } = await bootCoach();
    try {
      pause.click();
      assert.equal(pause.textContent, "⏸"); assert.equal(pause.attrs["aria-label"], "Återuppta coaching");
      squareByName(container, "e2").click();
      squareByName(container, "e4").click();
      await waitFor("silent reply", () => seen.filter((call) => call.type === "computerMove").length >= 1);
      await tick();
      const kinds = seen.map((call) =>
        call.type === "computerMove" && (call as { silent?: unknown }).silent === true
          ? "silentMove"
          : call.type,
      );
      assert.deepEqual(kinds, ["move", "silentMove"], "no coachComment while paused");
      assert.equal(pause.textContent, "⏸"); assert.equal(pause.attrs["aria-label"], "Återuppta coaching", "pause survives the silent reply");
      pause.click();
      assert.equal(pause.textContent, "⏸"); assert.equal(pause.attrs["aria-label"], "Pausa coaching");
      squareByName(container, "d2").click();
      squareByName(container, "d4").click();
      await waitFor("talking reply", () => seen.filter((call) => call.type === "coachComment").length >= 1);
      await waitFor("coach move", () => seen.filter((call) => call.type === "computerMove").length >= 2);
      assert.ok(
        seen.some((call) => call.type === "coachComment"),
        "resuming restarts the talking flow from the current position",
      );
    } finally {
      stop();
    }
  });

  it("keeps manual Tips working while paused", async () => {
    const hintCalls: string[] = [];
    const fetchFn = (async (url: unknown) => {
      hintCalls.push(String(url));
      return { ok: true, json: async () => ({ text: "Titta på centrum.", fake: true }) };
    }) as unknown as typeof fetch;
    const tip = makeSquare();
    const { pause, stop } = await bootCoach({ tipElement: tip, fetchFn });
    try {
      pause.click();
      assert.equal(pause.textContent, "⏸"); assert.equal(pause.attrs["aria-label"], "Återuppta coaching", "the game is paused");
      assert.equal(tip.disabled, false, "Tips stays enabled while paused");
      tip.click();
      await waitFor("manual hint", () => hintCalls.length >= 1);
      await tick();
      assert.equal(tip.textContent, "💡");
      assert.equal(tip.attrs["aria-label"], "Mer tips");
      assert.ok(
        seen.every((call) => call.type !== "coachComment" && call.type !== "computerMove"),
        "a manual hint never triggers the automatic flow",
      );
    } finally {
      stop();
    }
  });

  it("aborts an in-flight coach answer when pausing, without getting stuck", async () => {
    let releaseComment: (() => void) | null = null;
    const takeRelease = (): (() => void) | null => releaseComment;
    const myStore = store;
    const myId = id;
    const gatingSender: ThinSender = async (action) => {
      seen.push(action);
      if (action.type === "coachComment") {
        await new Promise<void>((resolve) => {
          releaseComment = resolve;
        });
      }
      try {
        const session = await myStore.applyAction(myId, action);
        assert.ok(session.analysis);
        return { id: myId, state: session.state, analysis: session.analysis };
      } catch {
        return null;
      }
    };
    const started = await store.applyAction(id, {
      type: "newGame",
      mode: "vs-computer",
      humanColor: "white",
      aiLevel: 3,
      maiaRating: 1500,
      coach: true,
    });
    assert.ok(started.analysis);
    const container = makeContainer();
    const pause = makeSquare();
    const undo = makeSquare();
    const stop = startClientGame(container, makeDoc(), {
      sender: gatingSender,
      initial: { id, state: started.state, analysis: started.analysis },
      fetchAnalysis: async () => null,
      coachPauseElement: pause,
      undoElement: undo,
    } as Parameters<typeof startClientGame>[2]);
    await tick();
    try {
      squareByName(container, "e2").click();
      squareByName(container, "e4").click();
      await waitFor("comment requested", () => seen.some((call) => call.type === "coachComment"));
      await tick();
      assert.equal(undo.disabled, true, "the board locks while the coach thinks");
      pause.click();
      assert.equal(pause.textContent, "⏸"); assert.equal(pause.attrs["aria-label"], "Återuppta coaching");
      await waitFor("silent reply", () =>
        seen.some((call) => call.type === "computerMove" && (call as { silent?: unknown }).silent === true),
      );
      await tick();
      assert.equal(undo.disabled, false, "pausing unlocks the board");
      const callsBefore = seen.length;
      const release = takeRelease();
      assert.ok(release !== null, "the talky answer was still in flight");
      release();
      await tick();
      await tick();
      assert.equal(seen.length, callsBefore, "the stale answer triggers nothing more");
      squareByName(container, "g1").click();
      squareByName(container, "f3").click();
      await waitFor("next move", () => seen.filter((call) => call.type === "move").length >= 2);
    } finally {
      stop();
    }
  });

  it("starts every new game with coaching on", async () => {
    const fresh = makeSquare();
    const { pause, stop } = await bootCoach({ newGameElement: fresh });
    try {
      pause.click();
      assert.equal(pause.textContent, "⏸"); assert.equal(pause.attrs["aria-label"], "Återuppta coaching");
      fresh.click();
      await waitFor("new game", () => seen.some((call) => call.type === "newGame"));
      await tick();
      assert.equal(pause.textContent, "⏸"); assert.equal(pause.attrs["aria-label"], "Pausa coaching", "a new game resets the pause");
    } finally {
      stop();
    }
  });

  it("hides the settings feedback toggle in coach games and never fetches it there", async () => {
    const feedbackCalls: string[] = [];
    const fetchFn = (async (url: unknown) => {
      feedbackCalls.push(String(url));
      return { ok: true, json: async () => ({ text: "Återkoppling.", fake: true }) };
    }) as unknown as typeof fetch;
    const row = makeSquare();
    const started = await store.applyAction(id, {
      type: "newGame",
      mode: "vs-computer",
      humanColor: "white",
      aiLevel: 3,
      maiaRating: 1500,
      coach: true,
    });
    assert.ok(started.analysis);
    const container = makeContainer();
    const coachStop = startClientGame(container, makeDoc(), {
      sender: sender(),
      initial: {
        id,
        state: { ...started.state, showFeedback: true },
        analysis: started.analysis,
      },
      fetchAnalysis: async () => null,
      fetchFn,
      feedbackRowElement: row,
    } as Parameters<typeof startClientGame>[2]);
    await tick();
    try {
      assert.equal(row.styles["display"], "none", "feedback setting hidden in coach games");
      squareByName(container, "e2").click();
      squareByName(container, "e4").click();
      await waitFor("coach reply", () => seen.filter((call) => call.type === "computerMove").length >= 1);
      await tick();
      await tick();
      assert.ok(
        feedbackCalls.every((url) => !url.endsWith("/feedback")),
        "no automatic feedback fetch in coach games",
      );
    } finally {
      coachStop();
    }
    const freshId = (await store.create()).id;
    const fresh = await store.get(freshId);
    assert.ok(fresh !== null && fresh.analysis);
    const normalRow = makeSquare();
    const normalContainer = makeContainer();
    const normalSender: ThinSender = async (action) => {
      try {
        const session = await store.applyAction(freshId, action);
        assert.ok(session.analysis);
        return { id: freshId, state: session.state, analysis: session.analysis };
      } catch {
        return null;
      }
    };
    const normalStop = startClientGame(normalContainer, makeDoc(), {
      sender: normalSender,
      initial: {
        id: freshId,
        state: { ...fresh.state, mode: "two-player", showFeedback: true },
        analysis: fresh.analysis,
      },
      fetchAnalysis: async () => null,
      fetchFn,
      feedbackRowElement: normalRow,
    } as Parameters<typeof startClientGame>[2]);
    await tick();
    try {
      assert.equal(normalRow.styles["display"], "", "feedback setting visible in normal games");
    } finally {
      normalStop();
    }
  });

  // REQ: computer_opponent, coach_pause - pausing mid-thought drops the
  // lock only for the silent engine/book reply: while that reply is in
  // flight the board stays locked, so the human can never move the
  // opponent's pieces through the pause window.
  it("locks the board during the paused silent reply", async () => {
    let releaseComment: (() => void) | null = null;
    const takeRelease = (): (() => void) | null => releaseComment;
    const myStore = store;
    const myId = id;
    const gatingSender: ThinSender = async (action) => {
      seen.push(action);
      if (action.type === "coachComment") {
        await new Promise<void>((resolve) => {
          releaseComment = resolve;
        });
      }
      try {
        const session = await myStore.applyAction(myId, action);
        assert.ok(session.analysis);
        return { id: myId, state: session.state, analysis: session.analysis };
      } catch {
        return null;
      }
    };
    const started = await store.applyAction(id, {
      type: "newGame",
      mode: "vs-computer",
      humanColor: "white",
      aiLevel: 3,
      maiaRating: 1500,
      coach: true,
    });
    assert.ok(started.analysis);
    const container = makeContainer();
    const pause = makeSquare();
    const stop = startClientGame(container, makeDoc(), {
      sender: gatingSender,
      initial: { id, state: started.state, analysis: started.analysis },
      fetchAnalysis: async () => null,
      coachPauseElement: pause,
    } as Parameters<typeof startClientGame>[2]);
    await tick();
    try {
      squareByName(container, "e2").click();
      squareByName(container, "e4").click();
      await waitFor("comment requested", () => seen.some((call) => call.type === "coachComment"));
      // Snapshot the e4 position before pausing: the silent reply always
      // moves a black piece, so any later difference means it landed.
      // Taken here, it cannot race the reply it precedes.
      const beforeSilent = boardSnapshot(container);
      pause.click();
      assert.equal(pause.attrs["aria-label"], "Återuppta coaching");
      // The silent reply is now in flight on the computer's turn: the
      // clicks land before any promise resolves, so the window is open.
      squareByName(container, "e7").click();
      squareByName(container, "e5").click();
      await tick();
      await tick();
      assert.deepEqual(
        seen.filter((call) => call.type === "move").map((call) => (call as { from: string }).from),
        ["e2"],
        "no opponent move is posted through the pause window",
      );
      assert.ok(
        !squareByName(container, "e7").className.includes("selected"),
        "the computer's pawn is not selectable during the silent reply",
      );
      const release = takeRelease();
      assert.ok(release !== null, "the talky answer was still in flight");
      release();
      // The silent engine/book reply can be any legal first move, so wait
      // for any board change rather than a specific square.
      await waitFor("silent reply lands", () => boardSnapshot(container) !== beforeSilent);
      squareByName(container, "g1").click();
      squareByName(container, "f3").click();
      await waitFor("human moves again", () => seen.filter((call) => call.type === "move").length >= 2);
    } finally {
      stop();
    }
  });

  // REQ: computer_opponent, coach_pause - a reload with a stored pause
  // boots straight into the silent reply: the board stays locked until
  // it lands, so the human can never move the opponent's pieces there
  // either.
  it("locks the board when booting into a paused coach reply", async () => {
    const started = await store.applyAction(id, {
      type: "newGame",
      mode: "vs-computer",
      humanColor: "white",
      aiLevel: 3,
      maiaRating: 1500,
      coach: true,
    });
    assert.ok(started.analysis);
    const human = await store.applyAction(id, { type: "move", from: "e2", to: "e4" });
    assert.ok(human.analysis);
    assert.equal(human.state.turn, "black");
    const backing = new Map<string, string>([[`chess-coach-paused-v1:${id}`, "1"]]);
    const viewStorage = {
      getItem: (key: string): string | null => backing.get(key) ?? null,
      setItem: (key: string, value: string): void => void backing.set(key, value),
      removeItem: (key: string): void => void backing.delete(key),
    };
    let releaseSilent: (() => void) | null = null;
    const takeSilentRelease = (): (() => void) | null => releaseSilent;
    const myStore = store;
    const myId = id;
    const gatingSender: ThinSender = async (action) => {
      seen.push(action);
      if (action.type === "computerMove") {
        await new Promise<void>((resolve) => {
          releaseSilent = resolve;
        });
      }
      try {
        const session = await myStore.applyAction(myId, action);
        assert.ok(session.analysis);
        return { id: myId, state: session.state, analysis: session.analysis };
      } catch {
        return null;
      }
    };
    const container = makeContainer();
    const pause = makeSquare();
    const stop = startClientGame(container, makeDoc(), {
      sender: gatingSender,
      initial: { id, state: human.state, analysis: human.analysis },
      fetchAnalysis: async () => null,
      coachPauseElement: pause,
      viewStorage,
    } as Parameters<typeof startClientGame>[2]);
    await tick();
    try {
      assert.equal(pause.attrs["aria-label"], "Återuppta coaching", "the stored pause is restored");
      await waitFor("silent reply requested", () =>
        seen.some((call) => call.type === "computerMove"),
      );
      // The gated silent reply cannot have landed yet: snapshot the
      // post-e4 board it precedes. The reply can be any legal black move,
      // so the landing check below watches for any board change.
      const beforeSilent = boardSnapshot(container);
      squareByName(container, "e7").click();
      squareByName(container, "e5").click();
      await tick();
      await tick();
      assert.ok(
        seen.every((call) => call.type !== "move"),
        "no move is posted while the reloaded silent reply is pending",
      );
      assert.ok(
        !squareByName(container, "e7").className.includes("selected"),
        "the computer's pawn is not selectable after a paused reload",
      );
      assert.equal(boardSnapshot(container), beforeSilent, "the reply has not landed yet");
      const release = takeSilentRelease();
      assert.ok(release !== null, "the silent reply was still in flight");
      release();
      await waitFor("silent reply lands", () => boardSnapshot(container) !== beforeSilent);
      squareByName(container, "d2").click();
      squareByName(container, "d4").click();
      await waitFor("human moves again", () => seen.some((call) => call.type === "move"));
    } finally {
      stop();
    }
  });

  it("remembers the pause across reloads of the same game", async () => {
    const backing = new Map<string, string>();
    const viewStorage = {
      getItem: (key: string): string | null => backing.get(key) ?? null,
      setItem: (key: string, value: string): void => void backing.set(key, value),
      removeItem: (key: string): void => void backing.delete(key),
    };
    const first = await bootCoach({ viewStorage });
    try {
      first.pause.click();
      assert.equal(first.pause.textContent, "⏸"); assert.equal(first.pause.attrs["aria-label"], "Återuppta coaching");
    } finally {
      first.stop();
    }
    const fresh = makeSquare();
    const second = await bootCoach({ viewStorage, newGameElement: fresh });
    try {
      assert.equal(second.pause.textContent, "⏸"); assert.equal(second.pause.attrs["aria-label"], "Återuppta coaching", "pause survives a reload");
      fresh.click();
      await waitFor("new game", () => seen.some((call) => call.type === "newGame"));
      await tick();
      assert.equal(second.pause.textContent, "⏸"); assert.equal(second.pause.attrs["aria-label"], "Pausa coaching", "a new game resets the pause");
      assert.equal(backing.size, 0, "no pause flag leaks into the next game");
    } finally {
      second.stop();
    }
  });
});
