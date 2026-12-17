import { APP_BASE } from "./app_base.ts";
import { BOARD_SIZE, FILES, isOnBoard } from "./model.ts";
import { parseCoachMarks } from "./coach_marks.ts";
import type { PracticeState } from "./controller.ts";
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

export interface StyleLike {
  setProperty(name: string, value: string): void;
}

export interface ElementLike {
  className: string;
  textContent: string | null;
  innerHTML: string;
  checked?: boolean;
  value?: string;
  disabled?: boolean;
  style?: StyleLike;
  appendChild(child: unknown): void;
  setAttribute(name: string, value: string): void;
  removeAttribute?(name: string): void;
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

// REQ: hint_layers - overlay arrows: pin lines (pinner to target),
// the enemy's best captures, and lines a hovered move opens or closes.
export type BoardArrowKind =
  | "pin-absolute"
  | "pin-relative"
  | "threat"
  | "line-opened"
  | "line-closed";

export interface BoardArrow {
  readonly from: string;
  readonly to: string;
  readonly kind: BoardArrowKind;
}

// REQ: diff_preview - squares a hovered candidate move would flip toward
// the mover (gain), away (lost), or newly threaten.
export interface DiffMarks {
  readonly gain: readonly string[];
  readonly lost: readonly string[];
  readonly threats: readonly string[];
}

export interface CoachBoardMark {
  readonly squares: readonly string[];
  readonly color: string;
}

export interface RenderOptions {
  readonly selected?: Position | null;
  readonly legalTargets?: readonly Position[];
  readonly check?: Position | null;
  readonly orientation?: Color;
  readonly control?: ControlHints | null;
  readonly coachMark?: CoachBoardMark | null;
  readonly animation?: readonly Move[] | null;
  readonly arrows?: readonly BoardArrow[];
  readonly hanging?: readonly string[];
  readonly overloaded?: readonly string[];
  readonly diff?: DiffMarks | null;
  readonly lastMove?: readonly Move[] | null;
  readonly onSquareClick?: (file: number, row: number) => void;
  readonly onSquareHover?: (file: number, row: number) => void;
}

function parseSquareName(name: string): Position | null {
  if (name.length !== 2) return null;
  const file = FILES.indexOf(name[0]);
  const row = BOARD_SIZE - Number(name[1]);
  if (!isOnBoard(file, row)) return null;
  return { file, row };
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

// REQ: board_artwork - every piece renders from its split sheet image; the
// unicode glyph stays underneath as the fallback when an image is missing.
export function pieceImageFor(piece: Piece): string {
  return `${APP_BASE}/images/pieces/${piece.color}-${piece.type}.png`;
}

// REQ: board_artwork - the sheet image instead of the glyph fallback:
// once the image loads the glyph hides behind it, and only a missing
// image hides itself so the glyph underneath shows. Rendering only.
function appendPieceImage(doc: DocumentLike, holder: ElementLike, piece: Piece): ElementLike {
  const img = doc.createElement("img");
  img.className = "piece-img";
  img.setAttribute("src", pieceImageFor(piece));
  img.setAttribute("alt", "");
  img.setAttribute("draggable", "false");
  img.addEventListener("load", () => {
    holder.setAttribute("data-has-img", "true");
  });
  img.addEventListener("error", () => {
    img.style?.setProperty("display", "none");
    holder.removeAttribute?.("data-has-img");
  });
  holder.appendChild(img);
  return img;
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
  if (game.outcome === "resigned") {
    const winner = game.winner === "white" ? "White" : "Black";
    return `Resigned — ${winner} wins.`;
  }
  const mover = game.turn === "white" ? "White" : "Black";
  return game.inCheck ? `${mover} to move — check!` : `${mover} to move.`;
}

// REQ: game_end
export function renderStatus(element: ElementLike, text: string): void {
  element.textContent = text;
}

// REQ: mobile_board_layout - the frame-top overlay shows only whose turn
// it is, never check or result text. Rendering only.
export function frameTurnText(turn: Color): string {
  return turn === "white" ? "White to move" : "Black to move";
}

export interface FrameOpponent {
  readonly mode: "two-player" | "vs-computer";
  readonly opponent: "classic" | "stockfish" | "maia" | "maia-adaptive" | "mixed";
  readonly aiLevel: number;
  readonly maiaRating: number;
}

// REQ: mobile_board_layout - the left frame field follows the board flip:
// in two-player games it names the color shown on top; against the
// computer it names the engine and its level or rating. Rendering only.
export function frameOpponentLabel(game: FrameOpponent, top: Color): string {
  if (game.mode === "two-player") return top === "white" ? "White" : "Black";
  if (game.opponent === "stockfish") return `Stockfish ${game.aiLevel}`;
  if (game.opponent === "maia" || game.opponent === "maia-adaptive") return `Maia ${game.maiaRating}`;
  // REQ: mixed_opponent - the mixed game names both strengths it draws on.
  if (game.opponent === "mixed") return `Mixed ${game.aiLevel}/${game.maiaRating}`;
  return `Classic ${game.aiLevel}`;
}

// REQ: mobile_board_layout - writes the overlay texts. Rendering only.
export function renderFrameTop(
  opponentElement: ElementLike,
  turnElement: ElementLike,
  opponent: string,
  turn: string,
): void {
  opponentElement.textContent = opponent;
  turnElement.textContent = turn;
}

// REQ: compact_controls - a symbol-only control button: the visible label
// stays the symbol so the row fits on one line, while `title` and
// `aria-label` carry the accessible name. Callers swap only the symbol
// and label to use future artwork, so no call site owns button markup.
export function renderIconButton(element: ElementLike, symbol: string, label: string): void {
  element.textContent = symbol;
  element.setAttribute("title", label);
  element.setAttribute("aria-label", label);
}

// REQ: adaptive_opponent - the picked level and its reason, shown once at
// game start. Empty when the game is not adaptive.
export function renderAdaptiveNote(element: ElementLike, text: string | null): void {
  element.textContent = text ?? "";
}

// REQ: opening_names - the row under the turn marker with the known
// opening name. Rendering only: the caller passes the name when the
// toggle is on and a name is known, otherwise null leaves it empty.
export function renderOpeningName(element: ElementLike, name: string | null): void {
  element.textContent = name ?? "";
}

// REQ: adaptive_opponent - the give-up button: shown only for a live
// adaptive game, enabled once the player made a move.
export function renderResignButton(button: ElementLike, visible: boolean, enabled: boolean): void {
  button.style?.setProperty("display", visible ? "" : "none");
  button.disabled = !enabled;
}

export interface ConfirmDialog {
  readonly text: string;
}

// REQ: adaptive_opponent - the give-up/abandon confirmation box. Hidden
// by inline display so the fake-DOM tests and the real page agree.
export function renderConfirm(
  dialog: ElementLike,
  text: ElementLike,
  state: ConfirmDialog | null,
): void {
  if (state === null) {
    dialog.style?.setProperty("display", "none");
    return;
  }
  text.textContent = state.text;
  dialog.style?.setProperty("display", "block");
}

// REQ: auto_reload
export function renderVersion(element: ElementLike, version: string | null): void {
  element.textContent = version === null ? "" : `v ${version}`;
}

// REQ: eval_graph - sparkline of white-perspective evals, one point per
// ply. Pure rendering: numbers in, SVG out. Nulls break the line.
const EVAL_GRAPH_HEIGHT = 36;
const EVAL_GRAPH_PLOT_TOP = 3;
const EVAL_GRAPH_PLOT_BOTTOM = 33;
const EVAL_GRAPH_STEP = 10;
const EVAL_GRAPH_DOT_OFFSET = 5;
const EVAL_GRAPH_MAX = 1200;
const EVAL_GRAPH_MIN_DOMAIN = 200;

export function renderEvalGraph(
  element: ElementLike,
  _doc: DocumentLike,
  points: readonly (number | null)[],
): void {
  const scored = points
    .map((value, index) => ({ value, index }))
    .filter((point): point is { value: number; index: number } => point.value !== null);
  if (scored.length === 0) {
    element.innerHTML = "";
    return;
  }
  const width = (points.length - 1) * EVAL_GRAPH_STEP + EVAL_GRAPH_DOT_OFFSET * 2;
  const maxAbs = Math.max(...scored.map((point) => Math.abs(point.value)));
  const domain = Math.min(EVAL_GRAPH_MAX, Math.max(EVAL_GRAPH_MIN_DOMAIN, maxAbs));
  const mid = (EVAL_GRAPH_PLOT_TOP + EVAL_GRAPH_PLOT_BOTTOM) / 2;
  const scale = (EVAL_GRAPH_PLOT_BOTTOM - EVAL_GRAPH_PLOT_TOP) / 2 / domain;
  const x = (i: number): string => (i * EVAL_GRAPH_STEP + EVAL_GRAPH_DOT_OFFSET).toFixed(1);
  const y = (value: number): string => (mid - value * scale).toFixed(1);
  // REQ: eval_graph - the viewBox lets CSS compact the graph to the
  // panel once the game outgrows it; coordinates stay ten pixels a move.
  let svg = `<svg width="${width}" height="${EVAL_GRAPH_HEIGHT}" viewBox="0 0 ${width} ${EVAL_GRAPH_HEIGHT}" role="img" aria-label="Evaluation graph">`;
  svg += `<rect x="0.5" y="0.5" width="${width - 1}" height="${EVAL_GRAPH_HEIGHT - 1}" fill="none" stroke="#555" stroke-width="1"/>`;
  svg += `<line x1="0" y1="${mid}" x2="${width}" y2="${mid}" stroke="#666" stroke-width="0.5"/>`;
  const runs: { index: number; value: number }[][] = [];
  let current: { index: number; value: number }[] = [];
  for (const point of scored) {
    const previous = current.length === 0 ? undefined : current[current.length - 1];
    if (previous !== undefined && point.index !== previous.index + 1) {
      runs.push(current);
      current = [];
    }
    current.push(point);
  }
  if (current.length > 0) runs.push(current);
  for (const run of runs) {
    if (run.length < 2) continue;
    svg += `<polyline points="${run.map((point) => `${x(point.index)},${y(point.value)}`).join(" ")}" fill="none" stroke="#f7f7f7" stroke-width="1"/>`;
  }
  for (let i = 1; i < runs.length; i++) {
    const from = runs[i - 1][runs[i - 1].length - 1];
    const to = runs[i][0];
    svg += `<polyline points="${x(from.index)},${y(from.value)} ${x(to.index)},${y(to.value)}" fill="none" stroke="#f7f7f7" stroke-width="1" stroke-dasharray="3 2"/>`;
  }
  for (const point of scored) {
    const last = point.index === scored[scored.length - 1].index;
    svg += `<circle cx="${x(point.index)}" cy="${y(point.value)}" r="${last ? 1.6 : 1.2}" fill="${last ? "#f6c945" : "#f7f7f7"}"/>`;
  }
  svg += "</svg>";
  element.innerHTML = svg;
}

// REQ: engine_hints - the two toggleable engine hint rows. Rendering only:
// the controller computes the strings from PositionFacts and MoveFacts.
export interface EngineHintTexts {
  readonly stockfish: string | null;
  readonly maia: string | null;
  // REQ: coach_feedback - post-move feedback renders as its own row; the
  // hint answer keeps the coach row (tip button, step B). Both coach
  // rows render before the engine rows so the coach text sits above the
  // other help and needs no scroll on mobile.
  // REQ: coach_game - chronological order: the player's move comment
  // (feedback) renders before the coach's reply comment (coach), so the
  // texts read in play order.
  readonly coach?: string | null;
  readonly feedback?: string | null;
}

export interface CoachMarkClick {
  readonly squares: readonly string[];
  readonly color: string;
  readonly key: string;
}

// REQ: coach_game - the click wiring for coach-text chips: forwarded to
// the caller with the mark's squares and color. The caller owns the
// single active marking; the view only mirrors it.
export interface CoachMarkHooks {
  readonly onMark: (mark: CoachMarkClick) => void;
  readonly activeKey: string | null;
}

export function renderEngineHints(
  element: ElementLike,
  doc: DocumentLike,
  hints: EngineHintTexts,
  coachMarks?: CoachMarkHooks,
): void {
  element.innerHTML = "";
  const rows: [string, string | null, boolean][] = [
    ["engine-hint feedback-hint", hints.feedback ?? null, true],
    ["engine-hint coach-hint", hints.coach ?? null, true],
    ["engine-hint stockfish-hint", hints.stockfish, false],
    ["engine-hint maia-hint", hints.maia, false],
  ];
  for (const [className, text, coachText] of rows) {
    if (text === null) continue;
    const row = doc.createElement("div");
    // REQ: coach_game - the thinking spinner rows share the feedback
    // area: a "Coachen tänker…" text gets the thinking class for the
    // CSS spinner. Rendering only, no game logic.
    row.className = text.startsWith("Coachen tänker") ? `${className} thinking` : className;
    if (coachText && coachMarks !== undefined) {
      renderCoachText(row, doc, text, coachMarks);
    } else {
      row.textContent = text;
    }
    element.appendChild(row);
  }
}

// REQ: coach_game - squares, moves and piece-plus-square mentions in the
// coach text render as clickable chips in the square's own palette
// color. Rendering only: clicks are forwarded, selection state lives
// with the caller.
function renderCoachText(
  row: ElementLike,
  doc: DocumentLike,
  text: string,
  hooks: CoachMarkHooks,
): void {
  const { segments } = parseCoachMarks(text);
  if (segments.every((segment) => segment.mark === null)) {
    row.textContent = text;
    return;
  }
  for (const segment of segments) {
    const mark = segment.mark;
    if (mark === null) {
      const plain = doc.createElement("span");
      plain.textContent = segment.text;
      row.appendChild(plain);
      continue;
    }
    const chip = doc.createElement("span");
    chip.className = "coach-chip";
    chip.textContent = segment.text;
    chip.setAttribute("data-squares", mark.squares.join(","));
    chip.style?.setProperty("--coach-chip", mark.color);
    if (hooks.activeKey === mark.id) chip.setAttribute("data-active", "true");
    chip.addEventListener("click", () =>
      hooks.onMark({ squares: [...mark.squares], color: mark.color, key: mark.id }),
    );
    row.appendChild(chip);
  }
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
    const piece = { type, color: victimColor };
    const glyph = doc.createElement("span");
    glyph.className = `piece ${victimColor}`;
    glyph.textContent = glyphFor(piece);
    glyph.setAttribute("data-piece", `${victimColor}-${type}`);
    glyph.setAttribute("aria-label", `${victimColor} ${type}`);
    // REQ: board_artwork
    appendPieceImage(doc, glyph, piece);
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

// REQ: incremental_board_render - the board keeps 64 persistent
// square elements per container: a re-render only detaches and
// re-attaches them in display order and rebuilds the children of
// squares whose content or marking changed, so untouched <img>
// nodes stay in place instead of reloading on every click.
interface CachedSquare {
  readonly square: ElementLike;
  readonly file: number;
  readonly row: number;
  holder: ElementLike | null;
  img: ElementLike | null;
  pieceKey: string | null;
  signature: string | null;
  onClick: ((file: number, row: number) => void) | null;
  onHover: ((file: number, row: number) => void) | null;
}

interface CachedBoard {
  readonly squares: Map<string, CachedSquare>;
  layer: ElementLike | null;
  layerSignature: string | null;
}

const boardCache = new WeakMap<object, CachedBoard>();

function clearElement(element: ElementLike): void {
  element.innerHTML = "";
  const children = (element as unknown as { children?: unknown }).children;
  if (Array.isArray(children)) children.length = 0;
}

function clearStyleProperty(element: ElementLike, name: string): void {
  const style = element.style as unknown as { removeProperty?: (name: string) => void } | undefined;
  if (typeof style?.removeProperty === "function") {
    style.removeProperty(name);
    return;
  }
  const styles = (element as unknown as { styles?: Record<string, string> }).styles;
  if (styles !== undefined) delete styles[name];
}

// REQ: select_piece, move_piece_ui, piece_identification, square_shading, game_end
export function renderBoard(
  board: Board,
  container: ElementLike,
  doc: DocumentLike,
  options?: RenderOptions,
): void {
  let cached = boardCache.get(container);
  if (cached === undefined) {
    cached = { squares: new Map(), layer: null, layerSignature: null };
    boardCache.set(container, cached);
  }
  // Detach without destroying: the cached square objects survive and
  // are re-attached below in display order.
  clearElement(container);
  // REQ: piece_size - without the red-green control tint the glyphs get
  // more of the square; the class is reset on every render either way.
  const kept = container.className.split(" ").filter((name) => name !== "" && name !== "roomy");
  if (options?.control === null || options?.control === undefined) kept.push("roomy");
  container.className = kept.join(" ");
  const flipped = options?.orientation === "black";
  const rows = Array.from({ length: BOARD_SIZE }, (_, row) => (flipped ? BOARD_SIZE - 1 - row : row));
  const files = Array.from({ length: BOARD_SIZE }, (_, file) =>
    flipped ? BOARD_SIZE - 1 - file : file,
  );
  const flights = new Map<string, Move>();
  for (const flight of options?.animation ?? []) {
    flights.set(`${flight.toFile},${flight.toRow}`, flight);
  }
  const hanging = new Set(options?.hanging ?? []);
  const overloaded = new Set(options?.overloaded ?? []);
  const diffGain = new Set(options?.diff?.gain ?? []);
  const diffLost = new Set(options?.diff?.lost ?? []);
  const diffThreats = new Set(options?.diff?.threats ?? []);
  // REQ: last_move_highlight - tint the latest move's from and to squares.
  const lastMoveSquares = new Set<string>();
  for (const move of options?.lastMove ?? []) {
    lastMoveSquares.add(`${move.fromFile},${move.fromRow}`);
    lastMoveSquares.add(`${move.toFile},${move.toRow}`);
  }
  // REQ: coach_game - the single active coach-text marking: the clicked
  // squares glow in the chip's own color. Rendering only.
  const coachMarked = new Set(options?.coachMark?.squares ?? []);
  const coachColor = options?.coachMark?.color ?? null;
  const squareRect = container.getBoundingClientRect?.();
  const squareWidth = squareRect === undefined || squareRect === null ? null : squareRect.width / BOARD_SIZE;
  const squareHeight = squareRect === undefined || squareRect === null ? null : squareRect.height / BOARD_SIZE;
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
    const row = rows[rowIndex];
    for (let fileIndex = 0; fileIndex < files.length; fileIndex++) {
      const file = files[fileIndex];
      const key = `${file},${row}`;
      let entry = cached.squares.get(key);
      if (entry === undefined) {
        const square = doc.createElement("div");
        const fresh: CachedSquare = {
          square,
          file,
          row,
          holder: null,
          img: null,
          pieceKey: null,
          signature: null,
          onClick: null,
          onHover: null,
        };
        // Wired once: the handlers below read the latest callbacks, so
        // re-renders never stack duplicate listeners on a kept square.
        square.addEventListener("click", () => {
          if (fresh.onClick !== null) fresh.onClick(file, row);
        });
        square.addEventListener("mouseenter", () => {
          if (fresh.onHover !== null) fresh.onHover(file, row);
        });
        cached.squares.set(key, fresh);
        entry = fresh;
      }
      entry.onClick = options?.onSquareClick ?? null;
      entry.onHover = options?.onSquareHover ?? null;
      updateSquare(doc, entry, board[row][file], {
        selected: isSelected(options?.selected, file, row),
        legalTarget: isLegalTarget(options?.legalTargets, file, row),
        check: isSelected(options?.check, file, row),
        hanging: hanging.has(squareName(file, row)),
        overloaded: overloaded.has(squareName(file, row)),
        diffGain: diffGain.has(squareName(file, row)),
        diffLost: diffLost.has(squareName(file, row)),
        diffThreat: diffThreats.has(squareName(file, row)),
        lastMove: lastMoveSquares.has(key),
        coachMarked: coachMarked.has(squareName(file, row)),
        coachColor,
        ownControl: options?.control?.own[row]?.[file] ?? 0,
        enemyControl: options?.control?.enemy[row]?.[file] ?? 0,
        showRank: fileIndex === 0,
        showFile: rowIndex === rows.length - 1,
        rankText: String(BOARD_SIZE - row),
        fileText: FILES[file],
        flight: flights.get(key),
        squareWidth,
        squareHeight,
        flipped,
      });
      container.appendChild(entry.square);
    }
  }
  // REQ: hint_layers - arrows on top of the squares, positioned in percent
  // so flips mirror them for free.
  const arrows = options?.arrows ?? [];
  const layerSignature = JSON.stringify(arrows.map((arrow) => [arrow.from, arrow.to, arrow.kind])) +
    `|${flipped}`;
  if (arrows.length === 0) {
    cached.layerSignature = layerSignature;
  } else {
    if (cached.layer === null) {
      cached.layer = doc.createElement("div");
      cached.layer.className = "arrow-layer";
    }
    if (cached.layerSignature !== layerSignature) {
      clearElement(cached.layer);
      for (const arrow of arrows) {
        const from = parseSquareName(arrow.from);
        const to = parseSquareName(arrow.to);
        if (from === null || to === null) continue;
        const line = doc.createElement("div");
        line.className = `arrow ${arrow.kind}`;
        line.setAttribute("data-from", arrow.from);
        line.setAttribute("data-to", arrow.to);
        const [x1, y1] = centerPercent(from.file, from.row, flipped);
        const [x2, y2] = centerPercent(to.file, to.row, flipped);
        line.style?.setProperty("--x1", `${x1}%`);
        line.style?.setProperty("--y1", `${y1}%`);
        line.style?.setProperty("--len", `${Math.hypot(x2 - x1, y2 - y1)}%`);
        line.style?.setProperty("--angle", `${(Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI}deg`);
        cached.layer.appendChild(line);
      }
      cached.layerSignature = layerSignature;
    }
    container.appendChild(cached.layer);
  }
}

interface SquareMarks {
  readonly selected: boolean;
  readonly legalTarget: boolean;
  readonly check: boolean;
  readonly hanging: boolean;
  readonly overloaded: boolean;
  readonly diffGain: boolean;
  readonly diffLost: boolean;
  readonly diffThreat: boolean;
  readonly lastMove: boolean;
  readonly coachMarked: boolean;
  readonly coachColor: string | null;
  readonly ownControl: number;
  readonly enemyControl: number;
  readonly showRank: boolean;
  readonly showFile: boolean;
  readonly rankText: string;
  readonly fileText: string;
  readonly flight: Move | undefined;
  readonly squareWidth: number | null;
  readonly squareHeight: number | null;
  readonly flipped: boolean;
}

// REQ: incremental_board_render - rebuilds one square's children only
// when its content or marking changed; an unchanged piece keeps its
// holder and <img> node so the image is not reloaded.
function updateSquare(doc: DocumentLike, entry: CachedSquare, piece: Piece | null, marks: SquareMarks): void {
  const square = entry.square;
  const { file, row } = entry;
  const name = squareName(file, row);
  const classes = [`square ${isLightSquare(file, row) ? "light" : "dark"}`];
  if (marks.selected) classes.push("selected");
  if (marks.legalTarget) classes.push("legal-move");
  if (marks.check) classes.push("check");
  // REQ: hint_layers - hanging pieces and overloaded defenders.
  if (marks.hanging) classes.push("hanging");
  if (marks.overloaded) classes.push("overloaded");
  // REQ: diff_preview - where the hovered candidate flips control.
  if (marks.diffGain) classes.push("diff-gain");
  if (marks.diffLost) classes.push("diff-lost");
  if (marks.diffThreat) classes.push("diff-threat");
  if (marks.lastMove) classes.push("last-move");
  if (marks.coachMarked) classes.push("coach-mark");
  // REQ: control_hints - green where you attack, red where the
  // opponent attacks, split where both do, with attacker counts.
  if (marks.ownControl > 0 && marks.enemyControl > 0) {
    classes.push("controls-both");
  } else if (marks.ownControl > 0) {
    classes.push("controls-own");
  } else if (marks.enemyControl > 0) {
    classes.push("controls-enemy");
  }
  const pieceKey = piece === null ? null : `${piece.color}-${piece.type}`;
  const signature = [
    classes.join(" "),
    pieceKey ?? "-",
    marks.showRank ? `r${marks.rankText}` : "",
    marks.showFile ? `f${marks.fileText}` : "",
    `${marks.ownControl}/${marks.enemyControl}`,
    marks.coachMarked ? (marks.coachColor ?? "?") : "",
  ].join("|");
  if (entry.signature === signature) return;
  entry.signature = signature;
  square.className = classes.join(" ");
  square.setAttribute("data-square", name);
  if (marks.coachMarked) {
    if (marks.coachColor !== null) square.style?.setProperty("--coach-mark", marks.coachColor);
  } else {
    clearStyleProperty(square, "--coach-mark");
  }
  clearElement(square);
  // REQ: board_coordinates - ranks down the shown left edge, files
  // along the shown bottom edge, so flipping mirrors them too.
  if (marks.showRank) {
    const rankLabel = doc.createElement("span");
    rankLabel.className = "coordinate rank";
    rankLabel.textContent = marks.rankText;
    square.appendChild(rankLabel);
  }
  if (marks.showFile) {
    const fileLabel = doc.createElement("span");
    fileLabel.className = "coordinate file";
    fileLabel.textContent = marks.fileText;
    square.appendChild(fileLabel);
  }
  if (marks.ownControl > 0 || marks.enemyControl > 0) {
    const count = doc.createElement("span");
    const both = marks.ownControl > 0 && marks.enemyControl > 0;
    count.className = `control-count ${both ? "both" : marks.ownControl > 0 ? "own" : "enemy"}`;
    count.textContent = `(${marks.ownControl}/${marks.enemyControl})`;
    square.appendChild(count);
  }
  if (piece === null) {
    entry.holder = null;
    entry.img = null;
    entry.pieceKey = null;
    return;
  }
  if (entry.holder !== null && entry.pieceKey === pieceKey) {
    square.appendChild(entry.holder);
  } else {
    const glyph = doc.createElement("span");
    glyph.className = `piece ${piece.color}`;
    glyph.textContent = glyphFor(piece);
    glyph.setAttribute("data-piece", pieceKey!);
    glyph.setAttribute("aria-label", labelFor(piece));
    // REQ: board_artwork
    const img = appendPieceImage(doc, glyph, piece);
    entry.holder = glyph;
    entry.img = img;
    entry.pieceKey = pieceKey;
    square.appendChild(glyph);
  }
  // REQ: move_animation - glide the landed glyph in from its origin
  // square. Needs a measurable container; otherwise render statically.
  // The flight is excluded from the signature above: the move that
  // carries it also changes the piece, so the landing square always
  // rebuilds and plays it exactly when the move renders.
  if (marks.flight !== undefined && marks.squareWidth !== null && marks.squareHeight !== null) {
    // Display coordinates run right-to-left and bottom-to-top when
    // flipped, so mirror the glide or it travels backwards.
    const direction = marks.flipped ? -1 : 1;
    const dx = direction * (marks.flight.fromFile - file) * marks.squareWidth;
    const dy = direction * (marks.flight.fromRow - row) * marks.squareHeight;
    entry.holder.animate?.(
      [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }],
      { duration: 180, easing: "ease-out" },
    );
  }
}

function centerPercent(file: number, row: number, flipped: boolean): [number, number] {
  const displayFile = flipped ? BOARD_SIZE - 1 - file : file;
  const displayRow = flipped ? BOARD_SIZE - 1 - row : row;
  return [((displayFile + 0.5) / BOARD_SIZE) * 100, ((displayRow + 0.5) / BOARD_SIZE) * 100];
}

// REQ: player_profile - the profile page view: clean moves, the Maia
// rating and per-skill rates, with no example boards. Rendering only; the
// controller fetches the payload.
export interface ProfileSkillView {
  readonly key: string;
  readonly name: string;
  readonly blurb: string;
  readonly occasions: number;
  readonly rate: number | null;
  readonly recentRate: number | null;
  readonly recentN: number;
}

export interface ProfileHistoryPointView {
  readonly game: number;
  readonly moves: number;
  readonly rating: number | null;
  readonly uncertainty: number | null;
  readonly skills: Record<string, number | null>;
}

export interface ProfileHistoryView {
  readonly points: readonly ProfileHistoryPointView[];
  readonly skillKeys: readonly string[];
}

export interface ProfileOpeningStatView {
  readonly occasions: number;
  readonly bookRate: number | null;
  readonly recentBookRate: number | null;
  readonly recentN: number;
  readonly avgLossCp: number | null;
}

export interface ProfileOpeningSplitView {
  readonly white: ProfileOpeningStatView;
  readonly black: ProfileOpeningStatView;
  readonly all: ProfileOpeningStatView;
}

export interface ProfileOpeningFamilyView extends ProfileOpeningSplitView {
  readonly id: string;
  readonly name: string;
}

export interface ProfileOpeningKindView {
  readonly total: ProfileOpeningSplitView;
  readonly families: readonly ProfileOpeningFamilyView[];
}

export interface ProfileOpeningsView {
  readonly parti: ProfileOpeningKindView;
  readonly ovning: ProfileOpeningKindView;
}

export interface ProfileView {
  readonly cleanMoves: number;
  readonly rating: number | null;
  readonly uncertainty: number | null;
  readonly ratingMoves: number;
  readonly history: ProfileHistoryView | null;
  readonly skills: readonly ProfileSkillView[];
  readonly adaptive: ProfileAdaptiveView | null;
  readonly openings: ProfileOpeningsView | null;
}

export interface ProfileAdaptiveGameView {
  readonly level: number;
  readonly result: string;
  readonly reason: string | null;
  readonly withUndo: boolean;
}

export interface ProfileAdaptiveView {
  readonly games: readonly ProfileAdaptiveGameView[];
  readonly explanation: readonly string[];
  readonly tooLittleData: boolean;
}

const PROFILE_SKILLS: Record<string, { name: string; blurb: string }> = {
  pjassakerhet: {
    name: "Pjässäkerhet",
    blurb: "Ställer du pjäserna så att motståndaren inte vinner material på dem?",
  },
  se_hot: {
    name: "Se hot",
    blurb: "Ser du när motståndaren hotar vinna material eller sätta matt?",
  },
  se_materialvinst: {
    name: "Se materialvinster",
    blurb: "Tar du motståndarens hängande pjäser?",
  },
  se_matt: { name: "Se matt", blurb: "Hittar du matt i ett och två drag?" },
  precision: {
    name: "Precision",
    blurb: "Behåller dina drag vinstchansen, eller tappar du poäng i onödan?",
  },
};

export function profileSkillMeta(key: string): { name: string; blurb: string } {
  return PROFILE_SKILLS[key] ?? { name: key, blurb: "" };
}

function profilePercent(rate: number | null): string {
  return rate === null || rate === undefined ? "–" : `${Math.round(rate * 100)} %`;
}

// REQ: adaptive_opponent - the Motståndare section: the last adaptive
// games with picked level and result, plus how the next level is
// computed. Rendering only: every line arrives precomputed from the
// server. Result words are presentation, like the status line.
function adaptiveResultBase(result: string): string {
  if (result === "win") return "vinst";
  if (result === "loss") return "förlust";
  if (result === "draw") return "remi";
  return result;
}

// REQ: adaptive_opponent - how a finished adaptive game ended, in the
// same plain words the server uses: uppgivet, avbrutet, med ångra.
function adaptiveResultText(game: ProfileAdaptiveGameView): string {
  const markers: string[] = [];
  if (game.reason === "resigned") markers.push("uppgivet");
  else if (game.reason === "abandoned") markers.push("avbrutet");
  if (game.withUndo === true) markers.push("med ångra");
  const base = adaptiveResultBase(game.result);
  return markers.length === 0 ? base : `${base} (${markers.join(", ")})`;
}

// REQ: profile_history - ability over time as an SVG line graph: the
// rating estimate as the main curve with its uncertainty band, plus one
// curve per selected skill in its own fixed color. One point per game on
// the x-axis. Pure rendering: precomputed points in, SVG out. Nulls
// break the line into gaps and are never drawn as zero.
const HISTORY_WIDTH = 600;
const HISTORY_HEIGHT = 240;
const HISTORY_MARGIN_LEFT = 46;
const HISTORY_MARGIN_RIGHT = 46;
const HISTORY_MARGIN_TOP = 12;
const HISTORY_MARGIN_BOTTOM = 26;
const HISTORY_RATING_MIN = 600;
const HISTORY_RATING_MAX = 2600;
const HISTORY_RATING_COLOR = "#f6c945";
const HISTORY_SKILL_COLOR = "#7dd3a8";
const HISTORY_SKILL_COLORS: Record<string, string> = {
  pjassakerhet: "#6aa8e0",
  se_hot: "#e06c5b",
  se_materialvinst: "#b48ce0",
  se_matt: "#e08cc8",
  precision: "#7dd3a8",
};

// REQ: profile_history - the smallest storage the graph selection needs:
// reading the saved checkboxes and writing them back. The controller
// passes the real localStorage-backed store; tests pass a fake.
export interface HistoryStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const HISTORY_SELECTION_KEY = "chess-profile-history-skills-v1";

export function historySkillColor(skillKey: string): string {
  return HISTORY_SKILL_COLORS[skillKey] ?? HISTORY_SKILL_COLOR;
}

function loadHistorySelection(storage: HistoryStorage | null | undefined, available: readonly string[]): string[] {
  if (storage === null || storage === undefined) return [...available];
  let raw: string | null;
  try {
    raw = storage.getItem(HISTORY_SELECTION_KEY);
  } catch {
    return [...available];
  }
  if (raw === null) return [...available];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [...available];
    // An empty stored array is a real choice (all unchecked), so keep it.
    return parsed.filter((key): key is string => typeof key === "string" && available.includes(key));
  } catch {
    return [...available];
  }
}

