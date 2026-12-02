export type Color = "white" | "black";
export type PieceType = "king" | "queen" | "rook" | "bishop" | "knight" | "pawn";

export interface Piece {
  readonly type: PieceType;
  readonly color: Color;
}

export type Square = Piece | null;
export type Board = Square[][];

// REQ: board_dimensions
export const BOARD_SIZE = 8;

export const FILES = "abcdefgh";

const BACK_RANK: PieceType[] = ["rook", "knight", "bishop", "queen", "king", "bishop", "knight", "rook"];

function backRank(color: Color): Square[] {
  return BACK_RANK.map((type) => ({ type, color }));
}

function pawnRank(color: Color): Square[] {
  return Array.from({ length: BOARD_SIZE }, () => ({ type: "pawn", color }) as Square);
}

function emptyRank(): Square[] {
  return Array.from({ length: BOARD_SIZE }, () => null);
}

// REQ: piece_moves
export interface Position {
  readonly file: number;
  readonly row: number;
}

export function isOnBoard(file: number, row: number): boolean {
  return file >= 0 && file < BOARD_SIZE && row >= 0 && row < BOARD_SIZE;
}

function raySquares(board: Board, file: number, row: number, directions: readonly (readonly [number, number])[]): Position[] {
  const squares: Position[] = [];
  for (const [dx, dy] of directions) {
    let f = file + dx;
    let r = row + dy;
    while (isOnBoard(f, r)) {
      squares.push({ file: f, row: r });
      if (board[r][f] !== null) break;
      f += dx;
      r += dy;
    }
  }
  return squares;
}

function slideMoves(board: Board, file: number, row: number, directions: readonly (readonly [number, number])[]): Position[] {
  const piece = board[row][file];
  if (piece === null) return [];
  return raySquares(board, file, row, directions).filter((square) => {
    const target = board[square.row][square.file];
    return target === null || target.color !== piece.color;
  });
}

function stepSquares(file: number, row: number, offsets: readonly (readonly [number, number])[]): Position[] {
  const squares: Position[] = [];
  for (const [dx, dy] of offsets) {
    const f = file + dx;
    const r = row + dy;
    if (isOnBoard(f, r)) squares.push({ file: f, row: r });
  }
  return squares;
}

const ROOK_DIRECTIONS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const;

const BISHOP_DIRECTIONS = [
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
] as const;

const QUEEN_DIRECTIONS = [
  ...ROOK_DIRECTIONS,
  ...BISHOP_DIRECTIONS,
] as const;

const KNIGHT_OFFSETS = [
  [1, 2],
  [2, 1],
  [2, -1],
  [1, -2],
  [-1, -2],
  [-2, -1],
  [-2, 1],
  [-1, 2],
] as const;

const KING_OFFSETS = [
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
  [0, -1],
  [1, -1],
] as const;

function stepMoves(board: Board, file: number, row: number, offsets: readonly (readonly [number, number])[]): Position[] {
  const piece = board[row][file];
  if (piece === null) return [];
  return stepSquares(file, row, offsets).filter((square) => {
    const target = board[square.row][square.file];
    return target === null || target.color !== piece.color;
  });
}

function pawnAttacks(file: number, row: number, color: Color): Position[] {
  const forward = color === "white" ? -1 : 1;
  const squares: Position[] = [];
  for (const dx of [-1, 1]) {
    const f = file + dx;
    const r = row + forward;
    if (isOnBoard(f, r)) squares.push({ file: f, row: r });
  }
  return squares;
}

// REQ: control_hints - every square the piece attacks, whether occupied or
// not. Pawns only attack diagonally; the king's castling leap is not an
// attack.
// REQ: smart_analysis - shared geometric attack enumeration.
export function attackSquares(board: Board, file: number, row: number): Position[] {
  const piece = board[row][file];
  if (piece === null) return [];
  switch (piece.type) {
    case "pawn":
      return pawnAttacks(file, row, piece.color);
    case "knight":
      return stepSquares(file, row, KNIGHT_OFFSETS);
    case "king":
      return stepSquares(file, row, KING_OFFSETS);
    case "bishop":
      return raySquares(board, file, row, BISHOP_DIRECTIONS);
    case "rook":
      return raySquares(board, file, row, ROOK_DIRECTIONS);
    case "queen":
      return raySquares(board, file, row, QUEEN_DIRECTIONS);
  }
}

