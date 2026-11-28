import { BOARD_SIZE, FILES } from "./model.ts";
import type {
  Board,
  CapturedSummary,
  Color,
  GameOutcome,
  Move,
  Piece,
  PieceType,
  Position,
} from "./model.ts";

export interface ElementLike {
  className: string;
  textContent: string | null;
  innerHTML: string;
  checked?: boolean;
  value?: string;
  appendChild(child: unknown): void;
  setAttribute(name: string, value: string): void;
  addEventListener(type: string, listener: () => void): void;
  animate?: (keyframes: { transform?: string }[], options?: { duration?: number; easing?: string }) => void;
  getBoundingClientRect?: () => { readonly left: number; readonly top: number; readonly width: number; readonly height: number } | undefined;
}

export interface DocumentLike {
  createElement(tag: string): ElementLike;
}

export interface ControlHints {
  readonly own: number[][];
  readonly enemy: number[][];
}

export interface RenderOptions {
  readonly selected?: Position | null;
  readonly legalTargets?: readonly Position[];
  readonly check?: Position | null;
  readonly orientation?: Color;
  readonly control?: ControlHints | null;
  readonly animation?: readonly Move[] | null;
  readonly onSquareClick?: (file: number, row: number) => void;
}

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

// REQ: auto_reload
export function renderVersion(element: ElementLike, version: string | null): void {
  element.textContent = version === null ? "" : `v ${version}`;
}

function renderCapturedRow(
  doc: DocumentLike,
  side: Color,
  captured: readonly PieceType[],
  score: number,
): ElementLike {
  const row = doc.createElement("div");
  row.className = `captured ${side}`;
  const label = doc.createElement("span");
  label.className = "captured-label";
  label.textContent = `${side === "white" ? "White" : "Black"} captured`;
  row.appendChild(label);
  const victimColor: Color = side === "white" ? "black" : "white";
  for (const type of captured) {
    const glyph = doc.createElement("span");
    glyph.className = `piece ${victimColor}`;
    glyph.textContent = glyphFor({ type, color: victimColor });
    glyph.setAttribute("data-piece", `${victimColor}-${type}`);
    glyph.setAttribute("aria-label", `${victimColor} ${type}`);
    row.appendChild(glyph);
  }
  const scoreEl = doc.createElement("span");
  scoreEl.className = "score";
  scoreEl.textContent = String(score);
  row.appendChild(scoreEl);
  return row;
}

// REQ: captured_pieces
export function renderCaptured(
  element: ElementLike,
  doc: DocumentLike,
  summary: CapturedSummary,
): void {
  element.innerHTML = "";
  element.appendChild(renderCapturedRow(doc, "white", summary.white, summary.whiteScore));
  element.appendChild(renderCapturedRow(doc, "black", summary.black, summary.blackScore));
  const lead = doc.createElement("div");
  lead.className = "lead";
  lead.textContent =
    summary.lead > 0
      ? `White +${summary.lead}`
      : summary.lead < 0
        ? `Black +${-summary.lead}`
        : "Even";
  element.appendChild(lead);
}

// REQ: select_piece, move_piece_ui, piece_identification, square_shading, game_end
export function renderBoard(
  board: Board,
  container: ElementLike,
  doc: DocumentLike,
  options?: RenderOptions,
): void {
  container.innerHTML = "";
  const flipped = options?.orientation === "black";
  const rows = Array.from({ length: BOARD_SIZE }, (_, row) => (flipped ? BOARD_SIZE - 1 - row : row));
  const files = Array.from({ length: BOARD_SIZE }, (_, file) =>
    flipped ? BOARD_SIZE - 1 - file : file,
  );
  const flights = new Map<string, Move>();
  for (const flight of options?.animation ?? []) {
    flights.set(`${flight.toFile},${flight.toRow}`, flight);
  }
  const squareRect = container.getBoundingClientRect?.();
  const squareWidth = squareRect === undefined || squareRect === null ? null : squareRect.width / BOARD_SIZE;
  const squareHeight = squareRect === undefined || squareRect === null ? null : squareRect.height / BOARD_SIZE;
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
    const row = rows[rowIndex];
    for (let fileIndex = 0; fileIndex < files.length; fileIndex++) {
      const file = files[fileIndex];
      const square = doc.createElement("div");
      const classes = [`square ${isLightSquare(file, row) ? "light" : "dark"}`];
      if (isSelected(options?.selected, file, row)) classes.push("selected");
      if (isLegalTarget(options?.legalTargets, file, row)) classes.push("legal-move");
      if (isSelected(options?.check, file, row)) classes.push("check");
      // REQ: control_hints - green where you attack, red where the
      // opponent attacks, split where both do, with attacker counts.
      const ownControl = options?.control?.own[row]?.[file] ?? 0;
      const enemyControl = options?.control?.enemy[row]?.[file] ?? 0;
      if (ownControl > 0 && enemyControl > 0) {
        classes.push("controls-both");
      } else if (ownControl > 0) {
        classes.push("controls-own");
      } else if (enemyControl > 0) {
        classes.push("controls-enemy");
      }
      square.className = classes.join(" ");
      square.setAttribute("data-square", squareName(file, row));
      // REQ: board_coordinates - ranks down the shown left edge, files
      // along the shown bottom edge, so flipping mirrors them too.
      if (fileIndex === 0) {
        const rankLabel = doc.createElement("span");
        rankLabel.className = "coordinate rank";
        rankLabel.textContent = String(BOARD_SIZE - row);
        square.appendChild(rankLabel);
      }
      if (rowIndex === rows.length - 1) {
        const fileLabel = doc.createElement("span");
        fileLabel.className = "coordinate file";
        fileLabel.textContent = FILES[file];
        square.appendChild(fileLabel);
      }
      if (ownControl > 0 || enemyControl > 0) {
        const count = doc.createElement("span");
        const both = ownControl > 0 && enemyControl > 0;
        count.className = `control-count ${both ? "both" : ownControl > 0 ? "own" : "enemy"}`;
        count.textContent = `(${ownControl}/${enemyControl})`;
        square.appendChild(count);
      }
      const piece = board[row][file];
      if (piece !== null) {
        const glyph = doc.createElement("span");
        glyph.className = `piece ${piece.color}`;
        glyph.textContent = glyphFor(piece);
        glyph.setAttribute("data-piece", `${piece.color}-${piece.type}`);
        glyph.setAttribute("aria-label", labelFor(piece));
        square.appendChild(glyph);
        // REQ: move_animation - glide the landed glyph in from its origin
        // square. Needs a measurable container; otherwise render statically.
        const flight = flights.get(`${file},${row}`);
        if (flight !== undefined && squareWidth !== null && squareHeight !== null) {
          const dx = (flight.fromFile - file) * squareWidth;
          const dy = (flight.fromRow - row) * squareHeight;
          glyph.animate?.(
            [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }],
            { duration: 180, easing: "ease-out" },
          );
        }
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