function saveHistorySelection(
  storage: HistoryStorage | null | undefined,
  selected: readonly string[],
): void {
  if (storage === null || storage === undefined) return;
  try {
    storage.setItem(HISTORY_SELECTION_KEY, JSON.stringify(selected));
  } catch {
    // Storage unavailable: the selection lives only until reload.
  }
}

function historyX(index: number, count: number): number {
  const plotW = HISTORY_WIDTH - HISTORY_MARGIN_LEFT - HISTORY_MARGIN_RIGHT;
  if (count <= 1) return HISTORY_MARGIN_LEFT + plotW / 2;
  return HISTORY_MARGIN_LEFT + (index * plotW) / (count - 1);
}

function historyRatingY(rating: number): number {
  const plotH = HISTORY_HEIGHT - HISTORY_MARGIN_TOP - HISTORY_MARGIN_BOTTOM;
  const clamped = Math.min(HISTORY_RATING_MAX, Math.max(HISTORY_RATING_MIN, rating));
  return HISTORY_MARGIN_TOP + (1 - (clamped - HISTORY_RATING_MIN) / (HISTORY_RATING_MAX - HISTORY_RATING_MIN)) * plotH;
}

function historySkillY(share: number): number {
  const plotH = HISTORY_HEIGHT - HISTORY_MARGIN_TOP - HISTORY_MARGIN_BOTTOM;
  const clamped = Math.min(1, Math.max(0, share));
  return HISTORY_MARGIN_TOP + (1 - clamped) * plotH;
}

