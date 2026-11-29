// REQ: coach_teacher - position facts for the coach prompt, derived from
// the authoritative state plus the cached render payload and the engine
// analyses. Everything returned is plain JSON (algebraic squares, English
// SAN); server/coach.js turns it into Swedish prompt text. The analysis
// module is only read here, never changed.
function squareName(file, row) {
  return `${"abcdefgh"[file]}${8 - row}`;
}

function parseUciMove(uci) {
  return { from: uci.slice(0, 2), to: uci.slice(2, 4) };
}

function uciToCoords(uci) {
  const { from, to } = parseUciMove(uci);
  return {
    fromFile: from.charCodeAt(0) - "a".charCodeAt(0),
    fromRow: 8 - Number(from[1]),
    toFile: to.charCodeAt(0) - "a".charCodeAt(0),
    toRow: 8 - Number(to[1]),
  };
}

function coordsToMove(coords) {
  return {
    fromFile: coords.fromFile,
    fromRow: coords.fromRow,
    toFile: coords.toFile,
    toRow: coords.toRow,
  };
}

function pieceJson(piece) {
  return piece === null || piece === undefined ? null : { type: piece.type, color: piece.color };
}

// Mirror of the analysis castling-rights update: rights only ever shrink
// when the king moves or a corner rook is moved or captured.
function stepRights(rights, board, move) {
  if (rights === null || rights === undefined) return rights ?? null;
  const home = (color) => (color === "white" ? 7 : 0);
  const piece = board[move.fromRow][move.fromFile];
  const captured = board[move.toRow][move.toFile];
  const lost = (color, corner) =>
    (move.fromFile === corner && move.fromRow === home(color)) ||
    (move.toFile === corner && move.toRow === home(color));
  const clear = (color) =>
    (piece?.type === "king" && piece.color === color) ||
    (piece?.type === "rook" && piece.color === color && (lost(color, 0) || lost(color, 7))) ||
    (captured?.type === "rook" && captured.color === color && (lost(color, 0) || lost(color, 7)));
  if (piece?.color === "white" && clear("white") && clear("black")) {
    return { whiteKingside: false, whiteQueenside: false, blackKingside: false, blackQueenside: false };
  }
  return {
    whiteKingside: rights.whiteKingside && !clear("white"),
    whiteQueenside: rights.whiteQueenside && !clear("white"),
    blackKingside: rights.blackKingside && !clear("black"),
    blackQueenside: rights.blackQueenside && !clear("black"),
  };
}

// REQ: coach_teacher - history with from/to squares and moved pieces, so
// every move renders as "e4 (bonde e2→e4)". Snapshots store the position
// before each move; the move itself lives on the following state.
function describeHistory(state) {
  const past = state.past ?? [];
  const out = [];
  for (let i = 0; i < past.length; i++) {
    const san = past[i].lastMoveSan;
    if (san === null || san === undefined) continue;
    const raw = Array.isArray(past[i].lastMove) ? past[i].lastMove[0] : null;
    const before = i > 0 ? (past[i - 1].board ?? null) : null;
    const from =
      raw !== null ? squareName(raw.fromFile, raw.fromRow) : null;
    const to = raw !== null ? squareName(raw.toFile, raw.toRow) : null;
    const piece = raw !== null && before !== null ? pieceJson(before[raw.fromRow]?.[raw.fromFile] ?? null) : null;
    out.push({ san, from, to, piece });
  }
  const lastSan = state.lastMoveSan;
  if (lastSan !== null && lastSan !== undefined) {
    const raw = Array.isArray(state.lastMove) ? state.lastMove[0] : null;
    const before = past.length > 0 ? (past[past.length - 1].board ?? null) : null;
    const from = raw !== null ? squareName(raw.fromFile, raw.fromRow) : null;
    const to = raw !== null ? squareName(raw.toFile, raw.toRow) : null;
    const piece = raw !== null && before !== null ? pieceJson(before[raw.fromRow]?.[raw.fromFile] ?? null) : null;
    out.push({ san: lastSan, from, to, piece });
  }
  return out;
}

