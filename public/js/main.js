// src/model.ts
var BOARD_SIZE = 8;
var FILES = "abcdefgh";
function isOnBoard(file, row) {
  return file >= 0 && file < BOARD_SIZE && row >= 0 && row < BOARD_SIZE;
}
function raySquares(board, file, row, directions) {
  const squares = [];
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
function slideMoves(board, file, row, directions) {
  const piece = board[row][file];
  if (piece === null) return [];
  return raySquares(board, file, row, directions).filter((square) => {
    const target = board[square.row][square.file];
    return target === null || target.color !== piece.color;
  });
}
function stepSquares(file, row, offsets) {
  const squares = [];
  for (const [dx, dy] of offsets) {
    const f = file + dx;
    const r = row + dy;
    if (isOnBoard(f, r)) squares.push({ file: f, row: r });
  }
  return squares;
}
var ROOK_DIRECTIONS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1]
];
var BISHOP_DIRECTIONS = [
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1]
];
var QUEEN_DIRECTIONS = [
  ...ROOK_DIRECTIONS,
  ...BISHOP_DIRECTIONS
];
var KNIGHT_OFFSETS = [
  [1, 2],
  [2, 1],
  [2, -1],
  [1, -2],
  [-1, -2],
  [-2, -1],
  [-2, 1],
  [-1, 2]
];
var KING_OFFSETS = [
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
  [0, -1],
  [1, -1]
];
function stepMoves(board, file, row, offsets) {
  const piece = board[row][file];
  if (piece === null) return [];
  return stepSquares(file, row, offsets).filter((square) => {
    const target = board[square.row][square.file];
    return target === null || target.color !== piece.color;
  });
}
function opposite(color) {
  return color === "white" ? "black" : "white";
}
function isSquareAttacked(board, file, row, byColor) {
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
  const rays = [
    { directions: ROOK_DIRECTIONS, types: ["rook", "queen"] },
    { directions: BISHOP_DIRECTIONS, types: ["bishop", "queen"] }
  ];
  for (const { directions, types } of rays) {
    for (const [dx, dy] of directions) {
      let f = file + dx;
      let r = row + dy;
      while (isOnBoard(f, r)) {
        const blocker = board[r][f];
        if (blocker !== null) {
          if (blocker.color === byColor && types.includes(blocker.type)) return true;
          break;
        }
        f += dx;
        r += dy;
      }
    }
  }
  return false;
}
function findKing(board, color) {
  for (let row = 0; row < BOARD_SIZE; row++) {
    for (let file = 0; file < BOARD_SIZE; file++) {
      const piece = board[row][file];
      if (piece?.type === "king" && piece.color === color) return { file, row };
    }
  }
  return null;
}
function isInCheck(board, color) {
  const king = findKing(board, color);
  if (king === null) return false;
  return isSquareAttacked(board, king.file, king.row, opposite(color));
}
function pawnMoves(board, file, row, enPassantTarget) {
  const piece = board[row][file];
  const moves = [];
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
  if (enPassantTarget !== null && enPassantTarget !== void 0 && enPassantTarget.row === row + forward && Math.abs(enPassantTarget.file - file) === 1 && board[enPassantTarget.row][enPassantTarget.file] === null) {
    moves.push({ file: enPassantTarget.file, row: enPassantTarget.row });
  }
  return moves;
}
function kingMoves(board, file, row, castlingRights) {
  const moves = stepMoves(board, file, row, KING_OFFSETS);
  const piece = board[row][file];
  if (piece === null || castlingRights == null) return moves;
  const homeRow = piece.color === "white" ? BOARD_SIZE - 1 : 0;
  if (row !== homeRow || file !== 4) return moves;
  const enemy = opposite(piece.color);
  if (isSquareAttacked(board, 4, homeRow, enemy)) return moves;
  const kingside = piece.color === "white" ? castlingRights.whiteKingside : castlingRights.blackKingside;
  const queenside = piece.color === "white" ? castlingRights.whiteQueenside : castlingRights.blackQueenside;
  const cornerRook = (cornerFile) => {
    const corner = board[homeRow][cornerFile];
    return corner?.type === "rook" && corner.color === piece.color;
  };
  if (kingside && cornerRook(7) && board[homeRow][5] === null && board[homeRow][6] === null && !isSquareAttacked(board, 5, homeRow, enemy) && !isSquareAttacked(board, 6, homeRow, enemy)) {
    moves.push({ file: 6, row: homeRow });
  }
  if (queenside && cornerRook(0) && board[homeRow][1] === null && board[homeRow][2] === null && board[homeRow][3] === null && !isSquareAttacked(board, 3, homeRow, enemy) && !isSquareAttacked(board, 2, homeRow, enemy)) {
    moves.push({ file: 2, row: homeRow });
  }
  return moves;
}
function pseudoMoves(board, file, row, enPassantTarget, castlingRights) {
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
function castlingRookMove(fromFile, fromRow, toFile, toRow) {
  if (toRow !== fromRow || Math.abs(toFile - fromFile) !== 2) return null;
  return toFile > fromFile ? { fromFile: 7, toFile: 5 } : { fromFile: 0, toFile: 3 };
}
function applyUnchecked(board, fromFile, fromRow, toFile, toRow, enPassantTarget) {
  const piece = board[fromRow][fromFile];
  const next = board.map((rank) => rank.slice());
  const moved = piece?.type === "pawn" && (toRow === 0 || toRow === BOARD_SIZE - 1) ? { type: "queen", color: piece.color } : piece;
  next[toRow][toFile] = moved;
  next[fromRow][fromFile] = null;
  if (piece?.type === "pawn" && enPassantTarget?.file === toFile && enPassantTarget?.row === toRow) {
    next[fromRow][toFile] = null;
  }
  if (piece?.type === "king") {
    const rook = castlingRookMove(fromFile, fromRow, toFile, toRow);
    if (rook !== null) {
      next[fromRow][rook.toFile] = next[fromRow][rook.fromFile];
      next[fromRow][rook.fromFile] = null;
    }
  }
  return next;
}
function legalMoves(board, file, row, enPassantTarget, castlingRights) {
  if (!isOnBoard(file, row)) return [];
  const piece = board[row][file];
  if (piece === null) return [];
  return pseudoMoves(board, file, row, enPassantTarget, castlingRights).filter((move) => {
    const next = applyUnchecked(board, file, row, move.file, move.row, enPassantTarget);
    return !isInCheck(next, piece.color);
  });
}
function allLegalMoves(board, turn, enPassantTarget, castlingRights) {
  const moves = [];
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
var FEN_PIECES = {
  king: "k",
  queen: "q",
  rook: "r",
  bishop: "b",
  knight: "n",
  pawn: "p"
};
function isCornerRook(board, file, row, color) {
  const piece = isOnBoard(file, row) ? board[row][file] : null;
  return piece?.type === "rook" && piece.color === color;
}
function toFen(board, turn, castlingRights, enPassantTarget) {
  const ranks = [];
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
  const forward = turn === "white" ? -1 : 1;
  const capturable = enPassantTarget !== null && enPassantTarget !== void 0 && [-1, 1].some((dx) => {
    const hunter = isOnBoard(enPassantTarget.file + dx, enPassantTarget.row - forward) ? board[enPassantTarget.row - forward][enPassantTarget.file + dx] : null;
    return hunter?.type === "pawn" && hunter.color === turn;
  });
  const target = capturable && enPassantTarget ? `${FILES[enPassantTarget.file]}${BOARD_SIZE - enPassantTarget.row}` : "-";
  return `${ranks.join("/")} ${turn === "white" ? "w" : "b"} ${castling === "" ? "-" : castling} ${target} 0 1`;
}

// src/analysis/squares.ts
function algebraic(file, row) {
  return `${FILES[file]}${8 - row}`;
}
function parseSquare(name) {
  const file = FILES.indexOf(name[0]?.toLowerCase() ?? "");
  const row = 8 - Number(name.slice(1));
  if (!isOnBoard(file, row)) throw new Error(`Invalid square: ${name}`);
  return { file, row };
}

// src/option_parsers.ts
function parseEngineLevel(value) {
  return value === 1 || value === 2 || value === 3 || value === 4 || value === 5 ? value : 3;
}
function parseOpponentKind(value) {
  return value === "stockfish" || value === "maia" ? value : "classic";
}
function parseMaiaRating(value) {
  const rating = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(rating)) return 1500;
  return Math.min(2600, Math.max(600, Math.round(rating)));
}

// src/analysis/fen.ts
var FEN_PIECE = {
  k: { type: "king", color: "black" },
  q: { type: "queen", color: "black" },
  r: { type: "rook", color: "black" },
  b: { type: "bishop", color: "black" },
  n: { type: "knight", color: "black" },
  p: { type: "pawn", color: "black" },
  K: { type: "king", color: "white" },
  Q: { type: "queen", color: "white" },
  R: { type: "rook", color: "white" },
  B: { type: "bishop", color: "white" },
  N: { type: "knight", color: "white" },
  P: { type: "pawn", color: "white" }
};
function parseFen(fen) {
  const parts = fen.trim().split(/\s+/);
  if (parts.length < 4) throw new Error(`Invalid FEN: ${fen}`);
  const [placement, active, castling, enPassant] = parts;
  const ranks = placement.split("/");
  if (ranks.length !== BOARD_SIZE) throw new Error(`Invalid FEN: ${fen}`);
  const board = [];
  for (const rank of ranks) {
    const row = [];
    for (const char of rank) {
      if (char >= "1" && char <= "8") {
        for (let i = 0; i < Number(char); i++) row.push(null);
      } else {
        const found = FEN_PIECE[char];
        if (found === void 0) throw new Error(`Invalid FEN: ${fen}`);
        row.push({ type: found.type, color: found.color });
      }
    }
    if (row.length !== BOARD_SIZE) throw new Error(`Invalid FEN: ${fen}`);
    board.push(row);
  }
  if (active !== "w" && active !== "b") throw new Error(`Invalid FEN: ${fen}`);
  if (!/^(-|[KQkq]+)$/.test(castling)) throw new Error(`Invalid FEN: ${fen}`);
  const castlingRights = {
    whiteKingside: castling.includes("K"),
    whiteQueenside: castling.includes("Q"),
    blackKingside: castling.includes("k"),
    blackQueenside: castling.includes("q")
  };
  return {
    board,
    turn: active === "w" ? "white" : "black",
    castlingRights,
    enPassantTarget: enPassant === "-" ? null : parseSquare(enPassant)
  };
}

// src/engines/moves.ts
var LAN_PATTERN = /^[a-h][1-8][a-h][1-8][qrbn]?$/;
function parseLan(text) {
  if (!LAN_PATTERN.test(text)) throw new Error(`Invalid LAN move: ${text}`);
  const from = text.slice(0, 2);
  const to = text.slice(2, 4);
  parseSquare(from);
  parseSquare(to);
  const promotion = text.length === 5 ? text[4] : void 0;
  return promotion === void 0 ? { from, to } : { from, to, promotion };
}

// src/engines/types.ts
var EngineCancelledError = class extends Error {
  constructor(reason) {
    super(`Engine request cancelled: ${reason}`);
    this.name = "EngineCancelledError";
  }
};
var EngineTimeoutError = class extends Error {
  constructor(what, timeoutMs) {
    super(`Engine ${what} timed out after ${timeoutMs}ms`);
    this.name = "EngineTimeoutError";
  }
};

// src/engines/stockfish_engine.ts
function wrapUciWorker(worker) {
  const port = {
    onmessage: null,
    onerror: null,
    send: (line) => worker.postMessage(line),
    terminate: () => worker.terminate()
  };
  worker.onmessage = (event) => {
    port.onmessage?.(String(event.data));
  };
  worker.onerror = (event) => {
    const reason = typeof event === "string" ? event : event instanceof ErrorEvent ? event.message : "worker error";
    port.onerror?.(reason);
  };
  return port;
}
var DEFAULTS = {
  movetimeMs: 100,
  depth: 12,
  multipv: 3,
  skill: 20,
  timeoutMs: 3e4
};
function levelToStockfish(level) {
  switch (parseEngineLevel(level)) {
    case 1:
      return { skill: 0, movetimeMs: 50 };
    case 2:
      return { skill: 5, movetimeMs: 80 };
    case 3:
      return { skill: 10, movetimeMs: 100 };
    case 4:
      return { skill: 15, movetimeMs: 150 };
    case 5:
      return { skill: 20, movetimeMs: 250 };
  }
}
function mateToCp(mate) {
  const sign = mate > 0 ? 1 : mate < 0 ? -1 : 0;
  return sign * (1e5 - 100 * Math.abs(mate));
}
var BESTMOVE_PATTERN = /^bestmove\s+([a-h][1-8][a-h][1-8][qrbn]?|\(none\))(?:\s+ponder\s+\S+)?$/;
var MULTIPV_PATTERN = /\bmultipv (\d+)\b/;
var SCORE_PATTERN = /\bscore (cp|mate) (-?\d+)\b/;
var PV_PATTERN = /\bpv ((?:[a-h][1-8][a-h][1-8][qrbn]?\s*)+)$/;
var LAN_TOKEN = /^[a-h][1-8][a-h][1-8][qrbn]?$/;
function parseInfo(line) {
  const depth = /^\s*info\s+depth\s+(\d+)\s/.exec(line);
  const score = SCORE_PATTERN.exec(line);
  const pv = PV_PATTERN.exec(line);
  if (depth === null || score === null || pv === null) return null;
  const tokens = pv[1].trim().split(/\s+/);
  if (!tokens.every((token) => LAN_TOKEN.test(token))) return null;
  const kind = score[1];
  const value = Number(score[2]);
  return {
    depth: Number(depth[1]),
    multipv: MULTIPV_PATTERN.exec(line) === null ? 1 : Number(MULTIPV_PATTERN.exec(line)?.[1] ?? 1),
    score: kind === "mate" ? { cp: mateToCp(value), mate: value } : { cp: value, mate: null },
    pv: tokens
  };
}
function clearTaskTimeout(task) {
  if (task.timeout !== void 0) {
    clearTimeout(task.timeout);
    task.timeout = void 0;
  }
}
var StockfishEngine = class {
  constructor(port, options) {
    this.kind = "stockfish";
    this.sentOptions = /* @__PURE__ */ new Map();
    this.queue = [];
    this.lineWaiters = [];
    this.current = null;
    this.stopDrain = null;
    this.readyPromise = null;
    this.nextId = 0;
    this.generation = 0;
    this.disposed = false;
    this.port = port;
    this.defaults = { ...DEFAULTS, ...options };
    port.onmessage = (line) => this.handleLine(line);
    port.onerror = (reason) => this.failAll(
      reason instanceof Error ? reason : new Error(`engine worker failed: ${String(reason)}`)
    );
  }
  failAll(reason) {
    for (const task of this.queue.splice(0)) {
      clearTaskTimeout(task);
      task.reject(reason);
    }
    if (this.current !== null) {
      clearTaskTimeout(this.current);
      this.current.reject(reason);
      this.current = null;
    }
    for (const waiter of this.lineWaiters.splice(0)) {
      clearTimeout(waiter.timer);
      waiter.reject(reason);
    }
    this.stopDrain = null;
  }
  bestMove(fen, limits) {
    return this.enqueue(fen, "play", limits).then((task) => ({
      id: task.id,
      fen: task.fen,
      move: task.move
    }));
  }
  analyse(fen, limits, onProgress) {
    return this.enqueue(fen, "analyse", limits, onProgress).then((task) => ({
      id: task.id,
      fen: task.fen,
      best: task.move,
      score: task.score,
      depth: task.depthSeen,
      pv: task.pv,
      moveProbs: []
    }));
  }
  stop() {
    if (this.disposed) return;
    this.generation += 1;
    for (const task of this.queue.splice(0)) {
      task.reject(new EngineCancelledError("stopped"));
    }
    if (this.current !== null) {
      clearTaskTimeout(this.current);
      this.current.reject(new EngineCancelledError("stopped"));
      this.current = null;
      const drain = this.waitForLine((line) => BESTMOVE_PATTERN.test(line.trim()));
      this.port.send("stop");
      const clear = () => {
        if (this.stopDrain === drained) this.stopDrain = null;
        this.pump();
      };
      const drained = drain.then(clear, clear);
      void drained;
      this.stopDrain = drained;
    }
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.failAll(new EngineCancelledError("disposed"));
    this.port.onmessage = null;
    if (this.port.onerror !== void 0) this.port.onerror = null;
    this.port.terminate();
  }
  enqueue(fen, mode, limits, onProgress) {
    if (this.disposed) return Promise.reject(new EngineCancelledError("disposed"));
    parseFen(fen);
    const mapped = limits?.level === void 0 ? null : levelToStockfish(limits.level);
    const skill = limits?.skill ?? mapped?.skill ?? this.defaults.skill;
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => {
      resolve = res;
      reject = rej;
    });
    const id = ++this.nextId;
    this.queue.push({
      id,
      fen,
      mode,
      movetimeMs: limits?.movetimeMs ?? mapped?.movetimeMs ?? this.defaults.movetimeMs,
      depth: limits?.depth ?? this.defaults.depth,
      multipv: mode === "analyse" ? limits?.multipv ?? this.defaults.multipv : 1,
      skill,
      elo: limits?.elo ?? null,
      resolve,
      reject,
      // REQ: engine_hints - live analysis progress only makes sense for
      // depth-based searches; play uses a clock, so it stays quiet.
      onProgress: mode === "analyse" ? onProgress ?? null : null,
      reportedDepth: 0,
      infos: []
    });
    this.pump();
    return promise;
  }
  pump() {
    if (this.disposed || this.current !== null || this.queue.length === 0) return;
    if (this.stopDrain !== null) return;
    const task = this.queue.shift();
    if (task === void 0) return;
    this.current = { ...task, generation: this.generation, infos: [] };
    void this.run(this.current);
  }
  async run(task) {
    try {
      await this.ensureReady();
    } catch (error) {
      if (this.current === task) this.current = null;
      task.reject(error);
      this.pump();
      return;
    }
    if (this.disposed || this.current !== task) return;
    clearTaskTimeout(task);
    task.timeout = setTimeout(() => {
      if (this.current === task) {
        this.current = null;
        task.reject(
          new EngineTimeoutError(task.mode === "play" ? "bestmove" : "analysis", this.defaults.timeoutMs)
        );
        this.pump();
      }
    }, this.defaults.timeoutMs);
    this.setOption("Skill Level", String(task.skill));
    if (task.elo !== null) {
      this.setOption("UCI_LimitStrength", "true");
      this.setOption("UCI_Elo", String(task.elo));
    } else if (this.sentOptions.get("UCI_LimitStrength") === "true") {
      this.setOption("UCI_LimitStrength", "false");
    }
    if (task.mode === "analyse") this.setOption("MultiPV", String(task.multipv));
    this.port.send("ucinewgame");
    this.port.send(`position fen ${task.fen}`);
    this.port.send(task.mode === "play" ? `go movetime ${task.movetimeMs}` : `go depth ${task.depth}`);
  }
  setOption(name, value) {
    if (this.sentOptions.get(name) === value) return;
    this.sentOptions.set(name, value);
    this.port.send(`setoption name ${name} value ${value}`);
  }
  ensureReady() {
    if (this.readyPromise === null) {
      this.readyPromise = (async () => {
        const uciok = this.waitForLine((line) => line.trim() === "uciok");
        this.port.send("uci");
        await uciok;
        const readyok = this.waitForLine((line) => line.trim() === "readyok");
        this.port.send("isready");
        await readyok;
      })();
      this.readyPromise.catch(() => {
        this.readyPromise = null;
      });
    }
    return this.readyPromise;
  }
  waitForLine(match, what = "answer") {
    if (this.disposed) return Promise.reject(new EngineCancelledError("disposed"));
    return new Promise((resolve, reject) => {
      const waiter = {
        match,
        resolve: (line) => {
          clearTimeout(waiter.timer);
          resolve(line);
        },
        reject: (reason) => {
          clearTimeout(waiter.timer);
          reject(reason);
        },
        timer: setTimeout(() => {
          const index = this.lineWaiters.indexOf(waiter);
          if (index >= 0) this.lineWaiters.splice(index, 1);
          reject(new EngineTimeoutError(what, this.defaults.timeoutMs));
        }, this.defaults.timeoutMs)
      };
      this.lineWaiters.push(waiter);
    });
  }
  handleLine(line) {
    const trimmed = line.trim();
    for (let i = 0; i < this.lineWaiters.length; i++) {
      if (this.lineWaiters[i].match(trimmed)) {
        const [waiter] = this.lineWaiters.splice(i, 1);
        clearTimeout(waiter.timer);
        waiter.resolve(trimmed);
        return;
      }
    }
    const current = this.current;
    if (current === null) return;
    if (trimmed.startsWith("info ")) {
      const entry = parseInfo(trimmed);
      if (entry !== null) {
        current.infos.push(entry);
        if (current.onProgress !== null) {
          const deepest = Math.max(...current.infos.map((e) => e.depth));
          if (deepest > current.reportedDepth) {
            current.reportedDepth = deepest;
            current.onProgress(deepest, current.depth);
          }
        }
      }
      return;
    }
    const best = BESTMOVE_PATTERN.exec(trimmed);
    if (best === null) return;
    this.current = null;
    clearTaskTimeout(current);
    const move = best[1] === "(none)" ? null : parseLan(best[1]);
    const score = current.infos.filter((entry) => entry.multipv === 1).sort((a, b) => b.depth - a.depth)[0]?.score ?? null;
    const depthSeen = current.infos.length === 0 ? null : Math.max(...current.infos.map((e) => e.depth));
    const pv = [];
    for (let n = 1; n <= current.multipv; n++) {
      const line2 = current.infos.filter((entry) => entry.multipv === n).sort((a, b) => b.depth - a.depth)[0];
      if (line2 !== void 0) pv.push(line2.pv.join(" "));
    }
    current.resolve({ id: current.id, fen: current.fen, move, score, depthSeen, pv });
    this.pump();
  }
};

