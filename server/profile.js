// REQ: player_profile - player profile, phase 1: collection and skill
// measurement. The server records the player's own moves in games against
// the computer (all opponents, noting type and level; Maia matters most),
// analyses every clean move in the background (Stockfish before and after
// plus the analysis module, which is only read here, never changed), and
// builds a deterministic profile from the analysed clean moves.
//
// A move is "clean" when no tips or help layers were visible in the
// position, no hint had been shown before the move, and the move
// was not undone later. Only clean moves feed the profile; aborted games
// count (every clean move is a datapoint). Storage lives in data/ in the
// same style as the sessions (SQLite, surviving restarts).
//
// Stockfish scores arrive from the side to move (UCI) and are normalised
// with the same toWhiteScore as server/coach_facts.js: never mix the
// perspectives. Single player for now: every row carries playerId, always
// "default".
const fs = require("node:fs");
const path = require("node:path");

const { toWhiteScore } = require("./coach_facts.js");
const winPct = require("./win_percent.js");
const knowledge = require("./opening_knowledge.js");

const PLAYER_ID = "default";

// REQ: player_profile - settings that count as tips. Hints (with Smart as
// its variant: control tints plus attacker counts), the Pins, Hanging,
// Threats and Overload layers, the Stockfish and Maia hint rows, and a
// shown hint. The hover preview counts too, but only when it was
// actually shown (hoverShown): merely having the Preview setting on
// without hovering stays clean. Smart alone (Hints off) shows nothing and
// stays clean.
const TIP_KEYS = [
  "hints",
  "showPins",
  "showHanging",
  "showThreats",
  "showOverload",
  "showStockfishHints",
  "showMaiaHints",
];
const FLAG_KEYS = [...TIP_KEYS, "smartHints", "hoverShown", "coachShown", "afterUndo"];

const SKILLS = ["pjassakerhet", "se_hot", "se_materialvinst", "se_matt", "precision"];

// REQ: player_profile - Maia rating levels: every 200 within the 600-2600
// interval the Maia engine supports (see maia_engine and parseMaiaRating).
// One forward pass per level, so multipv asks for the whole distribution
// at once; moves Maia does not list get a smoothing floor.
const MAIA_LEVELS = [600, 800, 1000, 1200, 1400, 1600, 1800, 2000, 2200, 2400, 2600];
const MAIA_MULTIPV = 256;
const MAIA_EPS = 1e-9;
const MAIA_MIN_MOVES = 20;

// REQ: player_profile - rating estimate from stored per-move, per-level
// probabilities: the level with the highest mean log-likelihood wins
// (ties go to the lowest level); uncertainty is the posterior standard
// deviation over the grid with a flat prior; no rating under 20 moves
// with Maia data. Pure function of the stored probabilities, so rebuilds
// need no new engine calls.
function estimateRating(rows) {
  const datas = rows
    .map((row) => row.maiaLevels)
    .filter((levels) => levels !== null && levels !== undefined);
  const moves = datas.length;
  if (moves < MAIA_MIN_MOVES) {
    return {
      rating: null,
      uncertainty: null,
      moves,
      method: "Maia: ingen rating under 20 rena drag med Maiadata",
    };
  }
  const totals = {};
  for (const level of MAIA_LEVELS) totals[level] = 0;
  for (const data of datas) {
    for (const level of MAIA_LEVELS) {
      const prob = data[level];
      totals[level] += Math.log(prob !== null && prob !== undefined && prob > 0 ? prob : MAIA_EPS);
    }
  }
  let best = MAIA_LEVELS[0];
  for (const level of MAIA_LEVELS) {
    if (totals[level] > totals[best]) best = level;
  }
  const peak = totals[best];
  let weightSum = 0;
  let mean = 0;
  for (const level of MAIA_LEVELS) {
    const weight = Math.exp(totals[level] - peak);
    weightSum += weight;
    mean += level * weight;
  }
  mean /= weightSum;
  let variance = 0;
  for (const level of MAIA_LEVELS) {
    variance += Math.exp(totals[level] - peak) * (level - mean) * (level - mean);
  }
  variance /= weightSum;
  return {
    rating: best,
    uncertainty: Math.round(Math.sqrt(variance)),
    moves,
    method: "Maia: högsta genomsnittliga log-sannolikhet över 11 nivåer 600-2600",
  };
}

// UCI of the played move, with promotion letter (q/r/b/n) when a pawn
// promotes, matching the maia analyse move format.
function playedUci(posBefore, posAfter, from, to) {
  const fromFile = from.charCodeAt(0) - 97;
  const fromRow = 8 - Number(from[1]);
  const toFile = to.charCodeAt(0) - 97;
  const toRow = 8 - Number(to[1]);
  const moved = posBefore.board[fromRow]?.[fromFile];
  const landed = posAfter.board[toRow]?.[toFile];
  if (moved?.type === "pawn" && (toRow === 0 || toRow === 7) && landed && landed.type !== "pawn") {
    const letter = { queen: "q", rook: "r", bishop: "b", knight: "n" }[landed.type] ?? "";
    return `${from}${to}${letter}`;
  }
  return `${from}${to}`;
}

// REQ: player_profile - clean means no tip visible, no shown hover
// preview, no shown hint (coachShown, kept as the stored name), the move
// was never undone, and it was not played directly after an undo
// (afterUndo: the player has seen the consequence of the undone move).
// Shown feedback never sets the flag.
function isCleanMove(flags, coachShown, undone) {
  if (undone) return false;
  if (coachShown === true) return false;
  const seen = flags ?? {};
  if (seen.hoverShown === true) return false;
  if (seen.afterUndo === true) return false;
  return !TIP_KEYS.some((key) => seen[key] === true);
}

let gameModules = null;
function loadGameModules() {
  if (gameModules === null) {
    gameModules = Promise.all([
      import("../src/model.ts"),
      import("../src/analysis/fen.ts"),
      import("../src/analysis/squares.ts"),
      import("../src/analysis/san.ts"),
      import("../src/analysis/diff.ts"),
      import("../src/analysis/analyze.ts"),
      import("../src/analysis/threats.ts"),
    ]).then(([model, fen, squares, san, diff, analyze, threats]) => ({
      model,
      fen,
      squares,
      san,
      diff,
      analyze,
      threats,
    }));
  }
  return gameModules;
}

