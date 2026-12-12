// REQ: adaptive_opponent - the adaptive Maia level, picked deterministically
// on the server when a game starts and fixed for the whole game. The level
// is the nearest Maia level (100-grid: 600, 700, ..., 2600) to anchor +
// result adjustment + challenge, clamped to 600..2600. The anchor is the
// profile rating estimate (the manual Maia rating while the profile has
// too little data), which keeps its own 200-grid. Two straight decisive
// games move the adjustment +100 (wins) or -100 (losses); draws do not
// count. The adjustment is capped at +-400 from the anchor and reset when
// the anchor moves a full level. No engine calls: pure arithmetic plus a
// small SQLite store for finished adaptive games, next to the profile
// database.
const fs = require("node:fs");
const path = require("node:path");

// The Maia3 model answers differently at 100-steps (measured: distinct
// top moves and shifting top probabilities at 600/700/800), so the
// adaptive level uses the fine grid while the profile estimate keeps
// the 200-grid from server/profile.js.
const ADAPTIVE_LEVELS = Array.from({ length: 21 }, (_, index) => 600 + index * 100);

const CHALLENGE_OFFSETS = { easier: -100, even: 0, harder: 100 };

// Ties round up: with ascending levels, <= keeps the higher of two
// equally near levels.
function nearestMaiaLevel(value) {
  const clamped = Math.min(2600, Math.max(600, value));
  let best = ADAPTIVE_LEVELS[0];
  for (const level of ADAPTIVE_LEVELS) {
    if (Math.abs(level - clamped) <= Math.abs(best - clamped)) best = level;
  }
  return best;
}

// REQ: adaptive_opponent - the level for a new adaptive game. Without an
// anchor the manual rating is used and flagged as too little data.
function chooseAdaptiveLevel({ anchor, manualRating, adjustment, challenge }) {
  if (anchor === null || anchor === undefined) {
    return { level: nearestMaiaLevel(manualRating), anchor: null, adjustment: 0, tooLittleData: true };
  }
  const offset = CHALLENGE_OFFSETS[challenge] ?? CHALLENGE_OFFSETS.even;
  const level = nearestMaiaLevel(anchor + adjustment + offset);
  return { level, anchor, adjustment, tooLittleData: false };
}

// The human's result for an ended game, or null while it is still playing.
// Checkmate names the mover as winner; stalemate has no winner and counts
// as a draw. The same mapping decides what gets recorded.
function gameResult({ status, winner, humanColor }) {
  if (status === "playing") return null;
  if (winner === null || winner === undefined) return "draw";
  return winner === humanColor ? "win" : "loss";
}

// The adjustment the next game would use: the stored value, or zero when
// the anchor moved (or never existed).
function effectiveAdjustment(stored, anchor) {
  if (anchor === null || anchor === undefined) return 0;
  if (stored === null || stored === undefined || stored.anchor !== anchor) return 0;
  return stored.adjustment;
}

// REQ: adaptive_opponent - the stored tuning after a finished game.
// Draws and games without an anchor leave it alone. After an adjustment
// the streak restarts: the next step needs two NEW decisive games at the
// current anchor, counted in decisiveSince. A missing count (older state)
// starts a fresh streak.
function adjustmentAfterGame({
  storedAnchor,
  storedAdjustment,
  storedDecisiveSince,
  gameAnchor,
  recentDecisive,
  countsTowardStreak = true,
}) {
  if (gameAnchor === null || gameAnchor === undefined) {
    return {
      anchor: storedAnchor,
      adjustment: storedAdjustment,
      decisiveSince: storedDecisiveSince ?? 0,
    };
  }
  let adjustment;
  let decisiveSince;
  if (storedAnchor === gameAnchor) {
    adjustment = storedAdjustment;
    decisiveSince = storedDecisiveSince ?? 0;
  } else {
    adjustment = 0;
    decisiveSince = 0;
  }
  if (countsTowardStreak) decisiveSince += 1;
  const [latest, previous] = recentDecisive ?? [];
  if (decisiveSince >= 2 && latest === "win" && previous === "win") {
    adjustment = Math.min(adjustment + 100, 400);
    decisiveSince = 0;
  } else if (decisiveSince >= 2 && latest === "loss" && previous === "loss") {
    adjustment = Math.max(adjustment - 100, -400);
    decisiveSince = 0;
  }
  return { anchor: gameAnchor, adjustment, decisiveSince };
}

