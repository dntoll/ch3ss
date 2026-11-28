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

function slideMoves(board: Board, file: number, row: number, directions: readonly (readonly [number, number])[]): Position[] {
  const piece = board[row][file];
  const moves: Position[] = [];
  if (piece === null) return moves;
  for (const [dx, dy] of directions) {
    let f = file + dx;
    let r = row + dy;
    while (isOnBoard(f, r)) {
      const target = board[r][f];
      if (target === null) {
        moves.push({ file: f, row: r });
      } else {
        if (target.color !== piece.color) moves.push({ file: f, row: r });
        break;
      }
      f += dx;
      r += dy;
    }
  }
  return moves;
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
  const moves: Position[] = [];
  if (piece === null) return moves;
  for (const [dx, dy] of offsets) {
    const f = file + dx;
    const r = row + dy;
    if (!isOnBoard(f, r)) continue;
    const target = board[r][f];
    if (target === null || target.color !== piece.color) moves.push({ file: f, row: r });
  }
  return moves;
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
export function legalMoves(
  board: Board,
  file: number,
  row: number,
  enPassantTarget?: Position | null,
): Position[] {
  if (!isOnBoard(file, row)) return [];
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
      return stepMoves(board, file, row, KING_OFFSETS);
  }
}

// REQ: piece_moves, en_passant
export function applyMove(
  board: Board,
  fromFile: number,
  fromRow: number,
  toFile: number,
  toRow: number,
  enPassantTarget?: Position | null,
): Board {
  const piece = isOnBoard(fromFile, fromRow) ? board[fromRow][fromFile] : null;
  if (piece === null) throw new Error("No piece on the source square");
  const legal = legalMoves(board, fromFile, fromRow, enPassantTarget).some(
    (m) => m.file === toFile && m.row === toRow,
  );
  if (!legal) throw new Error("Illegal move");
  const next: Board = board.map((rank) => rank.slice());
  const moved: Piece =
    piece.type === "pawn" && (toRow === 0 || toRow === BOARD_SIZE - 1)
      ? { type: "queen", color: piece.color }
      : piece;
  next[toRow][toFile] = moved;
  next[fromRow][fromFile] = null;
  // REQ: en_passant - the captured pawn sits beside the landing square.
  if (
    piece.type === "pawn" &&
    enPassantTarget?.file === toFile &&
    enPassantTarget?.row === toRow
  ) {
    next[fromRow][toFile] = null;
  }
  return next;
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
