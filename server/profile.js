// REQ: player_profile - player profile, phase 1: collection and skill
// measurement. The server records the player's own moves in games against
// the computer (all opponents, noting type and level; Maia matters most),
// analyses every clean move in the background (Stockfish before and after
// plus the analysis module, which is only read here, never changed), and
// builds a deterministic profile from the analysed clean moves.
//
// A move is "clean" when no tips or help layers were visible in the
// position, no coach advice had been shown before the move, and the move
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

const PLAYER_ID = "default";

// REQ: player_profile - settings that count as tips. Hints (with Smart as
// its variant: control tints plus attacker counts), the Pins, Hanging,
// Threats and Overload layers, the Stockfish and Maia hint rows, and shown
// coach advice. hoverShown (the hover preview) is recorded for later use
// but does not dirty a move: it is transient interaction, not a visible
// aid layer. Smart alone (Hints off) shows nothing and stays clean.
const TIP_KEYS = [
  "hints",
  "showPins",
  "showHanging",
  "showThreats",
  "showOverload",
  "showStockfishHints",
  "showMaiaHints",
];
const FLAG_KEYS = [...TIP_KEYS, "smartHints", "hoverShown", "coachShown"];

const SKILLS = ["pjassakerhet", "se_hot", "se_materialvinst", "se_matt", "precision"];

// REQ: player_profile - coarse rating estimate from the mean eval loss.
// GROSS table, not validated: it maps average centipawn loss to a rough
// rating so the profile has one number to show. Do not read it as exact.
const RATING_TABLE = [
  [15, 2000],
  [30, 1800],
  [50, 1600],
  [80, 1400],
  [120, 1200],
  [200, 1000],
  [Infinity, 800],
];

function ratingFromLoss(avgLossCp) {
  if (avgLossCp === null || avgLossCp === undefined) return null;
  for (const [maxLoss, rating] of RATING_TABLE) {
    if (avgLossCp <= maxLoss) return rating;
  }
  return 800;
}

