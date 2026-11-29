import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { startGame } from "../src/controller.ts";
import type { DocumentLike, ElementLike } from "../src/view.ts";
import type { Engine, EngineAnalysis } from "../src/engines/types.ts";

interface FakeNode extends ElementLike {
  display: string;
  listeners: Record<string, (() => void)[]>;
  children: FakeNode[];
  attrs: Record<string, string>;
  setChecked(value: boolean): void;
  click(): void;
  clickSquare(name: string): void;
}

function makeNode(): FakeNode {
  const listeners: Record<string, (() => void)[]> = {};
  let html = "";
  const el = {
    className: "",
    textContent: null as string | null,
    get innerHTML(): string {
      return html;
    },
    set innerHTML(value: string) {
      html = value;
      el.children.length = 0;
    },
    checked: false,
    value: "",
    disabled: false,
    display: "",
    style: {
      setProperty(name: string, value: string): void {
        if (name === "display") el.display = value;
      },
    },
    children: [] as FakeNode[],
    attrs: {} as Record<string, string>,
    listeners,
    appendChild(child: FakeNode): void {
      el.children.push(child);
    },
    setAttribute(name: string, value: string): void {
      el.attrs[name] = value;
    },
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
    clickSquare(name: string): void {
      const square = el.children.find((child) => child.attrs["data-square"] === name);
      assert.ok(square !== undefined, `no square ${name}`);
      square.click();
    },
  };
  return el;
}

function makeDoc(): DocumentLike {
  return { createElement: (): ElementLike => makeNode() };
}

interface DeferredAnalysis {
  fen: string;
  resolve: (analysis: EngineAnalysis) => void;
}

function deferredEngine(calls: string[], pending: DeferredAnalysis[]): Engine {
  return {
    kind: "stockfish",
    bestMove: async (fen: string) => ({ id: 1, fen, move: null }),
    analyse: (fen: string): Promise<EngineAnalysis> =>
      new Promise<EngineAnalysis>((resolve) => {
        calls.push(fen);
        pending.push({
          fen,
          resolve: (analysis) => resolve({ ...analysis, id: 1, fen }),
        });
      }),
    stop: () => {},
    dispose: () => {},
  };
}

function stockfishResult(score: { cp: number; mate: number | null }): EngineAnalysis {
  return { id: 1, fen: "", best: null, score, depth: 12, pv: ["e2e4"], moveProbs: [] };
}

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 5));

function rig(engine: Engine, storage?: {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}): {
  stop: () => void;
  container: FakeNode;
  status: FakeNode;
  undoButton: FakeNode;
  redoButton: FakeNode;
  sfHints: FakeNode;
  engineHints: FakeNode;
} {
  const container = makeNode();
  const status = makeNode();
  const undoButton = makeNode();
  const redoButton = makeNode();
  const sfHints = makeNode();
  const engineHints = makeNode();
  const stop = startGame(container, makeDoc(), {
    ...(storage === undefined ? {} : { storage }),
    statusElement: status,
    undoElement: undoButton,
    redoElement: redoButton,
    sfHintsElement: sfHints,
    engineHintsElement: engineHints,
    computerDelayMs: 5,
    createEngine: () => engine,
  });
  return { stop, container, status, undoButton, redoButton, sfHints, engineHints };
}

// REQ: engine_hints
describe("hint result cache", () => {
  it("reuses in-flight and finished answers on undo and redo instead of refetching", async () => {
    const calls: string[] = [];
    const pending: DeferredAnalysis[] = [];
    const engine = deferredEngine(calls, pending);
    const r = rig(engine);
    try {
      r.sfHints.setChecked(true);
      await tick();
      assert.equal(calls.length, 1);
      r.container.clickSquare("e2");
      r.container.clickSquare("e4");
      await tick();
      assert.equal(calls.length, 2);
      r.undoButton.click();
      await tick();
      assert.equal(calls.length, 2);
      assert.ok(pending.length > 0);
      const first = pending.shift();
      assert.ok(first !== undefined);
      first.resolve(stockfishResult({ cp: 120, mate: null }));
      await tick();
      assert.ok(
        r.engineHints.children.some((row) => (row.textContent ?? "").includes("White is better")),
      );
      r.redoButton.click();
      await tick();
      assert.equal(calls.length, 2);
      const second = pending.shift();
      assert.ok(second !== undefined);
      second.resolve(stockfishResult({ cp: 30, mate: null }));
      await tick();
      assert.ok(
        r.engineHints.children.some((row) =>
          (row.textContent ?? "").includes("Black is slightly better"),
        ),
      );
      assert.equal(calls.length, 2);
    } finally {
      r.stop();
    }
  });

  it("restores saved hint rows on reload without refetching", async () => {
    const storage = (() => {
      const data = new Map<string, string>();
      return {
        getItem: (key: string): string | null => data.get(key) ?? null,
        setItem: (key: string, value: string): void => void data.set(key, value),
        removeItem: (key: string): void => void data.delete(key),
      };
    })();
    const calls: string[] = [];
    const pending: DeferredAnalysis[] = [];
    const saving = rig(deferredEngine(calls, pending), storage);
    let runs = 0;
    try {
      saving.sfHints.setChecked(true);
      await tick();
      saving.container.clickSquare("e2");
      saving.container.clickSquare("e4");
      await tick();
      while (pending.length > 0) {
        const next = pending.shift();
        assert.ok(next !== undefined);
        next.resolve(stockfishResult({ cp: 30, mate: null }));
        runs += 1;
        if (runs > 10) throw new Error("analyses never settle");
        await tick();
      }
      assert.ok(
        saving.engineHints.children.some((row) =>
          (row.textContent ?? "").includes("Black is slightly better"),
        ),
      );
    } finally {
      saving.stop();
    }
    const analysed: string[] = [];
    const loaded = rig(
      {
        kind: "stockfish",
        bestMove: async (fen: string) => ({ id: 1, fen, move: null }),
        analyse: (fen: string): Promise<EngineAnalysis> => {
          analysed.push(fen);
          return Promise.resolve(stockfishResult({ cp: 0, mate: null }));
        },
        stop: () => {},
        dispose: () => {},
      },
      storage,
    );
    try {
      await tick();
      assert.equal(analysed.length, 0);
      assert.ok(
        loaded.engineHints.children.some((row) =>
          (row.textContent ?? "").includes("Black is slightly better"),
        ),
      );
    } finally {
      loaded.stop();
    }
  });

  it("fetches once on load when hints are on but nothing was saved", async () => {
    const storage = (() => {
      const data = new Map<string, string>();
      return {
        getItem: (key: string): string | null => data.get(key) ?? null,
        setItem: (key: string, value: string): void => void data.set(key, value),
        removeItem: (key: string): void => void data.delete(key),
      };
    })();
    const calls: string[] = [];
    const pending: DeferredAnalysis[] = [];
    const open = rig(deferredEngine(calls, pending), storage);
    try {
      open.sfHints.setChecked(true);
      await tick();
      assert.equal(calls.length, 1);
    } finally {
      open.stop();
    }
  });
});
