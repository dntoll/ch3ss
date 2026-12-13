// REQ: coach_game - clickable square and move marks in the coach text.
// Pure parsing: no game logic, no board access. Every square the coach
// names gets its own color from a small fixed palette; a named move
// lights its from and to squares in the move's color; a piece move
// naming only the to square (Sf3) lights just that square; piece plus
// square lights only that square; a bare piece with no square gets no
// mark.
export interface CoachMark {
  readonly id: string;
  readonly color: string;
  readonly squares: readonly string[];
}

export interface CoachTextSegment {
  readonly text: string;
  readonly mark: CoachMark | null;
}

// Small fixed palette with readable contrast in both light and dark
// mode: dark saturated backgrounds with white text.
export const COACH_MARK_PALETTE: readonly string[] = [
  "#1b6fd0",
  "#b23c00",
  "#0a7a4b",
  "#7b2fbe",
  "#a3124b",
  "#5b6b00",
];

const SQUARE_RE = /^[a-h][1-8]$/;

// Two named squares joined by an arrow or dash inside one move mention,
// e.g. "d3→h7", "e2-e4", "g1 → f3".
const MOVE_PAIR_RE = /\b([a-h][1-8])\s*(?:→|->|–|—|-)\s*([a-h][1-8])\b/gu;

// A piece move naming only the to square, e.g. "Sf3", "Sxf3", "Dh7#".
// Swedish (KDTLS) and English (KQRBN) initials, an optional capture x,
// and no suffix in the chip: a trailing + or # stays plain text. Lights
// only the to square.
const PIECE_MOVE_RE = /(?<![A-Za-zåäöÅÄÖ0-9])([KDTLSQRBN])x?([a-h][1-8])\b/gu;

// A single named square, e.g. "e4".
const SINGLE_SQUARE_RE = /\b[a-h][1-8]\b/g;

// A Swedish piece name followed by "på" and a square, e.g.
// "löparen på c4". The mark lights only the square.
const PIECE_SV_RE =
  /\b(kung|kungen|dam|damen|torn|tornet|löpare|löparen|springare|springaren|bonde|bonden|bönder|bönderna)\b\s+på\s+([a-h][1-8])\b/giu;

// Bare piece words that must never produce a mark on their own.
const BARE_PIECE_RE =
  /\b(kung|kungen|dam|damen|torn|tornet|löpare|löparen|springare|springaren|bonde|bonden|bönder|bönderna)\b/giu;

interface SquareHit {
  readonly index: number;
  readonly length: number;
  readonly squares: readonly string[];
  readonly kind: "pair" | "move" | "piece" | "single";
}

function collectMovePairs(text: string): SquareHit[] {
  const hits: SquareHit[] = [];
  MOVE_PAIR_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = MOVE_PAIR_RE.exec(text)) !== null) {
    const from = match[1].toLowerCase();
    const to = match[2].toLowerCase();
    if (!SQUARE_RE.test(from) || !SQUARE_RE.test(to)) continue;
    hits.push({ index: match.index, length: match[0].length, squares: [from, to], kind: "pair" });
  }
  return hits;
}

function collectPieceMoves(text: string, covered: boolean[]): SquareHit[] {
  const hits: SquareHit[] = [];
  PIECE_MOVE_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = PIECE_MOVE_RE.exec(text)) !== null) {
    if (isCovered(covered, match.index, match[0].length)) continue;
    const to = match[2].toLowerCase();
    if (!SQUARE_RE.test(to)) continue;
    hits.push({ index: match.index, length: match[0].length, squares: [to], kind: "move" });
    markCovered(covered, match.index, match[0].length);
  }
  return hits;
}

function collectPieceSquares(text: string, covered: boolean[]): SquareHit[] {
  const hits: SquareHit[] = [];
  PIECE_SV_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = PIECE_SV_RE.exec(text)) !== null) {
    const square = match[2].toLowerCase();
    const squareAt = match.index + match[0].lastIndexOf(match[2]);
    if (isCovered(covered, squareAt, square.length)) continue;
    if (!SQUARE_RE.test(square)) continue;
    hits.push({ index: squareAt, length: square.length, squares: [square], kind: "piece" });
    markCovered(covered, squareAt, square.length);
  }
  return hits;
}