export interface ControlCounts {
  readonly white: number[][];
  readonly black: number[][];
}

// REQ: control_hints
export function controlCounts(board: Board): ControlCounts {
  const empty = (): number[][] =>
    Array.from({ length: BOARD_SIZE }, () => Array<number>(BOARD_SIZE).fill(0));
  const counts: Record<Color, number[][]> = { white: empty(), black: empty() };
  for (let row = 0; row < BOARD_SIZE; row++) {
    for (let file = 0; file < BOARD_SIZE; file++) {
      const piece = board[row][file];
      if (piece === null) continue;
      for (const square of attackSquares(board, file, row)) {
        counts[piece.color][square.row][square.file] += 1;
      }
    }
  }
  return counts;
}

function opposite(color: Color): Color {
  return color === "white" ? "black" : "white";
}

// REQ: game_end
export function isSquareAttacked(board: Board, file: number, row: number, byColor: Color): boolean {
  const pawnRow = row + (byColor === "white" ? 1 : -1);
  for (const dx of [-1, 1]) {
    const attacker = isOnBoard(file + dx, pawnRow) ? board[pawnRow][file + dx] : null;
    if (attacker?.type === "pawn" && attacker.color === byColor) return true;
  }
  for (const [dx, dy] of [...KNIGHT_OFFSETS]) {
    const attacker = isOnBoard(file + dx, row + dy) ? board[row + dy][file + dx] : null;
    if (attacker?.type === "knight" && attacker.color === byColor) return true;
  }
  for (const [dx, dy] of [...KING_OFFSETS]) {
    const attacker = isOnBoard(file + dx, row + dy) ? board[row + dy][file + dx] : null;
    if (attacker?.type === "king" && attacker.color === byColor) return true;
  }
  const rays: { directions: readonly (readonly [number, number])[]; types: readonly PieceType[] }[] = [
    { directions: ROOK_DIRECTIONS, types: ["rook", "queen"] },
    { directions: BISHOP_DIRECTIONS, types: ["bishop", "queen"] },
  ];
  for (const { directions, types } of rays) {
    for (const [dx, dy] of directions) {
      let f = file + dx;
      let r = row + dy;
      while (isOnBoard(f, r)) {
        const blocker = board[r][f];
        if (blocker !== null) {
          if (blocker.color === byColor && (types as readonly string[]).includes(blocker.type)) return true;
          break;
        }
        f += dx;
        r += dy;
      }
    }
  }
  return false;
}

// REQ: game_end
export function findKing(board: Board, color: Color): Position | null {
  for (let row = 0; row < BOARD_SIZE; row++) {
    for (let file = 0; file < BOARD_SIZE; file++) {
      const piece = board[row][file];
      if (piece?.type === "king" && piece.color === color) return { file, row };
    }
  }
  return null;
}

// REQ: game_end
export function isInCheck(board: Board, color: Color): boolean {
  const king = findKing(board, color);
  if (king === null) return false;
  return isSquareAttacked(board, king.file, king.row, opposite(color));
}

function pawnMoves(
  board: Board,
  file: number,
  row: number,
  enPassantTarget?: Position | null,
): Position[] {
  const piece = board[row][file];
  const moves: Position[] = [];
  if (piece === null) return moves;
  const forward = piece.color === "white" ? -1 : 1;
  const startRow = piece.color === "white" ? BOARD_SIZE - 2 : 1;
  const oneAhead = row + forward;
  if (isOnBoard(file, oneAhead) && board[oneAhead][file] === null) {
    moves.push({ file, row: oneAhead });
    const twoAhead = row + 2 * forward;
    if (row === startRow && board[twoAhead][file] === null) {
      moves.push({ file, row: twoAhead });
    }
  }
  for (const dx of [-1, 1]) {
    const f = file + dx;
    const r = row + forward;
    if (!isOnBoard(f, r)) continue;
    const target = board[r][f];
    if (target !== null && target.color !== piece.color) moves.push({ file: f, row: r });
  }
  // REQ: en_passant
  if (
    enPassantTarget !== null &&
    enPassantTarget !== undefined &&
    enPassantTarget.row === row + forward &&
    Math.abs(enPassantTarget.file - file) === 1 &&
    board[enPassantTarget.row][enPassantTarget.file] === null
  ) {
    moves.push({ file: enPassantTarget.file, row: enPassantTarget.row });
  }
  return moves;
}

