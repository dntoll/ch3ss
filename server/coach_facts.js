// REQ: coach_feedback, coach_hint - position facts for the prompts, derived from
// the authoritative state plus the cached render payload and the engine
// analyses. Everything returned is plain JSON (algebraic squares, English
// SAN); server/coach.js turns it into Swedish prompt text. The analysis
// module is only read here, never changed.
const winPct = require("./win_percent.js");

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

// REQ: coach_feedback, coach_hint - history with from/to squares and moved pieces, so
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
    out.push(historyMove(san, raw, before));
  }
  const lastSan = state.lastMoveSan;
  if (lastSan !== null && lastSan !== undefined) {
    const raw = Array.isArray(state.lastMove) ? state.lastMove[0] : null;
    const before = past.length > 0 ? (past[past.length - 1].board ?? null) : null;
    out.push(historyMove(lastSan, raw, before));
  }
  return out;
}

// One history move with squares, moved piece and (if any) captured piece,
// read from the board before the move.
function historyMove(san, raw, before) {
  if (raw === null || raw === undefined) return { san, from: null, to: null, piece: null, captured: null };
  const moved = before !== null ? (before[raw.fromRow]?.[raw.fromFile] ?? null) : null;
  let target = before !== null ? (before[raw.toRow]?.[raw.toFile] ?? null) : null;
  if (target === null && moved?.type === "pawn" && raw.fromFile !== raw.toFile && before !== null) {
    target = before[raw.fromRow]?.[raw.toFile] ?? null; // en passant
  }
  return {
    san,
    from: squareName(raw.fromFile, raw.fromRow),
    to: squareName(raw.toFile, raw.toRow),
    piece: pieceJson(moved),
    captured: target !== null && moved !== null && target.color !== moved.color ? pieceJson(target) : null,
  };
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

// REQ: coach_hint - what the best move attacks (enemy pieces on squares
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
  const pieceAfter = (square) => {
    const pos = modules.squares.parseSquare(square);
    return next?.[pos.row]?.[pos.file] ?? null;
  };
  const allowed =
    facts !== null && next !== null
      ? threatsJson(modules, facts.newThreats, sanIndex(modules, next, victim, null, state.castlingRights))
      : null;
  return {
    san: bestSan ?? `${best.from}${best.to}`,
    from: best.from,
    to: best.to,
    piece: beforePiece,
    capture,
    captured: capture,
    attacks,
    protects,
    isCheck,
    isMate,
    gained: facts?.seeDelta ?? 0,
    createsPins: (facts?.createsPins ?? []).map((pin) => ({
      pinned: pin.pinned,
      pinner: pin.pinner,
      target: pin.target,
      absolute: pin.absolute,
    })),
    leftHanging: (facts?.becameHanging ?? []).filter((square) => pieceAfter(square)?.color === mover),
    allowed,
  };
}

// REQ: coach_hint - resolve the engine's UCI best line to SAN with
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
    const target = board[coords.toRow]?.[coords.toFile] ?? null;
    const captured = target !== null && piece !== null && target.color !== piece.color ? pieceJson(target) : null;
    out.push({ san, from, to, piece, captured });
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

// REQ: coach_feedback, coach_hint - UCI scores are from the side to move; the prompt
// promises White's perspective, so flip them when Black is to move.
function toWhiteScore(score, turn) {
  if (score === null || score === undefined) return null;
  if (turn !== "black") return { cp: score.cp, mate: score.mate ?? null };
  return {
    cp: score.cp === null || score.cp === undefined ? score.cp : -score.cp,
    mate: score.mate === null || score.mate === undefined ? null : -score.mate,
  };
}

function withWhiteScore(analysis, turn) {
  if (!analysis?.stockfish) return analysis ?? null;
  return {
    ...analysis,
    stockfish: { ...analysis.stockfish, score: toWhiteScore(analysis.stockfish.score, turn) },
  };
}

// Centipawns for comparing evaluations; mates count as a large edge.
function scoreCp(score) {
  if (score === null || score === undefined) return null;
  if (score.mate !== null && score.mate !== undefined) return score.mate > 0 ? 2000 : -2000;
  return Math.max(-2000, Math.min(2000, score.cp));
}

// SAN -> { san, from, to, piece } for every legal move of `color`, so
// threat SANs can be shown with piece names and squares.
function sanIndex(modules, board, color, enPassant, rights) {
  const index = new Map();
  let legal = [];
  try {
    legal = modules.model.allLegalMoves(board, color, enPassant, rights);
  } catch {
    return index;
  }
  for (const move of legal) {
    let san;
    try {
      san = modules.san.toSan(board, move, enPassant, rights);
    } catch {
      continue;
    }
    const piece = board[move.fromRow][move.fromFile];
    let target = board[move.toRow][move.toFile];
    // En passant: the captured pawn is beside the target square.
    if (target === null && piece?.type === "pawn" && move.fromFile !== move.toFile) {
      target = board[move.fromRow][move.toFile];
    }
    index.set(san, {
      san,
      from: squareName(move.fromFile, move.fromRow),
      to: squareName(move.toFile, move.toRow),
      piece: pieceJson(piece),
      captured: target !== null && target !== undefined && target.color !== piece?.color ? pieceJson(target) : null,
    });
  }
  return index;
}