function other(color) {
  return color === "white" ? "black" : "white";
}

// Centipawns from White's perspective; mates count as a large edge, just
// like server/coach_facts.js.
function scoreCp(score) {
  if (score === null || score === undefined) return null;
  if (score.mate !== null && score.mate !== undefined) return score.mate > 0 ? 2000 : -2000;
  return Math.max(-2000, Math.min(2000, score.cp));
}

// REQ: player_profile - eval loss in centipawns from the mover's
// perspective: White-normalised before/after, signed by the mover.
function moverLoss(scoreBefore, turnBefore, scoreAfter, turnAfter) {
  const before = scoreCp(toWhiteScore(scoreBefore, turnBefore));
  const after = scoreCp(toWhiteScore(scoreAfter, turnAfter));
  if (before === null || after === null) return null;
  const sign = turnBefore === "white" ? 1 : -1;
  return Math.max(0, sign * (before - after));
}

// Swedish SAN with piece names, exactly like the coach prompt
// ("Dh7 (dam d3→h7)", captures name both pieces). Mirrors server/coach.js
// so examples read the same; the coach itself is untouched.
const PIECE_SV = {
  king: "kung",
  queen: "dam",
  rook: "torn",
  bishop: "l\u00f6pare",
  knight: "springare",
  pawn: "bonde",
};
const SAN_LETTER_SV = { K: "K", Q: "D", R: "T", B: "L", N: "S" };

function swedishSan(san) {
  if (typeof san !== "string" || san.length === 0) return san;
  let out = san;
  if (SAN_LETTER_SV[out[0]] !== undefined) out = SAN_LETTER_SV[out[0]] + out.slice(1);
  out = out.replace(/=([QRBN])/, (match) => `=${SAN_LETTER_SV[match[1]]}`);
  return out;
}

function squareName(file, row) {
  return `${"abcdefgh"[file]}${8 - row}`;
}

function formatMoveSv(entry, pieces) {
  if (entry === null || entry === undefined) return null;
  if (typeof entry === "string") return swedishSan(entry);
  const san = swedishSan(entry.san ?? "");
  if (!entry.from || !entry.to) return san;
  const piece = entry.piece ?? pieces.get(entry.from) ?? null;
  const name = piece !== null ? (PIECE_SV[piece.type] ?? "pj\u00e4s") : "pj\u00e4s";
  const captured = entry.captured ?? null;
  if (captured) return `${san} (${name} ${entry.from} sl\u00e5r ${PIECE_SV[captured.type] ?? "pj\u00e4s"} ${entry.to})`;
  return `${san} (${name} ${entry.from}\u2192${entry.to})`;
}

// SAN -> square for every legal capture of `color`, so threats before and
// after the move can be matched by the square they hit.
function captureSquares(modules, board, color, enPassant, rights) {
  const { index } = moveIndex(modules, board, color, enPassant, rights);
  const squares = new Map();
  for (const [san, entry] of index) {
    if (!squares.has(san)) squares.set(san, entry.to);
  }
  return squares;
}

// SAN -> { san, from, to, piece, captured } for every legal move of
// `color`, so played and engine-best moves resolve to named moves.
function moveIndex(modules, board, color, enPassant, rights) {
  const index = new Map();
  const byFromTo = new Map();
  let legal = [];
  try {
    legal = modules.model.allLegalMoves(board, color, enPassant, rights);
  } catch {
    return { index, byFromTo };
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
    if (target === null && piece?.type === "pawn" && move.fromFile !== move.toFile) {
      target = board[move.fromRow]?.[move.toFile] ?? null; // en passant
    }
    const entry = {
      san,
      from: squareName(move.fromFile, move.fromRow),
      to: squareName(move.toFile, move.toRow),
      piece: piece === null ? null : { type: piece.type, color: piece.color },
      captured:
        target !== null && target !== undefined && target.color !== piece?.color
          ? { type: target.type, color: target.color }
          : null,
    };
    if (!index.has(san)) index.set(san, entry);
    const key = `${entry.from}${entry.to}`;
    if (!byFromTo.has(key)) byFromTo.set(key, entry);
  }
  return { index, byFromTo };
}

function boardPieces(board) {
  const out = new Map();
  for (let row = 0; row < 8; row++) {
    for (let file = 0; file < 8; file++) {
      const piece = board[row][file];
      if (piece !== null && piece !== undefined) {
        out.set(squareName(file, row), { type: piece.type, color: piece.color });
      }
    }
  }
  return out;
}

function tagShell(skill, fen, played, best) {
  return { skill, occasion: false, success: false, details: {}, fen, played, best };
}