// REQ: player_profile - clean means no tip visible, no coach shown, and
// the move was never undone.
function isCleanMove(flags, coachShown, undone) {
  if (undone) return false;
  if (coachShown === true) return false;
  const seen = flags ?? {};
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
  // opponent no mate in 1 or 2. Even exchanges and winning captures
  // succeed; a hanging piece alone never fails the move.
  {
    const tag = tags.pjassakerhet;
    tag.occasion = true;
    const newCaps = facts.newThreats.captures ?? [];
    const bestNew = newCaps.reduce((max, capture) => Math.max(max, capture.see ?? 0), 0);
    const newMates = [...(facts.newThreats.mateIn1 ?? []), ...(facts.newThreats.mateIn2 ?? [])];
    tag.details = {
      becameHanging: [...facts.becameHanging],
      newCaptures: newCaps.map((capture) => capture.san),
      newMates,
      gained,
      bestNew,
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

  return { lossCp, lossWp, tags };
}

async function tagMove(input) {
  const modules = await loadGameModules();
  return computeTags(modules, input);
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
  return {
    playerId,
    cleanMoves: ordered.length,
    avgLossCp: roundedAvg,
    ratingEstimate: {
      rating: ratingFromLoss(avgLossCp),
      method: "grov tabell p\u00e5 snittf\u00f6rlust, ej validerad",
    },
    skills,
  };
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
      "status TEXT NOT NULL, stockfish_before TEXT, stockfish_after TEXT, loss_cp REAL, loss_wp REAL, tags TEXT)",
  );
  db.exec("CREATE TABLE IF NOT EXISTS profile_games (session_id TEXT PRIMARY KEY, game_index INTEGER NOT NULL)");
  // Migration for databases created before loss_wp existed.
  const hasLossWp = db
    .prepare("PRAGMA table_info(profile_moves)")
    .all()
    .some((column) => column.name === "loss_wp");
  if (!hasLossWp) db.exec("ALTER TABLE profile_moves ADD COLUMN loss_wp REAL");
  const insertStmt = db.prepare(
    "INSERT INTO profile_moves (player_id, session_id, game_index, halfmove, color, fen_before, fen_after, " +
      "from_sq, to_sq, san, opponent, ai_level, maia_rating, created_at, think_ms, flags, coach_shown, " +
      "undone, clean, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  );
  const pendingStmt = db.prepare(
    "SELECT * FROM profile_moves WHERE status = 'pending' AND clean = 1 ORDER BY id ASC LIMIT 1",
  );
  const profileStmt = db.prepare(
    "SELECT id, loss_cp, loss_wp, tags FROM profile_moves WHERE player_id = ? AND clean = 1 AND status = 'done' ORDER BY id ASC",
  );
  const allScoredStmt = db.prepare(
    "SELECT id, fen_before, fen_after, from_sq, to_sq, stockfish_before, stockfish_after FROM profile_moves " +
      "WHERE player_id = ? AND stockfish_before IS NOT NULL AND stockfish_after IS NOT NULL",
  );
  // Analysis never touches clean: it only writes the engine answers, the
  // loss and the tags. An undo during analysis keeps the move unclean.
  const updateStmt = db.prepare(
    "UPDATE profile_moves SET status = ?, stockfish_before = ?, stockfish_after = ?, loss_cp = ?, loss_wp = ?, tags = ? WHERE id = ?",
  );
  const undoneStmt = db.prepare(
    "UPDATE profile_moves SET undone = 1, clean = 0 WHERE session_id = ? AND game_index = ? AND halfmove = ?",
  );
  const gameGetStmt = db.prepare("SELECT game_index FROM profile_games WHERE session_id = ?");
  const gameSetStmt = db.prepare(
    "INSERT INTO profile_games (session_id, game_index) VALUES (?, ?) " +
      "ON CONFLICT(session_id) DO UPDATE SET game_index = excluded.game_index",
  );
  const parseRow = (row) => ({
    id: row.id,
    lossCp: row.loss_cp,
    lossWp: row.loss_wp,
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
    profileRows: (playerId) => profileStmt.all(playerId).map(parseRow),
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
    profileRows: (playerId) =>
      moves
        .filter((move) => move.playerId === playerId && move.clean && move.status === "done")
        .map((move) => ({ id: move.id, lossCp: move.lossCp, lossWp: move.lossWp, tags: move.tags })),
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

  async function processOne() {
    if (closed) return;
    let row = null;
    try {
      row = backend.takePending();
      if (row === null) return;
      const fenBefore = row.fen_before ?? row.fenBefore;
      const fenAfter = row.fen_after ?? row.fenAfter;
      const from = row.from_sq ?? row.from;
      const to = row.to_sq ?? row.to;
      const modules = await loadGameModules();
      const [stockfishBefore, stockfishAfter] = await Promise.all([
        analyseFen(fenBefore),
        analyseFen(fenAfter),
      ]);
      const { lossCp, lossWp, tags } = computeTags(modules, {
        fenBefore,
        fenAfter,
        from,
        to,
        stockfishBefore,
        stockfishAfter,
      });
      backend.finishMove(row.id, { stockfishBefore, stockfishAfter, lossCp, lossWp, tags });
    } catch (error) {
      if (row !== null) {
        try {
          backend.failMove(row.id);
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

  function getProfile(playerId = PLAYER_ID) {
    return { ...buildProfile(playerId, backend.profileRows(playerId)), storage };
  }

  return {
    recordMove,
    markUndone: (sessionId, gameIndex, halfmove) =>
      backend.markUndone(sessionId, gameIndex, halfmove),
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
  RATING_TABLE,
  isCleanMove,
  moverLoss,
  ratingFromLoss,
  computeTags,
  tagMove,
  buildProfile,
  createProfiler,
};