const RESULT_SV = { win: "vinst", loss: "förlust", draw: "remi" };
const REASON_SV = { resigned: "uppgivet", abandoned: "avbrutet" };

// REQ: adaptive_opponent - a finished game in plain Swedish: the result
// plus how it ended (given up, abandoned, with undo) when relevant.
function describeGameResult(game) {
  const markers = [];
  if (REASON_SV[game.reason] !== undefined) markers.push(REASON_SV[game.reason]);
  if (game.withUndo === true) markers.push("med ångra");
  const base = RESULT_SV[game.result] ?? game.result;
  return markers.length === 0 ? base : `${base} (${markers.join(", ")})`;
}

// REQ: adaptive_opponent - the profile page section: the last games with
// levels and results, plus how the next level is computed, all in plain
// Swedish with no internal keys.
function summarizeAdaptive({ profile, stored, recentGames }) {
  const games = (recentGames ?? []).slice(0, 20).map((game) => ({
    level: game.level,
    result: game.result,
    reason: game.reason ?? null,
    withUndo: game.withUndo === true,
    plies: game.plies,
    endedAt: game.endedAt,
  }));
  const rating = profile?.ratingEstimate ?? null;
  const anchor = rating !== null && rating !== undefined ? (rating.rating ?? null) : null;
  const anchorMoves = rating !== null && rating !== undefined ? (rating.moves ?? 0) : 0;
  if (anchor === null || anchor === undefined) {
    return {
      games,
      // REQ: coach_game - training games never reach the adaptive store,
      // so this stays empty after coach games; same list as games.
      recentGames: games,
      anchor: null,
      anchorMoves,
      adjustment: 0,
      nextLevels: null,
      tooLittleData: true,
      explanation: [
        "Ingen rating ännu (färre än 20 rena drag).",
        "Nästa nivå: manuell Maia-rating.",
      ],
    };
  }
  const adjustment = effectiveAdjustment(stored, anchor);
  const nextLevels = {};
  for (const challenge of ["easier", "even", "harder"]) {
    nextLevels[challenge] = chooseAdaptiveLevel({
      anchor,
      manualRating: anchor,
      adjustment,
      challenge,
    }).level;
  }
  const recentWords = games.slice(0, 3).map(describeGameResult).join(", ");
  const sign = adjustment > 0 ? "+" : "";
  return {
    games,
    // REQ: coach_game - training games never reach the adaptive store,
    // so this stays empty after coach games; same list as games.
    recentGames: games,
    anchor,
    anchorMoves,
    adjustment,
    nextLevels,
    tooLittleData: false,
    explanation: [
      `Ankare: ~${anchor} (${anchorMoves} rena drag).`,
      `Resultatjustering: ${sign}${adjustment} (max ±400).`,
      games.length === 0
        ? "Inga avslutade anpassade partier ännu."
        : `Senaste partierna: ${recentWords}.`,
      `Nästa nivå: Lättare ${nextLevels.easier} · Jämn ${nextLevels.even} · Svårare ${nextLevels.harder}.`,
    ],
  };
}

const GAME_RESULTS = new Set(["win", "loss", "draw"]);

function failInvalid(message) {
  const error = new Error(message);
  error.code = "INVALID";
  throw error;
}