function historyRuns(
  points: readonly ProfileHistoryPointView[],
  valueOf: (point: ProfileHistoryPointView) => number | null,
): { index: number; value: number }[][] {
  const runs: { index: number; value: number }[][] = [];
  let current: { index: number; value: number }[] = [];
  points.forEach((point, index) => {
    const value = valueOf(point);
    if (value === null || value === undefined) {
      if (current.length > 0) {
        runs.push(current);
        current = [];
      }
      return;
    }
    current.push({ index, value });
  });
  if (current.length > 0) runs.push(current);
  return runs;
}

function historySvg(points: readonly ProfileHistoryPointView[], skillKeys: readonly string[]): string {
  const count = points.length;
  const fmt = (n: number): string => n.toFixed(1);
  let svg =
    `<svg width="${HISTORY_WIDTH}" height="${HISTORY_HEIGHT}" viewBox="0 0 ${HISTORY_WIDTH} ${HISTORY_HEIGHT}" role="img" aria-label="Förmåga över tid" style="max-width: 100%; height: auto;">`;
  svg += `<rect x="0.5" y="0.5" width="${HISTORY_WIDTH - 1}" height="${HISTORY_HEIGHT - 1}" fill="none" stroke="#555" stroke-width="1"/>`;
  for (const rating of [600, 1100, 1600, 2100, 2600]) {
    const y = fmt(historyRatingY(rating));
    svg += `<line x1="${HISTORY_MARGIN_LEFT}" y1="${y}" x2="${HISTORY_WIDTH - HISTORY_MARGIN_RIGHT}" y2="${y}" stroke="#444" stroke-width="0.5"/>`;
    svg += `<text x="${HISTORY_MARGIN_LEFT - 4}" y="${y}" text-anchor="end" dominant-baseline="middle" font-size="10" fill="#bbb">${rating}</text>`;
    const share = (rating - HISTORY_RATING_MIN) / (HISTORY_RATING_MAX - HISTORY_RATING_MIN);
    const pct = Math.round(share * 100);
    const sy = fmt(historySkillY(share));
    svg += `<text x="${HISTORY_WIDTH - HISTORY_MARGIN_RIGHT + 4}" y="${sy}" dominant-baseline="middle" font-size="10" fill="#bbb">${pct} %</text>`;
  }
  const step = Math.max(1, Math.ceil(count / 12));
  points.forEach((point, index) => {
    if (index % step !== 0 && index !== count - 1) return;
    svg += `<text x="${fmt(historyX(index, count))}" y="${HISTORY_HEIGHT - 8}" text-anchor="middle" font-size="10" fill="#bbb">${point.game}</text>`;
  });
  svg += `<text x="${HISTORY_MARGIN_LEFT}" y="${HISTORY_HEIGHT - 8}" font-size="10" fill="#bbb">Parti</text>`;
  const ratingRuns = historyRuns(points, (point) => point.rating);
  for (const run of ratingRuns) {
    if (run.length >= 2) {
      const top = run.map((p) => {
        const point = points[p.index];
        const upper = (point.rating ?? 0) + (point.uncertainty ?? 0);
        return `${fmt(historyX(p.index, count))},${fmt(historyRatingY(upper))}`;
      });
      const bottom = [...run].reverse().map((p) => {
        const point = points[p.index];
        const lower = (point.rating ?? 0) - (point.uncertainty ?? 0);
        return `${fmt(historyX(p.index, count))},${fmt(historyRatingY(lower))}`;
      });
      svg += `<polygon points="${[...top, ...bottom].join(" ")}" fill="${HISTORY_RATING_COLOR}" opacity="0.15"/>`;
      svg += `<polyline points="${run.map((p) => `${fmt(historyX(p.index, count))},${fmt(historyRatingY(p.value))}`).join(" ")}" fill="none" stroke="${HISTORY_RATING_COLOR}" stroke-width="2"/>`;
    }
  }
  const skillRuns = skillKeys.map((skillKey) => ({
    color: historySkillColor(skillKey),
    runs: historyRuns(points, (point) => point.skills[skillKey] ?? null),
  }));
  for (const { color, runs } of skillRuns) {
    for (const run of runs) {
      if (run.length >= 2) {
        svg += `<polyline points="${run.map((p) => `${fmt(historyX(p.index, count))},${fmt(historySkillY(p.value))}`).join(" ")}" fill="none" stroke="${color}" stroke-width="2"/>`;
      }
    }
  }
  for (const run of ratingRuns) {
    for (const p of run) {
      svg += `<circle cx="${fmt(historyX(p.index, count))}" cy="${fmt(historyRatingY(p.value))}" r="2.5" fill="${HISTORY_RATING_COLOR}"/>`;
    }
  }
  for (const { color, runs } of skillRuns) {
    for (const run of runs) {
      for (const p of run) {
        svg += `<circle cx="${fmt(historyX(p.index, count))}" cy="${fmt(historySkillY(p.value))}" r="2" fill="${color}"/>`;
      }
    }
  }
  svg += "</svg>";
  return svg;
}

