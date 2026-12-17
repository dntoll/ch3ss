import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { applyMove, createInitialBoard } from "../src/model.ts";
import {
  frameOpponentLabel,
  frameTurnText,
  glyphFor,
  isLightSquare,
  renderBoard,
  renderCaptured,
  renderConfirm,
  renderFrameTop,
  renderOpeningName,
  renderResignButton,
  renderStatus,
  renderVersion,
  statusText,
} from "../src/view.ts";
import type { DocumentLike, ElementLike } from "../src/view.ts";

interface FakeEl extends ElementLike {
  children: FakeEl[];
  attrs: Record<string, string>;
  listeners: Record<string, (() => void)[]>;
  animations: { keyframes: { transform?: string }[]; options?: { duration?: number; easing?: string } }[];
  styles: Record<string, string>;
  click(): void;
  hover(): void;
}

function makeFakeElement(): FakeEl {
  const el: FakeEl = {
    className: "",
    textContent: null,
    innerHTML: "",
    children: [],
    attrs: {},
    listeners: {},
    animations: [],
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
    animate(keyframes: { transform?: string }[], options?: { duration?: number; easing?: string }) {
      el.animations.push({ keyframes, options });
    },
    getBoundingClientRect() {
      return { left: 0, top: 0, width: 800, height: 800 };
    },
    click() {
      for (const listener of el.listeners["click"] ?? []) listener();
    },
    hover() {
      for (const listener of el.listeners["mouseenter"] ?? []) listener();
    },
  };
  return el;
}

const fakeDoc: DocumentLike = {
  createElement(_tag: string) {
    return makeFakeElement();
  },
};

