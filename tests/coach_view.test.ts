// REQ: coach_game - clickable coach-text chips, the single board
// marking and the opening goal row. Rendering only: clicks are
// forwarded, the caller owns selection.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createInitialBoard } from "../src/model.ts";
import {
  renderBoard,
  renderCoachGoal,
  renderEngineHints,
} from "../src/view.ts";
import type { CoachMarkClick, DocumentLike, ElementLike } from "../src/view.ts";
import { nextCoachMarkId } from "../src/coach_marks.ts";

interface FakeEl extends ElementLike {
  children: FakeEl[];
  attrs: Record<string, string>;
  listeners: Record<string, (() => void)[]>;
  styles: Record<string, string>;
  click(): void;
}

function makeFakeElement(): FakeEl {
  const el: FakeEl = {
    className: "",
    textContent: null,
    innerHTML: "",
    children: [],
    attrs: {},
    listeners: {},
    styles: {},
    style: {
      setProperty(name: string, value: string) {
        el.styles[name] = value;
      },
    },
    appendChild(child: ElementLike) {
      el.children.push(child as FakeEl);
    },
    setAttribute(name: string, value: string) {
      el.attrs[name] = value;
    },
    addEventListener(type: string, listener: () => void) {
      (el.listeners[type] ??= []).push(listener);
    },
    getBoundingClientRect() {
      return { left: 0, top: 0, width: 800, height: 800 };
    },
    click() {
      for (const listener of el.listeners["click"] ?? []) listener();
    },
  };
  return el;
}

const fakeDoc: DocumentLike = {
  createElement(_tag: string) {
    return makeFakeElement();
  },
};

function chipsIn(box: FakeEl): FakeEl[] {
  const out: FakeEl[] = [];
  const walk = (el: FakeEl): void => {
    if (el.className === "coach-chip") out.push(el);
    for (const child of el.children) walk(child);
  };
  walk(box);
  return out;
}

describe("coach text chips", () => {
  it("renders named squares as chips with their own colors", () => {
    const box = makeFakeElement();
    renderEngineHints(
      box,
      fakeDoc,
      { stockfish: null, maia: null, coach: "Jag spelade e5 för centrum, se upp för d4.", feedback: null },
      { onMark: () => {}, activeKey: null },
    );
    const chips = chipsIn(box);
    assert.equal(chips.length, 2);
    assert.notEqual(chips[0].styles["--coach-chip"], chips[1].styles["--coach-chip"]);
    assert.equal(chips[0].attrs["data-squares"], "e5");
  });

  it("lights a named move's from and to squares in one shared mark", () => {
    const box = makeFakeElement();
    renderEngineHints(
      box,
      fakeDoc,
      { stockfish: null, maia: null, coach: "Jag spelade Dh7 (dam d3→h7).", feedback: null },
      { onMark: () => {}, activeKey: null },
    );
    const chips = chipsIn(box);
    assert.equal(chips.length, 2);
    for (const chip of chips) assert.equal(chip.attrs["data-squares"], "d3,h7");
    assert.equal(chips[0].styles["--coach-chip"], chips[1].styles["--coach-chip"]);
  });

  it("leaves engine rows as plain text", () => {
    const box = makeFakeElement();
    renderEngineHints(
      box,
      fakeDoc,
      { stockfish: "e4 is best", maia: null, coach: null, feedback: null },
      { onMark: () => {}, activeKey: null },
    );
    assert.equal(chipsIn(box).length, 0);
  });

  it("forwards chip clicks and marks the active chip", () => {
    const seen: CoachMarkClick[] = [];
    const box = makeFakeElement();
    renderEngineHints(
      box,
      fakeDoc,
      { stockfish: null, maia: null, coach: "Bra tänkt med e4.", feedback: null },
      { onMark: (mark) => seen.push(mark), activeKey: null },
    );
    const chips = chipsIn(box);
    assert.equal(chips.length, 1);
    chips[0].click();
    assert.equal(seen.length, 1);
    assert.deepEqual(seen[0].squares, ["e4"]);
  });

  it("replaces the marking on a new click and clears on the same chip", () => {
    assert.equal(nextCoachMarkId(null, "coach-mark-0"), "coach-mark-0");
    assert.equal(nextCoachMarkId("coach-mark-0", "coach-mark-1"), "coach-mark-1");
    assert.equal(nextCoachMarkId("coach-mark-0", "coach-mark-0"), null);
  });
});

describe("coach board marking", () => {
  function squareByName(container: FakeEl, name: string): FakeEl | null {
    for (const child of container.children) {
      if ((child as FakeEl).attrs["data-square"] === name) return child as FakeEl;
    }
    return null;
  }

  it("outlines the clicked squares in the chip color", () => {
    const container = makeFakeElement();
    renderBoard(createInitialBoard(), container, fakeDoc, {
      coachMark: { squares: ["e4", "e5"], color: "#b23c00" },
    });
    for (const name of ["e4", "e5"]) {
      const square = squareByName(container, name);
      assert.ok(square, `square ${name} exists`);
      assert.ok(square.className.includes("coach-mark"));
      assert.equal(square.styles["--coach-mark"], "#b23c00");
    }
    const other = squareByName(container, "d4");
    assert.ok(other, "square d4 exists");
    assert.ok(!other.className.includes("coach-mark"));
  });
});

describe("coach opening goal row", () => {
  const goal = {
    familyName: "King's Pawn Game",
    lineKey: "e4 e5",
    sans: ["e4", "e5"],
    helpText: "Öppningsmål: King's Pawn Game (e4 e5). Din hjälp: sikta på e4 som nästa öppningsdrag.",
  };

  it("shows the goal with its help text during the first moves", () => {
    const row = makeFakeElement();
    renderCoachGoal(row, goal, 0);
    assert.match(row.textContent ?? "", /Öppningsmål/);
    assert.match(row.textContent ?? "", /King's Pawn Game/);
    assert.match(row.textContent ?? "", /e4/);
  });

  it("hides the goal once the opening phase is over", () => {
    const row = makeFakeElement();
    renderCoachGoal(row, goal, 8);
    assert.equal(row.textContent, "");
  });

  it("stays empty without a goal", () => {
    const row = makeFakeElement();
    renderCoachGoal(row, null, 0);
    assert.equal(row.textContent, "");
  });
});