// REQ: piece_moves
export interface CastlingRights {
  readonly whiteKingside: boolean;
  readonly whiteQueenside: boolean;
  readonly blackKingside: boolean;
  readonly blackQueenside: boolean;
}

// REQ: piece_moves
export function initialCastlingRights(): CastlingRights {
  return { whiteKingside: true, whiteQueenside: true, blackKingside: true, blackQueenside: true };
}

function kingMoves(
  board: Board,
  file: number,
  row: number,
  castlingRights?: CastlingRights | null,
): Position[] {
  const moves = stepMoves(board, file, row, KING_OFFSETS);
  const piece = board[row][file];
  if (piece === null || castlingRights == null) return moves;
  const homeRow = piece.color === "white" ? BOARD_SIZE - 1 : 0;
  if (row !== homeRow || file !== 4) return moves;
  const enemy = opposite(piece.color);
  if (isSquareAttacked(board, 4, homeRow, enemy)) return moves;
  const kingside = piece.color === "white" ? castlingRights.whiteKingside : castlingRights.blackKingside;
  const queenside =
    piece.color === "white" ? castlingRights.whiteQueenside : castlingRights.blackQueenside;
  const cornerRook = (cornerFile: number): boolean => {
    const corner = board[homeRow][cornerFile];
    return corner?.type === "rook" && corner.color === piece.color;
  };
  // REQ: piece_moves
  if (
    kingside &&
    cornerRook(7) &&
    board[homeRow][5] === null &&
    board[homeRow][6] === null &&
    !isSquareAttacked(board, 5, homeRow, enemy) &&
    !isSquareAttacked(board, 6, homeRow, enemy)
  ) {
    moves.push({ file: 6, row: homeRow });
  }
  if (
    queenside &&
    cornerRook(0) &&
    board[homeRow][1] === null &&
    board[homeRow][2] === null &&
    board[homeRow][3] === null &&
    !isSquareAttacked(board, 3, homeRow, enemy) &&
    !isSquareAttacked(board, 2, homeRow, enemy)
  ) {
    moves.push({ file: 2, row: homeRow });
  }
  return moves;
}

function pseudoMoves(
  board: Board,
  file: number,
  row: number,
  enPassantTarget?: Position | null,
  castlingRights?: CastlingRights | null,
): Position[] {
  const piece = board[row][file];
  if (piece === null) return [];
  switch (piece.type) {
    case "pawn":
      return pawnMoves(board, file, row, enPassantTarget);
    case "knight":
      return stepMoves(board, file, row, KNIGHT_OFFSETS);
    case "bishop":
      return slideMoves(board, file, row, BISHOP_DIRECTIONS);
    case "rook":
      return slideMoves(board, file, row, ROOK_DIRECTIONS);
    case "queen":
      return slideMoves(board, file, row, QUEEN_DIRECTIONS);
    case "king":
      return kingMoves(board, file, row, castlingRights);
  }
}

// REQ: piece_moves
export function castlingRookMove(
  fromFile: number,
  fromRow: number,
  toFile: number,
  toRow: number,
): { fromFile: number; toFile: number } | null {
  if (toRow !== fromRow || Math.abs(toFile - fromFile) !== 2) return null;
  return toFile > fromFile ? { fromFile: 7, toFile: 5 } : { fromFile: 0, toFile: 3 };
}

function applyUnchecked(
  board: Board,
  fromFile: number,
  fromRow: number,
  toFile: number,
  toRow: number,
  enPassantTarget?: Position | null,
): Board {
  const piece = board[fromRow][fromFile];
  const next: Board = board.map((rank) => rank.slice());
  const moved: Piece =
    piece?.type === "pawn" && (toRow === 0 || toRow === BOARD_SIZE - 1)
      ? { type: "queen", color: piece.color }
      : (piece as Piece);
  next[toRow][toFile] = moved;
  next[fromRow][fromFile] = null;
  // REQ: en_passant - the captured pawn sits beside the landing square.
  if (
    piece?.type === "pawn" &&
    enPassantTarget?.file === toFile &&
    enPassantTarget?.row === toRow
  ) {
    next[fromRow][toFile] = null;
  }
  // REQ: piece_moves - castling carries the rook along.
  if (piece?.type === "king") {
    const rook = castlingRookMove(fromFile, fromRow, toFile, toRow);
    if (rook !== null) {
      next[fromRow][rook.toFile] = next[fromRow][rook.fromFile];
      next[fromRow][rook.fromFile] = null;
    }
  }
  return next;
}