// REQ: board_coordinates - WCAG 2.1 contrast of a hex text color against
// a measured [r, g, b] square background.
function luminanceChannel(value: number): number {
  const s = value / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function contrastRatio(hex: string, rgb: readonly number[]): number {
  const lum = (r: number, g: number, b: number): number =>
    0.2126 * luminanceChannel(r) + 0.7152 * luminanceChannel(g) + 0.0722 * luminanceChannel(b);
  const text = lum(
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  );
  const back = lum(rgb[0], rgb[1], rgb[2]);
  const [hi, lo] = text >= back ? [text, back] : [back, text];
  return (hi + 0.05) / (lo + 0.05);
}

// REQ: square_shading
describe("square shading", () => {
  it("makes a8 light, a1 dark, h1 light", () => {
    assert.equal(isLightSquare(0, 0), true); // a8
    assert.equal(isLightSquare(0, 7), false); // a1
    assert.equal(isLightSquare(7, 7), true); // h1
  });
});

// REQ: piece_identification
describe("piece glyphs", () => {
  it("maps each piece to its unicode glyph", () => {
    assert.equal(glyphFor({ type: "rook", color: "black" }), "♜");
    assert.equal(glyphFor({ type: "knight", color: "black" }), "♞");
    assert.equal(glyphFor({ type: "queen", color: "white" }), "♕");
    assert.equal(glyphFor({ type: "king", color: "white" }), "♔");
    assert.equal(glyphFor({ type: "pawn", color: "black" }), "♟");
    assert.equal(glyphFor({ type: "pawn", color: "white" }), "♙");
  });
});

// REQ: starting_position
describe("renderBoard", () => {
  function glyphOf(sq: FakeEl): FakeEl | undefined {
    return sq.children.find((child) => child.attrs["data-piece"] !== undefined);
  }

  it("renders 64 squares with 32 pieces", () => {
    const container = makeFakeElement();
    renderBoard(createInitialBoard(), container, fakeDoc);
    assert.equal(container.children.length, 64);
    const withPiece = container.children.filter((sq) => glyphOf(sq) !== undefined);
    assert.equal(withPiece.length, 32);
  });

  it("labels corner squares with the right pieces", () => {
    const container = makeFakeElement();
    renderBoard(createInitialBoard(), container, fakeDoc);
    const [a8, h8, a1, h1] = [
      container.children[0],
      container.children[7],
      container.children[56],
      container.children[63],
    ];
    assert.equal(a8.attrs["data-square"], "a8");
    assert.match(a8.className, /light/);
    assert.equal(glyphOf(a8)?.attrs["data-piece"], "black-rook");
    assert.equal(glyphOf(h8)?.attrs["data-piece"], "black-rook");
    assert.match(a1.className, /dark/);
    assert.equal(glyphOf(a1)?.attrs["data-piece"], "white-rook");
    assert.equal(glyphOf(h1)?.attrs["data-piece"], "white-rook");
  });

  it("puts the kings and queens on their starting squares", () => {
    const container = makeFakeElement();
    renderBoard(createInitialBoard(), container, fakeDoc);
    const bySquare = new Map(container.children.map((sq) => [sq.attrs["data-square"], sq]));
    assert.equal(glyphOf(bySquare.get("d8")!)?.attrs["data-piece"], "black-queen");
    assert.equal(glyphOf(bySquare.get("e8")!)?.attrs["data-piece"], "black-king");
    assert.equal(glyphOf(bySquare.get("d1")!)?.attrs["data-piece"], "white-queen");
    assert.equal(glyphOf(bySquare.get("e1")!)?.attrs["data-piece"], "white-king");
  });

  // REQ: piece_size
  it("marks the board roomy when the red-green tint is off", () => {
    const without = makeFakeElement();
    renderBoard(createInitialBoard(), without, fakeDoc, { control: null });
    assert.match(without.className, /roomy/);
    const withTint = makeFakeElement();
    renderBoard(createInitialBoard(), withTint, fakeDoc, {
      control: {
        own: [[1]],
        enemy: [[0]],
      },
    });
    assert.doesNotMatch(withTint.className, /roomy/);
  });
});

// REQ: select_piece, move_piece_ui
describe("selection and legal-move highlights", () => {
  function boardBySquare(
    container: FakeEl,
    options?: { selected?: { file: number; row: number }; legalTargets?: { file: number; row: number }[] },
  ): Map<string, FakeEl> {
    renderBoard(createInitialBoard(), container, fakeDoc, options);
    return new Map(container.children.map((sq) => [sq.attrs["data-square"], sq]));
  }

  it("marks the selected square and its legal targets", () => {
    const bySquare = boardBySquare(makeFakeElement(), {
      selected: { file: 4, row: 6 }, // e2
      legalTargets: [
        { file: 4, row: 5 }, // e3
        { file: 4, row: 4 }, // e4
      ],
    });
    assert.match(bySquare.get("e2")!.className, /selected/);
    assert.match(bySquare.get("e3")!.className, /legal-move/);
    assert.match(bySquare.get("e4")!.className, /legal-move/);
    assert.doesNotMatch(bySquare.get("e5")!.className, /legal-move/);
    assert.doesNotMatch(bySquare.get("d2")!.className, /selected/);
  });

  it("forwards square clicks to onSquareClick with file and row", () => {
    const container = makeFakeElement();
    const clicks: [number, number][] = [];
    renderBoard(createInitialBoard(), container, fakeDoc, {
      onSquareClick(file, row) {
        clicks.push([file, row]);
      },
    });
    const bySquare = new Map(container.children.map((sq) => [sq.attrs["data-square"], sq]));
    bySquare.get("e2")!.click();
    bySquare.get("a8")!.click();
    assert.deepEqual(clicks, [
      [4, 6],
      [0, 0],
    ]);
  });
});

// REQ: incremental_board_render
describe("incremental board render", () => {
  function squaresOf(container: FakeEl): Map<string, FakeEl> {
    return new Map(
      container.children
        .filter((sq) => sq.attrs["data-square"] !== undefined)
        .map((sq) => [sq.attrs["data-square"], sq]),
    );
  }

  function pieceImgOf(square: FakeEl): FakeEl | undefined {
    const holder = square.children.find((child) => child.attrs["data-piece"] !== undefined);
    return holder?.children.find((child) => child.className === "piece-img");
  }

  it("keeps square and image elements when only the selection changes", () => {
    const container = makeFakeElement();
    renderBoard(createInitialBoard(), container, fakeDoc);
    const before = squaresOf(container);
    const untouchedImg = pieceImgOf(before.get("a8")!);
    assert.ok(untouchedImg, "a8 has a piece image");
    const squareBefore = before.get("e2")!;

    renderBoard(createInitialBoard(), container, fakeDoc, {
      selected: { file: 4, row: 6 },
      legalTargets: [
        { file: 4, row: 5 },
        { file: 4, row: 4 },
      ],
    });

    assert.equal(container.children.length, 64);
    const after = squaresOf(container);
    assert.strictEqual(after.get("e2"), squareBefore);
    assert.strictEqual(pieceImgOf(after.get("a8")!), untouchedImg);
    assert.match(after.get("e2")!.className, /selected/);
    assert.match(after.get("e4")!.className, /legal-move/);
  });

  it("keeps one working click handler across re-renders", () => {
    const container = makeFakeElement();
    renderBoard(createInitialBoard(), container, fakeDoc, {
      onSquareClick() {},
    });
    const clicks: [number, number][] = [];
    renderBoard(createInitialBoard(), container, fakeDoc, {
      onSquareClick(file, row) {
        clicks.push([file, row]);
      },
    });
    const e2 = squaresOf(container).get("e2")!;
    assert.equal(e2.listeners["click"]?.length, 1);
    e2.click();
    assert.deepEqual(clicks, [[4, 6]]);
  });

  it("keeps square elements when flipping orientation", () => {
    const container = makeFakeElement();
    renderBoard(createInitialBoard(), container, fakeDoc);
    const before = squaresOf(container);
    renderBoard(createInitialBoard(), container, fakeDoc, { orientation: "black" });
    const after = squaresOf(container);
    assert.equal(container.children.length, 64);
    assert.strictEqual(after.get("e2"), before.get("e2"));
    assert.equal(container.children[0].attrs["data-square"], "h1");
  });
});

// REQ: select_piece, move_piece_ui
describe("move highlight styles", () => {
  it("styles .selected and .legal-move squares in styles.css", () => {
    const css = readFileSync(join(process.cwd(), "styles.css"), "utf8");
    assert.match(css, /\.square\.selected\s*\{[^}]*outline/);
    assert.match(css, /\.square\.legal-move[^{]*\{[^}]*background/);
  });
});

// REQ: piece_size
describe("piece size", () => {
  it("renders pieces 25% larger than the base size", () => {
    const css = readFileSync(join(process.cwd(), "styles.css"), "utf8");
    const match = css.match(/^\.piece\s*\{([^}]*)\}/m);
    assert.ok(match, "styles.css defines a .piece rule");
    assert.match(match[1], /font-size\s*:\s*clamp\(\s*30px\s*,\s*7\.5vmin\s*,\s*55px\s*\)/);
  });
});

// REQ: game_end
describe("game status display", () => {
  it("announces checkmate, stalemate, check, and turns", () => {
    assert.equal(
      statusText({ outcome: "checkmate", winner: "black", turn: "white", inCheck: true }),
      "Checkmate! Black wins.",
    );
    assert.equal(
      statusText({ outcome: "stalemate", winner: null, turn: "black", inCheck: false }),
      "Stalemate — draw.",
    );
    assert.equal(
      statusText({ outcome: "playing", winner: null, turn: "white", inCheck: true }),
      "White to move — check!",
    );
    assert.equal(
      statusText({ outcome: "playing", winner: null, turn: "black", inCheck: false }),
      "Black to move.",
    );
  });

  it("writes the status into the element", () => {
    const el = makeFakeElement();
    renderStatus(el, "White to move.");
    assert.equal(el.textContent, "White to move.");
  });

  it("announces a resignation with the winner", () => {
    assert.equal(
      statusText({ outcome: "resigned", winner: "white", turn: "black", inCheck: false }),
      "Resigned — White wins.",
    );
  });

  // REQ: adaptive_opponent - the give-up button hides outside live
  // adaptive games and needs a played move; the confirmation box shows
  // the pending text and hides when there is none.
  it("shows the give-up button only for a live adaptive game with a move played", () => {
    const button = makeFakeElement();
    renderResignButton(button, true, true);
    assert.equal(button.styles["display"], "");
    assert.equal(button.disabled, false);
    renderResignButton(button, true, false);
    assert.equal(button.disabled, true);
    renderResignButton(button, false, true);
    assert.equal(button.styles["display"], "none");
  });

  it("shows and hides the give-up confirmation", () => {
    const dialog = makeFakeElement();
    const text = makeFakeElement();
    renderConfirm(dialog, text, null);
    assert.equal(dialog.styles["display"], "none");
    renderConfirm(dialog, text, { text: "Ge upp partiet? Det räknas som förlust." });
    assert.equal(dialog.styles["display"], "block");
    assert.equal(text.textContent, "Ge upp partiet? Det räknas som förlust.");
  });

  it("writes the client version into the footer", () => {
    const el = makeFakeElement();
    renderVersion(el, "abc123");
    assert.equal(el.textContent, "v abc123");
    renderVersion(el, null);
    assert.equal(el.textContent, "");
  });

  it("marks the checked king's square", () => {
    const container = makeFakeElement();
    renderBoard(createInitialBoard(), container, fakeDoc, { check: { file: 4, row: 7 } });
    const bySquare = new Map(container.children.map((sq) => [sq.attrs["data-square"], sq]));
    assert.match(bySquare.get("e1")!.className, /check/);
    assert.doesNotMatch(bySquare.get("e2")!.className, /check/);
  });

  it("styles the checked square and the status line", () => {
    const css = readFileSync(join(process.cwd(), "styles.css"), "utf8");
    assert.match(css, /\.square\.check\s*\{[^}]*outline/);
    assert.match(css, /#status\s*\{[^}]*\}/);
  });
});

// REQ: captured_pieces
describe("captured pieces panel", () => {
  function rowsOf(container: FakeEl): Map<string, FakeEl> {
    return new Map(container.children.map((row) => [row.className, row]));
  }

  function glyphsOf(row: FakeEl): string[] {
    return row.children
      .filter((child) => child.attrs["data-piece"] !== undefined)
      .map((child) => child.attrs["data-piece"]);
  }

  function scoreOf(row: FakeEl): string | undefined {
    return row.children.find((child) => child.className === "score")?.textContent ?? undefined;
  }

  it("lists each side's captures with scores and the lead", () => {
    const container = makeFakeElement();
    renderCaptured(container, fakeDoc, {
      white: ["rook", "pawn"],
      black: ["knight"],
      whiteScore: 6,
      blackScore: 3,
      lead: 3,
    });
    const rows = rowsOf(container);
    assert.deepEqual(glyphsOf(rows.get("captured white")!), ["black-rook", "black-pawn"]);
    assert.equal(scoreOf(rows.get("captured white")!), "6");
    assert.deepEqual(glyphsOf(rows.get("captured black")!), ["white-knight"]);
    assert.equal(scoreOf(rows.get("captured black")!), "3");
    assert.equal(rows.get("lead")!.textContent, "White +3");
  });

  it("says Even with no captures", () => {
    const container = makeFakeElement();
    renderCaptured(container, fakeDoc, {
      white: [],
      black: [],
      whiteScore: 0,
      blackScore: 0,
      lead: 0,
    });
    const rows = rowsOf(container);
    assert.deepEqual(glyphsOf(rows.get("captured white")!), []);
    assert.equal(rows.get("lead")!.textContent, "Even");
  });

  it("names the leader when black is ahead", () => {
    const container = makeFakeElement();
    renderCaptured(container, fakeDoc, {
      white: [],
      black: ["queen"],
      whiteScore: 0,
      blackScore: 9,
      lead: -9,
    });
    assert.equal(rowsOf(container).get("lead")!.textContent, "Black +9");
  });
});

// REQ: flip_board
describe("board orientation", () => {
  function squareNames(container: FakeEl): (string | undefined)[] {
    return container.children.map((sq) => sq.attrs["data-square"]);
  }

  it("renders white at the bottom by default", () => {
    const container = makeFakeElement();
    renderBoard(createInitialBoard(), container, fakeDoc);
    const names = squareNames(container);
    assert.equal(names[0], "a8");
    assert.equal(names[63], "h1");
  });

  it("renders black at the bottom when flipped", () => {
    const container = makeFakeElement();
    renderBoard(createInitialBoard(), container, fakeDoc, { orientation: "black" });
    const names = squareNames(container);
    assert.equal(names[0], "h1");
    assert.equal(names[63], "a8");
    assert.equal(names[7], "a1");
  });

  it("keeps the corner pieces on their squares when flipped", () => {
    const container = makeFakeElement();
    renderBoard(createInitialBoard(), container, fakeDoc, { orientation: "black" });
    const bySquare = new Map(container.children.map((sq) => [sq.attrs["data-square"], sq]));
    const glyphOf = (name: string): string | undefined =>
      bySquare
        .get(name)!
        .children.find((child) => child.attrs["data-piece"] !== undefined)?.attrs["data-piece"];
    assert.equal(glyphOf("a8"), "black-rook");
    assert.equal(glyphOf("h1"), "white-rook");
  });

  it("still reports clicks by file and row when flipped", () => {
    const container = makeFakeElement();
    const clicks: [number, number][] = [];
    renderBoard(createInitialBoard(), container, fakeDoc, {
      orientation: "black",
      onSquareClick(file, row) {
        clicks.push([file, row]);
      },
    });
    container.children[0].click(); // h1, first in flipped order
    assert.deepEqual(clicks, [[7, 7]]);
  });
});

// REQ: control_hints
describe("control hints", () => {
  function zeroMap(): number[][] {
    return Array.from({ length: 8 }, () => Array<number>(8).fill(0));
  }

  function controlAt(own: [number, number, number][], enemy: [number, number, number][]): {
    own: number[][];
    enemy: number[][];
  } {
    const ownMap = zeroMap();
    const enemyMap = zeroMap();
    for (const [file, row, count] of own) ownMap[row][file] = count;
    for (const [file, row, count] of enemy) enemyMap[row][file] = count;
    return { own: ownMap, enemy: enemyMap };
  }

  function rowsOf(container: FakeEl): Map<string, FakeEl> {
    return new Map(container.children.map((sq) => [sq.attrs["data-square"], sq]));
  }

  function countOf(sq: FakeEl): { text: string; kind: string } | undefined {
    const found = sq.children.find((child) => child.className.startsWith("control-count"));
    if (found === undefined) return undefined;
    return { text: found.textContent ?? "", kind: found.className };
  }

  it("tints green where only you attack and shows your count", () => {
    const container = makeFakeElement();
    renderBoard(createInitialBoard(), container, fakeDoc, {
      control: controlAt([[3, 5, 2]], []), // d3 attacked twice by white
    });
    const squares = rowsOf(container);
    assert.match(squares.get("d3")!.className, /controls-own/);
    assert.deepEqual(countOf(squares.get("d3")!), { text: "(2/0)", kind: "control-count own" });
    assert.equal(countOf(squares.get("e4")!), undefined);
    assert.doesNotMatch(squares.get("e4")!.className, /controls/);
  });

  it("tints red where only the opponent attacks", () => {
    const container = makeFakeElement();
    renderBoard(createInitialBoard(), container, fakeDoc, {
      control: controlAt([], [[4, 2, 3]]), // e6 attacked three times by black
    });
    const squares = rowsOf(container);
    assert.match(squares.get("e6")!.className, /controls-enemy/);
    assert.deepEqual(countOf(squares.get("e6")!), { text: "(0/3)", kind: "control-count enemy" });
  });

  it("shows one combined count where both attack", () => {
    const container = makeFakeElement();
    renderBoard(createInitialBoard(), container, fakeDoc, {
      control: controlAt([[4, 4, 1]], [[4, 4, 3]]), // e4: you once, opponent three times
    });
    const e4 = rowsOf(container).get("e4")!;
    assert.match(e4.className, /controls-both/);
    assert.deepEqual(countOf(e4), { text: "(1/3)", kind: "control-count both" });
  });

  it("shows nothing on squares neither side attacks", () => {
    const container = makeFakeElement();
    renderBoard(createInitialBoard(), container, fakeDoc, {
      control: controlAt([], []),
    });
    const squares = rowsOf(container);
    assert.equal(countOf(squares.get("e4")!), undefined);
    assert.doesNotMatch(squares.get("e4")!.className, /controls/);
  });

  it("styles the control tints and counts", () => {
    const css = readFileSync(join(process.cwd(), "styles.css"), "utf8");
    assert.match(css, /\.square\.controls-own\s*\{[^}]*background-image/);
    assert.match(css, /\.square\.controls-enemy\s*\{[^}]*background-image/);
    assert.match(css, /\.square\.controls-both\s*\{[^}]*linear-gradient/);
    assert.match(css, /\.control-count\s*\{[^}]*bottom/);
  });

  it("does not let the base square color wipe out tints", () => {
    const css = readFileSync(join(process.cwd(), "styles.css"), "utf8");
    for (const shade of ["light", "dark"]) {
      const rule = css.match(new RegExp(`\\.square\\.${shade}\\s*\\{([^}]*)\\}`));
      assert.ok(rule, `.square.${shade} rule exists`);
      assert.match(rule[1], /background-color\s*:/);
      assert.doesNotMatch(rule[1], /background\s*:/);
    }
  });

  it("keeps the count itself neutral so only the tile carries color", () => {
    const css = readFileSync(join(process.cwd(), "styles.css"), "utf8");
    const base = css.match(/\.control-count\s*\{([^}]*)\}/);
    assert.ok(base, "base count rule exists");
    const color = base[1].match(/color\s*:\s*([^;]+)/)?.[1].trim();
    assert.ok(color, "base count rule sets a color");
    for (const kind of ["own", "enemy", "both"]) {
      const rule = css.match(new RegExp(`\\.control-count\\.${kind}\\s*\\{([^}]*)\\}`));
      assert.ok(!rule || !/color\s*:/.test(rule[1]), `${kind} count must not set its own color`);
    }
  });
});

// REQ: turn_display, captured_pieces, new_game, flip_board
describe("page layout", () => {
  it("keeps the board on top, status below the buttons, graph below the status", () => {
    const html = readFileSync(join(process.cwd(), "index.html"), "utf8");
    const statusAt = html.indexOf('id="status"');
    const boardAt = html.indexOf('id="board"');
    const graphAt = html.indexOf('id="eval-graph"');
    const capturedAt = html.indexOf('id="captured"');
    const flipAt = html.indexOf('id="flip-board"');
    const autoFlipAt = html.indexOf('id="auto-flip"');
    const hintsAt = html.indexOf('id="hints"');
    const modeAt = html.indexOf('id="game-mode"');
    const levelAt = html.indexOf('id="ai-level"');
    const newGameRowAt = html.indexOf('id="new-game-row"');
    const newGameAt = html.indexOf('id="new-game"');
    const versionAt = html.indexOf('id="client-version"');
    assert.ok(statusAt !== -1 && boardAt !== -1 && capturedAt !== -1 && graphAt !== -1);
    assert.ok(flipAt !== -1 && autoFlipAt !== -1 && hintsAt !== -1 && modeAt !== -1 && newGameRowAt !== -1 && newGameAt !== -1 && versionAt !== -1);
    assert.ok(html.includes("checking for updates"));
    assert.ok(html.includes("js-chess-engine"));
    assert.ok(boardAt < capturedAt && capturedAt < flipAt);
    assert.ok(flipAt < statusAt && statusAt < graphAt);
    assert.ok(graphAt < autoFlipAt && autoFlipAt < hintsAt && hintsAt < modeAt);
    assert.ok(modeAt < levelAt && levelAt < newGameRowAt && newGameRowAt < newGameAt && newGameAt < versionAt);
  });

  // REQ: coach_feedback - the hints box (coach and feedback rows first)
  // sits right below the turn marker, above the opening name, drill
  // status and eval graph, so the coach text needs no scroll on mobile.
  it("places the hints box above the other help rows", () => {
    const html = readFileSync(join(process.cwd(), "index.html"), "utf8");
    const gameAt = html.indexOf('id="screen-game"');
    assert.ok(gameAt !== -1);
    const game = html.slice(gameAt);
    const statusAt = game.indexOf('id="status"');
    const hintsAt = game.indexOf('id="engine-hints"');
    const openingAt = game.indexOf('id="opening"');
    const practiceAt = game.indexOf('id="practice-note"');
    const graphAt = game.indexOf('id="eval-graph"');
    assert.ok(statusAt !== -1 && hintsAt !== -1 && openingAt !== -1 && practiceAt !== -1 && graphAt !== -1);
    assert.ok(statusAt < hintsAt, "hints box follows the turn marker");
    assert.ok(hintsAt < openingAt && hintsAt < practiceAt && hintsAt < graphAt, "coach text sits above the other help");
  });

  it("locks the game board to the top of the page", () => {
    const css = readFileSync(join(process.cwd(), "styles.css"), "utf8");
    const board = css.match(/#board\s*\{([^}]*)\}/);
    assert.ok(board, "#board rule exists");
    assert.match(board[1], /position\s*:\s*sticky/);
    assert.match(board[1], /top\s*:\s*0/);
  });

  it("locks the board tracks so glyphs never push it over the panels below", () => {
    const css = readFileSync(join(process.cwd(), "styles.css"), "utf8");
    const board = css.match(/#board\s*\{([^}]*)\}/);
    assert.ok(board, "#board rule exists");
    assert.match(board[1], /grid-template-columns\s*:\s*repeat\(\s*8\s*,\s*minmax\(\s*0\s*,\s*1fr\s*\)\s*\)/);
    assert.match(board[1], /grid-template-rows\s*:\s*repeat\(\s*8\s*,\s*minmax\(\s*0\s*,\s*1fr\s*\)\s*\)/);
    const roomy = css.match(/#board\.roomy\s+\.piece\s*\{([^}]*)\}/);
    assert.ok(roomy, "#board.roomy .piece rule exists");
    assert.match(roomy[1], /font-size\s*:\s*clamp\(\s*38px\s*,\s*9\.5vmin\s*,\s*60px\s*\)/);
  });

  it("styles the adaptive note as a tiny muted line", () => {
    const css = readFileSync(join(process.cwd(), "styles.css"), "utf8");
    const note = css.match(/#adaptive-note\s*\{([^}]*)\}/);
    assert.ok(note, "#adaptive-note rule exists");
    assert.match(note[1], /font-family\s*:\s*system-ui\s*,\s*sans-serif/);
    assert.doesNotMatch(note[1], /font-size\s*:\s*18px/);
    const size = note[1].match(/font-size\s*:\s*(\d+)px/);
    assert.ok(size, "adaptive note sets a pixel font size");
    assert.ok(Number(size[1]) <= 12, `adaptive note is tiny (got ${size[1]}px)`);
  });

  it("places the adaptive note below the board so the board stays on top", () => {
    const html = readFileSync(join(process.cwd(), "index.html"), "utf8");
    const gameAt = html.indexOf('id="screen-game"');
    assert.ok(gameAt !== -1);
    const game = html.slice(gameAt);
    const wrapAt = game.indexOf('id="board-wrap"');
    const noteAt = game.indexOf('id="adaptive-note"');
    assert.ok(wrapAt !== -1 && noteAt !== -1);
    assert.ok(wrapAt < noteAt, "adaptive note sits below the board");
    const css = readFileSync(join(process.cwd(), "styles.css"), "utf8");
    const note = css.match(/#adaptive-note\s*\{([^}]*)\}/);
    assert.ok(note, "#adaptive-note rule exists");
    assert.doesNotMatch(note[1], /min-height\s*:\s*1\.5em/);
  });

  // REQ: turn_display - the cropped frame: the grid sits exactly over the
  // new 1106x1187 board image, so the board keeps the image's aspect and
  // the padding ring matches its narrow frame.
  it("uses the cropped frame geometry", () => {
    const css = readFileSync(join(process.cwd(), "styles.css"), "utf8");
    const board = css.match(/#board\s*\{([^}]*)\}/);
    assert.ok(board, "#board rule exists");
    assert.match(board[1], /aspect-ratio\s*:\s*1106\s*\/\s*1187/);
    assert.match(board[1], /background-size\s*:\s*100%\s+100%/);
    assert.match(board[1], /padding\s*:\s*12\.7%\s+5%\s+5%\s+4\.9%/);
    const layer = css.match(/\.arrow-layer\s*\{([^}]*)\}/);
    assert.ok(layer, ".arrow-layer rule exists");
    assert.match(layer[1], /inset\s*:\s*12\.7%\s+5%\s+5%\s+4\.9%/);
  });

  // REQ: turn_display - the board wrapper locks to the top of the page
  // under the notch, so only the rows below scroll past it.
  it("locks the board wrapper to the top under the notch", () => {
    const css = readFileSync(join(process.cwd(), "styles.css"), "utf8");
    const wrap = css.match(/#board-wrap\s*\{([^}]*)\}/);
    assert.ok(wrap, "#board-wrap rule exists");
    assert.match(wrap[1], /position\s*:\s*sticky/);
    assert.match(wrap[1], /top\s*:\s*env\(safe-area-inset-top/);
  });

  // REQ: turn_display - pinch zoom stops on the board itself, while the
  // page keeps its zoom and panning still scrolls past the board.
  it("stops pinch zoom on the board but keeps panning", () => {
    const css = readFileSync(join(process.cwd(), "styles.css"), "utf8");
    const wrap = css.match(/#board-wrap\s*\{([^}]*)\}/);
    assert.ok(wrap, "#board-wrap rule exists");
    assert.match(wrap[1], /touch-action\s*:\s*pan-x\s+pan-y/);
  });

  // REQ: turn_display - the banner and the note live under the board, so
  // nothing pushes the board edge down from the top.
  it("moves the banner and the note below the board", () => {
    const html = readFileSync(join(process.cwd(), "index.html"), "utf8");
    const gameAt = html.indexOf('id="screen-game"');
    assert.ok(gameAt !== -1);
    const game = html.slice(gameAt);
    const wrapAt = game.indexOf('id="board-wrap"');
    const noteAt = game.indexOf('id="adaptive-note"');
    const bannerAt = game.indexOf('id="conn-banner"');
    assert.ok(wrapAt !== -1 && noteAt !== -1 && bannerAt !== -1);
    assert.ok(wrapAt < noteAt, "adaptive note sits below the board");
    assert.ok(wrapAt < bannerAt, "banner sits below the board");
  });

  // REQ: robustness - the menus banner lives at the top level so the
  // offline warning also shows on the menus, while the game banner
  // covers the game from under the board.
  it("keeps a menus banner at the top level next to the game banner", () => {
    const html = readFileSync(join(process.cwd(), "index.html"), "utf8");
    const menusAt = html.indexOf('id="conn-banner-menus"');
    const gameAt = html.indexOf('id="screen-game"');
    assert.ok(menusAt !== -1, "menus banner exists");
    assert.ok(gameAt !== -1);
    assert.ok(menusAt < gameAt, "menus banner lives at the top level");
    const game = html.slice(gameAt);
    assert.ok(game.indexOf('id="conn-banner"') !== -1, "game banner stays under the board");
  });

  // REQ: turn_display - the captured rows sit tight against the frame.
  it("keeps captured pieces tight to the frame", () => {
    const css = readFileSync(join(process.cwd(), "styles.css"), "utf8");
    const captured = css.match(/#captured\s*\{([^}]*)\}/);
    assert.ok(captured, "#captured rule exists");
    assert.match(captured[1], /margin-top\s*:\s*[234]px/);
  });

  it("styles the captured panel", () => {
    const css = readFileSync(join(process.cwd(), "styles.css"), "utf8");
    assert.match(css, /#captured\s*\{[^}]*\}/);
    assert.match(css, /\.captured[^{]*\{[^}]*\}/);
  });

  it("overlaps grouped captures", () => {
    const css = readFileSync(join(process.cwd(), "styles.css"), "utf8");
    assert.match(css, /\.captured\s*\{[^}]*\}/);
    assert.match(css, /\.captured\s+\.piece\s*\+\s*\.piece\s*\{[^}]*margin-left\s*:\s*-/);
  });

  it("gives white and black captures different tray backgrounds", () => {
    const css = readFileSync(join(process.cwd(), "styles.css"), "utf8");
    const white = css.match(/\.captured\.white\s*\{([^}]*)\}/);
    const black = css.match(/\.captured\.black\s*\{([^}]*)\}/);
    assert.ok(white, "white captures have their own rule");
    assert.ok(black, "black captures have their own rule");
    const background = (block: string): string | undefined =>
      block.match(/background\s*:\s*([^;]+)/)?.[1].trim();
    assert.ok(background(white[1]), "white tray sets a background");
    assert.ok(background(black[1]), "black tray sets a background");
    assert.notEqual(background(white[1]), background(black[1]));
  });

  it("styles the new game button", () => {
    const css = readFileSync(join(process.cwd(), "styles.css"), "utf8");
    assert.match(css, /#new-game\s*\{[^}]*cursor\s*:\s*pointer/);
  });
});

// REQ: opening_names - the opening row renders the known name and
// nothing else: no name, or the toggle off, leaves the row empty.
describe("opening name row", () => {
  it("renders the known opening name", () => {
    const row = makeFakeElement();
    renderOpeningName(row, "C50 · Italian Game");
    assert.equal(row.textContent, "C50 · Italian Game");
  });

  it("leaves the row empty without a name", () => {
    const row = makeFakeElement();
    renderOpeningName(row, "C50 · Italian Game");
    renderOpeningName(row, null);
    assert.equal(row.textContent, "");
  });

  it("sits in the game screen under the turn marker", () => {
    const html = readFileSync(join(process.cwd(), "index.html"), "utf8");
    const gameAt = html.indexOf('id="screen-game"');
    assert.ok(gameAt !== -1);
    const game = html.slice(gameAt);
    const statusAt = game.indexOf('id="status"');
    const openingAt = game.indexOf('id="opening"');
    const graphAt = game.indexOf('id="eval-graph"');
    assert.ok(statusAt !== -1 && openingAt !== -1 && graphAt !== -1);
    assert.ok(statusAt < openingAt && openingAt < graphAt, "opening row follows the turn marker");
  });
});

// REQ: menu_screens - the start-new-game controls are grouped under
// labeled sections instead of one flat row of controls.
describe("setup grouping", () => {
  it("groups the start-new-game controls under labeled sections", () => {
    const html = readFileSync(join(process.cwd(), "index.html"), "utf8");
    const setupAt = html.indexOf('id="screen-setup"');
    assert.ok(setupAt !== -1);
    const setup = html.slice(setupAt);
    const groups = [...setup.matchAll(/<fieldset[^>]*>\s*<legend>([^<]+)<\/legend>/g)];
    assert.ok(groups.length >= 2, "setup has at least two labeled groups");
    const modeAt = setup.indexOf('id="game-mode"');
    const levelAt = setup.indexOf('id="ai-level"');
    const newGameAt = setup.indexOf('id="new-game"');
    const firstLegendAt = setup.indexOf("<legend>");
    const lastGroupEnd = setup.lastIndexOf("</fieldset>");
    assert.ok(firstLegendAt !== -1 && firstLegendAt < modeAt, "controls sit inside labeled groups");
    assert.ok(modeAt < levelAt && levelAt < lastGroupEnd && lastGroupEnd < newGameAt);
  });

  it("styles the setup groups", () => {
    const css = readFileSync(join(process.cwd(), "styles.css"), "utf8");
    assert.match(css, /\.menu-group\s*\{[^}]*\}/);
    assert.match(css, /\.menu-group\s+legend\s*\{[^}]*\}/);
  });

  it("groups the settings controls under labeled sections", () => {
    const html = readFileSync(join(process.cwd(), "index.html"), "utf8");
    const settingsAt = html.indexOf('id="screen-settings"');
    assert.ok(settingsAt !== -1);
    const settings = html.slice(settingsAt, html.indexOf("</section>", settingsAt));
    const chunks = settings.split(/<fieldset[^>]*>/).slice(1);
    assert.ok(chunks.length >= 3, "settings has at least three labeled groups");
    for (const chunk of chunks) {
      assert.match(chunk, /<legend>[^<]+<\/legend>/);
    }
    const groupFor = (id: string): number => chunks.findIndex((chunk) => chunk.includes(`id="${id}"`));
    assert.ok(groupFor("hints") !== -1 && groupFor("hints") === groupFor("smart-hints"));
    const layers = groupFor("pins");
    assert.ok(
      layers !== -1 &&
        layers === groupFor("hanging") &&
        layers === groupFor("threats") &&
        layers === groupFor("overload"),
    );
    const advice = groupFor("sf-hints");
    assert.ok(
      advice !== -1 &&
        advice === groupFor("maia-hints") &&
        advice === groupFor("feedback-hints") &&
        advice === groupFor("coach-debug"),
    );
    // REQ: opening_names - the opening-name toggle sits in the same
    // Engine advice group, labeled Öppningsnamn.
    assert.equal(groupFor("opening-toggle"), advice, "opening toggle joins the Engine advice group");
    assert.match(settings, /Öppningsnamn/);
    // REQ: opening_knowledge - the drill picker moved out of Settings
    // into the practice menu, so none of its controls remain here.
    for (const id of ["drill-family", "drill-color", "drill-line", "drill-mode", "drill-start", "drill-status"]) {
      assert.equal(groupFor(id), -1, `${id} is not in settings`);
    }
    assert.ok(!/Öppningsövning/.test(settings), "no drill group in settings");
    assert.ok(new Set([groupFor("hints"), layers, advice]).size === 3, "distinct groups");
    assert.ok(groupFor("auto-flip") !== -1, "auto turn sits inside a group");
    const backAt = settings.indexOf('id="settings-menu"');
    assert.ok(backAt > settings.lastIndexOf("</fieldset>"), "back button follows the groups");
  });

  it("groups the drill picker in the practice menu", () => {
    const html = readFileSync(join(process.cwd(), "index.html"), "utf8");
    const practiceAt = html.indexOf('id="screen-practice"');
    assert.ok(practiceAt !== -1, "practice screen exists");
    const practice = html.slice(practiceAt, html.indexOf("</section>", practiceAt));
    const chunks = practice.split(/<fieldset[^>]*>/).slice(1);
    assert.ok(chunks.length >= 1, "practice menu has at least one labeled group");
    for (const chunk of chunks) {
      assert.match(chunk, /<legend>[^<]+<\/legend>/);
    }
    const groupFor = (id: string): number => chunks.findIndex((chunk) => chunk.includes(`id="${id}"`));
    // REQ: opening_knowledge - the drill picker (family, color, line,
    // mode and start) sits in its own Öppningsövning group.
    const drill = groupFor("drill-family");
    assert.ok(
      drill !== -1 &&
        drill === groupFor("drill-color") &&
        drill === groupFor("drill-line") &&
        drill === groupFor("drill-mode") &&
        drill === groupFor("drill-start"),
      "drill picker joins the Öppningsövning group",
    );
    assert.match(practice, /Öppningsövning/);
    assert.ok(groupFor("drill-status") === drill, "drill status sits with the picker");
    const backAt = practice.indexOf('id="practice-menu"');
    assert.ok(backAt > practice.lastIndexOf("</fieldset>"), "back button follows the groups");
  });
});

// REQ: menu_screens - menu buttons, headings, and footer stay readable on
// the dark page: explicit colors with WCAG AA contrast (4.5:1), and a
// declared dark color scheme so native controls render consistently.
describe("menu contrast", () => {
  function luminance(hex: string): number {
    const rgb = [1, 3, 5].map((i) => {
      const v = parseInt(hex.slice(i, i + 2), 16) / 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
  }

  function contrast(a: string, b: string): number {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  }

  function blocksFor(css: string, selector: string): string[] {
    const bare = css.replace(/\/\*[\s\S]*?\*\//g, "");
    const out: string[] = [];
    const re = /([^{}]+)\{([^}]*)\}/g;
    let match: RegExpExecArray | null;
    while ((match = re.exec(bare)) !== null) {
      if (match[1].split(",").some((part) => part.trim() === selector)) out.push(match[2]);
    }
    return out;
  }

  function declared(blocks: string[], property: "color" | "background-color"): string | null {
    for (const block of blocks) {
      const found = block.match(new RegExp(`(?<![\\w-])${property}\\s*:\\s*(#[0-9a-fA-F]{6})`));
      if (found) return found[1].toLowerCase();
    }
    return null;
  }

  function pageBackground(css: string): string {
    const body = blocksFor(css, "body")[0];
    assert.ok(body, "body rule exists");
    const bg = body.match(/background\s*:\s*(#[0-9a-fA-F]{6})/)?.[1].toLowerCase();
    assert.ok(bg, "body sets a background color");
    return bg;
  }

  it("gives menu buttons explicit colors with AA contrast", () => {
    const css = readFileSync(join(process.cwd(), "styles.css"), "utf8");
    for (const selector of [".menu-row button", "#new-game"]) {
      const fg = declared(blocksFor(css, selector), "color");
      const bg = declared(blocksFor(css, selector), "background-color");
      assert.ok(fg && bg, `${selector} sets an explicit color and background`);
      assert.ok(contrast(fg, bg) >= 4.5, `${selector} contrast is AA (${fg} on ${bg})`);
    }
  });

  it("gives the menu title and screen headings explicit light colors", () => {
    const css = readFileSync(join(process.cwd(), "styles.css"), "utf8");
    const bg = pageBackground(css);
    for (const selector of ["#screen-menu h1", ".screen h2"]) {
      const fg = declared(blocksFor(css, selector), "color");
      assert.ok(fg, `${selector} sets an explicit color`);
      assert.ok(contrast(fg, bg) >= 4.5, `${selector} contrast is AA (${fg} on ${bg})`);
    }
  });

  it("keeps the version footer readable on the page background", () => {
    const css = readFileSync(join(process.cwd(), "styles.css"), "utf8");
    const fg = declared(blocksFor(css, "#client-version"), "color");
    assert.ok(fg, "footer sets an explicit color");
    assert.ok(contrast(fg, pageBackground(css)) >= 4.5, `footer contrast is AA (${fg})`);
  });

  it("declares a dark color scheme so native controls stay consistent", () => {
    const css = readFileSync(join(process.cwd(), "styles.css"), "utf8");
    assert.match(css, /color-scheme\s*:\s*dark/);
  });

  it("centers the menu button rows", () => {
    const css = readFileSync(join(process.cwd(), "styles.css"), "utf8");
    const centered = blocksFor(css, ".menu-row").some((block) =>
      /text-align\s*:\s*center/.test(block),
    );
    assert.ok(centered, ".menu-row centers its buttons");
  });
});

// REQ: board_coordinates
describe("board coordinates", () => {
  function labelOf(sq: FakeEl, kind: string): string | undefined {
    return sq.children.find((child) => child.className === `coordinate ${kind}`)?.textContent ?? undefined;
  }

  function bySquare(container: FakeEl): Map<string, FakeEl> {
    return new Map(container.children.map((sq) => [sq.attrs["data-square"], sq]));
  }

  it("labels the left edge with ranks and the bottom with files", () => {
    const container = makeFakeElement();
    renderBoard(createInitialBoard(), container, fakeDoc);
    const squares = bySquare(container);
    assert.equal(labelOf(squares.get("a8")!, "rank"), "8");
    assert.equal(labelOf(squares.get("a1")!, "rank"), "1");
    assert.equal(labelOf(squares.get("a1")!, "file"), "a");
    assert.equal(labelOf(squares.get("h1")!, "file"), "h");
    assert.equal(labelOf(squares.get("e4")!, "rank"), undefined);
    assert.equal(labelOf(squares.get("e4")!, "file"), undefined);
  });

  it("mirrors the coordinates when flipped", () => {
    const container = makeFakeElement();
    renderBoard(createInitialBoard(), container, fakeDoc, { orientation: "black" });
    const names = container.children.map((sq) => sq.attrs["data-square"]);
    assert.equal(names[0], "h1");
    assert.equal(names[56], "h8");
    assert.equal(labelOf(container.children[0], "rank"), "1");
    assert.equal(labelOf(container.children[0], "file"), undefined);
    assert.equal(labelOf(container.children[56], "rank"), "8");
    assert.equal(labelOf(container.children[56], "file"), "h");
  });

  it("styles the coordinates to contrast with their square", () => {
    const css = readFileSync(join(process.cwd(), "styles.css"), "utf8");
    assert.match(css, /\.coordinate\s*\{[^}]*position\s*:\s*absolute/);
    assert.match(css, /\.square\.light\s+\.coordinate\s*\{[^}]*\}/);
    assert.match(css, /\.square\.dark\s+\.coordinate\s*\{[^}]*\}/);
  });

  it("gives the coordinates AA contrast against the measured square colors", () => {
    const css = readFileSync(join(process.cwd(), "styles.css"), "utf8");
    // The grid squares are transparent, so the artwork shows through —
    // and the artwork carries the opposite shade from the square's
    // class (a8 has class "light" over dark artwork). The values below
    // are the rendered averages: dark artwork under `.square.light`
    // (empty dark-art cells, e.g. e4/d5) and light artwork under
    // `.square.dark` (empty light-art cells, e.g. d4/e5), measured from
    // a Playwright screenshot plus board.png sampling.
    const UNDER_LIGHT_CLASS = [113, 69, 47];
    const UNDER_DARK_CLASS = [233, 207, 176];
    const lightColor = css.match(/\.square\.light\s+\.coordinate\s*\{[^}]*color\s*:\s*(#[0-9a-fA-F]{6})/)?.[1];
    const darkColor = css.match(/\.square\.dark\s+\.coordinate\s*\{[^}]*color\s*:\s*(#[0-9a-fA-F]{6})/)?.[1];
    assert.ok(lightColor, ".square.light .coordinate has a hex color");
    assert.ok(darkColor, ".square.dark .coordinate has a hex color");
    assert.notEqual(lightColor.toLowerCase(), darkColor.toLowerCase(), "coordinates alternate colors by square");
    assert.ok(contrastRatio(lightColor, UNDER_LIGHT_CLASS) >= 4.5, `${lightColor} keeps AA contrast on its square`);
    assert.ok(contrastRatio(darkColor, UNDER_DARK_CLASS) >= 4.5, `${darkColor} keeps AA contrast on its square`);
  });
});

// REQ: move_animation
describe("move animation", () => {
  function glyphOf(container: FakeEl, square: string): FakeEl {
    const sq = container.children.find((child) => child.attrs["data-square"] === square)!;
    return sq.children.find((child) => child.attrs["data-piece"] !== undefined)!;
  }

  it("slides the moved glyph from its origin square", () => {
    const container = makeFakeElement();
    const board = applyMove(createInitialBoard(), 4, 6, 4, 4); // e2-e4 already played
    renderBoard(board, container, fakeDoc, {
      animation: [{ fromFile: 4, fromRow: 6, toFile: 4, toRow: 4 }],
    });
    const glyph = glyphOf(container, "e4");
    assert.equal(glyph.animations.length, 1);
    assert.deepEqual(glyph.animations[0].keyframes, [
      { transform: "translate(0px, 200px)" },
      { transform: "none" },
    ]);
    assert.equal(glyph.animations[0].options?.duration, 180);
  });

  it("mirrors the glide when the board is flipped", () => {
    const container = makeFakeElement();
    const board = applyMove(createInitialBoard(), 6, 7, 5, 5); // Ng1-f3 already played
    renderBoard(board, container, fakeDoc, {
      orientation: "black",
      animation: [{ fromFile: 6, fromRow: 7, toFile: 5, toRow: 5 }],
    });
    const glyph = glyphOf(container, "f3");
    assert.equal(glyph.animations.length, 1);
    assert.deepEqual(glyph.animations[0].keyframes, [
      { transform: "translate(-100px, -200px)" },
      { transform: "none" },
    ]);
  });

  it("animates both king and rook when castling", () => {
    const container = makeFakeElement();
    renderBoard(createInitialBoard(), container, fakeDoc, {
      animation: [
        { fromFile: 4, fromRow: 7, toFile: 6, toRow: 7 },
        { fromFile: 7, fromRow: 7, toFile: 5, toRow: 7 },
      ],
    });
    assert.equal(glyphOf(container, "g1").animations.length, 1);
    assert.equal(glyphOf(container, "f1").animations.length, 1);
    assert.deepEqual(glyphOf(container, "g1").animations[0].keyframes, [
      { transform: "translate(-200px, 0px)" },
      { transform: "none" },
    ]);
  });

  it("renders normally when the container cannot be measured", () => {
    const bare: ElementLike = {
      className: "",
      textContent: null,
      innerHTML: "",
      appendChild() {},
      setAttribute() {},
      addEventListener() {},
    };
    const bareDoc: DocumentLike = {
      createElement() {
        return makeFakeElement();
      },
    };
    renderBoard(createInitialBoard(), bare, bareDoc, {
      animation: [{ fromFile: 4, fromRow: 6, toFile: 4, toRow: 4 }],
    });
    assert.equal(bare.innerHTML, "");
  });
});

// REQ: square_tiles
describe("square tiles", () => {
  it("styles .square with aspect-ratio 1 / 1", () => {
    const css = readFileSync(join(process.cwd(), "styles.css"), "utf8");
    const match = css.match(/\.square\s*\{([^}]*)\}/);
    assert.ok(match, "styles.css defines a .square rule");
    assert.match(match[1], /aspect-ratio\s*:\s*1\s*\/\s*1/);
  });
});

// REQ: hint_layers
describe("smart hint layers", () => {
  function rowsOf(container: FakeEl): Map<string, FakeEl> {
    return new Map(container.children.filter((sq) => sq.attrs["data-square"] !== undefined).map((sq) => [sq.attrs["data-square"], sq]));
  }

  function arrowsOf(container: FakeEl): FakeEl[] {
    const layer = container.children.find((child) => child.className.includes("arrow-layer"));
    assert.ok(layer, "arrow overlay rendered");
    return layer.children;
  }

  it("draws absolute pin arrows from pinner to target", () => {
    const container = makeFakeElement();
    renderBoard(createInitialBoard(), container, fakeDoc, {
      arrows: [{ from: "c4", to: "g8", kind: "pin-absolute" }],
    });
    const arrows = arrowsOf(container);
    assert.equal(arrows.length, 1);
    assert.match(arrows[0].className, /pin-absolute/);
    assert.equal(arrows[0].attrs["data-from"], "c4");
    assert.equal(arrows[0].attrs["data-to"], "g8");
    for (const prop of ["--x1", "--y1", "--len", "--angle"]) {
      assert.ok(arrows[0].styles[prop], `arrow sets ${prop}`);
    }
  });

  it("mirrors arrow geometry when the board is flipped", () => {
    const plain = makeFakeElement();
    renderBoard(createInitialBoard(), plain, fakeDoc, {
      arrows: [{ from: "c4", to: "g8", kind: "pin-absolute" }],
    });
    const flipped = makeFakeElement();
    renderBoard(createInitialBoard(), flipped, fakeDoc, {
      orientation: "black",
      arrows: [{ from: "c4", to: "g8", kind: "pin-absolute" }],
    });
    const a = arrowsOf(plain)[0].styles;
    const b = arrowsOf(flipped)[0].styles;
    assert.notDeepEqual(a, b);
  });

  it("marks hanging and overloaded squares", () => {
    const container = makeFakeElement();
    renderBoard(createInitialBoard(), container, fakeDoc, {
      hanging: ["d4"],
      overloaded: ["d2"],
    });
    const squares = rowsOf(container);
    assert.match(squares.get("d4")!.className, /hanging/);
    assert.match(squares.get("d2")!.className, /overloaded/);
    assert.doesNotMatch(squares.get("e4")!.className, /hanging|overloaded/);
  });

  it("marks diff gains, losses, and new threat squares", () => {
    const container = makeFakeElement();
    renderBoard(createInitialBoard(), container, fakeDoc, {
      diff: { gain: ["e5"], lost: ["d4"], threats: ["d4"] },
    });
    const squares = rowsOf(container);
    assert.match(squares.get("e5")!.className, /diff-gain/);
    assert.match(squares.get("d4")!.className, /diff-lost/);
    assert.match(squares.get("d4")!.className, /diff-threat/);
  });

  it("styles the layer markers", () => {
    const css = readFileSync(join(process.cwd(), "styles.css"), "utf8");
    for (const rule of [".arrow-layer", ".arrow.pin-absolute", ".hanging", ".overloaded", ".diff-gain", ".diff-lost", ".diff-threat"]) {
      assert.ok(css.includes(rule), `styles.css mentions ${rule}`);
    }
    // The board must be positioned (relative or sticky) so the absolute
    // arrow overlay anchors to it.
    assert.match(css, /#board\s*\{[^}]*position\s*:\s*(relative|sticky)/);
  });

  it("reports square hovers with file and row", () => {
    const container = makeFakeElement();
    const seen: [number, number][] = [];
    renderBoard(createInitialBoard(), container, fakeDoc, {
      onSquareHover(file, row) {
        seen.push([file, row]);
      },
    });
    rowsOf(container).get("g5")!.hover();
    assert.deepEqual(seen, [[6, 3]]);
  });
});

// REQ: mobile_board_layout - the frame-top overlay shows the top player
// on the left and the bare turn on the right, with no game logic.
describe("frame-top overlay", () => {
  it("names the turn without any check text", () => {
    assert.equal(frameTurnText("white"), "White to move");
    assert.equal(frameTurnText("black"), "Black to move");
  });

  it("labels the top player in two-player games", () => {
    const base = { mode: "two-player", opponent: "classic", aiLevel: 3, maiaRating: 1500 } as const;
    assert.equal(frameOpponentLabel({ ...base }, "black"), "Black");
    assert.equal(frameOpponentLabel({ ...base }, "white"), "White");
  });

  it("labels engine and level against the computer", () => {
    assert.equal(
      frameOpponentLabel({ mode: "vs-computer", opponent: "classic", aiLevel: 3, maiaRating: 1500 }, "white"),
      "Classic 3",
    );
    assert.equal(
      frameOpponentLabel({ mode: "vs-computer", opponent: "stockfish", aiLevel: 4, maiaRating: 1500 }, "white"),
      "Stockfish 4",
    );
    assert.equal(
      frameOpponentLabel({ mode: "vs-computer", opponent: "maia", aiLevel: 3, maiaRating: 1800 }, "white"),
      "Maia 1800",
    );
  });

  // REQ: mixed_opponent
  it("labels the mixed opponent with level and rating", () => {
    assert.equal(
      frameOpponentLabel({ mode: "vs-computer", opponent: "mixed", aiLevel: 3, maiaRating: 1500 }, "white"),
      "Mixed 3/1500",
    );
  });

  it("writes opponent and turn into the frame elements", () => {
    const opponent = makeFakeElement();
    const turn = makeFakeElement();
    renderFrameTop(opponent, turn, "Maia 1500", "White to move");
    assert.equal(opponent.textContent, "Maia 1500");
    assert.equal(turn.textContent, "White to move");
  });

  it("places the overlay on the frame top above the grid", () => {
    const html = readFileSync(join(process.cwd(), "index.html"), "utf8");
    const wrapAt = html.indexOf('id="board-wrap"');
    const overlayAt = html.indexOf('id="board-frame-top"');
    const opponentAt = html.indexOf('id="frame-opponent"');
    const turnAt = html.indexOf('id="frame-turn"');
    const boardAt = html.indexOf('id="board"');
    assert.ok(wrapAt !== -1 && overlayAt !== -1 && opponentAt !== -1 && turnAt !== -1);
    assert.ok(wrapAt < overlayAt && overlayAt < boardAt, "overlay sits between wrap and grid");
    assert.ok(overlayAt < opponentAt && opponentAt < turnAt, "opponent left, turn right");
  });

  it("styles the overlay small and light with ellipsis on the left", () => {
    const css = readFileSync(join(process.cwd(), "styles.css"), "utf8");
    const overlay = css.match(/#board-frame-top\s*\{([^}]*)\}/);
    assert.ok(overlay, "#board-frame-top rule exists");
    assert.match(overlay[1], /position\s*:\s*absolute/);
    const size = overlay[1].match(/font-size\s*:\s*(\d+)px/);
    assert.ok(size, "overlay sets a pixel font size");
    assert.ok(Number(size[1]) <= 12, `overlay text is small (got ${size[1]}px)`);
    const opponentRule = css.match(/#frame-opponent\s*\{([^}]*)\}/);
    assert.ok(opponentRule, "#frame-opponent rule exists");
    assert.match(opponentRule[1], /text-overflow\s*:\s*ellipsis/);
    assert.match(opponentRule[1], /max-width\s*:\s*\d+%/);
  });

  it("goes edge to edge on narrow screens and caps width on large ones", () => {
    const css = readFileSync(join(process.cwd(), "styles.css"), "utf8");
    assert.match(css, /@media[^{]*max-width\s*:\s*520px[\s\S]*#board-wrap\s*\{[^}]*width\s*:\s*100vw/);
    assert.match(css, /#board-wrap\s*\{[^}]*width\s*:\s*min\(92vmin,\s*512px\)/);
  });

  it("hides the empty status so it takes no space during play", () => {
    const css = readFileSync(join(process.cwd(), "styles.css"), "utf8");
    assert.match(css, /#status:empty\s*\{[^}]*display\s*:\s*none/);
  });
});

// REQ: robustness - the page must not jump when hint content loads after a
// move: the graph and hint rows keep reserved space once enabled.
describe("stable hint layout", () => {
  it("reserves graph and hint-row space in styles.css", () => {
    const css = readFileSync(join(process.cwd(), "styles.css"), "utf8");
    assert.match(css, /#eval-graph\.graph-on\s*\{[^}]*min-height\s*:\s*36px/);
    assert.match(css, /#engine-hints\.hints-on\s*\{[^}]*min-height\s*:\s*calc\(3\s*\*\s*1\.5em\)/);
  });
});