function renderProfileHistory(
  container: ElementLike,
  doc: DocumentLike,
  history: ProfileHistoryView | null,
  storage?: HistoryStorage | null,
): void {
  if (history === null || history === undefined) return;
  const section = doc.createElement("section");
  section.className = "profile-history";
  const heading = doc.createElement("h3");
  heading.textContent = "Förmåga över tid";
  section.appendChild(heading);
  if (history.points.length === 0) {
    const empty = doc.createElement("p");
    empty.textContent = "Ingen historik ännu – spela fler partier mot datorn så fylls grafen på.";
    section.appendChild(empty);
    container.appendChild(section);
    return;
  }
  // The payload already carries only known skill keys; dedupe defensively.
  const available = [...new Set(history.skillKeys)];
  const body = doc.createElement("div");
  body.className = "profile-history-body";
  const draw = (selected: readonly string[]): void => {
    body.innerHTML = "";
    const legend = doc.createElement("p");
    legend.className = "profile-history-legend";
    const ratingMark = doc.createElement("span");
    ratingMark.textContent = "— Rating";
    ratingMark.style?.setProperty("color", HISTORY_RATING_COLOR);
    legend.appendChild(ratingMark);
    for (const key of selected) {
      const skillMark = doc.createElement("span");
      skillMark.textContent = `— ${profileSkillMeta(key).name}`;
      skillMark.style?.setProperty("color", historySkillColor(key));
      legend.appendChild(skillMark);
    }
    body.appendChild(legend);
    const graph = doc.createElement("div");
    graph.className = "profile-history-graph";
    graph.innerHTML = historySvg(history.points, selected);
    body.appendChild(graph);
    const rated = history.points.some((point) => point.rating !== null);
    const skilled =
      selected.length === 0 ||
      selected.some((key) => history.points.some((point) => (point.skills[key] ?? null) !== null));
    if (!rated && !skilled) {
      const sparse = doc.createElement("p");
      sparse.textContent = "För lite data ännu – grafen fylls på när du spelat fler rena drag.";
      body.appendChild(sparse);
    }
    const caption = doc.createElement("p");
    caption.className = "profile-history-caption";
    caption.textContent = "En punkt per parti (kumulativt). Luckor betyder för lite data, inte noll.";
    body.appendChild(caption);
  };
  if (available.length > 0) {
    const picker = doc.createElement("div");
    picker.className = "profile-history-picker";
    const prompt = doc.createElement("span");
    prompt.textContent = "Skills i grafen: ";
    picker.appendChild(prompt);
    const boxes: { key: string; box: ElementLike }[] = [];
    const selected = loadHistorySelection(storage, available);
    const selectedSet = new Set(selected);
    for (const key of available) {
      const label = doc.createElement("label");
      const box = doc.createElement("input");
      box.setAttribute("type", "checkbox");
      box.setAttribute("value", key);
      box.checked = selectedSet.has(key);
      const name = doc.createElement("span");
      name.textContent = profileSkillMeta(key).name;
      label.appendChild(box);
      label.appendChild(name);
      picker.appendChild(label);
      boxes.push({ key, box });
    }
    const onChange = (): void => {
      const next = boxes.filter((entry) => entry.box.checked === true).map((entry) => entry.key);
      saveHistorySelection(storage, next);
      draw(next);
    };
    for (const entry of boxes) {
      entry.box.addEventListener("change", onChange);
    }
    section.appendChild(picker);
  }
  section.appendChild(body);
  draw(loadHistorySelection(storage, available));
  container.appendChild(section);
}