// src/hints/engine_hints.ts
function sideName(turn) {
  return turn === "w" ? "White" : "Black";
}
function otherName(turn) {
  return turn === "w" ? "Black" : "White";
}
function capitalize(word) {
  return word.length === 0 ? word : word[0].toUpperCase() + word.slice(1);
}
function describeEval(score, turn) {
  if (score.mate !== null) {
    return score.mate > 0 ? `${sideName(turn)} mates in ${score.mate}` : `${otherName(turn)} mates in ${-score.mate}`;
  }
  const edge = Math.abs(score.cp);
  const better = score.cp >= 0 ? sideName(turn) : otherName(turn);
  if (edge < 15) return `Level for ${sideName(turn)}`;
  if (edge < 60) return `${better} is slightly better`;
  if (edge < 150) return `${better} is better`;
  if (edge < 300) return `${better} is clearly better`;
  if (edge < 600) return `${better} is winning`;
  return `${better} is completely winning`;
}
function scoreValue(score) {
  return score.mate === null ? score.cp : mateToCp(score.mate);
}
function moveEvalLoss(before, after) {
  if (before === null || after === null) return null;
  return scoreValue(before) + scoreValue(after);
}
function moveVerdict(loss) {
  if (loss === null) return null;
  if (loss <= 5) return "best move";
  if (loss <= 50) return "good move";
  if (loss <= 100) return "inaccuracy";
  if (loss <= 250) return "mistake";
  return "blunder";
}
function maiaFrequencyWord(prob) {
  if (prob >= 0.4) return "most";
  if (prob >= 0.25) return "many";
  if (prob >= 0.1) return "some";
  return "few";
}