// REQ: piece_moves - pseudo-legal moves minus any that leave the mover's
// king in check.
export function legalMoves(
  board: Board,
  file: number,
  row: number,
  enPassantTarget?: Position | null,
  castlingRights?: CastlingRights | null,
): Position[] {
  if (!isOnBoard(file, row)) return [];
  const piece = board[row][file];
  if (piece === null) return [];
  return pseudoMoves(board, file, row, enPassantTarget, castlingRights).filter((move) => {
    const next = applyUnchecked(board, file, row, move.file, move.row, enPassantTarget);
    return !isInCheck(next, piece.color);
  });
}

// REQ: piece_moves, en_passant
export function applyMove(
  board: Board,
  fromFile: number,
  fromRow: number,
  toFile: number,
  toRow: number,
  enPassantTarget?: Position | null,
  castlingRights?: CastlingRights | null,
): Board {
  const piece = isOnBoard(fromFile, fromRow) ? board[fromRow][fromFile] : null;
  if (piece === null) throw new Error("No piece on the source square");
  const legal = legalMoves(board, fromFile, fromRow, enPassantTarget, castlingRights).some(
    (m) => m.file === toFile && m.row === toRow,
  );
  if (!legal) throw new Error("Illegal move");
  return applyUnchecked(board, fromFile, fromRow, toFile, toRow, enPassantTarget);
}

// REQ: computer_opponent
export interface Move {
  readonly fromFile: number;
  readonly fromRow: number;
  readonly toFile: number;
  readonly toRow: number;
}

// REQ: computer_opponent
export function allLegalMoves(
  board: Board,
  turn: Color,
  enPassantTarget?: Position | null,
  castlingRights?: CastlingRights | null,
): Move[] {
  const moves: Move[] = [];
  for (let row = 0; row < BOARD_SIZE; row++) {
    for (let file = 0; file < BOARD_SIZE; file++) {
      if (board[row][file]?.color !== turn) continue;
      for (const target of legalMoves(board, file, row, enPassantTarget, castlingRights)) {
        moves.push({ fromFile: file, fromRow: row, toFile: target.file, toRow: target.row });
      }
    }
  }
  return moves;
}

const FEN_PIECES: Record<PieceType, string> = {
  king: "k",
  queen: "q",
  rook: "r",
  bishop: "b",
  knight: "n",
  pawn: "p",
};

function isCornerRook(board: Board, file: number, row: number, color: Color): boolean {
  const piece = isOnBoard(file, row) ? board[row][file] : null;
  return piece?.type === "rook" && piece.color === color;
}

// REQ: computer_opponent
export function toFen(
  board: Board,
  turn: Color,
  castlingRights: CastlingRights | null,
  enPassantTarget: Position | null,
): string {
  const ranks: string[] = [];
  for (let row = 0; row < BOARD_SIZE; row++) {
    let rank = "";
    let empty = 0;
    for (let file = 0; file < BOARD_SIZE; file++) {
      const piece = board[row][file];
      if (piece === null) {
        empty += 1;
        continue;
      }
      if (empty > 0) {
        rank += String(empty);
        empty = 0;
      }
      const letter = FEN_PIECES[piece.type];
      rank += piece.color === "white" ? letter.toUpperCase() : letter;
    }
    if (empty > 0) rank += String(empty);
    ranks.push(rank);
  }
  let castling = "";
  if (castlingRights?.whiteKingside && isCornerRook(board, 7, 7, "white")) castling += "K";
  if (castlingRights?.whiteQueenside && isCornerRook(board, 0, 7, "white")) castling += "Q";
  if (castlingRights?.blackKingside && isCornerRook(board, 7, 0, "black")) castling += "k";
  if (castlingRights?.blackQueenside && isCornerRook(board, 0, 0, "black")) castling += "q";
  // List the passed-over square only when the side to move can actually
  // capture on it, as FEN requires.
  const forward = turn === "white" ? -1 : 1;
  const capturable =
    enPassantTarget !== null &&
    enPassantTarget !== undefined &&
    [-1, 1].some((dx) => {
      const hunter = isOnBoard(enPassantTarget.file + dx, enPassantTarget.row - forward)
        ? board[enPassantTarget.row - forward][enPassantTarget.file + dx]
        : null;
      return hunter?.type === "pawn" && hunter.color === turn;
    });
  const target =
    capturable && enPassantTarget
      ? `${FILES[enPassantTarget.file]}${BOARD_SIZE - enPassantTarget.row}`
      : "-";
  return `${ranks.join("/")} ${turn === "white" ? "w" : "b"} ${castling === "" ? "-" : castling} ${target} 0 1`;
}