// REQ: player_profile - one tag per skill for a single analysed move.
// Pure function of the two positions, the played move and the two
// Stockfish answers (multipv 1): deterministic, engine-version aside.
function computeTags(modules, input) {
  const { fenBefore, fenAfter, from, to, stockfishBefore, stockfishAfter } = input;
  const posBefore = modules.fen.parseFen(fenBefore);
  const posAfter = modules.fen.parseFen(fenAfter);
  const mover = posBefore.turn;
  const victim = other(mover);
  const facts = modules.diff.diffMove(fenBefore, from, to);
  const playedSan = facts.san;
  const oppBefore = modules.analyze.analyzePosition(fenBefore).threats;
  const moverBefore = modules.threats.findThreats(
    posBefore.board,
    mover,
    posBefore.enPassantTarget,
    posBefore.castlingRights,
  );
  const oppAfter = modules.threats.findThreats(
    posAfter.board,
    victim,
    posAfter.enPassantTarget,
    posAfter.castlingRights,
  );

  const scoreBefore = stockfishBefore?.score ?? null;
  const scoreAfter = stockfishAfter?.score ?? null;
  const lossCp = moverLoss(scoreBefore, mover, scoreAfter, posAfter.turn);
  const lossWp = winPct.winPctLoss(
    scoreCp(toWhiteScore(scoreBefore, mover)),
    mover,
    scoreCp(toWhiteScore(scoreAfter, posAfter.turn)),
  );

  const lookup = moveIndex(
    modules,
    posBefore.board,
    mover,
    posBefore.enPassantTarget,
    posBefore.castlingRights,
  );
  const pieces = boardPieces(posBefore.board);
  const playedEntry = lookup.index.get(playedSan) ?? {
    san: playedSan,
    from,
    to,
    piece: pieces.get(from) ?? null,
    captured: null,
  };
  const bestUci = stockfishBefore?.best ?? null;
  const bestEntry =
    bestUci === null || bestUci === undefined
      ? null
      : (lookup.byFromTo.get(`${bestUci.from}${bestUci.to}`) ?? null);
  const played = formatMoveSv(playedEntry, pieces);
  const best = formatMoveSv(bestEntry, pieces);

  const tags = {};
  for (const skill of SKILLS) tags[skill] = tagShell(skill, fenBefore, played, best);

  // What the move itself won, in pawn units: the value of the captured
  // piece (0 for quiet moves). Net SEE would punish even exchanges, so the
  // gross gain is what the opponent's reply is measured against.
  const PIECE_VALUES = modules.model.PIECE_VALUES;
  const captured = playedEntry.captured;
  const gained =
    captured !== null && captured !== undefined ? (PIECE_VALUES[captured.type] ?? 0) : 0;

  // REQ: player_profile - pjassakerhet: every move; success means the
  // opponent cannot win more material after the move than the move itself
  // won (best new SEE minus gained below one pawn), and the move hands the
  // opponent no mate in 1 or 2. Only captures the move created or made
  // worse count: a capture on a square the opponent already threatened
  // does not count unless its SEE grew (such positions belong to se_hot).
  // Even exchanges and winning captures succeed; a hanging piece alone
  // never fails the move.
  {
    const tag = tags.pjassakerhet;
    tag.occasion = true;
    const newCaps = facts.newThreats.captures ?? [];
    const newMates = [...(facts.newThreats.mateIn1 ?? []), ...(facts.newThreats.mateIn2 ?? [])];
    const beforeSquares = captureSquares(modules, posBefore.board, victim, posBefore.enPassantTarget, posBefore.castlingRights);
    const afterSquares = captureSquares(modules, posAfter.board, victim, posAfter.enPassantTarget, posAfter.castlingRights);
    const beforeBest = new Map();
    for (const capture of oppBefore.captures ?? []) {
      const square = beforeSquares.get(capture.san);
      if (square === undefined) continue;
      beforeBest.set(square, Math.max(beforeBest.get(square) ?? -Infinity, capture.see ?? 0));
    }
    const counted = [];
    for (const capture of oppAfter.captures ?? []) {
      const square = afterSquares.get(capture.san);
      if (square === undefined) {
        counted.push(capture);
        continue;
      }
      const was = beforeBest.get(square);
      if (was !== undefined && (capture.see ?? 0) <= was) continue;
      counted.push(capture);
    }
    const bestNew = counted.reduce((max, capture) => Math.max(max, capture.see ?? 0), 0);
    tag.details = {
      becameHanging: [...facts.becameHanging],
      newCaptures: newCaps.map((capture) => capture.san),
      newMates,
      gained,
      bestNew,
      counted: counted.map((capture) => ({ san: capture.san, gain: capture.see ?? 0 })),
    };
    tag.success = !(bestNew - gained >= 1 || newMates.length > 0);
  }

  // REQ: player_profile - se_hot: the opponent had a winning capture or a
  // mate threat before (analyzePosition threats); success means the
  // opponent's best net win after (best SEE after minus gained) is smaller
  // than their best win before with no mate remaining, or the net is at
  // most zero.
  {
    const tag = tags.se_hot;
    const beforeCaps = oppBefore.captures ?? [];
    const beforeMates = [...(oppBefore.mateIn1 ?? []), ...(oppBefore.mateIn2 ?? [])];
    tag.occasion = beforeCaps.length > 0 || beforeMates.length > 0;
    const afterCaps = oppAfter.captures ?? [];
    const afterMates = [...(oppAfter.mateIn1 ?? []), ...(oppAfter.mateIn2 ?? [])];
    const maxGain = beforeCaps.reduce((max, capture) => Math.max(max, capture.see ?? 0), 0);
    const bestAfter = afterCaps.reduce((max, capture) => Math.max(max, capture.see ?? 0), 0);
    const netAfter = bestAfter - gained;
    tag.details = {
      threatsBefore: [
        ...beforeCaps.map((capture) => ({ san: capture.san, gain: capture.see })),
        ...beforeMates.map((san) => ({ san, gain: null })),
      ],
      threatsAfter: [
        ...afterCaps.map((capture) => ({ san: capture.san, gain: capture.see })),
        ...afterMates.map((san) => ({ san, gain: null })),
      ],
      gainedSee: facts.seeDelta ?? 0,
      gained,
      bestAfter,
      netAfter,
    };
    tag.success =
      tag.occasion &&
      ((netAfter < maxGain && afterMates.length === 0) || netAfter <= 0);
  }

  // REQ: player_profile - se_materialvinst: the mover had a winning capture
  // (findThreats captures); success means material was won or at most half
  // a pawn was lost against the engine's first choice.
  {
    const tag = tags.se_materialvinst;
    const caps = moverBefore.captures ?? [];
    tag.occasion = caps.length > 0;
    const gainedSee = facts.seeDelta ?? 0;
    tag.details = {
      capturesBefore: caps.map((capture) => ({ san: capture.san, gain: capture.see })),
      gainedSee,
      lossCp,
    };
    tag.success = tag.occasion && (gainedSee > 0 || (lossCp !== null && lossCp <= 50));
  }

  // REQ: player_profile - se_matt: mate in 1 or 2 existed; success means
  // the mate move was played, or (mate in 2 only) the mate was kept: every
  // opponent reply still allows mate in 1.
  {
    const tag = tags.se_matt;
    const m1 = moverBefore.mateIn1 ?? [];
    const m2 = moverBefore.mateIn2 ?? [];
    tag.occasion = m1.length > 0 || m2.length > 0;
    let keptMate = false;
    if (tag.occasion && m1.length === 0) {
      let replies = [];
      try {
        replies = modules.model.allLegalMoves(
          posAfter.board,
          victim,
          posAfter.enPassantTarget,
          posAfter.castlingRights,
        );
      } catch {
        replies = [];
      }
      keptMate =
        replies.length > 0 &&
        replies.every((reply) => {
          let next;
          try {
            next = modules.model.applyMove(
              posAfter.board,
              reply.fromFile,
              reply.fromRow,
              reply.toFile,
              reply.toRow,
              posAfter.enPassantTarget,
              posAfter.castlingRights,
            );
          } catch {
            return false;
          }
          return (
            modules.threats.mateInOneSans(next, mover, null, posAfter.castlingRights).length > 0
          );
        });
    }
    tag.details = { mateIn1Before: [...m1], mateIn2Before: [...m2], keptMate };
    tag.success =
      tag.occasion &&
      (m1.length > 0 ? m1.includes(playedSan) : m2.includes(playedSan) || keptMate);
  }

  // REQ: player_profile - precision: every move with both evaluations;
  // success means under 5 win-chance points lost, with the coach's
  // classes (bra, onoggrannhet, misstag, grovt misstag) from the shared
  // win-percent module, so the two always agree.
  {
    const tag = tags.precision;
    tag.occasion = scoreBefore !== null && scoreAfter !== null;
    const verdict = winPct.classifyLoss(lossWp);
    tag.details = { lossCp, lossWp, verdict };
    tag.success = tag.occasion && lossWp !== null && lossWp < 5;
  }

  const uci = playedUci(posBefore, posAfter, from, to);
  return { lossCp, lossWp, tags, uci };
}