function renderAdaptiveSection(
  container: ElementLike,
  doc: DocumentLike,
  adaptive: ProfileAdaptiveView | null,
): void {
  if (adaptive === null) return;
  const section = doc.createElement("section");
  section.className = "profile-adaptive";
  const heading = doc.createElement("h3");
  heading.textContent = "Motståndare";
  section.appendChild(heading);
  for (const line of adaptive.explanation) {
    const paragraph = doc.createElement("p");
    paragraph.textContent = line;
    section.appendChild(paragraph);
  }
  for (const game of adaptive.games) {
    const row = doc.createElement("p");
    row.textContent = `Maia ${game.level} – ${adaptiveResultText(game)}`;
    section.appendChild(row);
  }
  container.appendChild(section);
}

// REQ: coach_game - the opening goal to play towards: the book family
// name plus a help text for the next opening move, shown from the
// standard position during the first moves. Rendering only: the
// server owns the goal.
export interface CoachOpeningGoalView {
  readonly familyName: string;
  readonly lineKey: string;
  readonly sans: readonly string[];
  readonly helpText: string;
}

export function renderCoachGoal(
  element: ElementLike,
  goal: CoachOpeningGoalView | null,
  pastPlies: number,
): void {
  if (goal === null || pastPlies >= 8) {
    element.textContent = "";
    return;
  }
  element.textContent = goal.helpText;
}