// The indexed move for from/to (promotions share from/to; the first wins).
function byFromTo(index, from, to) {
  for (const move of index.values()) {
    if (move.from === from && move.to === to) return move;
  }
  return null;
}

function resolveSans(index, sans) {
  return (sans ?? []).map((san) => index.get(san) ?? { san, from: null, to: null, piece: null });
}

// Checks, winning captures (with the exchange gain in pawn units) and mates
// for `color` in the given position, resolved to moves with squares.
function threatsJson(modules, threats, index) {
  if (!threats) return null;
  return {
    mateIn1: resolveSans(index, threats.mateIn1),
    mateIn2: resolveSans(index, threats.mateIn2),
    captures: (threats.captures ?? [])
      .map((capture) => ({ ...(index.get(capture.san) ?? { san: capture.san }), gain: capture.see }))
      .sort((a, b) => b.gain - a.gain),
    checks: resolveSans(index, threats.checks),
  };
}

function materialJson(modules, board) {
  const values = modules.model.PIECE_VALUES ?? { queen: 9, rook: 5, bishop: 3, knight: 3, pawn: 1, king: 0 };
  const side = () => ({ total: 0, counts: { queen: 0, rook: 0, bishop: 0, knight: 0, pawn: 0 } });
  const out = { white: side(), black: side() };
  for (const row of board) {
    for (const piece of row) {
      if (piece === null || piece === undefined || piece.type === "king") continue;
      out[piece.color].total += values[piece.type] ?? 0;
      out[piece.color].counts[piece.type] += 1;
    }
  }
  return out;
}

// REQ: coach_feedback, coach_hint - check/mate/stalemate, material, the side to move's
// tactical chances, the opponent's threats and x-rays for the live
// position. analyzePosition's threats are the opponent's (moves by the
// side not to move); findThreats(board, mover) gives the mover's chances.
function describePosition(modules, state, fen) {
  const mover = state.turn;
  let analysis = null;
  try {
    analysis = modules.analyze.analyzePosition(fen);
  } catch {
    analysis = null;
  }
  const moverIndex = sanIndex(modules, state.board, mover, state.enPassantTarget, state.castlingRights);
  const enemyIndex = sanIndex(modules, state.board, other(mover), null, state.castlingRights);
  let moverThreats = null;
  try {
    moverThreats = modules.threats.findThreats(state.board, mover, state.enPassantTarget, state.castlingRights);
  } catch {
    moverThreats = null;
  }
  const playing = analysis === null ? true : analysis.outcome === "playing";
  return {
    toMove: mover,
    inCheck: analysis?.inCheck ?? false,
    outcome: analysis?.outcome ?? "playing",
    material: materialJson(modules, state.board),
    chances: playing ? threatsJson(modules, moverThreats, moverIndex) : null,
    opponentThreats: playing ? threatsJson(modules, analysis?.threats ?? null, enemyIndex) : null,
    xrays: (analysis?.xray ?? []).map((xray) => ({ ...xray })),
  };
}