async function tagMove(input) {
  const modules = await loadGameModules();
  return computeTags(modules, input);
}

// REQ: profile_history - history over time: one point per game (parti),
// in first-played order, from already stored clean moves without new
// engine calls. Each point carries the cumulative move count, the
// cumulative rating estimate (null under 20 moves, a gap in the graph)
// and the cumulative per-skill share (null under 10 occasions, a gap in
// the graph). Sparse data is never zero. Pure function of the rows.
const HISTORY_MIN_SKILL_OCCASIONS = 10;

function buildHistory(rows) {
  const ordered = [...rows].sort((a, b) => a.id - b.id);
  const keyOf = (row) => `${row.sessionId ?? ""} ${row.gameIndex ?? 0}`;
  // One point per game, ordered by when the game last contributed a clean
  // move; each point is cumulative over every clean move up to and
  // including that game.
  const lastPos = new Map();
  const meta = new Map();
  ordered.forEach((row, index) => {
    const key = keyOf(row);
    lastPos.set(key, index);
    if (!meta.has(key)) meta.set(key, { sessionId: row.sessionId ?? null, gameIndex: row.gameIndex ?? 0 });
  });
  const keys = [...lastPos.keys()].sort((a, b) => lastPos.get(a) - lastPos.get(b));
  const points = [];
  for (const key of keys) {
    const end = lastPos.get(key) + 1;
    const cumulative = ordered.slice(0, end);
    const estimate = estimateRating(cumulative);
    const skills = {};
    for (const skill of SKILLS) {
      let occasions = 0;
      let successes = 0;
      for (const row of cumulative) {
        const tag = row.tags?.[skill];
        if (tag?.occasion === true) {
          occasions += 1;
          if (tag.success === true) successes += 1;
        }
      }
      skills[skill] = occasions < HISTORY_MIN_SKILL_OCCASIONS ? null : successes / occasions;
    }
    points.push({
      game: points.length + 1,
      sessionId: meta.get(key).sessionId,
      gameIndex: meta.get(key).gameIndex,
      moves: cumulative.length,
      createdAt: ordered[end - 1]?.createdAt ?? null,
      rating: estimate.rating,
      uncertainty: estimate.uncertainty,
      skills,
    });
  }
  return points;
}

// REQ: player_profile - deterministic aggregation over the analysed clean
// moves: per skill occasions, successes, overall share, share over the
// last 50 occasions, and the 5 latest failures as examples (FEN, played
// move, better move in Swedish SAN with piece names, like the coach).
// Pure function of the rows: rebuilding gives the same result twice.
function buildProfile(playerId, rows) {
  const ordered = [...rows].sort((a, b) => a.id - b.id);
  const skills = {};
  for (const skill of SKILLS) {
    const occasions = [];
    for (const row of ordered) {
      const tag = row.tags?.[skill];
      if (tag?.occasion === true) occasions.push({ row, success: tag.success === true });
    }
    const successes = occasions.filter((entry) => entry.success).length;
    const recent = occasions.slice(-50);
    const recentSuccesses = recent.filter((entry) => entry.success).length;
    const failures = occasions.filter((entry) => !entry.success).slice(-5).reverse();
    skills[skill] = {
      occasions: occasions.length,
      successes,
      rate: occasions.length === 0 ? null : successes / occasions.length,
      recentRate: recent.length === 0 ? null : recentSuccesses / recent.length,
      recentN: recent.length,
      examples: failures.map((entry) => ({
        fen: entry.row.tags[skill].fen,
        played: entry.row.tags[skill].played,
        best: entry.row.tags[skill].best,
      })),
    };
  }
  const losses = ordered.map((row) => row.lossCp).filter((loss) => typeof loss === "number");
  const avgLossCp = losses.length === 0 ? null : losses.reduce((a, b) => a + b, 0) / losses.length;
  const roundedAvg = avgLossCp === null ? null : Math.round(avgLossCp * 10) / 10;
  // REQ: profile_history - the profile carries its own history: one
  // cumulative point per game, recomputed from the same rows, so rebuilds
  // stay deterministic without new engine calls. Shaped as { points,
  // skillKeys } to match the client's ProfileHistoryPayload.
  return {
    playerId,
    cleanMoves: ordered.length,
    avgLossCp: roundedAvg,
    ratingEstimate: estimateRating(ordered),
    skills,
    history: { points: buildHistory(ordered), skillKeys: [...SKILLS] },
  };
}