// REQ: opening_knowledge - the drill status line in the game: family,
// color and progress while ongoing, praise for a book move, the
// expected move after a deviation, and the end state. Rendering only:
// the server owns the drill.
export function renderPracticeNote(element: ElementLike, practice: PracticeState | null): void {
  if (practice === null || practice === undefined) {
    element.textContent = "";
    return;
  }
  if (practice.status === "aborted") {
    element.textContent = "Övningen avbruten.";
    return;
  }
  if (practice.status === "done-complete") {
    element.textContent = `Övning klar: ${practice.familyName} spelad till slutet.`;
    return;
  }
  if (practice.status === "done-deviation") {
    const expected = practice.lastAttempt?.expectedSan ?? null;
    element.textContent =
      expected === null
        ? "Övningen avslutad vid avvikelse från boken."
        : `Övningen avslutad vid avvikelse från boken. Rätt drag var ${expected}.`;
    return;
  }
  const color = practice.playerColor === "black" ? "svart" : "vit";
  let text = `Övning: ${practice.familyName} som ${color} – drag ${practice.playerPliesDone}/${practice.totalPlayerPlies}.`;
  const attempt = practice.lastAttempt;
  if (attempt !== null && attempt !== undefined) {
    text += attempt.bookHit
      ? " Rätt – du följde boken."
      : ` Avvek från boken${attempt.expectedSan ? ` (rätt var ${attempt.expectedSan})` : ""}.`;
  }
  element.textContent = text;
}

