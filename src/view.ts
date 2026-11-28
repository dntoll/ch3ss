import { BOARD_SIZE } from "./model.ts";
import type { Board, Color, GameOutcome, Piece, Position } from "./model.ts";

export interface ElementLike {
  className: string;
  textContent: string | null;
  innerHTML: string;
  appendChild(child: unknown): void;
  setAttribute(name: string, value: string): void;
  addEventListener(type: string, listener: () => void): void;
}

export interface DocumentLike {
  createElement(tag: string): ElementLike;
}

export interface RenderOptions {
  readonly selected?: Position | null;
  readonly legalTargets?: readonly Position[];
  readonly check?: Position | null;
  readonly onSquareClick?: (file: number, row: number) => void;
}

const FILES = "abcdefgh";

const GLYPHS: Record<Piece["type"], Record<Piece["color"], string>> = {
  king: { white: "♔", black: "♚" },
  queen: { white: "♕", black: "♛" },
  rook: { white: "♖", black: "♜" },
  bishop: { white: "♗", black: "♝" },
  knight: { white: "♘", black: "♞" },
  pawn: { white: "♙", black: "♟" },
};

// REQ: square_shading
export function isLightSquare(file: number, row: number): boolean {
  return (file + row) % 2 === 0;
}

export function squareName(file: number, row: number): string {
  return `${FILES[file]}${BOARD_SIZE - row}`;
}

// REQ: piece_identification
export function glyphFor(piece: Piece): string {
  return GLYPHS[piece.type][piece.color];
}

function labelFor(piece: Piece): string {
  return `${piece.color} ${piece.type}`;
}

function isSelected(selected: Position | null | undefined, file: number, row: number): boolean {
  return selected !== null && selected !== undefined && selected.file === file && selected.row === row;
}

function isLegalTarget(
  targets: readonly Position[] | undefined,
  file: number,
  row: number,
): boolean {
  return targets?.some((move) => move.file === file && move.row === row) ?? false;
}

export interface GameDisplay {
  readonly outcome: GameOutcome;
  readonly winner: Color | null;
  readonly turn: Color;
  readonly inCheck: boolean;
}

// REQ: game_end
export function statusText(game: GameDisplay): string {
  if (game.outcome === "checkmate") {
    const winner = game.winner === "white" ? "White" : "Black";
    return `Checkmate! ${winner} wins.`;
  }
  if (game.outcome === "stalemate") return "Stalemate — draw.";
  const mover = game.turn === "white" ? "White" : "Black";
  return game.inCheck ? `${mover} to move — check!` : `${mover} to move.`;
}

// REQ: game_end
export function renderStatus(element: ElementLike, text: string): void {
  element.textContent = text;
}

// REQ: select_piece, move_piece_ui, piece_identification, square_shading, game_end
export function renderBoard(
  board: Board,
  container: ElementLike,
  doc: DocumentLike,
  options?: RenderOptions,
): void {
  container.innerHTML = "";
  for (let row = 0; row < BOARD_SIZE; row++) {
    for (let file = 0; file < BOARD_SIZE; file++) {
      const square = doc.createElement("div");
      const classes = [`square ${isLightSquare(file, row) ? "light" : "dark"}`];
      if (isSelected(options?.selected, file, row)) classes.push("selected");
      if (isLegalTarget(options?.legalTargets, file, row)) classes.push("legal-move");
      if (isSelected(options?.check, file, row)) classes.push("check");
      square.className = classes.join(" ");
      square.setAttribute("data-square", squareName(file, row));
      const piece = board[row][file];
      if (piece !== null) {
        const glyph = doc.createElement("span");
        glyph.className = `piece ${piece.color}`;
        glyph.textContent = glyphFor(piece);
        glyph.setAttribute("data-piece", `${piece.color}-${piece.type}`);
        glyph.setAttribute("aria-label", labelFor(piece));
        square.appendChild(glyph);
      }
      if (options?.onSquareClick !== undefined) {
        const clickedFile = file;
        const clickedRow = row;
        square.addEventListener("click", () => options.onSquareClick!(clickedFile, clickedRow));
      }
      container.appendChild(square);
    }
  }
}