// src/engine_client.ts
function engineLimitsFor(kind, state) {
  if (kind === "stockfish") return { level: state.aiLevel };
  if (kind === "maia") return { elo: state.maiaRating, temperature: 1 };
  return {};
}
function chooseRandomMove(moves, random = Math.random) {
  if (moves.length === 0) return null;
  return moves[Math.floor(random() * moves.length) % moves.length];
}
function snapshotOf(state) {
  return {
    board: state.board,
    turn: state.turn,
    selected: state.selected,
    legalTargets: state.legalTargets,
    enPassantTarget: state.enPassantTarget,
    castlingRights: state.castlingRights,
    status: state.status,
    winner: state.winner,
    inCheck: state.inCheck,
    stockfishHint: state.stockfishHint,
    maiaHint: state.maiaHint,
    hintFen: state.hintFen,
    hintEval: state.hintEval,
    lastMove: state.lastMove,
    lastMoveSan: state.lastMoveSan,
    whiteVerdict: state.whiteVerdict,
    blackVerdict: state.blackVerdict
  };
}
async function engineComputerMove(state, engine, random = Math.random) {
  if (state.mode !== "vs-computer" || state.turn === state.humanColor || state.status !== "playing") {
    return null;
  }
  const fen = toFen(state.board, state.turn, state.castlingRights, state.enPassantTarget);
  let result = null;
  try {
    result = await engine.bestMove(fen, engineLimitsFor(state.opponent, state));
  } catch {
    result = null;
  }
  if (result === null || result.fen !== fen || result.move === null) return null;
  const all = allLegalMoves(state.board, state.turn, state.enPassantTarget, state.castlingRights);
  const from = parseSquare(result.move.from);
  const to = parseSquare(result.move.to);
  const match = all.find(
    (move) => move.fromFile === from.file && move.fromRow === from.row && move.toFile === to.file && move.toRow === to.row
  ) ?? null;
  if (match !== null) return match;
  return chooseRandomMove(all, random);
}
function sanForMove(moves, from, to) {
  return moves.find((move) => move.from === from && move.to === to)?.san ?? null;
}
function markEnginesUnavailable(state) {
  return {
    ...state,
    stockfishHint: state.showStockfishHints && state.stockfishHint === null ? "Stockfish is unavailable right now" : state.stockfishHint,
    maiaHint: state.showMaiaHints && state.maiaHint === null ? "Maia is unavailable right now" : state.maiaHint
  };
}
function placeholderHints(state) {
  return {
    ...state,
    stockfishHint: state.showStockfishHints && state.stockfishHint === null ? "Analyzing\u2026" : state.stockfishHint,
    maiaHint: state.showMaiaHints && state.maiaHint === null ? "Analyzing\u2026" : state.maiaHint
  };
}
function analyzingProgress(depthSeen, depthTarget) {
  return `Analyzing\u2026 depth ${depthSeen}/${depthTarget}`;
}
async function refreshEngineHints(state, moves, deps, onProgress) {
  if (!state.showStockfishHints && !state.showMaiaHints || state.status !== "playing") {
    return state;
  }
  const fen = toFen(state.board, state.turn, state.castlingRights, state.enPassantTarget);
  if (state.hintFen === fen) return state;
  let { stockfishHint, maiaHint, hintEval, whiteVerdict, blackVerdict } = state;
  let fetched = false;
  if (state.showStockfishHints && deps.stockfish) {
    try {
      const analysis = await deps.stockfish.analyse(
        fen,
        {
          skill: 20,
          multipv: 1,
          depth: 12
        },
        onProgress
      );
      if (analysis.fen === fen && analysis.score !== null) {
        const words = describeEval(analysis.score, state.turn === "white" ? "w" : "b");
        const previous = state.hintEval !== null && state.hintEval.fen !== fen ? state.hintEval.score : null;
        const verdict = moveVerdict(moveEvalLoss(previous, analysis.score));
        if (verdict !== null && state.lastMoveSan !== null) {
          const mover = state.turn === "white" ? "black" : "white";
          const sentence = `${capitalize(mover)} ${state.lastMoveSan}: ${verdict}`;
          if (mover === "white") whiteVerdict = sentence;
          else blackVerdict = sentence;
        }
        const bestSan = analysis.best === null ? null : sanForMove(moves, analysis.best.from, analysis.best.to) ?? `${analysis.best.from}${analysis.best.to}${analysis.best.promotion ?? ""}`;
        const parts = [];
        if (whiteVerdict !== null) parts.push(whiteVerdict);
        if (blackVerdict !== null) parts.push(blackVerdict);
        parts.push(words);
        if (bestSan !== null) {
          parts.push(`Best for ${state.turn === "white" ? "White" : "Black"}: ${bestSan}`);
        }
        stockfishHint = parts.join(". ") + ".";
        hintEval = { fen, score: analysis.score };
        fetched = true;
      }
    } catch {
      if (stockfishHint === null) stockfishHint = "Stockfish is unavailable right now";
      console.warn("stockfish hint refresh failed");
    }
  }
  if (state.showMaiaHints && deps.maia) {
    try {
      const rating = deps.maiaRating ?? state.maiaRating;
      const analysis = await deps.maia.analyse(fen, { elo: rating, multipv: 3 });
      const top = analysis.moveProbs[0];
      if (analysis.fen === fen && top !== void 0) {
        const san = sanForMove(moves, top.move.from, top.move.to) ?? `${top.move.from}${top.move.to}${top.move.promotion ?? ""}`;
        const percent = Math.round(top.probability * 100);
        maiaHint = `${capitalize(maiaFrequencyWord(top.probability))} players at ${rating} play ${san} (${percent}%)`;
        fetched = true;
      }
    } catch {
      if (maiaHint === null) maiaHint = "Maia is unavailable right now";
      console.warn("maia hint refresh failed");
    }
  }
  return {
    ...state,
    stockfishHint,
    maiaHint,
    hintFen: fetched ? fen : state.hintFen,
    hintEval,
    whiteVerdict,
    blackVerdict,
    animation: null
  };
}
var EVAL_GRAPH_CLAMP = 1e3;
var EVAL_GRAPH_MATE = 1200;
function graphValueForScore(score, turn) {
  if (score === null) return null;
  if (score.mate !== null) {
    const sign = score.mate > 0 ? 1 : -1;
    return (turn === "white" ? sign : -sign) * EVAL_GRAPH_MATE;
  }
  const value = turn === "white" ? score.cp : -score.cp;
  return Math.min(EVAL_GRAPH_CLAMP, Math.max(-EVAL_GRAPH_CLAMP, value));
}
function evalGraphPoints(state) {
  const perspective = state.mode === "vs-computer" ? state.humanColor : "white";
  const snapshots = [...state.past, snapshotOf(state)];
  return snapshots.map((snapshot) => {
    if (snapshot.hintEval === null) return null;
    const fen = toFen(snapshot.board, snapshot.turn, snapshot.castlingRights, snapshot.enPassantTarget);
    if (snapshot.hintEval.fen !== fen || snapshot.hintEval.score === null) return null;
    const value = graphValueForScore(snapshot.hintEval.score, snapshot.turn);
    if (value === null) return null;
    const oriented = perspective === "white" ? value : -value;
    return oriented === 0 ? 0 : oriented;
  });
}