function openingStatText(stat: ProfileOpeningStatView): string {
  if (stat.occasions === 0) return "Inga registrerade drag ännu.";
  const loss = stat.avgLossCp === null || stat.avgLossCp === undefined ? "" : ` Snittförlust ${stat.avgLossCp} cp.`;
  return (
    `Andel i boken totalt ${profilePercent(stat.bookRate)} (${stat.occasions} tillfällen). ` +
    `Senaste ${profilePercent(stat.recentBookRate)} (${stat.recentN}).${loss}`
  );
}

// REQ: opening_knowledge - progress over time on the profile page: the
// global total plus one trend row per played family, games (Partier)
// and practice (Övning) apart. Rendering only: every number arrives
// precomputed with the profile payload.
export function renderProfileOpenings(
  container: ElementLike,
  doc: DocumentLike,
  openings: ProfileOpeningsView | null,
): void {
  if (openings === null || openings === undefined) return;
  const section = doc.createElement("section");
  section.className = "profile-openings";
  const heading = doc.createElement("h3");
  heading.textContent = "Öppningskunskap";
  section.appendChild(heading);
  const kinds: [string, ProfileOpeningKindView][] = [
    ["Partier", openings.parti],
    ["Övning", openings.ovning],
  ];
  for (const [title, kind] of kinds) {
    const kindHeading = doc.createElement("h4");
    kindHeading.textContent = title;
    section.appendChild(kindHeading);
    const total = doc.createElement("p");
    total.textContent = `Totalt: ${openingStatText(kind.total.all)}`;
    section.appendChild(total);
    if (kind.families.length === 0) {
      const empty = doc.createElement("p");
      empty.textContent = "Inga familjer ännu.";
      section.appendChild(empty);
      continue;
    }
    for (const family of kind.families) {
      const row = doc.createElement("p");
      row.textContent =
        `${family.name}: ${openingStatText(family.all)} ` +
        `Vit: ${openingStatText(family.white)} Svart: ${openingStatText(family.black)}`;
      section.appendChild(row);
    }
  }
  container.appendChild(section);
}