// Pieces with no effective defender of their own color (kings excluded:
// they are never captured). "Rg8 saknar skydd" comes from here.
function unprotectedSquares(modules, board) {
  const out = { white: [], black: [] };
  for (let row = 0; row < 8; row++) {
    for (let file = 0; file < 8; file++) {
      const piece = board[row][file];
      if (piece === null || piece === undefined || piece.type === "king") continue;
      if (modules.effective.effectiveAttackers(board, file, row, piece.color).length === 0) {
        out[piece.color].push(squareName(file, row));
      }
    }
  }
  return out;
}

// REQ: coach_teacher - what the best move attacks (enemy pieces on squares
// the mover newly controls) and protects (rescued pieces plus own pieces
// the mover newly defends), e.g. "Dh7 angriper oskyddat torn g8 och
// bonde g7".
function describeBestMove(modules, state, fen, best, bestSan, unprotected) {
  if (best === null || best === undefined) return null;
  const coords = uciToCoords(`${best.from}${best.to}`);
  const mover = state.turn;
  const victim = mover === "white" ? "black" : "white";
  const beforePiece = pieceJson(state.board[coords.fromRow]?.[coords.fromFile] ?? null);
  const captureTarget = state.board[coords.toRow]?.[coords.toFile] ?? null;
  const capture =
    captureTarget !== null && captureTarget.color === victim
      ? { type: captureTarget.type, color: captureTarget.color }
      : null;
  let facts = null;
  try {
    facts = modules.diff.diffMove(fen, best.from, best.to);
  } catch {
    facts = null;
  }
  let next = null;
  try {
    next = modules.model.applyMove(
      state.board,
      coords.fromFile,
      coords.fromRow,
      coords.toFile,
      coords.toRow,
      state.enPassantTarget,
      state.castlingRights,
    );
  } catch {
    next = null;
  }
  const attacks = [];
  const protects = [];
  let isCheck = false;
  let isMate = false;
  if (facts !== null) {
    isCheck = facts.isCheck;
    isMate = facts.isMate;
    if (next !== null) {
      const unprotectedSet = new Set([...(unprotected.white ?? []), ...(unprotected.black ?? [])]);
      for (const swing of facts.controlSwing) {
        if (swing.after !== mover) continue;
        const pos = modules.squares.parseSquare(swing.square);
        const occupant = next[pos.row]?.[pos.file] ?? null;
        if (occupant === null || occupant.color !== victim) continue;
        attacks.push({
          square: swing.square,
          type: occupant.type,
          color: occupant.color,
          unprotected: unprotectedSet.has(swing.square),
        });
      }
      for (const square of facts.rescued ?? []) {
        protects.push(square);
      }
      for (const swing of facts.controlSwing) {
        if (swing.after !== mover || swing.before === mover) continue;
        const pos = modules.squares.parseSquare(swing.square);
        const occupant = next[pos.row]?.[pos.file] ?? null;
        if (occupant === null || occupant.color !== mover) continue;
        if (!protects.includes(swing.square)) protects.push(swing.square);
      }
    }
  }
  return {
    san: bestSan ?? `${best.from}${best.to}`,
    from: best.from,
    to: best.to,
    piece: beforePiece,
    capture,
    attacks,
    protects,
    isCheck,
    isMate,
  };
}

// REQ: coach_teacher - resolve the engine's UCI best line to SAN with
// squares and pieces (up to three plies), so no LAN reaches the prompt.
function describeBestLine(modules, state, payload, best) {
  const pv = best?.pv ?? [];
  if (pv.length === 0) return [];
  const sansByUci = new Map(payload.moves.map((move) => [`${move.from}${move.to}`, move.san]));
  const out = [];
  let board = state.board;
  let enPassant = state.enPassantTarget;
  let rights = state.castlingRights;
  const mover = state.turn;
  for (let ply = 0; ply < Math.min(pv.length, 3); ply++) {
    const { from, to } = parseUciMove(pv[ply]);
    const coords = uciToCoords(`${from}${to}`);
    const move = coordsToMove(coords);
    const piece = pieceJson(board[coords.fromRow]?.[coords.fromFile] ?? null);
    let san = null;
    if (ply === 0) {
      san = sansByUci.get(`${from}${to}`) ?? null;
    }
    if (san === null) {
      const legal = modules.model.allLegalMoves(board, ply % 2 === 0 ? mover : other(mover), enPassant, rights);
      const match = legal.find(
        (candidate) =>
          candidate.fromFile === coords.fromFile &&
          candidate.fromRow === coords.fromRow &&
          candidate.toFile === coords.toFile &&
          candidate.toRow === coords.toRow,
      );
      if (!match) break;
      try {
        san = modules.san.toSan(board, match, enPassant, rights);
      } catch {
        break;
      }
    }
    out.push({ san, from, to, piece });
    const moved = board[coords.fromRow]?.[coords.fromFile] ?? null;
    const beforeBoard = board;
    try {
      board = modules.model.applyMove(board, coords.fromFile, coords.fromRow, coords.toFile, coords.toRow, enPassant, rights);
    } catch {
      break;
    }
    const doubled = moved?.type === "pawn" && Math.abs(coords.toRow - coords.fromRow) === 2;
    enPassant = doubled ? { file: coords.fromFile, row: (coords.fromRow + coords.toRow) / 2 } : null;
    rights = stepRights(rights, beforeBoard, move);
  }
  return out;
}