function collectSingles(text: string, covered: boolean[]): SquareHit[] {
  const hits: SquareHit[] = [];
  SINGLE_SQUARE_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = SINGLE_SQUARE_RE.exec(text)) !== null) {
    const at = match.index;
    if (isCovered(covered, at, match[0].length)) continue;
    // A square glued to a longer token (e.g. inside "e4-bonden") is
    // part of a word, not a square mention; the regex boundary
    // already excludes most of these.
    hits.push({ index: at, length: match[0].length, squares: [match[0].toLowerCase()], kind: "single" });
    markCovered(covered, at, match[0].length);
  }
  return hits;
}

function isCovered(covered: boolean[], at: number, length: number): boolean {
  for (let i = at; i < at + length; i++) {
    if (covered[i] === true) return true;
  }
  return false;
}

function markCovered(covered: boolean[], at: number, length: number): void {
  for (let i = at; i < at + length; i++) covered[i] = true;
}

export function parseCoachMarks(text: string): { marks: CoachMark[]; segments: CoachTextSegment[] } {
  if (typeof text !== "string" || text.length === 0) return { marks: [], segments: [] };
  void BARE_PIECE_RE;
  const covered: boolean[] = new Array(text.length).fill(false);
  const pairHits = collectMovePairs(text);
  for (const hit of pairHits) markCovered(covered, hit.index, hit.length);
  const moveHits = collectPieceMoves(text, covered);
  const pieceHits = collectPieceSquares(text, covered);
  const singleHits = collectSingles(text, covered);
  const ordered = [...pairHits, ...moveHits, ...pieceHits, ...singleHits].sort((a, b) => a.index - b.index);

  // A piece move whose to square a pair already names (e.g. "Dh7" next
  // to "dam d3→h7") shares that pair's mark instead of opening its own.
  const pairByTo = new Map<string, readonly string[]>();
  for (const hit of pairHits) {
    for (const square of hit.squares) {
      if (!pairByTo.has(square)) pairByTo.set(square, hit.squares);
    }
  }

  const marks: CoachMark[] = [];
  const keyOf = (squares: readonly string[]): string => [...squares].sort().join("+");
  const byKey = new Map<string, CoachMark>();
  const hitMark: (CoachMark | null)[] = new Array(ordered.length).fill(null);
  ordered.forEach((hit, position) => {
    const aliased = hit.kind === "move" && hit.squares.length === 1 ? (pairByTo.get(hit.squares[0]) ?? null) : null;
    const squares = aliased ?? hit.squares;
    const key = keyOf(squares);
    let mark = byKey.get(key) ?? null;
    if (mark === null) {
      mark = { id: `coach-mark-${marks.length}`, color: COACH_MARK_PALETTE[marks.length % COACH_MARK_PALETTE.length], squares };
      byKey.set(key, mark);
      marks.push(mark);
    }
    hitMark[position] = mark;
  });

  const segments: CoachTextSegment[] = [];
  let cursor = 0;
  ordered.forEach((hit, position) => {
    if (hit.index > cursor) {
      segments.push({ text: text.slice(cursor, hit.index), mark: null });
    }
    segments.push({ text: text.slice(hit.index, hit.index + hit.length), mark: hitMark[position] });
    cursor = hit.index + hit.length;
  });
  if (cursor < text.length) segments.push({ text: text.slice(cursor), mark: null });
  if (segments.length === 0) segments.push({ text, mark: null });
  return { marks, segments };
}

// REQ: coach_game - one board marking at a time: a click replaces the
// previous marking, and clicking the active marking again clears it.
export function nextCoachMarkId(activeId: string | null, clickedId: string): string | null {
  if (activeId === clickedId) return null;
  return clickedId;
}