// REQ: coach_feedback, coach_hint - the last move played: who played it, how the
// evaluation changed for that side, whether it was the engine's first
// choice, and what it left behind (pieces left hanging or less defended,
// pins made or broken, and what it allowed the opponent).
function describeLastMove(modules, state, recentAnalyses, current) {
  const past = state.past ?? [];
  if (past.length === 0 || state.lastMoveSan === null || state.lastMoveSan === undefined) return null;
  const snap = past[past.length - 1];
  const raw = Array.isArray(state.lastMove) ? state.lastMove[0] : null;
  if (raw === null || raw === undefined) return null;
  const from = squareName(raw.fromFile, raw.fromRow);
  const to = squareName(raw.toFile, raw.toRow);
  const mover = snap.turn;
  const fenBefore = modules.model.toFen(snap.board, snap.turn, snap.castlingRights, snap.enPassantTarget);
  let diff = null;
  try {
    diff = modules.diff.diffMove(fenBefore, from, to);
  } catch {
    diff = null;
  }
  const before = recentAnalyses.length > 0 ? recentAnalyses[recentAnalyses.length - 1] : null;
  const evalBefore = toWhiteScore(before?.stockfish?.score ?? null, mover);
  const evalAfter = toWhiteScore(current?.stockfish?.score ?? null, state.turn);
  const sign = mover === "white" ? 1 : -1;
  const cpBefore = scoreCp(evalBefore);
  const cpAfter = scoreCp(evalAfter);
  const loss = cpBefore === null || cpAfter === null ? null : Math.max(0, sign * (cpBefore - cpAfter));
  // Same win-chance loss as the profile precision tag, so the coach and
  // the profile always agree on the verdict.
  const lossWp = winPct.winPctLoss(cpBefore, mover, cpAfter);
  const bestBefore = before?.stockfish?.best ?? null;
  const beforeIndex = sanIndex(modules, snap.board, mover, snap.enPassantTarget, snap.castlingRights);
  const bestMove = bestBefore === null ? null : byFromTo(beforeIndex, bestBefore.from, bestBefore.to);
  const played = byFromTo(beforeIndex, from, to);
  // becameHanging / droppedDefenses name squares in the position after the
  // move; keep the mover's own pieces.
  const pieceAt = (square) => state.board[8 - Number(square[1])]?.[square.charCodeAt(0) - 97] ?? null;
  const ownSquares = (squares) => (squares ?? []).filter((square) => pieceAt(square)?.color === mover);
  const nowIndex = sanIndex(modules, state.board, state.turn, state.enPassantTarget, state.castlingRights);
  return {
    san: state.lastMoveSan,
    from,
    to,
    piece: pieceJson(snap.board[raw.fromRow]?.[raw.fromFile] ?? null),
    captured: played?.captured ?? null,
    mover,
    evalBefore,
    evalAfter,
    loss,
    lossWp,
    bestBefore: bestMove,
    wasBest: bestBefore !== null && bestBefore.from === from && bestBefore.to === to,
    gained: diff?.seeDelta ?? 0,
    leftHanging: ownSquares(diff?.becameHanging),
    lessDefended: ownSquares(diff?.droppedDefenses),
    createsPins: (diff?.createsPins ?? []).map((pin) => ({ pinned: pin.pinned, pinner: pin.pinner, target: pin.target, absolute: pin.absolute })),
    breaksPins: [...(diff?.breaksPins ?? [])],
    allowed: diff ? threatsJson(modules, diff.newThreats, nowIndex) : null,
  };
}

// REQ: coach_hint - the whole prompt input: history, best move and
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
  const moverIndex = sanIndex(modules, state.board, state.turn, state.enPassantTarget, state.castlingRights);
  const maiaMoves = (current.maia?.probs ?? []).map((entry) => {
    const known = byFromTo(moverIndex, entry.from, entry.to);
    return {
      san: known?.san ?? sansByUci.get(`${entry.from}${entry.to}`) ?? null,
      move: entry.move,
      from: entry.from,
      to: entry.to,
      piece: known?.piece ?? null,
      captured: known?.captured ?? null,
      probability: entry.probability,
    };
  });
  const past = state.past ?? [];
  const start = Math.max(0, past.length - 3);
  const recents = [];
  for (let i = start; i < past.length; i++) {
    const snap = past[i];
    const analysis = withWhiteScore(recentAnalyses[i - start], snap.turn);
    const raw = Array.isArray(snap.lastMove) ? snap.lastMove[0] : null;
    const before = i > 0 ? (past[i - 1].board ?? null) : null;
    // Maia's top move in that position, named with that position's board.
    const top = analysis?.maia?.probs?.[0] ?? null;
    const snapIndex = top ? sanIndex(modules, snap.board, snap.turn, snap.enPassantTarget, snap.castlingRights) : null;
    const topMove = top ? byFromTo(snapIndex, top.from, top.to) : null;
    const target = raw !== null && before !== null ? (before[raw.toRow]?.[raw.toFile] ?? null) : null;
    const moved = raw !== null && before !== null ? (before[raw.fromRow]?.[raw.fromFile] ?? null) : null;
    recents.push({
      san: snap.lastMoveSan ?? pastEntries[i - start]?.san ?? null,
      from: raw !== null ? squareName(raw.fromFile, raw.fromRow) : null,
      to: raw !== null ? squareName(raw.toFile, raw.toRow) : null,
      piece: pieceJson(moved),
      captured: target !== null && moved !== null && target.color !== moved.color ? pieceJson(target) : null,
      maiaTop: topMove ? { ...topMove, probability: top.probability } : null,
      analysis: analysis ?? null,
    });
  }
  const stockfish = current.stockfish
    ? { ...current.stockfish, score: toWhiteScore(current.stockfish.score, state.turn) }
    : null;
  return {
    fen,
    stockfish,
    position: describePosition(modules, state, fen),
    lastMove: describeLastMove(modules, state, recentAnalyses, current),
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

// describeLastMove, describePosition and describeHistory are also the
// building blocks for post-move feedback: the player's move is described
// from a shifted window (see feedbackAdvice in sessions.js).
module.exports = { buildCoachFacts, toWhiteScore, describeLastMove, describePosition, describeHistory };