// REQ: game_end - what the board says: gameStatus never returns more.
// A resigned game ended by the player, not the board; the server sets it
// on give-up or abandon, and only the game status carries it.
export type BoardOutcome = "playing" | "checkmate" | "stalemate";
export type GameOutcome = BoardOutcome | "resigned";

export function gameStatus(
  board: Board,
  turn: Color,
  enPassantTarget?: Position | null,
  castlingRights?: CastlingRights | null,
): { outcome: BoardOutcome; inCheck: boolean } {
  const inCheck = isInCheck(board, turn);
  if (allLegalMoves(board, turn, enPassantTarget, castlingRights).length > 0) {
    return { outcome: "playing", inCheck };
  }
  return { outcome: inCheck ? "checkmate" : "stalemate", inCheck };
}

// REQ: captured_pieces
export const PIECE_VALUES: Record<PieceType, number> = {
  king: 0,
  queen: 9,
  rook: 5,
  bishop: 3,
  knight: 3,
  pawn: 1,
};

// REQ: captured_pieces
export function materialScore(types: readonly PieceType[]): number {
  return types.reduce((total, type) => total + PIECE_VALUES[type], 0);
}

const INITIAL_COUNTS: Record<PieceType, number> = {
  king: 1,
  queen: 1,
  rook: 2,
  bishop: 2,
  knight: 2,
  pawn: 8,
};

export interface CapturedSummary {
  readonly white: PieceType[];
  readonly black: PieceType[];
  readonly whiteScore: number;
  readonly blackScore: number;
  readonly lead: number;
}

// REQ: captured_pieces
export function capturedSummary(board: Board): CapturedSummary {
  const missing = (color: Color): PieceType[] => {
    const present: Record<PieceType, number> = {
      king: 0,
      queen: 0,
      rook: 0,
      bishop: 0,
      knight: 0,
      pawn: 0,
    };
    for (const rank of board) {
      for (const square of rank) {
        if (square !== null && square.color === color) present[square.type] += 1;
      }
    }
    // A promoted pawn leaves the pawn rank while adding an extra piece, so
    // extra queens, rooks, bishops, and knights offset the pawn deficit
    // instead of counting the promoted pawn as captured.
    let extras = 0;
    for (const type of ["queen", "rook", "bishop", "knight"] as const) {
      extras += Math.max(0, present[type] - INITIAL_COUNTS[type]);
    }
    const gone: PieceType[] = [];
    for (const type of Object.keys(INITIAL_COUNTS) as PieceType[]) {
      let count = Math.max(0, INITIAL_COUNTS[type] - present[type]);
      if (type === "pawn") count = Math.max(0, count - extras);
      for (let i = 0; i < count; i++) {
        gone.push(type);
      }
    }
    return gone.sort((a, b) => PIECE_VALUES[b] - PIECE_VALUES[a] || (a < b ? -1 : 1));
  };
  const white = missing("black");
  const black = missing("white");
  const whiteScore = materialScore(white);
  const blackScore = materialScore(black);
  return { white, black, whiteScore, blackScore, lead: whiteScore - blackScore };
}

// REQ: starting_position
export function createInitialBoard(): Board {
  return [
    backRank("black"),
    pawnRank("black"),
    emptyRank(),
    emptyRank(),
    emptyRank(),
    emptyRank(),
    pawnRank("white"),
    backRank("white"),
  ];
}