function other(color) {
  return color === "white" ? "black" : "white";
}

// REQ: coach_teacher - the whole prompt input: history, best move and
// line, Maia moves, recent positions (with corrected FENs) and position
// facts. Pure function of the position, the payload and the analyses.
function buildCoachFacts(modules, state, payload, current, pastEntries, recentAnalyses) {
  const sansByUci = new Map(payload.moves.map((move) => [`${move.from}${move.to}`, move.san]));
  const fen = modules.model.toFen(state.board, state.turn, state.castlingRights, state.enPassantTarget);
  const best = current.stockfish?.best ?? null;
  const bestUci = best === null || best === undefined ? null : `${best.from}${best.to}`;
  const bestSan = bestUci === null ? null : (sansByUci.get(bestUci) ?? bestUci);
  const unprotected = unprotectedSquares(modules, state.board);
  const bestDetail = describeBestMove(
    modules,
    state,
    fen,
    best,
    bestSan,
    unprotected,
  );
  const bestMove = best === null ? null : { san: bestSan, from: best.from, to: best.to };
  const bestLine = describeBestLine(
    modules,
    state,
    payload,
    current.stockfish?.lines?.[0] ?? null,
  );
  const maiaMoves = (current.maia?.probs ?? []).map((entry) => ({
    san: sansByUci.get(`${entry.from}${entry.to}`) ?? null,
    move: entry.move,
    from: entry.from,
    to: entry.to,
    probability: entry.probability,
  }));
  const past = state.past ?? [];
  const start = Math.max(0, past.length - 3);
  const recents = [];
  for (let i = start; i < past.length; i++) {
    const snap = past[i];
    const analysis = recentAnalyses[i - start];
    const raw = Array.isArray(snap.lastMove) ? snap.lastMove[0] : null;
    const before = i > 0 ? (past[i - 1].board ?? null) : null;
    recents.push({
      san: snap.lastMoveSan ?? pastEntries[i - start]?.san ?? null,
      from: raw !== null ? squareName(raw.fromFile, raw.fromRow) : null,
      to: raw !== null ? squareName(raw.toFile, raw.toRow) : null,
      piece:
        raw !== null && before !== null
          ? pieceJson(before[raw.fromRow]?.[raw.fromFile] ?? null)
          : null,
      analysis: analysis ?? null,
    });
  }
  return {
    fen,
    history: describeHistory(state),
    bestMove,
    bestLine,
    bestDetail,
    maiaMoves,
    recents,
    facts: {
      hanging: {
        white: [...(payload.hanging?.white ?? [])],
        black: [...(payload.hanging?.black ?? [])],
      },
      unprotected,
      pins: (payload.pins ?? []).map((pin) => ({
        pinned: pin.pinned,
        pinner: pin.pinner,
        target: pin.target,
        absolute: pin.absolute,
      })),
      threats: {
        white: (payload.threatArrows?.white ?? []).map((threat) => ({
          san: threat.san,
          from: threat.from,
          to: threat.to,
        })),
        black: (payload.threatArrows?.black ?? []).map((threat) => ({
          san: threat.san,
          from: threat.from,
          to: threat.to,
        })),
      },
      overload: {
        white: (payload.overload?.white ?? []).map((entry) => ({
          piece: entry.piece,
          defends: [...entry.defends],
        })),
        black: (payload.overload?.black ?? []).map((entry) => ({
          piece: entry.piece,
          defends: [...entry.defends],
        })),
      },
    },
  };
}

module.exports = { buildCoachFacts };