// src/coach.ts
function coachRequestFor(fen, turn, lastMoveSan, stockfishHint, maiaHint) {
  return { fen, turn, lastMoveSan, stockfishHint, maiaHint };
}
async function fetchCoachAdvice(request, fetchFn = globalThis.fetch, timeoutMs = 15e3) {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), timeoutMs);
  try {
    const response = await fetchFn("/api/coach", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(request),
      signal: stop.signal
    });
    if (!response.ok) return null;
    const data = await response.json();
    return typeof data.text === "string" ? data.text : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// src/session_client.ts
var SESSION_ID_KEY = "chess-session-id";
var UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
async function readSession(response) {
  if (!response.ok) return null;
  try {
    const body = await response.json();
    if (typeof body.id !== "string" || typeof body.state !== "object" || body.state === null) {
      return null;
    }
    return {
      id: body.id,
      state: body.state,
      analysis: body.analysis ?? null
    };
  } catch {
    return null;
  }
}
async function startServerSession(fetchFn, base = "") {
  try {
    return await readSession(await fetchFn(`${base}/api/sessions`, { method: "POST" }));
  } catch {
    return null;
  }
}
async function ensureServerSession(fetchFn, storage, base = "") {
  let stored = null;
  try {
    stored = storage.getItem(SESSION_ID_KEY);
  } catch {
    stored = null;
  }
  if (typeof stored === "string" && UUID_RE.test(stored)) {
    const existing = await fetchSessionState(fetchFn, stored, base);
    if (existing !== null) return existing;
  }
  const created = await startServerSession(fetchFn, base);
  if (created === null) return null;
  try {
    storage.setItem(SESSION_ID_KEY, created.id);
  } catch {
  }
  return created;
}
async function fetchVersion(versionUrl = "/version") {
  const response = await fetch(versionUrl, { cache: "no-store" });
  const data = await response.json();
  return data.version;
}
async function checkForUpdate(currentVersion, getVersion) {
  try {
    const latest = await getVersion();
    return { changed: currentVersion !== null && latest !== currentVersion, latest };
  } catch {
    return { changed: false, latest: null };
  }
}
function watchForUpdates(options) {
  let currentVersion = null;
  let active = true;
  const poll = async () => {
    if (!active) return;
    const { changed, latest } = await checkForUpdate(currentVersion, options.getVersion);
    if (!active) return;
    if (latest !== null) {
      currentVersion = latest;
      options.onVersion?.(latest);
    }
    if (changed) {
      active = false;
      clearInterval(timer);
      options.onNewVersion();
    }
  };
  const timer = setInterval(poll, options.pollIntervalMs);
  return () => {
    active = false;
    clearInterval(timer);
  };
}
async function fetchSessionState(fetchFn, id, base = "") {
  try {
    return await readSession(await fetchFn(`${base}/api/sessions/${id}`));
  } catch {
    return null;
  }
}
async function postSessionAction(fetchFn, id, action, base = "") {
  try {
    return await readSession(
      await fetchFn(`${base}/api/sessions/${id}/actions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(action)
      })
    );
  } catch {
    return null;
  }
}

// src/view_prefs.ts
function viewPrefsOf(state) {
  return {
    orientation: state.orientation,
    autoFlip: state.autoFlip,
    hints: state.hints,
    smartHints: state.smartHints,
    showPins: state.showPins,
    showHanging: state.showHanging,
    showThreats: state.showThreats,
    showOverload: state.showOverload,
    showStockfishHints: state.showStockfishHints,
    showMaiaHints: state.showMaiaHints,
    showCoachHints: state.showCoachHints
  };
}
var VIEW_PREFS_KEY = "chess-view-prefs-v1";
function isBool(value) {
  return value === true || value === false;
}
function loadViewPrefs(storage) {
  let raw;
  try {
    raw = storage.getItem(VIEW_PREFS_KEY);
  } catch {
    return null;
  }
  if (raw === null) return null;
  try {
    const data = JSON.parse(raw);
    if (data.orientation !== "white" && data.orientation !== "black") return null;
    for (const key of [
      "autoFlip",
      "hints",
      "smartHints",
      "showPins",
      "showHanging",
      "showThreats",
      "showOverload",
      "showStockfishHints",
      "showMaiaHints",
      "showCoachHints"
    ]) {
      if (!isBool(data[key])) return null;
    }
    return {
      orientation: data.orientation,
      autoFlip: data.autoFlip,
      hints: data.hints,
      smartHints: data.smartHints,
      showPins: data.showPins,
      showHanging: data.showHanging,
      showThreats: data.showThreats,
      showOverload: data.showOverload,
      showStockfishHints: data.showStockfishHints,
      showMaiaHints: data.showMaiaHints,
      showCoachHints: data.showCoachHints
    };
  } catch {
    return null;
  }
}
function saveViewPrefs(storage, prefs) {
  try {
    storage.setItem(VIEW_PREFS_KEY, JSON.stringify(prefs));
  } catch {
  }
}

// src/view.ts
function parseSquareName(name) {
  if (name.length !== 2) return null;
  const file = FILES.indexOf(name[0]);
  const row = BOARD_SIZE - Number(name[1]);
  if (!isOnBoard(file, row)) return null;
  return { file, row };
}
var GLYPHS = {
  king: { white: "\u2654", black: "\u265A" },
  queen: { white: "\u2655", black: "\u265B" },
  rook: { white: "\u2656", black: "\u265C" },
  bishop: { white: "\u2657", black: "\u265D" },
  knight: { white: "\u2658", black: "\u265E" },
  pawn: { white: "\u2659", black: "\u265F" }
};
function isLightSquare(file, row) {
  return (file + row) % 2 === 0;
}
function squareName(file, row) {
  return `${FILES[file]}${BOARD_SIZE - row}`;
}
function glyphFor(piece) {
  return GLYPHS[piece.type][piece.color];
}
function labelFor(piece) {
  return `${piece.color} ${piece.type}`;
}
function isSelected(selected, file, row) {
  return selected !== null && selected !== void 0 && selected.file === file && selected.row === row;
}
function isLegalTarget(targets, file, row) {
  return targets?.some((move) => move.file === file && move.row === row) ?? false;
}
function statusText(game) {
  if (game.outcome === "checkmate") {
    const winner = game.winner === "white" ? "White" : "Black";
    return `Checkmate! ${winner} wins.`;
  }
  if (game.outcome === "stalemate") return "Stalemate \u2014 draw.";
  const mover = game.turn === "white" ? "White" : "Black";
  return game.inCheck ? `${mover} to move \u2014 check!` : `${mover} to move.`;
}
function renderStatus(element, text) {
  element.textContent = text;
}
function renderVersion(element, version) {
  element.textContent = version === null ? "" : `v ${version}`;
}
var EVAL_GRAPH_HEIGHT = 36;
var EVAL_GRAPH_PLOT_TOP = 3;
var EVAL_GRAPH_PLOT_BOTTOM = 33;
var EVAL_GRAPH_STEP = 10;
var EVAL_GRAPH_DOT_OFFSET = 5;
var EVAL_GRAPH_MAX = 1200;
var EVAL_GRAPH_MIN_DOMAIN = 200;
function renderEvalGraph(element, _doc, points) {
  const scored = points.map((value, index) => ({ value, index })).filter((point) => point.value !== null);
  if (scored.length === 0) {
    element.innerHTML = "";
    return;
  }
  const width = (points.length - 1) * EVAL_GRAPH_STEP + EVAL_GRAPH_DOT_OFFSET * 2;
  const maxAbs = Math.max(...scored.map((point) => Math.abs(point.value)));
  const domain = Math.min(EVAL_GRAPH_MAX, Math.max(EVAL_GRAPH_MIN_DOMAIN, maxAbs));
  const mid = (EVAL_GRAPH_PLOT_TOP + EVAL_GRAPH_PLOT_BOTTOM) / 2;
  const scale = (EVAL_GRAPH_PLOT_BOTTOM - EVAL_GRAPH_PLOT_TOP) / 2 / domain;
  const x = (i) => (i * EVAL_GRAPH_STEP + EVAL_GRAPH_DOT_OFFSET).toFixed(1);
  const y = (value) => (mid - value * scale).toFixed(1);
  let svg = `<svg width="${width}" height="${EVAL_GRAPH_HEIGHT}" role="img" aria-label="Evaluation graph">`;
  svg += `<rect x="0.5" y="0.5" width="${width - 1}" height="${EVAL_GRAPH_HEIGHT - 1}" fill="none" stroke="#555" stroke-width="1"/>`;
  svg += `<line x1="0" y1="${mid}" x2="${width}" y2="${mid}" stroke="#666" stroke-width="0.5"/>`;
  const runs = [];
  let current = [];
  for (const point of scored) {
    const previous = current.length === 0 ? void 0 : current[current.length - 1];
    if (previous !== void 0 && point.index !== previous.index + 1) {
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
function renderEngineHints(element, doc, hints) {
  element.innerHTML = "";
  const rows = [
    ["engine-hint stockfish-hint", hints.stockfish],
    ["engine-hint maia-hint", hints.maia],
    ["engine-hint coach-hint", hints.coach ?? null]
  ];
  for (const [className, text] of rows) {
    if (text === null) continue;
    const row = doc.createElement("div");
    row.className = className;
    row.textContent = text;
    element.appendChild(row);
  }
}
function renderCapturedRow(doc, side, captured, score) {
  const row = doc.createElement("div");
  row.className = `captured ${side}`;
  const label = doc.createElement("span");
  label.className = "captured-label";
  label.textContent = `${side === "white" ? "White" : "Black"} captured`;
  row.appendChild(label);
  const victimColor = side === "white" ? "black" : "white";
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
function renderCaptured(element, doc, summary) {
  element.innerHTML = "";
  element.appendChild(renderCapturedRow(doc, "white", summary.white, summary.whiteScore));
  element.appendChild(renderCapturedRow(doc, "black", summary.black, summary.blackScore));
  const lead = doc.createElement("div");
  lead.className = "lead";
  lead.textContent = summary.lead > 0 ? `White +${summary.lead}` : summary.lead < 0 ? `Black +${-summary.lead}` : "Even";
  element.appendChild(lead);
}
function renderBoard(board, container2, doc, options) {
  container2.innerHTML = "";
  const kept = container2.className.split(" ").filter((name) => name !== "" && name !== "roomy");
  if (options?.control === null || options?.control === void 0) kept.push("roomy");
  container2.className = kept.join(" ");
  const flipped = options?.orientation === "black";
  const rows = Array.from({ length: BOARD_SIZE }, (_, row) => flipped ? BOARD_SIZE - 1 - row : row);
  const files = Array.from(
    { length: BOARD_SIZE },
    (_, file) => flipped ? BOARD_SIZE - 1 - file : file
  );
  const flights = /* @__PURE__ */ new Map();
  for (const flight of options?.animation ?? []) {
    flights.set(`${flight.toFile},${flight.toRow}`, flight);
  }
  const hanging = new Set(options?.hanging ?? []);
  const overloaded = new Set(options?.overloaded ?? []);
  const diffGain = new Set(options?.diff?.gain ?? []);
  const diffLost = new Set(options?.diff?.lost ?? []);
  const diffThreats = new Set(options?.diff?.threats ?? []);
  const lastMoveSquares = /* @__PURE__ */ new Set();
  for (const move of options?.lastMove ?? []) {
    lastMoveSquares.add(`${move.fromFile},${move.fromRow}`);
    lastMoveSquares.add(`${move.toFile},${move.toRow}`);
  }
  const squareRect = container2.getBoundingClientRect?.();
  const squareWidth = squareRect === void 0 || squareRect === null ? null : squareRect.width / BOARD_SIZE;
  const squareHeight = squareRect === void 0 || squareRect === null ? null : squareRect.height / BOARD_SIZE;
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
    const row = rows[rowIndex];
    for (let fileIndex = 0; fileIndex < files.length; fileIndex++) {
      const file = files[fileIndex];
      const square = doc.createElement("div");
      const classes = [`square ${isLightSquare(file, row) ? "light" : "dark"}`];
      if (isSelected(options?.selected, file, row)) classes.push("selected");
      if (isLegalTarget(options?.legalTargets, file, row)) classes.push("legal-move");
      if (isSelected(options?.check, file, row)) classes.push("check");
      const name = squareName(file, row);
      if (hanging.has(name)) classes.push("hanging");
      if (overloaded.has(name)) classes.push("overloaded");
      if (diffGain.has(name)) classes.push("diff-gain");
      if (diffLost.has(name)) classes.push("diff-lost");
      if (diffThreats.has(name)) classes.push("diff-threat");
      if (lastMoveSquares.has(`${file},${row}`)) classes.push("last-move");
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
        const flight = flights.get(`${file},${row}`);
        if (flight !== void 0 && squareWidth !== null && squareHeight !== null) {
          const dx = (flight.fromFile - file) * squareWidth;
          const dy = (flight.fromRow - row) * squareHeight;
          glyph.animate?.(
            [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }],
            { duration: 180, easing: "ease-out" }
          );
        }
      }
      if (options?.onSquareClick !== void 0) {
        const clickedFile = file;
        const clickedRow = row;
        square.addEventListener("click", () => options.onSquareClick(clickedFile, clickedRow));
      }
      if (options?.onSquareHover !== void 0) {
        const hoveredFile = file;
        const hoveredRow = row;
        square.addEventListener("mouseenter", () => options.onSquareHover(hoveredFile, hoveredRow));
      }
      container2.appendChild(square);
    }
  }
  const arrows = options?.arrows ?? [];
  if (arrows.length > 0) {
    const layer = doc.createElement("div");
    layer.className = "arrow-layer";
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
      line.style?.setProperty("--angle", `${Math.atan2(y2 - y1, x2 - x1) * 180 / Math.PI}deg`);
      layer.appendChild(line);
    }
    container2.appendChild(layer);
  }
}
function centerPercent(file, row, flipped) {
  const displayFile = flipped ? BOARD_SIZE - 1 - file : file;
  const displayRow = flipped ? BOARD_SIZE - 1 - row : row;
  return [(displayFile + 0.5) / BOARD_SIZE * 100, (displayRow + 0.5) / BOARD_SIZE * 100];
}

// src/client_game.ts
function startClientGame(container2, doc, options) {
  if (options.initial.analysis == null) {
    throw new Error("thin client needs a server analysis payload to render");
  }
  const storedPrefs = options.viewStorage ? loadViewPrefs(options.viewStorage) : null;
  let game = { ...options.initial.state, ...storedPrefs ?? {} };
  let analysis = options.initial.analysis;
  let selected = null;
  let hoverKey = null;
  const viewStorage = options.viewStorage ?? null;
  const persistPrefs = () => {
    if (viewStorage) saveViewPrefs(viewStorage, viewPrefsOf(game));
  };
  const adoptAnswer = (answer) => {
    if (answer === null || answer.analysis == null) {
      console.warn("server action failed; keeping the last known position");
      return false;
    }
    game = { ...answer.state, ...viewPrefsOf(game) };
    analysis = answer.analysis;
    selected = null;
    hoverKey = null;
    return true;
  };
  const sender = options.sender;
  const engineFor = (kind) => kind === "classic" ? null : options?.createEngine?.(kind) ?? null;
  const selectedSquare = () => selected === null ? null : algebraic(selected.file, selected.row);
  const legalTargets = () => {
    const from = selectedSquare();
    if (from === null || game.status !== "playing") return [];
    return analysis.moves.filter((move) => move.from === from).map((move) => parseSquare(move.to));
  };
  const isLegalTarget2 = (file, row) => legalTargets().some((move) => move.file === file && move.row === row);
  let computerTimer;
  const singleRetries = /* @__PURE__ */ new Set();
  const commitComputerReply = (move) => {
    if (move === null) {
      if (!singleRetries.has(analysis.fen)) {
        singleRetries.add(analysis.fen);
        game = markEnginesUnavailable(game);
        render();
        computerTimer = setTimeout(() => {
          computerTimer = void 0;
          scheduleComputerMove();
        }, 3e3);
        return;
      }
      game = markEnginesUnavailable(game);
      render();
      return;
    }
    void sender({
      type: "move",
      from: algebraic(move.fromFile, move.fromRow),
      to: algebraic(move.toFile, move.toRow)
    }).then((answer) => {
      if (!adoptAnswer(answer)) return;
      render();
      game = { ...game, animation: null };
      refreshHints();
    });
  };
  const scheduleEngineMove = (engine) => {
    if (computerTimer !== void 0) {
      clearTimeout(computerTimer);
      computerTimer = void 0;
    }
    engine.stop();
    const fen = analysis.fen;
    const pending = game;
    computerTimer = setTimeout(
      () => {
        computerTimer = void 0;
        void engineComputerMove(pending, engine).then((move) => {
          if (analysis.fen !== fen) return;
          commitComputerReply(move);
        });
      },
      options?.computerDelayMs ?? 400
    );
  };
  const scheduleComputerMove = () => {
    if (computerTimer !== void 0) {
      clearTimeout(computerTimer);
      computerTimer = void 0;
    }
    if (game.mode === "vs-computer" && game.turn !== game.humanColor && game.status === "playing") {
      if (game.opponent === "classic") {
        void sender({ type: "computerMove" }).then((answer) => {
          if (!adoptAnswer(answer)) return;
          render();
          game = { ...game, animation: null };
          refreshHints();
        });
        return;
      }
      const engine = engineFor(game.opponent);
      if (engine !== null) {
        scheduleEngineMove(engine);
      }
    }
  };
  let coachFlight = null;
  const refreshCoach = () => {
    if (!game.showCoachHints || game.status !== "playing") return;
    const fen = analysis.fen;
    if (game.coachFen === fen && game.coachAdvice !== null) return;
    if (coachFlight === fen) return;
    coachFlight = fen;
    const request = coachRequestFor(
      fen,
      game.turn === "white" ? "w" : "b",
      game.lastMoveSan,
      game.stockfishHint,
      game.maiaHint
    );
    void fetchCoachAdvice(request).then((text) => {
      if (coachFlight === fen) coachFlight = null;
      if (text === null) return;
      if (analysis.fen !== fen) return;
      game = { ...game, coachAdvice: text, coachFen: fen, animation: null };
      render();
    });
  };
  const hintCache = /* @__PURE__ */ new Map();
  const inflightHints = /* @__PURE__ */ new Map();
  const hintKey = (fen) => `${fen}|L${game.aiLevel}|M${game.maiaRating}`;
  const hintFlightKey = (fen) => `${hintKey(fen)}|S${game.showStockfishHints ? 1 : 0}|H${game.showMaiaHints ? 1 : 0}`;
  const refreshHints = () => {
    if (!game.showStockfishHints && !game.showMaiaHints) {
      refreshCoach();
      return;
    }
    if (game.status !== "playing") return;
    const fen = analysis.fen;
    if (game.hintFen === fen) return;
    const key = hintKey(fen);
    const cached = hintCache.get(key);
    if (cached !== void 0 && (!game.showStockfishHints || cached.stockfishHint !== null) && (!game.showMaiaHints || cached.maiaHint !== null)) {
      game = {
        ...game,
        stockfishHint: cached.stockfishHint,
        maiaHint: cached.maiaHint,
        hintEval: cached.hintEval,
        whiteVerdict: cached.whiteVerdict,
        blackVerdict: cached.blackVerdict,
        hintFen: fen,
        animation: null
      };
      render();
      refreshCoach();
      return;
    }
    let deps;
    try {
      deps = {
        stockfish: game.showStockfishHints ? engineFor("stockfish") : null,
        maia: game.showMaiaHints ? engineFor("maia") : null
      };
    } catch (error) {
      console.error("engine hint setup failed", error);
      game = markEnginesUnavailable(game);
      render();
      refreshCoach();
      return;
    }
    if (deps.stockfish === null && deps.maia === null) return;
    game = placeholderHints(game);
    render();
    const pending = game;
    const moves = analysis.moves;
    const flightKey = hintFlightKey(fen);
    let request = inflightHints.get(flightKey);
    if (request === void 0) {
      const onProgress = (depthSeen, depthTarget) => {
        if (analysis.fen !== fen || game.hintFen === fen) return;
        game = { ...game, stockfishHint: analyzingProgress(depthSeen, depthTarget), animation: null };
        render();
      };
      request = refreshEngineHints(pending, moves, deps, onProgress);
      inflightHints.set(flightKey, request);
      const settle = () => {
        if (inflightHints.get(flightKey) === request) inflightHints.delete(flightKey);
      };
      void request.then(
        (next) => {
          settle();
          if (next.hintFen === fen) {
            hintCache.set(key, {
              stockfishHint: next.stockfishHint,
              maiaHint: next.maiaHint,
              hintEval: next.hintEval,
              whiteVerdict: next.whiteVerdict,
              blackVerdict: next.blackVerdict
            });
          }
        },
        () => {
          settle();
        }
      );
    }
    void request.then(
      (next) => {
        if (next.hintFen !== fen || analysis.fen !== fen) return;
        game = {
          ...game,
          stockfishHint: next.stockfishHint,
          maiaHint: next.maiaHint,
          hintFen: next.hintFen,
          hintEval: next.hintEval,
          whiteVerdict: next.whiteVerdict,
          blackVerdict: next.blackVerdict,
          animation: null
        };
        render();
        refreshCoach();
      },
      (error) => {
        console.error("engine hint refresh failed", error);
        if (analysis.fen !== fen) return;
        game = markEnginesUnavailable(game);
        render();
        refreshCoach();
      }
    );
  };
  const render = () => {
    const checkedKing = game.inCheck ? findKing(game.board, game.turn) : null;
    const perspective = game.mode === "vs-computer" ? game.humanColor : game.turn;
    const enemy = perspective === "white" ? "black" : "white";
    const counts = !game.hints ? null : game.smartHints ? analysis.counts[perspective] : analysis.rawCounts[perspective];
    const arrows = [];
    if (game.showPins) {
      for (const pin of analysis.pins) {
        arrows.push({
          from: pin.pinner,
          to: pin.target,
          kind: pin.absolute ? "pin-absolute" : "pin-relative"
        });
      }
    }
    if (game.showThreats) {
      for (const threat of analysis.threatArrows[enemy]) {
        arrows.push({ from: threat.from, to: threat.to, kind: "threat" });
      }
    }
    const hover = hoverKey === null ? null : analysis.hover[hoverKey] ?? null;
    if (hover !== null) {
      for (const line of hover.opened) {
        arrows.push({ from: line.from, to: line.to, kind: "line-opened" });
      }
      for (const line of hover.closed) {
        arrows.push({ from: line.from, to: line.to, kind: "line-closed" });
      }
    }
    const targets = legalTargets();
    renderBoard(game.board, container2, doc, {
      selected,
      legalTargets: targets,
      check: checkedKing,
      orientation: game.orientation,
      animation: game.animation,
      lastMove: game.lastMove,
      control: counts,
      arrows,
      hanging: game.showHanging ? analysis.hanging[perspective] : [],
      overloaded: game.showOverload ? analysis.overload[perspective].map((o) => o.piece) : [],
      diff: hover === null ? null : {
        gain: [...hover.gain],
        lost: [...hover.lost],
        threats: [...hover.threats]
      },
      onSquareClick(file, row) {
        if (selected !== null && targets.some((move) => move.file === file && move.row === row)) {
          const from = algebraic(selected.file, selected.row);
          void sender({ type: "move", from, to: algebraic(file, row) }).then((answer) => {
            if (!adoptAnswer(answer)) return;
            render();
            game = { ...game, animation: null };
            scheduleComputerMove();
            refreshHints();
          });
          return;
        }
        const piece = game.board[row]?.[file] ?? null;
        if (selected !== null && selected.file === file && selected.row === row) {
          selected = null;
        } else if (piece !== null && piece.color === game.turn && game.status === "playing") {
          selected = { file, row };
        } else {
          selected = null;
        }
        hoverKey = null;
        render();
      },
      onSquareHover(file, row) {
        if (selected === null || game.status !== "playing") {
          if (hoverKey !== null) {
            hoverKey = null;
            render();
          }
          return;
        }
        if (!targets.some((move) => move.file === file && move.row === row)) {
          if (hoverKey !== null) {
            hoverKey = null;
            render();
          }
          return;
        }
        const key = `${algebraic(selected.file, selected.row)}${algebraic(file, row)}`;
        const next = key in analysis.hover ? key : null;
        if (next !== hoverKey) {
          hoverKey = next;
          render();
        }
      }
    });
    if (options?.statusElement) {
      renderStatus(
        options.statusElement,
        statusText({
          outcome: game.status,
          winner: game.winner,
          turn: game.turn,
          inCheck: game.inCheck
        })
      );
    }
    if (options?.capturedElement) {
      renderCaptured(options.capturedElement, doc, analysis.captured);
    }
    if (options?.undoElement) {
      options.undoElement.disabled = game.past.length === 0;
    }
    if (options?.redoElement) {
      options.redoElement.disabled = game.future.length === 0;
    }
    if (options?.engineGraphElement) {
      renderEvalGraph(
        options.engineGraphElement,
        doc,
        game.showStockfishHints ? evalGraphPoints(game) : []
      );
    }
    if (options?.engineHintsElement) {
      renderEngineHints(
        options.engineHintsElement,
        doc,
        game.showStockfishHints || game.showMaiaHints || game.showCoachHints ? {
          stockfish: game.showStockfishHints ? game.stockfishHint : null,
          maia: game.showMaiaHints ? game.maiaHint : null,
          coach: game.showCoachHints ? game.coachAdvice : null
        } : { stockfish: null, maia: null, coach: null }
      );
    }
    if (options?.autoFlipElement) {
      options.autoFlipElement.checked = game.autoFlip;
    }
    if (options?.hintsElement) {
      options.hintsElement.checked = game.hints;
    }
    if (options?.smartHintsElement) {
      options.smartHintsElement.checked = game.smartHints;
    }
    if (options?.pinsElement) {
      options.pinsElement.checked = game.showPins;
    }
    if (options?.hangingElement) {
      options.hangingElement.checked = game.showHanging;
    }
    if (options?.threatsElement) {
      options.threatsElement.checked = game.showThreats;
    }
    if (options?.overloadElement) {
      options.overloadElement.checked = game.showOverload;
    }
  };
  const syncModeElement = () => {
    if (options?.modeElement) {
      options.modeElement.value = game.mode === "two-player" ? "two-player" : game.humanColor;
    }
  };
  const syncLevelElement = () => {
    if (options?.levelElement) {
      options.levelElement.value = String(game.aiLevel);
    }
  };
  const syncEngineElement = () => {
    if (options?.engineElement) {
      options.engineElement.value = game.opponent;
    }
  };
  const syncRatingElement = () => {
    if (options?.ratingElement) {
      options.ratingElement.value = String(game.maiaRating);
    }
  };
  const syncEngineHintToggles = () => {
    if (options?.sfHintsElement) {
      options.sfHintsElement.checked = game.showStockfishHints;
    }
    if (options?.maiaHintsElement) {
      options.maiaHintsElement.checked = game.showMaiaHints;
    }
    if (options?.coachHintsElement) {
      options.coachHintsElement.checked = game.showCoachHints;
    }
  };
  const screens = {
    menu: options?.menuScreenElement,
    setup: options?.setupScreenElement,
    settings: options?.settingsScreenElement,
    about: options?.aboutScreenElement,
    game: options?.gameScreenElement
  };
  const hasScreens = Object.values(screens).some((el) => el !== null && el !== void 0);
  const showScreen = (name) => {
    if (!hasScreens) return;
    for (const [key, element] of Object.entries(screens)) {
      element?.style?.setProperty("display", key === name ? "block" : "none");
    }
  };
  const setToggle = (patch) => {
    game = { ...game, ...patch };
    persistPrefs();
    render();
  };
  if (options?.hintsElement) {
    const checkbox = options.hintsElement;
    checkbox.addEventListener("change", () => {
      setToggle({ hints: checkbox.checked === true });
    });
  }
  const layerToggles = [
    [options?.smartHintsElement, (on) => ({ smartHints: on })],
    [options?.pinsElement, (on) => ({ showPins: on })],
    [options?.hangingElement, (on) => ({ showHanging: on })],
    [options?.threatsElement, (on) => ({ showThreats: on })],
    [options?.overloadElement, (on) => ({ showOverload: on })]
  ];
  for (const [element, patch] of layerToggles) {
    if (element === null || element === void 0) continue;
    const checkbox = element;
    checkbox.addEventListener("change", () => {
      setToggle(patch(checkbox.checked === true));
    });
  }
  if (options?.flipElement) {
    const button = options.flipElement;
    button.addEventListener("click", () => {
      game = {
        ...game,
        orientation: game.orientation === "white" ? "black" : "white"
      };
      persistPrefs();
      render();
    });
  }
  if (options?.autoFlipElement) {
    const checkbox = options.autoFlipElement;
    checkbox.addEventListener("change", () => {
      const autoFlip = checkbox.checked === true;
      game = {
        ...game,
        autoFlip,
        orientation: autoFlip ? game.turn : game.orientation
      };
      persistPrefs();
      render();
    });
  }
  if (options?.setupButtonElement) {
    const button = options.setupButtonElement;
    button.addEventListener("click", () => showScreen("setup"));
  }
  if (options?.continueButtonElement) {
    const button = options.continueButtonElement;
    button.addEventListener("click", () => showScreen("game"));
  }
  if (options?.settingsButtonElement) {
    const button = options.settingsButtonElement;
    button.addEventListener("click", () => showScreen("settings"));
  }
  if (options?.aboutButtonElement) {
    const button = options.aboutButtonElement;
    button.addEventListener("click", () => showScreen("about"));
  }
  for (const button of options?.backToMenuElements ?? []) {
    button.addEventListener("click", () => showScreen("menu"));
  }
  if (options?.undoElement) {
    const button = options.undoElement;
    button.addEventListener("click", () => {
      void (async () => {
        let answer = await sender({ type: "undo" });
        while (answer !== null && answer.analysis != null && answer.state.mode === "vs-computer" && answer.state.status === "playing" && answer.state.turn !== answer.state.humanColor && answer.state.past.length > 0) {
          answer = await sender({ type: "undo" });
        }
        if (!adoptAnswer(answer)) return;
        options?.stopEngines?.();
        render();
        refreshHints();
      })();
    });
  }
  if (options?.redoElement) {
    const button = options.redoElement;
    button.addEventListener("click", () => {
      void sender({ type: "redo" }).then((answer) => {
        if (!adoptAnswer(answer)) return;
        options?.stopEngines?.();
        render();
        scheduleComputerMove();
        refreshHints();
      });
    });
  }
  render();
  syncModeElement();
  syncLevelElement();
  syncEngineElement();
  syncRatingElement();
  syncEngineHintToggles();
  showScreen("menu");
  if (options?.levelElement) {
    const select = options.levelElement;
    select.addEventListener("change", () => {
      game = { ...game, aiLevel: parseEngineLevel(Number(select.value)) };
      render();
      void sender({ type: "settings", patch: { aiLevel: game.aiLevel } });
    });
  }
  if (options?.newGameElement) {
    const button = options.newGameElement;
    button.addEventListener("click", () => {
      const selection = options.modeElement?.value;
      const humanColor = selection === "black" ? "black" : "white";
      const mode = selection === "two-player" || selection === void 0 ? "two-player" : "vs-computer";
      void sender({
        type: "newGame",
        mode,
        humanColor,
        aiLevel: parseEngineLevel(Number(options.levelElement?.value)),
        opponent: options?.engineElement ? parseOpponentKind(options.engineElement.value) : game.opponent,
        maiaRating: options?.ratingElement ? parseMaiaRating(options.ratingElement.value) : game.maiaRating
      }).then((answer) => {
        if (!adoptAnswer(answer)) return;
        options?.stopEngines?.();
        render();
        syncModeElement();
        syncLevelElement();
        syncEngineElement();
        syncRatingElement();
        showScreen("game");
        scheduleComputerMove();
        refreshHints();
      });
    });
  }
  if (options?.engineElement) {
    const select = options.engineElement;
    select.addEventListener("change", () => {
      options?.stopEngines?.();
      game = {
        ...game,
        opponent: parseOpponentKind(select.value),
        stockfishHint: null,
        maiaHint: null,
        hintFen: null
      };
      render();
      void sender({ type: "settings", patch: { opponent: game.opponent } });
      scheduleComputerMove();
      refreshHints();
    });
  }
  if (options?.ratingElement) {
    const select = options.ratingElement;
    select.addEventListener("change", () => {
      game = { ...game, maiaRating: parseMaiaRating(select.value), hintFen: null };
      render();
      void sender({ type: "settings", patch: { maiaRating: game.maiaRating } });
      refreshHints();
    });
  }
  const hintToggles = [
    [options?.sfHintsElement, (on) => ({ showStockfishHints: on })],
    [options?.maiaHintsElement, (on) => ({ showMaiaHints: on })]
  ];
  for (const [element, patch] of hintToggles) {
    if (element === null || element === void 0) continue;
    const checkbox = element;
    checkbox.addEventListener("change", () => {
      const on = checkbox.checked === true;
      game = {
        ...game,
        ...patch(on),
        stockfishHint: on ? game.stockfishHint : null,
        maiaHint: on ? game.maiaHint : null,
        hintFen: null
      };
      persistPrefs();
      render();
      refreshHints();
    });
  }
  if (options?.coachHintsElement) {
    const checkbox = options.coachHintsElement;
    checkbox.addEventListener("change", () => {
      const on = checkbox.checked === true;
      game = {
        ...game,
        showCoachHints: on,
        coachAdvice: on ? game.coachAdvice : null,
        coachFen: on ? game.coachFen : null
      };
      persistPrefs();
      render();
      refreshCoach();
    });
  }
  scheduleComputerMove();
  refreshHints();
  const stop = () => {
    if (computerTimer !== void 0) {
      clearTimeout(computerTimer);
      computerTimer = void 0;
    }
  };
  if (options?.getVersion && options?.onNewVersion && options?.pollIntervalMs) {
    const versionElement = options?.versionElement ?? null;
    const stopWatching = watchForUpdates({
      getVersion: options.getVersion,
      onNewVersion: options.onNewVersion,
      onVersion: versionElement ? (version) => renderVersion(versionElement, version) : void 0,
      pollIntervalMs: options.pollIntervalMs
    });
    return () => {
      stop();
      stopWatching();
    };
  }
  return stop;
}

// src/engines/protocol.ts
function isEngineWorkerResponse(value) {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value;
  if (typeof candidate.id !== "number") return false;
  if (candidate.ok === true) return "result" in candidate;
  if (candidate.ok === false) return typeof candidate.error === "string";
  return false;
}

// src/engines/runner.ts
function wrapBrowserWorker(worker) {
  const port = {
    onmessage: null,
    postMessage: (message) => worker.postMessage(message),
    terminate: () => worker.terminate()
  };
  worker.onmessage = (event) => {
    port.onmessage?.(event.data);
  };
  return port;
}
var PortEngine = class {
  constructor(port, kind, options) {
    this.nextId = 0;
    this.pending = /* @__PURE__ */ new Map();
    this.disposed = false;
    this.port = port;
    this.kind = kind;
    this.timeoutMs = options?.timeoutMs ?? 12e4;
    port.onmessage = (message) => this.handleMessage(message);
  }
  bestMove(fen, limits) {
    return this.request("bestMove", fen, limits);
  }
  analyse(fen, limits) {
    return this.request("analyse", fen, limits);
  }
  stop() {
    if (this.disposed) return;
    this.port.postMessage({ id: 0, kind: "stop", fen: "" });
    this.rejectAll(new EngineCancelledError("stopped"));
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.rejectAll(new EngineCancelledError("disposed"));
    this.port.onmessage = null;
    this.port.terminate();
  }
  request(kind, fen, limits) {
    if (this.disposed) return Promise.reject(new EngineCancelledError("disposed"));
    const id = ++this.nextId;
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => {
      resolve = res;
      reject = rej;
    });
    const timer = setTimeout(() => {
      if (this.pending.delete(id)) {
        reject(new EngineTimeoutError(kind, this.timeoutMs));
      }
    }, this.timeoutMs);
    const settle = (fn) => {
      clearTimeout(timer);
      fn();
    };
    this.pending.set(id, {
      resolve: (value) => settle(() => resolve(value)),
      reject: (reason) => settle(() => reject(reason)),
      timer
    });
    this.port.postMessage({ id, kind, fen, limits });
    return promise;
  }
  handleMessage(message) {
    if (!isEngineWorkerResponse(message)) return;
    const pending = this.pending.get(message.id);
    if (pending === void 0) return;
    this.pending.delete(message.id);
    if (message.ok) {
      pending.resolve(message.result);
    } else {
      pending.reject(new Error(message.error));
    }
  }
  rejectAll(reason) {
    for (const [, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.reject(reason);
    }
    this.pending.clear();
  }
};

// src/main.ts
var boardElement = document.getElementById("board");
if (boardElement === null) {
  throw new Error("Missing #board element");
}
var container = boardElement;
function getStorage() {
  try {
    return localStorage;
  } catch {
    return void 0;
  }
}
var engines = /* @__PURE__ */ new Map();
function createEngine(kind) {
  if (kind === "classic") return null;
  const cached = engines.get(kind);
  if (cached !== void 0) return cached;
  const engine = kind === "stockfish" ? new StockfishEngine(
    wrapUciWorker(new Worker("/stockfish/stockfish-19-lite-single.js"))
  ) : new PortEngine(
    // Module worker: onnxruntime-web loads its WASM glue with a
    // dynamic import(), which classic workers cannot run.
    wrapBrowserWorker(new Worker("/js/workers/maia-engine.js", { type: "module" })),
    "maia"
  );
  engines.set(kind, engine);
  return engine;
}
function stopEngines() {
  for (const engine of engines.values()) {
    try {
      engine.stop();
    } catch {
    }
  }
}
function showOffline() {
  container.textContent = "";
  const notice = document.createElement("p");
  notice.id = "server-offline";
  notice.textContent = "Servern svarar inte. Partiet ligger kvar p\xE5 servern \u2014 f\xF6rs\xF6ker ansluta igen\u2026";
  container.appendChild(notice);
}
async function boot() {
  const storage = getStorage();
  let session = null;
  try {
    session = storage ? await ensureServerSession(fetch, storage) : null;
  } catch {
    session = null;
  }
  if (session === null || session.analysis == null) {
    showOffline();
    setTimeout(() => void boot(), 5e3);
    return;
  }
  const sessionId = session.id;
  startClientGame(container, document, {
    sender: async (action) => postSessionAction(fetch, sessionId, action),
    initial: session,
    viewStorage: storage,
    statusElement: document.getElementById("status"),
    capturedElement: document.getElementById("captured"),
    newGameElement: document.getElementById("new-game"),
    flipElement: document.getElementById("flip-board"),
    undoElement: document.getElementById("undo"),
    redoElement: document.getElementById("redo"),
    autoFlipElement: document.getElementById("auto-flip"),
    hintsElement: document.getElementById("hints"),
    smartHintsElement: document.getElementById("smart-hints"),
    pinsElement: document.getElementById("pins"),
    hangingElement: document.getElementById("hanging"),
    threatsElement: document.getElementById("threats"),
    overloadElement: document.getElementById("overload"),
    levelElement: document.getElementById("ai-level"),
    modeElement: document.getElementById("game-mode"),
    engineElement: document.getElementById("engine"),
    ratingElement: document.getElementById("maia-rating"),
    sfHintsElement: document.getElementById("sf-hints"),
    maiaHintsElement: document.getElementById("maia-hints"),
    coachHintsElement: document.getElementById("coach-hints"),
    engineHintsElement: document.getElementById("engine-hints"),
    engineGraphElement: document.getElementById("eval-graph"),
    menuScreenElement: document.getElementById("screen-menu"),
    setupScreenElement: document.getElementById("screen-setup"),
    settingsScreenElement: document.getElementById("screen-settings"),
    aboutScreenElement: document.getElementById("screen-about"),
    gameScreenElement: document.getElementById("screen-game"),
    setupButtonElement: document.getElementById("goto-setup"),
    continueButtonElement: document.getElementById("goto-game"),
    settingsButtonElement: document.getElementById("goto-settings"),
    aboutButtonElement: document.getElementById("goto-about"),
    backToMenuElements: [
      document.getElementById("game-menu"),
      document.getElementById("setup-menu"),
      document.getElementById("settings-menu"),
      document.getElementById("about-menu")
    ].filter((el) => el !== null),
    createEngine,
    stopEngines,
    versionElement: document.getElementById("client-version"),
    pollIntervalMs: 5e3,
    getVersion: async () => {
      try {
        return await fetchVersion();
      } catch (error) {
        console.warn("version poll failed", error);
        throw error;
      }
    },
    onNewVersion: () => {
      console.info("new client version available; reloading");
      location.reload();
    }
  });
}
void boot();