// REQ: profile_history - the graph selection store rides along so the
// checkbox choice survives reloads; without one every skill shows until
// the next render.
export function renderProfile(
  container: ElementLike,
  doc: DocumentLike,
  profile: ProfileView | null,
  storage?: HistoryStorage | null,
): void {
  container.innerHTML = "";
  const title = doc.createElement("h2");
  title.textContent = "Spelarprofil";
  container.appendChild(title);
  if (profile === null) {
    const missing = doc.createElement("p");
    missing.textContent = "Kunde inte ladda profilen.";
    container.appendChild(missing);
    return;
  }
  const summary = doc.createElement("p");
  summary.textContent = `Rena drag: ${profile.cleanMoves}.`;
  container.appendChild(summary);
  const ratingLine = doc.createElement("p");
  ratingLine.textContent =
    profile.rating === null || profile.rating === undefined
      ? "Rating: För lite data ännu."
      : `Rating: ~${profile.rating} ±${profile.uncertainty} (${profile.ratingMoves} drag).`;
  container.appendChild(ratingLine);
  // REQ: profile_history - the ability-over-time graph sits right under
  // the rating summary, before the per-skill details.
  renderProfileHistory(container, doc, profile.history, storage);
  renderAdaptiveSection(container, doc, profile.adaptive);
  // REQ: opening_knowledge - the openings trend sits with the other
  // profile sections, games and practice apart. Absent for old
  // payloads without openings.
  renderProfileOpenings(container, doc, profile.openings);
  for (const skill of profile.skills) {
    const section = doc.createElement("section");
    section.className = "profile-skill";
    const heading = doc.createElement("h3");
    heading.textContent = skill.name;
    section.appendChild(heading);
    const blurb = doc.createElement("p");
    blurb.className = "profile-blurb";
    blurb.textContent = skill.blurb;
    section.appendChild(blurb);
    if (skill.occasions < 10) {
      const sparse = doc.createElement("p");
      sparse.textContent = `För lite data (${skill.occasions} tillfällen).`;
      section.appendChild(sparse);
    } else {
      const total = doc.createElement("p");
      total.textContent = `Andel totalt: ${profilePercent(skill.rate)} (${skill.occasions} tillfällen).`;
      section.appendChild(total);
      const recent = doc.createElement("p");
      recent.textContent = `Senaste 50: ${profilePercent(skill.recentRate)} (${skill.recentN}).`;
      section.appendChild(recent);
    }
    container.appendChild(section);
  }
}
