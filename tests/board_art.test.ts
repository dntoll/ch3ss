// REQ: board_artwork - the board and the pieces render from the attached
// artwork: the board frame stays visible around the grid, every piece shows
// its split sheet image, and the unicode glyph stays as the fallback when
// an image is missing. The filled control overlay is kept.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
import { createInitialBoard } from "../src/model.ts";
import { glyphFor, pieceImageFor, renderBoard, renderCaptured } from "../src/view.ts";
import type { DocumentLike, ElementLike } from "../src/view.ts";

const require = createRequire(import.meta.url);
const server = require("../server.js") as {
  resolveFile: (url: string) => string | null;
};
const splitter = require("../tools/build_board_art.cjs") as {
  decodePng: (file: string) => { width: number; height: number; pixels: Buffer };
};

interface FakeEl extends ElementLike {
  children: FakeEl[];
  attrs: Record<string, string>;
  listeners: Record<string, (() => void)[]>;
  styles: Record<string, string>;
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
    removeAttribute(name: string) {
      delete el.attrs[name];
    },
    addEventListener(type: string, listener: () => void) {
      (el.listeners[type] ??= []).push(listener);
    },
  };
  return el;
}

const fakeDoc: DocumentLike = {
  createElement(_tag: string) {
    return makeFakeElement();
  },
};

const COLORS = ["white", "black"] as const;
const TYPES = ["rook", "knight", "bishop", "queen", "king", "pawn"] as const;

// REQ: board_artwork
describe("piece image paths", () => {
  it("maps every color and type to its split sheet image", () => {
    for (const color of COLORS) {
      for (const type of TYPES) {
        assert.equal(pieceImageFor({ type, color }), `/images/pieces/${color}-${type}.png`);
      }
    }
  });
});