// REQ: adaptive_opponent - finished adaptive games land in data/ next to
// the profile database, in their own SQLite file. Existing data is never
// touched: new tables only.
function createAdaptiveStore(dbPath) {
  const dir = path.dirname(dbPath);
  fs.mkdirSync(dir, { recursive: true });
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(dbPath);
  db.exec(
    "CREATE TABLE IF NOT EXISTS adaptive_games (" +
      "id INTEGER PRIMARY KEY AUTOINCREMENT, player_id TEXT NOT NULL, session_id TEXT NOT NULL, " +
      "game_index INTEGER NOT NULL, result TEXT NOT NULL, level INTEGER NOT NULL, " +
      "anchor INTEGER, adjustment INTEGER NOT NULL, challenge TEXT NOT NULL, " +
      "plies INTEGER NOT NULL, ended_at INTEGER NOT NULL, reason TEXT, " +
      "with_undo INTEGER NOT NULL DEFAULT 0, " +
      "UNIQUE (player_id, session_id, game_index))",
  );
  db.exec(
    "CREATE TABLE IF NOT EXISTS adaptive_state (" +
      "player_id TEXT PRIMARY KEY, anchor INTEGER, adjustment INTEGER NOT NULL, " +
      "decisive_since INTEGER NOT NULL DEFAULT 0)",
  );
  // Older databases gain the newer columns without touching stored rows.
  for (const statement of [
    "ALTER TABLE adaptive_games ADD COLUMN reason TEXT",
    "ALTER TABLE adaptive_games ADD COLUMN with_undo INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE adaptive_state ADD COLUMN decisive_since INTEGER NOT NULL DEFAULT 0",
  ]) {
    try {
      db.exec(statement);
    } catch (error) {
      if (!/duplicate column name/i.test(error instanceof Error ? error.message : String(error))) {
        throw error;
      }
    }
  }
  const insertStmt = db.prepare(
    "INSERT INTO adaptive_games (player_id, session_id, game_index, result, level, anchor, " +
      "adjustment, challenge, plies, ended_at, reason, with_undo) " +
      "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  );
  const recentStmt = db.prepare(
    "SELECT level, result, plies, ended_at, reason, with_undo FROM adaptive_games " +
      "WHERE player_id = ? ORDER BY id DESC LIMIT ?",
  );
  // A win with undo neither steps the adjustment nor breaks a loss
  // streak, so it stays out of the streak pair; an undo loss still counts.
  const decisiveStmt = db.prepare(
    "SELECT result FROM adaptive_games WHERE player_id = ? AND anchor IS ? " +
      "AND result IN ('win', 'loss') AND NOT (with_undo = 1 AND result = 'win') " +
      "ORDER BY id DESC LIMIT ?",
  );
  const stateGetStmt = db.prepare("SELECT anchor, adjustment, decisive_since FROM adaptive_state WHERE player_id = ?");
  const stateSetStmt = db.prepare(
    "INSERT INTO adaptive_state (player_id, anchor, adjustment, decisive_since) VALUES (?, ?, ?, ?) " +
      "ON CONFLICT(player_id) DO UPDATE SET anchor = excluded.anchor, " +
      "adjustment = excluded.adjustment, decisive_since = excluded.decisive_since",
  );
  return {
    recordResult(entry) {
      if (!GAME_RESULTS.has(entry.result)) failInvalid(`unknown adaptive result ${entry.result}`);
      Number(
        insertStmt.run(
          entry.playerId ?? "default",
          entry.sessionId,
          entry.gameIndex,
          entry.result,
          entry.level,
          entry.anchor ?? null,
          entry.adjustment,
          entry.challenge,
          entry.plies,
          entry.endedAt,
          entry.reason ?? null,
          entry.withUndo ? 1 : 0,
        ).lastInsertRowid,
      );
    },
    recentGames(limit = 20) {
      return recentStmt.all("default", limit).map((row) => ({
        level: row.level,
        result: row.result,
        plies: row.plies,
        endedAt: row.ended_at,
        reason: row.reason,
        withUndo: row.with_undo === 1,
      }));
    },
    recentDecisive(anchor, limit = 2) {
      return decisiveStmt.all("default", anchor, limit).map((row) => row.result);
    },
    getState() {
      const row = stateGetStmt.get("default");
      if (row === undefined) return { anchor: null, adjustment: 0, decisiveSince: 0 };
      return {
        anchor: row.anchor,
        adjustment: row.adjustment,
        decisiveSince: row.decisive_since ?? 0,
      };
    },
    setState(state) {
      stateSetStmt.run("default", state.anchor ?? null, state.adjustment, state.decisiveSince ?? 0);
    },
    close() {
      db.close();
    },
  };
}

module.exports = {
  ADAPTIVE_LEVELS,
  CHALLENGE_OFFSETS,
  gameResult,
  nearestMaiaLevel,
  chooseAdaptiveLevel,
  effectiveAdjustment,
  adjustmentAfterGame,
  summarizeAdaptive,
  createAdaptiveStore,
};