// REQ: player_profile - one-off migration: rows recorded before a shown
// hover preview counted as a tip still carry clean=1 with hoverShown set.
// Idempotent: only still-clean hover rows change, so reruns change nothing.
function migrateHoverShownDb(db) {
  const result = db
    .prepare(
      "UPDATE profile_moves SET clean = 0 WHERE clean = 1 AND json_valid(flags) AND json_extract(flags, '$.hoverShown') = 1",
    )
    .run();
  return Number(result.changes ?? 0);
}

function migrateHoverShown(dbPath) {
  if (!fs.existsSync(dbPath)) return 0;
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(dbPath);
  try {
    return migrateHoverShownDb(db);
  } finally {
    db.close();
  }
}

function sqliteBackend(dbPath) {
  const dir = path.dirname(dbPath);
  fs.mkdirSync(dir, { recursive: true });
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(dbPath);
  db.exec(
    "CREATE TABLE IF NOT EXISTS profile_moves (" +
      "id INTEGER PRIMARY KEY AUTOINCREMENT, player_id TEXT NOT NULL, session_id TEXT NOT NULL, " +
      "game_index INTEGER NOT NULL, halfmove INTEGER NOT NULL, color TEXT NOT NULL, " +
      "fen_before TEXT NOT NULL, fen_after TEXT NOT NULL, from_sq TEXT NOT NULL, to_sq TEXT NOT NULL, " +
      "san TEXT NOT NULL, opponent TEXT NOT NULL, ai_level INTEGER NOT NULL, maia_rating INTEGER NOT NULL, " +
      "created_at INTEGER NOT NULL, think_ms INTEGER NOT NULL, flags TEXT NOT NULL, " +
      "coach_shown INTEGER NOT NULL, undone INTEGER NOT NULL, clean INTEGER NOT NULL, " +
      "status TEXT NOT NULL, stockfish_before TEXT, stockfish_after TEXT, loss_cp REAL, loss_wp REAL, " +
      "maia_probs TEXT, tags TEXT)",
  );
  db.exec("CREATE TABLE IF NOT EXISTS profile_games (session_id TEXT PRIMARY KEY, game_index INTEGER NOT NULL)");
  // REQ: opening_knowledge - one row per opening occasion: the player's
  // own move while the position was still on a book line (parti) or a
  // drill move (ovning). Book fidelity is stored at record time; the
  // engine loss is filled by the background queue like profile moves.
  db.exec(
    "CREATE TABLE IF NOT EXISTS profile_openings (" +
      "id INTEGER PRIMARY KEY AUTOINCREMENT, player_id TEXT NOT NULL, session_id TEXT NOT NULL, " +
      "game_index INTEGER NOT NULL, kind TEXT NOT NULL, color TEXT NOT NULL, " +
      "family_id TEXT NOT NULL, family_name TEXT NOT NULL, line_key TEXT NOT NULL, line_name TEXT NOT NULL, " +
      "halfmove INTEGER NOT NULL, fen_before TEXT NOT NULL, fen_after TEXT NOT NULL, " +
      "from_sq TEXT NOT NULL, to_sq TEXT NOT NULL, san TEXT NOT NULL, book_hit INTEGER NOT NULL, " +
      "loss_cp REAL, status TEXT NOT NULL, created_at INTEGER NOT NULL)",
  );
  // Migrations for databases created before loss_wp / maia_probs existed.
  const columns = new Set(
    db
      .prepare("PRAGMA table_info(profile_moves)")
      .all()
      .map((column) => column.name),
  );
  if (!columns.has("loss_wp")) db.exec("ALTER TABLE profile_moves ADD COLUMN loss_wp REAL");
  if (!columns.has("maia_probs")) db.exec("ALTER TABLE profile_moves ADD COLUMN maia_probs TEXT");
  const migratedHover = migrateHoverShownDb(db);
  if (migratedHover > 0) {
    console.info(`profile migration: ${migratedHover} shown-hover moves marked unclean`);
  }
  const insertStmt = db.prepare(
    "INSERT INTO profile_moves (player_id, session_id, game_index, halfmove, color, fen_before, fen_after, " +
      "from_sq, to_sq, san, opponent, ai_level, maia_rating, created_at, think_ms, flags, coach_shown, " +
      "undone, clean, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  );
  const pendingStmt = db.prepare(
    "SELECT * FROM profile_moves WHERE status = 'pending' AND clean = 1 ORDER BY id ASC LIMIT 1",
  );
  // REQ: opening_knowledge - the analysed opening occasions for the
  // per-family plus global aggregation: practice and games separately,
  // each with book fidelity and engine loss.
  const openingRowsStmt = db.prepare(
    "SELECT id, kind, color, family_id, family_name, line_key, line_name, book_hit, loss_cp, created_at " +
      "FROM profile_openings WHERE player_id = ? AND status = 'done' ORDER BY id ASC",
  );
  const insertOpeningStmt = db.prepare(
    "INSERT INTO profile_openings (player_id, session_id, game_index, kind, color, family_id, family_name, " +
      "line_key, line_name, halfmove, fen_before, fen_after, from_sq, to_sq, san, book_hit, loss_cp, status, created_at) " +
      "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 'pending', ?)",
  );
  const pendingOpeningStmt = db.prepare(
    "SELECT * FROM profile_openings WHERE status = 'pending' ORDER BY id ASC LIMIT 1",
  );
  const finishOpeningStmt = db.prepare(
    "UPDATE profile_openings SET status = 'done', loss_cp = ? WHERE id = ?",
  );
  // REQ: profile_history - the history needs per-move game and time, so
  // the profile query carries session, game index and timestamp too.
  const profileStmt = db.prepare(
    "SELECT id, session_id, game_index, created_at, loss_cp, loss_wp, maia_probs, tags FROM profile_moves WHERE player_id = ? AND clean = 1 AND status = 'done' ORDER BY id ASC",
  );
  const allScoredStmt = db.prepare(
    "SELECT id, fen_before, fen_after, from_sq, to_sq, stockfish_before, stockfish_after FROM profile_moves " +
      "WHERE player_id = ? AND stockfish_before IS NOT NULL AND stockfish_after IS NOT NULL",
  );
  // Analysis never touches clean: it only writes the engine answers, the
  // loss and the tags. An undo during analysis keeps the move unclean.
  const updateStmt = db.prepare(
    "UPDATE profile_moves SET status = ?, stockfish_before = ?, stockfish_after = ?, loss_cp = ?, loss_wp = ?, " +
    "maia_probs = ?, tags = ? WHERE id = ?",
  );
  const undoneStmt = db.prepare(
    "UPDATE profile_moves SET undone = 1, clean = 0 WHERE session_id = ? AND game_index = ? AND halfmove = ?",
  );
  const hasUndoneStmt = db.prepare(
    "SELECT 1 FROM profile_moves WHERE session_id = ? AND game_index = ? AND undone = 1 LIMIT 1",
  );
  const gameGetStmt = db.prepare("SELECT game_index FROM profile_games WHERE session_id = ?");
  const gameSetStmt = db.prepare(
    "INSERT INTO profile_games (session_id, game_index) VALUES (?, ?) " +
      "ON CONFLICT(session_id) DO UPDATE SET game_index = excluded.game_index",
  );
  // REQ: opening_knowledge - stored attempts become aggregation rows:
  // kind and color split the scopes, book_hit stays boolean, loss may
  // still be null when the engine had no answer.
  const parseOpeningRow = (row) => ({
    id: row.id,
    kind: row.kind,
    color: row.color,
    familyId: row.family_id,
    familyName: row.family_name,
    lineKey: row.line_key,
    lineName: row.line_name,
    bookHit: row.book_hit === 1,
    lossCp: row.loss_cp,
    createdAt: row.created_at,
  });
  const parseRow = (row) => ({
    id: row.id,
    sessionId: row.session_id ?? null,
    gameIndex: row.game_index ?? 0,
    createdAt: row.created_at ?? null,
    lossCp: row.loss_cp,
    lossWp: row.loss_wp,
    maiaLevels: row.maia_probs === null ? null : JSON.parse(row.maia_probs),
    tags: row.tags === null ? null : JSON.parse(row.tags),
  });
  return {
    insertMove: (move) =>
      Number(
        insertStmt.run(
          move.playerId,
          move.sessionId,
          move.gameIndex,
          move.halfmove,
          move.color,
          move.fenBefore,
          move.fenAfter,
          move.from,
          move.to,
          move.san,
          move.opponent,
          move.aiLevel,
          move.maiaRating,
          move.createdAt,
          move.thinkMs,
          JSON.stringify(move.flags),
          move.coachShown ? 1 : 0,
          0,
          move.clean ? 1 : 0,
          move.clean ? "pending" : "stored",
        ).lastInsertRowid,
      ),
    takePending: () => {
      const row = pendingStmt.get();
      return row === undefined ? null : row;
    },
    finishMove: (id, scored) => {
      updateStmt.run(
        "done",
        JSON.stringify(scored.stockfishBefore),
        JSON.stringify(scored.stockfishAfter),
        scored.lossCp,
        scored.lossWp,
        scored.maiaLevels === null || scored.maiaLevels === undefined
          ? null
          : JSON.stringify(scored.maiaLevels),
        JSON.stringify(scored.tags),
        id,
      );
    },
    failMove: (id) => {
      db.prepare("UPDATE profile_moves SET status = 'error' WHERE id = ?").run(id);
    },
    markUndone: (sessionId, gameIndex, halfmove) => {
      undoneStmt.run(sessionId, gameIndex, halfmove);
    },
    // REQ: player_profile - whether the game saw any undo, for the
    // adaptive "med ångra" flag. A later undone move is unclean either way.
    hasUndone: (sessionId, gameIndex) => hasUndoneStmt.get(sessionId, gameIndex) !== undefined,
    profileRows: (playerId) => profileStmt.all(playerId).map(parseRow),
    insertOpening: (move) =>
      Number(
        insertOpeningStmt.run(
          move.playerId,
          move.sessionId,
          move.gameIndex,
          move.kind,
          move.color,
          move.familyId,
          move.familyName,
          move.lineKey,
          move.lineName,
          move.halfmove,
          move.fenBefore,
          move.fenAfter,
          move.from,
          move.to,
          move.san,
          move.bookHit ? 1 : 0,
          move.createdAt,
        ).lastInsertRowid,
      ),
    takePendingOpening: () => {
      const row = pendingOpeningStmt.get();
      return row === undefined ? null : row;
    },
    finishOpening: (id, lossCp) => {
      finishOpeningStmt.run(lossCp, id);
    },
    failOpening: (id) => {
      db.prepare("UPDATE profile_openings SET status = 'error' WHERE id = ?").run(id);
    },
    // REQ: opening_knowledge - a later undone occasion drops out of the
    // statistics: pending rows never finish, done rows no longer count.
    markOpeningUndone: (sessionId, gameIndex, halfmove) => {
      db
        .prepare(
          "UPDATE profile_openings SET status = 'undone' WHERE session_id = ? AND game_index = ? " +
            "AND halfmove = ? AND status IN ('pending', 'done')",
        )
        .run(sessionId, gameIndex, halfmove);
    },
    openingRows: (playerId) => openingRowsStmt.all(playerId).map(parseOpeningRow),
    scoredRows: (playerId) => allScoredStmt.all(playerId),
    retagMove: (id, lossCp, lossWp, tags) => {
      db.prepare("UPDATE profile_moves SET loss_cp = ?, loss_wp = ?, tags = ? WHERE id = ?").run(
        lossCp,
        lossWp,
        JSON.stringify(tags),
        id,
      );
    },
    gameIndexOf: (sessionId) => {
      const row = gameGetStmt.get(sessionId);
      return row === undefined ? 0 : row.game_index;
    },
    setGameIndex: (sessionId, gameIndex) => {
      gameSetStmt.run(sessionId, gameIndex);
    },
    close: () => db.close(),
  };
}

function memoryBackend() {
  let nextId = 1;
  const moves = [];
  const games = new Map();
  let nextOpeningId = 1;
  const openingsStore = [];
  return {
    insertMove: (move) => {
      const id = nextId++;
      moves.push({
        id,
        ...move,
        flags: { ...move.flags },
        undone: false,
        status: move.clean ? "pending" : "stored",
        stockfishBefore: null,
        stockfishAfter: null,
        lossCp: null,
        lossWp: null,
        maiaLevels: null,
        tags: null,
      });
      return id;
    },
    takePending: () => moves.find((move) => move.status === "pending" && move.clean) ?? null,
    finishMove: (id, scored) => {
      const move = moves.find((entry) => entry.id === id);
      if (move === undefined) return;
      move.status = "done";
      move.stockfishBefore = scored.stockfishBefore;
      move.stockfishAfter = scored.stockfishAfter;
      move.lossCp = scored.lossCp;
      move.lossWp = scored.lossWp;
      move.maiaLevels = scored.maiaLevels ?? null;
      move.tags = scored.tags;
    },
    failMove: (id) => {
      const move = moves.find((entry) => entry.id === id);
      if (move !== undefined) move.status = "error";
    },
    markUndone: (sessionId, gameIndex, halfmove) => {
      for (const move of moves) {
        if (
          move.sessionId === sessionId &&
          move.gameIndex === gameIndex &&
          move.halfmove === halfmove
        ) {
          move.undone = true;
          move.clean = false;
        }
      }
    },
    // REQ: opening_knowledge - the memory fallback mirrors the SQLite
    // opening store so tests and engine-less runs aggregate the same way.
    insertOpening: (move) => {
      const id = nextOpeningId++;
      openingsStore.push({ id, ...move, lossCp: null, status: "pending" });
      return id;
    },
    takePendingOpening: () =>
      openingsStore.find((entry) => entry.status === "pending") ?? null,
    finishOpening: (id, lossCp) => {
      const entry = openingsStore.find((row) => row.id === id);
      if (entry === undefined) return;
      entry.status = "done";
      entry.lossCp = lossCp;
    },
    failOpening: (id) => {
      const entry = openingsStore.find((row) => row.id === id);
      if (entry !== undefined) entry.status = "error";
    },
    // REQ: opening_knowledge - a later undone occasion drops out of the
    // statistics: pending rows never finish, done rows no longer count.
    markOpeningUndone: (sessionId, gameIndex, halfmove) => {
      for (const entry of openingsStore) {
        if (
          entry.sessionId === sessionId &&
          entry.gameIndex === gameIndex &&
          entry.halfmove === halfmove &&
          (entry.status === "pending" || entry.status === "done")
        ) {
          entry.status = "undone";
        }
      }
    },
    openingRows: (playerId) =>
      openingsStore
        .filter((entry) => entry.playerId === playerId && entry.status === "done")
        .map((entry) => ({
          id: entry.id,
          kind: entry.kind,
          color: entry.color,
          familyId: entry.familyId,
          familyName: entry.familyName,
          lineKey: entry.lineKey,
          lineName: entry.lineName,
          bookHit: entry.bookHit === true,
          lossCp: entry.lossCp,
          createdAt: entry.createdAt ?? null,
        })),
    hasUndone: (sessionId, gameIndex) =>
      moves.some(
        (move) => move.sessionId === sessionId && move.gameIndex === gameIndex && move.undone,
      ),
    profileRows: (playerId) =>
      moves
        .filter((move) => move.playerId === playerId && move.clean && move.status === "done")
        .map((move) => ({
          id: move.id,
          sessionId: move.sessionId ?? null,
          gameIndex: move.gameIndex ?? 0,
          createdAt: move.createdAt ?? null,
          lossCp: move.lossCp,
          lossWp: move.lossWp,
          maiaLevels: move.maiaLevels,
          tags: move.tags,
        })),
    scoredRows: (playerId) =>
      moves
        .filter(
          (move) =>
            move.playerId === playerId &&
            move.stockfishBefore !== null &&
            move.stockfishAfter !== null,
        )
        .map((move) => ({
          id: move.id,
          fen_before: move.fenBefore,
          fen_after: move.fenAfter,
          from_sq: move.from,
          to_sq: move.to,
          stockfish_before: JSON.stringify(move.stockfishBefore),
          stockfish_after: JSON.stringify(move.stockfishAfter),
        })),
    retagMove: (id, lossCp, lossWp, tags) => {
      const move = moves.find((entry) => entry.id === id);
      if (move === undefined) return;
      move.lossCp = lossCp;
      move.lossWp = lossWp;
      move.tags = tags;
    },
    gameIndexOf: (sessionId) => games.get(sessionId) ?? 0,
    setGameIndex: (sessionId, gameIndex) => void games.set(sessionId, gameIndex),
    close: () => {},
  };
}

// REQ: player_profile - the profiler: persistent move store plus a
// background analysis queue. Recording is synchronous (part of the move);
// analysis runs after, never blocking the game. One chain processes one
// move at a time; failures mark the row and move on.
function createProfiler({ dbPath, engines }) {
  let backend = null;
  let storage = "sqlite";
  try {
    backend = sqliteBackend(dbPath);
  } catch (error) {
    // Loud fallback: without it the profile silently vanishes on restart.
    console.warn(
      `profile database at ${dbPath} unavailable, using memory instead: ` +
        (error instanceof Error ? error.message : error),
    );
    backend = memoryBackend();
    storage = "memory";
  }
  const thinkSince = new Map();
  let chain = Promise.resolve();
  let closed = false;

  function noteTurnStart(sessionId) {
    thinkSince.set(sessionId, Date.now());
  }

  function takeThinkMs(sessionId) {
    const since = thinkSince.get(sessionId);
    thinkSince.delete(sessionId);
    if (since === undefined) return 0;
    return Math.max(0, Date.now() - since);
  }

  function gameIndexOf(sessionId) {
    return backend.gameIndexOf(sessionId);
  }

  function nextGame(sessionId) {
    backend.setGameIndex(sessionId, gameIndexOf(sessionId) + 1);
  }

  function recordMove(move) {
    const clean = isCleanMove(move.flags, move.coachShown, false);
    const id = backend.insertMove({ ...move, playerId: PLAYER_ID, clean });
    if (clean) chain = chain.then(() => processOne());
    return id;
  }

  async function analyseFen(fen) {
    return engines.stockfish.analyse(fen, { multipv: 1, depth: 10 });
  }

  // REQ: player_profile - one forward pass per Maia level for the played
  // move; unlisted moves keep the smoothing floor and a failing level
  // never breaks the queue. If every level fails there is no usable
  // answer, so the move stays out of the rating instead of counting as
  // a flat vote. Without a Maia engine there is nothing to store.
  async function maiaLevelProbs(fen, uci) {
    if (!engines.maia || typeof engines.maia.analyse !== "function") return null;
    const out = {};
    let answered = 0;
    for (const level of MAIA_LEVELS) {
      let prob = MAIA_EPS;
      try {
        const answer = await engines.maia.analyse(fen, { elo: level, multipv: MAIA_MULTIPV });
        answered += 1;
        const hit = (answer?.probs ?? []).find((entry) => entry.move === uci);
        if (hit && hit.probability > 0) prob = hit.probability;
      } catch {
        // Keep the floor.
      }
      out[level] = prob;
    }
    return answered === 0 ? null : out;
  }

  // REQ: opening_knowledge - engine loss for one opening occasion, from
  // the same before/after Stockfish answers as the profile moves
  // (multipv 1, depth 10), off the critical path like everything else.
  async function processOpeningRow(orow) {
    const fenBefore = orow.fen_before ?? orow.fenBefore;
    const fenAfter = orow.fen_after ?? orow.fenAfter;
    const modules = await loadGameModules();
    const [stockfishBefore, stockfishAfter] = await Promise.all([
      analyseFen(fenBefore),
      analyseFen(fenAfter),
    ]);
    const posBefore = modules.fen.parseFen(fenBefore);
    const posAfter = modules.fen.parseFen(fenAfter);
    const lossCp = moverLoss(
      stockfishBefore?.score ?? null,
      posBefore.turn,
      stockfishAfter?.score ?? null,
      posAfter.turn,
    );
    backend.finishOpening(orow.id, lossCp);
  }

  async function processOne() {
    if (closed) return;
    let row = null;
    let orow = null;
    try {
      row = backend.takePending();
      if (row === null) {
        orow = backend.takePendingOpening();
        if (orow === null) return;
        await processOpeningRow(orow);
        return;
      }
      const fenBefore = row.fen_before ?? row.fenBefore;
      const fenAfter = row.fen_after ?? row.fenAfter;
      const from = row.from_sq ?? row.from;
      const to = row.to_sq ?? row.to;
      const modules = await loadGameModules();
      const [stockfishBefore, stockfishAfter] = await Promise.all([
        analyseFen(fenBefore),
        analyseFen(fenAfter),
      ]);
      const { lossCp, lossWp, tags, uci } = computeTags(modules, {
        fenBefore,
        fenAfter,
        from,
        to,
        stockfishBefore,
        stockfishAfter,
      });
      const maiaLevels = await maiaLevelProbs(fenBefore, uci);
      backend.finishMove(row.id, { stockfishBefore, stockfishAfter, lossCp, lossWp, maiaLevels, tags });
    } catch (error) {
      if (row !== null) {
        try {
          backend.failMove(row.id);
        } catch {
          // Marking the failure must not break the queue.
        }
      }
      if (orow !== null) {
        try {
          backend.failOpening(orow.id);
        } catch {
          // Marking the failure must not break the queue.
        }
      }
      if (!closed) {
        console.warn("profile analysis failed", error instanceof Error ? error.message : error);
        chain = chain.then(() => processOne());
      }
    }
  }

  async function processQueue() {
    await chain;
  }

  // REQ: player_profile - rebuild tags (and the profile) deterministically
  // from the stored engine answers: no engine calls, same bytes twice.
  async function retagAll(playerId = PLAYER_ID) {
    const modules = await loadGameModules();
    for (const row of backend.scoredRows(playerId)) {
      const { lossCp, lossWp, tags } = computeTags(modules, {
        fenBefore: row.fen_before,
        fenAfter: row.fen_after,
        from: row.from_sq,
        to: row.to_sq,
        stockfishBefore: JSON.parse(row.stockfish_before),
        stockfishAfter: JSON.parse(row.stockfish_after),
      });
      backend.retagMove(row.id, lossCp, lossWp, tags);
    }
  }

  // REQ: opening_knowledge - the profile carries its opening knowledge:
  // practice and games separately, per played family plus a global
  // total, each split into white, black and all.
  function getProfile(playerId = PLAYER_ID) {
    return {
      ...buildProfile(playerId, backend.profileRows(playerId)),
      storage,
      openings: knowledge.aggregateOpeningAttempts(backend.openingRows(playerId)),
    };
  }

  // REQ: opening_knowledge - record one opening occasion. Book fidelity
  // is decided by the caller at record time; the engine loss is filled
  // by the background queue. Recording never throws: profiling must not
  // break the game.
  function recordOpening(attempt) {
    try {
      const id = backend.insertOpening({ ...attempt, playerId: PLAYER_ID });
      chain = chain.then(() => processOne());
      return id;
    } catch {
      return null;
    }
  }

  return {
    recordOpening,
    markOpeningUndone: (sessionId, gameIndex, halfmove) =>
      backend.markOpeningUndone(sessionId, gameIndex, halfmove),
    recordMove,
    markUndone: (sessionId, gameIndex, halfmove) =>
      backend.markUndone(sessionId, gameIndex, halfmove),
    gameHasUndone: (sessionId, gameIndex) => backend.hasUndone(sessionId, gameIndex),
    gameIndexOf,
    nextGame,
    noteTurnStart,
    takeThinkMs,
    processQueue,
    retagAll,
    getProfile,
    close: () => {
      // node:sqlite throws when a closed database is closed again;
      // teardown closes twice, so the second call is a no-op.
      if (closed) return;
      closed = true;
      backend.close();
    },
  };
}

module.exports = {
  PLAYER_ID,
  TIP_KEYS,
  FLAG_KEYS,
  SKILLS,
  MAIA_LEVELS,
  MAIA_MIN_MOVES,
  HISTORY_MIN_SKILL_OCCASIONS,
  isCleanMove,
  moverLoss,
  estimateRating,
  buildHistory,
  migrateHoverShown,
  computeTags,
  tagMove,
  buildProfile,
  createProfiler,
};