// REQ: board_artwork
describe("board pieces as images", () => {
  function pieceSpan(square: FakeEl): FakeEl | undefined {
    return square.children.find((child) => child.attrs["data-piece"] !== undefined);
  }

  it("shows each board piece image over its glyph fallback", () => {
    const container = makeFakeElement();
    renderBoard(createInitialBoard(), container, fakeDoc);
    const bySquare = new Map(container.children.map((sq) => [sq.attrs["data-square"], sq]));
    for (const [square, piece] of [
      ["a8", "black-rook"],
      ["e8", "black-king"],
      ["e1", "white-king"],
      ["h1", "white-rook"],
    ] as const) {
      const span = pieceSpan(bySquare.get(square)!);
      assert.ok(span, `${square} keeps its piece element`);
      const [color, type] = piece.split("-");
      assert.equal(span.textContent, glyphFor({ type: type as (typeof TYPES)[number], color: color as (typeof COLORS)[number] }));
      const img = span.children.find((child) => child.attrs["src"] !== undefined);
      assert.ok(img, `${square} renders a piece image`);
      assert.equal(img.attrs["src"], `/images/pieces/${piece}.png`);
    }
  });

  it("keeps the glyph fallback wired to the image error path", () => {
    const container = makeFakeElement();
    renderBoard(createInitialBoard(), container, fakeDoc);
    const square = container.children.find((sq) => sq.attrs["data-square"] === "a8")!;
    const span = pieceSpan(square)!;
    const img = span.children.find((child) => child.attrs["src"] !== undefined)!;
    assert.ok(img.listeners["error"]?.length > 0, "missing images fall back to the glyph");
  });

  it("draws only the image once it loads and restores the glyph on error", () => {
    const container = makeFakeElement();
    renderBoard(createInitialBoard(), container, fakeDoc);
    const square = container.children.find((sq) => sq.attrs["data-square"] === "a8")!;
    const span = pieceSpan(square)!;
    const img = span.children.find((child) => child.attrs["src"] !== undefined)!;
    assert.ok(img.listeners["load"]?.length > 0, "loaded images hide the glyph underneath");
    for (const listener of img.listeners["load"]!) listener();
    assert.equal(span.attrs["data-has-img"], "true");
    for (const listener of img.listeners["error"]!) listener();
    assert.equal(span.attrs["data-has-img"], undefined);
  });

  it("shows captured pieces as images with the same fallback", () => {
    const element = makeFakeElement();
    renderCaptured(element, fakeDoc, {
      white: ["rook", "pawn"],
      black: ["knight"],
      whiteScore: 6,
      blackScore: 3,
      lead: 3,
    });
    const pieces = element.children.flatMap((row) =>
      row.children.filter((child) => child.attrs["data-piece"] !== undefined),
    );
    assert.deepEqual(
      pieces.map((piece) => piece.attrs["data-piece"]),
      ["black-rook", "black-pawn", "white-knight"],
    );
    for (const piece of pieces) {
      assert.equal(piece.children[0]?.attrs["src"], `/images/pieces/${piece.attrs["data-piece"]}.png`);
    }
  });

  it("styles the board frame and the piece images in styles.css", () => {
    const css = readFileSync(join(process.cwd(), "styles.css"), "utf8");
    // REQ: trumpet_preview - relative to the stylesheet, so it also loads under /preview.
    assert.match(css, /#board\s*\{[^}]*url\("images\/board\.png"\)/);
    assert.match(css, /\.piece-img\s*\{[^}]*object-fit\s*:\s*contain/);
  });

  it("fits each board piece to its own square and hides the glyph behind a loaded image", () => {
    const css = readFileSync(join(process.cwd(), "styles.css"), "utf8");
    const holder = css.match(/#board\s+\.piece\s*\{([^}]*)\}/);
    assert.ok(holder, "#board .piece rule exists");
    assert.match(holder[1], /width\s*:\s*100%/);
    assert.match(holder[1], /height\s*:\s*100%/);
    assert.match(holder[1], /min-width\s*:\s*0/);
    assert.match(css, /\.piece\[data-has-img="true"\]\s*\{[^}]*color\s*:\s*transparent/);
  });

  it("keeps today's filled control overlay", () => {
    const css = readFileSync(join(process.cwd(), "styles.css"), "utf8");
    assert.match(css, /\.square\.controls-own\s*\{[^}]*background-image/);
    assert.match(css, /\.square\.controls-both\s*\{[^}]*linear-gradient/);
  });
});

// REQ: board_artwork
describe("built board artwork", () => {
  it("checks the board source into the project", () => {
    assert.ok(existsSync(join(process.cwd(), "public", "images", "board.png")), "board.png is checked in");
  });

  it("splits the piece sheet into one image per piece", () => {
    for (const color of COLORS) {
      for (const type of TYPES) {
        const file = join(process.cwd(), "public", "images", "pieces", `${color}-${type}.png`);
        assert.ok(existsSync(file), `${color}-${type}.png is built`);
        const header = readFileSync(file).subarray(0, 8);
        assert.deepEqual(
          [...header],
          [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
          `${color}-${type}.png is a PNG`,
        );
      }
    }
  });

  it("trims each piece to its own artwork with a transparent border", () => {
    for (const color of COLORS) {
      for (const type of TYPES) {
        const name = `${color}-${type}.png`;
        const image = splitter.decodePng(join(process.cwd(), "public", "images", "pieces", name));
        let opaque = 0;
        for (let y = 0; y < image.height; y++) {
          for (let x = 0; x < image.width; x++) {
            const alpha = image.pixels[(y * image.width + x) * 4 + 3];
            if (alpha > 8) {
              opaque++;
              assert.ok(
                x > 0 && y > 0 && x < image.width - 1 && y < image.height - 1,
                `${name} touches its own edge: neighbor spill or clipped artwork`,
              );
            }
          }
        }
        assert.ok(opaque > 0, `${name} shows its piece`);
      }
    }
  });
});

// REQ: board_artwork - the grid padding sits exactly over the image's
// inner board: every one of the 64 cell centers sampled from the
// committed board.png alternates with the image checker pattern (a8
// artwork is dark) with strong contrast. If the padding literals drift
// off the frame, the centers land on frame gold or neighboring cells
// and this fails instead of silently misaligning the squares.
describe("board grid alignment", () => {
  it("lands all 64 cell centers on the image checker pattern", () => {
    const css = readFileSync(join(process.cwd(), "styles.css"), "utf8");
    const board = css.match(/#board\s*\{([^}]*)\}/);
    assert.ok(board, "#board rule exists");
    const aspect = board[1].match(/aspect-ratio\s*:\s*(\d+)\s*\/\s*(\d+)/);
    assert.ok(aspect, "board keeps the image aspect");
    const pad = board[1].match(/padding\s*:\s*([\d.]+)%\s+([\d.]+)%\s+([\d.]+)%\s+([\d.]+)%/);
    assert.ok(pad, "board padding ring exists");
    const [topPct, rightPct, bottomPct, leftPct] = pad.slice(1).map(Number);
    const image = splitter.decodePng(join(process.cwd(), "public", "images", "board.png"));
    const { width: W, height: H } = image;
    // CSS vertical padding is a fraction of the element width, so
    // convert to fractions of the element (= image, via 100% 100%).
    const ratio = Number(aspect[2]) / Number(aspect[1]);
    const leftF = leftPct / 100;
    const rightF = rightPct / 100;
    const topF = topPct / 100 / ratio;
    const bottomF = bottomPct / 100 / ratio;
    const luminance = (row: number, col: number): number => {
      const x = Math.min(W - 1, Math.round((leftF + ((col + 0.5) * (1 - leftF - rightF)) / 8) * W));
      const y = Math.min(H - 1, Math.round((topF + ((row + 0.5) * (1 - topF - bottomF)) / 8) * H));
      const i = (y * W + x) * 4;
      return (image.pixels[i] + image.pixels[i + 1] + image.pixels[i + 2]) / 3;
    };
    let darkSum = 0;
    let lightSum = 0;
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        const value = luminance(row, col);
        if ((row + col) % 2 === 0) {
          assert.ok(value < 120, `cell r${row}c${col} sits on dark artwork, got ${value}`);
          darkSum += value;
        } else {
          assert.ok(value > 160, `cell r${row}c${col} sits on light artwork, got ${value}`);
          lightSum += value;
        }
      }
    }
    assert.ok(lightSum / 32 - darkSum / 32 > 100, "dark and light cells keep strong contrast");
  });
});

// REQ: board_artwork
describe("board artwork files", () => {
  it("serves the board and piece images as static files", () => {
    assert.equal(server.resolveFile("/images/board.png"), join("public", "images", "board.png"));
    assert.equal(
      server.resolveFile("/images/pieces/white-pawn.png"),
      join("public", "images", "pieces", "white-pawn.png"),
    );
  });

  it("rejects traversal outside the images directory", () => {
    for (const url of [
      "/images/../../server.js",
      "/images/%2e%2e/server.js",
      "/images/board.jpg",
      "/images/pieces/../../package.json",
    ]) {
      assert.equal(server.resolveFile(url), null, url);
    }
  });
});
