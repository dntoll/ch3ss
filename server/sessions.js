// REQ: stockfish_engine, maia_engine - engine backends behind a tiny
// interface so tests can inject scripted fakes. Real backends spawn lazily
// on first use and are shared per store.
const stockfishModule = require("./stockfish.js");
const maiaModule = require("./maia.js");
const coachModule = require("./coach.js");
const coachFacts = require("./coach_facts.js");
const openingsModule = require("./openings.js");
const profileModule = require("./profile.js");
const adaptiveModule = require("./adaptive.js");
const knowledgeModule = require("./opening_knowledge.js");
const winPct = require("./win_percent.js");

function resolveStockfishCommand() {
  if (process.env.STOCKFISH_PATH) return process.env.STOCKFISH_PATH;
  const vendor = path.join(process.cwd(), "vendor-native", "stockfish");
  try {
    fs.accessSync(vendor, fs.constants.X_OK);
    return vendor;
  } catch {
    return "stockfish";
  }
}

function realBackends() {
  let pool = null;
  let maiaEngine = null;
  const ensurePool = () => {
    if (pool === null) {
      pool = stockfishModule.createStockfishPool({ command: resolveStockfishCommand(), maxProcesses: 2 });
    }
    return pool;
  };
  const ensureMaia = () => {
    if (maiaEngine === null) maiaEngine = maiaModule.createMaiaEngine();
    return maiaEngine;
  };
  return {
    stockfish: {
      play: (fen, opts, signal) => ensurePool().play(fen, opts, signal),
      analyse: (fen, opts, signal) => ensurePool().analyse(fen, opts, signal),
      close: async () => {
        await pool?.close();
      },
    },
    maia: {
      play: (fen, opts) => ensureMaia().play(fen, opts),
      analyse: (fen, opts) => ensureMaia().analyse(fen, opts),
      close: async () => {
        await maiaEngine?.close();
      },
    },
  };
}

// REQ: server_sessions - server-owned game sessions. Each player gets a
// session with a cryptographic id. The server owns the position, move
// history, undo/redo stacks, and game settings; clients only send actions
// and render the returned state. Sessions persist in SQLite so they survive
// server restarts, idle sessions expire after seven days, and actions in
// one session are serialised so concurrent requests cannot corrupt state.
//
// Chess rules are NOT reimplemented here: validated actions reuse the exact
// controller transitions (advanceAfterMove, undoMove, redoMove,
// startNewGame) also used by the client, so server and client can never
// disagree about the rules. The analysis module is untouched.

// REQ: adaptive_opponent - pick the adaptive level when a vs-computer
// game starts against the adaptive Maia: anchor plus stored adjustment
// plus challenge, rounded to the nearest Maia level. Without an anchor
// the manual rating is used and the game is flagged as too little data.
// The picked level is baked into maiaRating so every engine path keeps
// working unchanged.
function resolveAdaptiveStart(picks, profiler, adaptiveStore) {
  if (picks.mode !== "vs-computer" || picks.opponent !== "maia-adaptive") {
    return {
      active: false,
      level: null,
      anchor: null,
      adjustment: 0,
      note: null,
      since: Date.now(),
    };
  }
  const profile = profiler.getProfile();
  const estimate = profile.ratingEstimate ?? null;
  const anchor = estimate !== null && estimate.rating !== null ? estimate.rating : null;
  const stored = adaptiveStore.getState();
  const adjustment = anchor === null || stored.anchor !== anchor ? 0 : stored.adjustment;
  const chosen = adaptiveModule.chooseAdaptiveLevel({
    anchor,
    manualRating: picks.maiaRating,
    adjustment,
    challenge: picks.challenge,
  });
  picks.maiaRating = chosen.level;
  if (anchor === null) {
    return {
      active: true,
      level: chosen.level,
      anchor: null,
      adjustment: 0,
      note: `Maia ${chosen.level} – för lite data ännu, spelar på vald rating.`,
      since: Date.now(),
    };
  }
  return {
    active: true,
    level: chosen.level,
    anchor,
    adjustment,
    note: `Maia ${chosen.level} – vald efter din profil (cirka ${anchor}, ${profile.cleanMoves} rena drag).`,
    since: Date.now(),
  };
}

// REQ: adaptive_opponent - record a finished adaptive game and move the
// stored adjustment from the trailing decisive games at the same anchor.
// Only a playing-to-ended transition records: games ended before the
// first move never reach here, while given-up and abandoned games arrive
// with a reason. A game where the player
// used undo is flagged "med ångra": a loss still counts, but a win or
// draw with undo moves neither the adjustment nor the streak, and it
// does not break a loss streak either.
function maybeRecordAdaptiveResult({ id, profiler, adaptiveStore, prev, next, reason }) {
  try {
    if (prev.status !== "playing" || next.status === "playing") return;
    if (next.adaptive !== true) return;
    // REQ: coach_game - training games never touch the adaptive record.
    if (next.coachGame === true) return;
    const result = adaptiveModule.gameResult(next);
    if (result === null) return;
    let withUndo = false;
    try {
      withUndo = profiler.gameHasUndone(id, profiler.gameIndexOf(id));
    } catch {
      // The flag is informative; the result still records.
    }
    adaptiveStore.recordResult({
      sessionId: id,
      gameIndex: profiler.gameIndexOf(id),
      result,
      level: next.adaptiveLevel,
      anchor: next.adaptiveAnchor,
      adjustment: next.adaptiveAdjustment,
      challenge: next.adaptiveChallenge,
      plies: next.past.length,
      endedAt: Date.now(),
      reason: reason ?? null,
      withUndo,
    });
    if (result !== "draw" && next.adaptiveAnchor !== null && next.adaptiveAnchor !== undefined) {
      const recent = adaptiveStore.recentDecisive(next.adaptiveAnchor, 2);
      const current = adaptiveStore.getState();
      const stepped = adaptiveModule.adjustmentAfterGame({
        storedAnchor: current.anchor,
        storedAdjustment: current.adjustment,
        storedDecisiveSince: current.decisiveSince,
        gameAnchor: next.adaptiveAnchor,
        recentDecisive: recent,
        countsTowardStreak: !withUndo || result === "loss",
      });
      adaptiveStore.setState(stepped);
    }
  } catch (error) {
    console.warn(`adaptive recording failed: ${error instanceof Error ? error.message : error}`);
  }
}

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SQUARE_RE = /^[a-h][1-8]$/;

let DatabaseSync = null;
try {
  DatabaseSync = require("node:sqlite").DatabaseSync;
} catch {
  DatabaseSync = null;
}

// The game code is TypeScript; Node strips types on import. Loaded once.
// The analysis modules are only read (payloads, SAN names, diffs,
// effective attackers) to build prompt facts, never changed.
let gameModules = null;
function loadGameModules() {
  if (gameModules === null) {
    gameModules = Promise.all([
      import("../src/controller.ts"),
      import("../src/model.ts"),
      import("../src/engine.ts"),
      import("../src/position_payload.ts"),
      import("../src/engine_client.ts"),
      import("../src/analysis/san.ts"),
      import("../src/analysis/diff.ts"),
      import("../src/analysis/effective.ts"),
      import("../src/analysis/squares.ts"),
      import("../src/analysis/analyze.ts"),
      import("../src/analysis/threats.ts"),
    ]).then(
      ([controller, model, engine, positionPayload, engineClient, san, diff, effective, squares, analyze, threats]) => ({
        controller,
        model,
        engine,
        positionPayload,
        engineClient,
        san,
        diff,
        effective,
        squares,
        analyze,
        threats,
      }),
    );
  }
  return gameModules;
}

// REQ: server_analysis - payloads are pure functions of the position, so
// identical FENs share one cached payload instead of recomputing.
const payloadCache = new Map();
function cachedPayload(modules, state) {
  const fen = modules.model.toFen(
    state.board,
    state.turn,
    state.castlingRights,
    state.enPassantTarget,
  );
  let found = payloadCache.get(fen);
  if (found === undefined) {
    if (payloadCache.size >= 1000) payloadCache.clear();
    found = modules.positionPayload.buildPositionPayload(state);
    payloadCache.set(fen, found);
  }
  return found;
}

function sameMove(a, b) {
  return (
    a.fromFile === b.fromFile &&
    a.fromRow === b.fromRow &&
    a.toFile === b.toFile &&
    a.toRow === b.toRow
  );
}

// REQ: mixed_opponent - normalize one pooled candidate to from/to squares
// plus an optional promotion: an EngineMove object or a LAN string. Null
// when the shape is unusable, so it is ignored instead of stalling.
function normalizeMixedUci(value) {
  let uci = value;
  if (typeof uci === "string") {
    const token = uci.trim().split(/\s+/)[0] ?? "";
    if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(token)) return null;
    const out = { from: token.slice(0, 2), to: token.slice(2, 4) };
    if (token.length === 5) out.promotion = token[4];
    return out;
  }
  if (uci !== null && typeof uci === "object") {
    if (uci.move !== null && typeof uci.move === "object") uci = uci.move;
    if (typeof uci.from !== "string" || typeof uci.to !== "string") return null;
    if (!/^[a-h][1-8]$/.test(uci.from) || !/^[a-h][1-8]$/.test(uci.to)) return null;
    const out = { from: uci.from, to: uci.to };
    if (typeof uci.promotion === "string" && uci.promotion.length > 0) {
      out.promotion = uci.promotion;
    }
    return out;
  }
  return null;
}

// REQ: mixed_opponent - pool the three models: one classic move, up to
// three Stockfish MultiPV lines at the level's skill and thinking time,
// and three temperature-sampled Maia moves at the game rating. Failed,
// illegal and missing answers never reach the pool.
async function mixedPool(backends, modules, state, fen) {
  const seen = new Set();
  const pool = [];
  const push = (value) => {
    const uci = normalizeMixedUci(value);
    if (uci === null) return;
    const key = `${uci.from}${uci.to}${uci.promotion ?? ""}`;
    if (seen.has(key)) return;
    seen.add(key);
    pool.push(uci);
  };
  try {
    const pick = modules.engine.engineChooseMove(
      state.board,
      state.turn,
      state.castlingRights,
      state.enPassantTarget,
      state.aiLevel,
    );
    push(pick === null ? null : coordsToUci(pick));
  } catch {
    // A failed classic suggestion only shrinks the pool.
  }
  try {
    const { skill, movetimeMs } = stockfishModule.levelToPlay(state.aiLevel);
    const answer = await backends.stockfish.analyse(fen, { skill, movetimeMs, multipv: 3 });
    for (const line of (answer.lines ?? []).slice(0, 3)) {
      push(Array.isArray(line.pv) ? (line.pv[0] ?? null) : null);
    }
  } catch {
    // A failed Stockfish analysis only shrinks the pool.
  }
  for (let sample = 0; sample < 3; sample += 1) {
    try {
      push(await backends.maia.play(fen, { elo: state.maiaRating, temperature: 1 }));
    } catch {
      // A failed Maia sample only shrinks the pool.
    }
  }
  return pool;
}

// REQ: mixed_opponent - pick uniformly among the pooled candidates that
// are legal in the position; null when the pool holds no legal move, so
// the caller falls back to a random legal move.
function mixedPick(modules, state, pool) {
  let legal = [];
  try {
    legal = modules.model.allLegalMoves(
      state.board,
      state.turn,
      state.enPassantTarget,
      state.castlingRights,
    );
  } catch {
    legal = [];
  }
  const matching = [];
  for (const uci of pool) {
    if (legal.some((move) => sameMove(move, uciToMove(uci)))) matching.push(uci);
  }
  if (matching.length === 0) return null;
  return matching[Math.floor(Math.random() * matching.length) % matching.length];
}

// REQ: stockfish_engine, maia_engine - every computer reply is computed
// on the server: classic synchronously, Stockfish through the native UCI
// pool, Maia through onnxruntime-node. A failed or illegal suggestion
// falls back to a random legal move so the game never stalls.
// REQ: computer_reply_failsafe - the fallback covers every direct
// opponent: an engine that throws leaves uci empty and the shared tail
// below plays a random legal move instead of failing the action.
async function computerReply(modules, backends, state) {
  const { controller, engine, model } = modules;
  if (
    state.mode !== "vs-computer" ||
    state.status !== "playing" ||
    state.turn === state.humanColor
  ) {
    fail("ILLEGAL", "not the computer's turn");
  }
  // REQ: opening_knowledge - drill replies come from the same book line
  // while the history is still on it, so the drill plays the whole line
  // with automatic opponent moves. Off the line (fortsatt mode after a
  // deviation) the reply falls through to the normal engine path.
  const practice = state.practice ?? null;
  if (practice !== null && practice.status === "ongoing") {
    const sans = openingsModule.historySans(state);
    if (
      sans.length < practice.sans.length &&
      sans.every(
        (san, index) =>
          openingsModule.normalizeSan(san) === openingsModule.normalizeSan(practice.sans[index]),
      )
    ) {
      const expected = practice.sans[sans.length];
      let legal = [];
      try {
        legal = model.allLegalMoves(
          state.board,
          state.turn,
          state.enPassantTarget,
          state.castlingRights,
        );
      } catch {
        legal = [];
      }
      for (const move of legal) {
        let name;
        try {
          name = modules.san.toSan(
            state.board,
            move,
            state.enPassantTarget,
            state.castlingRights,
          );
        } catch {
          continue;
        }
        if (openingsModule.normalizeSan(name) === openingsModule.normalizeSan(expected)) {
          // The controller rebuilds the state and drops the drill, so it
          // is carried over explicitly.
          return {
            ...controller.advanceAfterMove(
              state,
              move.fromFile,
              move.fromRow,
              move.toFile,
              move.toRow,
            ),
            practice,
          };
        }
      }
    }
  }
  const fen = model.toFen(state.board, state.turn, state.castlingRights, state.enPassantTarget);
  let uci = null;
  if (state.opponent === "classic") {
    try {
      const pick = engine.engineChooseMove(
        state.board,
        state.turn,
        state.castlingRights,
        state.enPassantTarget,
        state.aiLevel,
      );
      uci = pick === null ? null : coordsToUci(pick);
    } catch {
      uci = null;
    }
  } else if (state.opponent === "stockfish") {
    try {
      const { skill, movetimeMs } = stockfishModule.levelToPlay(state.aiLevel);
      const played = await backends.stockfish.play(fen, { skill, movetimeMs });
      uci = played.move;
    } catch {
      // A failed Stockfish reply falls through to the random legal move.
      uci = null;
    }
  } else if (state.opponent === "maia" || state.opponent === "maia-adaptive") {
    // The adaptive choice is baked into maiaRating at game start; replies
    // use the Maia engine like a manual Maia game.
    try {
      uci = await backends.maia.play(fen, { elo: state.maiaRating, temperature: 1 });
    } catch {
      // A failed Maia reply falls through to the random legal move.
      uci = null;
    }
  } else if (state.opponent === "mixed") {
    // REQ: mixed_opponent - one reply pooled from all three models; the
    // shared tail verifies it and falls back to a random legal move.
    uci = mixedPick(modules, state, await mixedPool(backends, modules, state, fen));
  } else {
    fail("INVALID", `unknown opponent ${state.opponent}`);
  }
  const all = model.allLegalMoves(
    state.board,
    state.turn,
    state.enPassantTarget,
    state.castlingRights,
  );
  if (all.length === 0) fail("ILLEGAL", "no legal moves");
  const candidate = uci === null ? null : uciToMove(uci);
  const move =
    candidate !== null && all.some((m) => sameMove(m, candidate))
      ? candidate
      : modules.engineClient.chooseRandomMove(all);
  if (move === null) fail("ILLEGAL", "no legal moves");
  const replied = controller.advanceAfterMove(
    state,
    move.fromFile,
    move.fromRow,
    move.toFile,
    move.toRow,
  );
  // A drill continues across engine replies (fortsatt mode off the line);
  // the controller rebuild drops it, so carry it explicitly.
  if ((state.practice ?? null) !== null && (replied.practice ?? null) === null) {
    return { ...replied, practice: state.practice };
  }
  return replied;
}

function coordsToUci(move) {
  const name = (file, row) => String.fromCharCode(97 + file) + String(8 - row);
  return { from: name(move.fromFile, move.fromRow), to: name(move.toFile, move.toRow) };
}

function uciToMove(uci) {
  return {
    fromFile: uci.from.charCodeAt(0) - 97,
    fromRow: 8 - Number(uci.from[1]),
    toFile: uci.to.charCodeAt(0) - 97,
    toRow: 8 - Number(uci.to[1]),
  };
}

function isValidId(id) {
  return typeof id === "string" && UUID_RE.test(id);
}

function squareToCoords(square) {
  return {
    file: square.charCodeAt(0) - "a".charCodeAt(0),
    row: 8 - Number(square[1]),
  };
}

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function checkFound(session) {
  if (session === null) fail("NOT_FOUND", "unknown session");
  return session;
}

// REQ: coach_game - the old engine opponent "coach" is gone: stored
// games with it cannot continue. They fail instead of starting over or
// silently migrating to another opponent.
function rejectLegacyCoach(state) {
  if (state.opponent === "coach") {
    fail("GONE", "gammalt coachparti: starta ett nytt coachparti under Öva");
  }
}

// Strict where the server is authoritative: anything outside the known
// values is a 400, never silently coerced.
function checkSettingsPatch(patch) {
  if (typeof patch !== "object" || patch === null || Array.isArray(patch)) {
    fail("INVALID", "settings patch must be an object");
  }
  const allowed = ["aiLevel", "opponent", "maiaRating"];
  const keys = Object.keys(patch);
  if (keys.length === 0 || keys.some((key) => !allowed.includes(key))) {
    fail("INVALID", "settings patch has no known keys");
  }
  const out = {};
  if (patch.aiLevel !== undefined) {
    if (!Number.isInteger(patch.aiLevel) || patch.aiLevel < 1 || patch.aiLevel > 5) {
      fail("INVALID", "aiLevel must be 1-5");
    }
    out.aiLevel = patch.aiLevel;
  }
  if (patch.opponent !== undefined) {
    // The old coach opponent is gone: coach games start from Öva with
    // the coach flag instead, so "coach" is rejected like any unknown
    // opponent. REQ: coach_game
    if (
      patch.opponent !== "classic" &&
      patch.opponent !== "stockfish" &&
      patch.opponent !== "maia" &&
      patch.opponent !== "mixed"
    ) {
      fail("INVALID", "unknown opponent");
    }
    out.opponent = patch.opponent;
  }
  if (patch.maiaRating !== undefined) {
    if (
      !Number.isInteger(patch.maiaRating) ||
      patch.maiaRating < 600 ||
      patch.maiaRating > 2600
    ) {
      fail("INVALID", "maiaRating must be 600-2600");
    }
    out.maiaRating = patch.maiaRating;
  }
  return out;
}

function checkNewGame(body) {
  const picks = {
    mode: "two-player",
    humanColor: "white",
    aiLevel: 3,
    opponent: "classic",
    maiaRating: 1500,
    challenge: "even",
    // REQ: opening_knowledge - a drill starts like a normal game plus a
    // validated practice spec; null means an ordinary game.
    practice: null,
    // REQ: coach_game - a training game against the coach, started from
    // Öva with one button: the model picks color, opening and moves.
    coachGame: false,
  };
  if (body.mode !== undefined) {
    if (body.mode !== "two-player" && body.mode !== "vs-computer") fail("INVALID", "unknown mode");
    picks.mode = body.mode;
  }
  if (body.humanColor !== undefined) {
    if (body.humanColor !== "white" && body.humanColor !== "black") {
      fail("INVALID", "unknown humanColor");
    }
    picks.humanColor = body.humanColor;
  }
  if (body.aiLevel !== undefined) {
    if (!Number.isInteger(body.aiLevel) || body.aiLevel < 1 || body.aiLevel > 5) {
      fail("INVALID", "aiLevel must be 1-5");
    }
    picks.aiLevel = body.aiLevel;
  }
  if (body.opponent !== undefined) {
    // The old coach opponent is gone: coach games start from Öva with
    // the coach flag instead, so "coach" is rejected like any unknown
    // opponent. REQ: coach_game
    if (
      body.opponent !== "classic" &&
      body.opponent !== "stockfish" &&
      body.opponent !== "maia" &&
      body.opponent !== "maia-adaptive" &&
      body.opponent !== "mixed"
    ) {
      fail("INVALID", "unknown opponent");
    }
    picks.opponent = body.opponent;
  }
  if (body.coach !== undefined) {
    // REQ: coach_game - the Öva button starts a training game with the
    // coach flag; the model picks the color, so any valid color may be
    // sent. A coach game is always vs-computer and never a drill.
    if (body.coach !== true) fail("INVALID", "coach must be true");
    if (picks.mode !== "vs-computer") fail("INVALID", "coach needs a vs-computer game");
    picks.coachGame = true;
  }
  if (body.challenge !== undefined) {
    if (body.challenge !== "easier" && body.challenge !== "even" && body.challenge !== "harder") {
      fail("INVALID", "unknown challenge");
    }
    picks.challenge = body.challenge;
  }
  if (body.maiaRating !== undefined) {
    if (!Number.isInteger(body.maiaRating) || body.maiaRating < 600 || body.maiaRating > 2600) {
      fail("INVALID", "maiaRating must be 600-2600");
    }
    picks.maiaRating = body.maiaRating;
  }
  // REQ: opening_knowledge - the drill spec: which family, which color,
  // whether a deviation ends the drill or continues, and whether to play
  // the recommended (weakest) line or the main line. A drill needs a
  // vs-computer game as the practised color; anything else is rejected.
  if (body.practice !== undefined) {
    const spec = body.practice;
    if (typeof spec !== "object" || spec === null || Array.isArray(spec)) {
      fail("INVALID", "practice must be an object");
    }
    if (typeof spec.familyId !== "string" || spec.familyId.length === 0) {
      fail("INVALID", "practice needs a familyId");
    }
    if (spec.color !== "white" && spec.color !== "black") {
      fail("INVALID", "practice color must be white or black");
    }
    if (spec.mode !== "avbryt" && spec.mode !== "fortsatt") {
      fail("INVALID", "practice mode must be avbryt or fortsatt");
    }
    if (spec.lineSource !== "rekommenderad" && spec.lineSource !== "huvudlinje") {
      fail("INVALID", "practice lineSource must be rekommenderad or huvudlinje");
    }
    if (picks.mode !== "vs-computer" || picks.humanColor !== spec.color) {
      fail("INVALID", "practice needs a vs-computer game as the practised color");
    }
    // REQ: coach_game - a training game is never a drill: the model
    // picks the opening itself.
    if (picks.coachGame === true) fail("INVALID", "coach games cannot carry practice");
    picks.practice = {
      familyId: spec.familyId,
      color: spec.color,
      mode: spec.mode,
      lineSource: spec.lineSource,
    };
  }
  return picks;
}

// REQ: player_profile - the client reports which help layers and tips
// were visible in the position and whether a hint had been shown
// before the move. Strict where the server is authoritative: unknown keys
// or non-booleans are a 400, missing means nothing was visible (clean).
// REQ: coach_pause - the silent flag on computerMove is strict: only a
// boolean is accepted, anything else is a 400 like other bad shapes.
function checkSilentMove(silent) {
  if (typeof silent !== "boolean") fail("INVALID", "silent must be a boolean");
  return silent;
}

function checkMoveExtras(action) {
  const out = { flags: {}, coachShown: false };
  if (action.flags !== undefined) {
    if (typeof action.flags !== "object" || action.flags === null || Array.isArray(action.flags)) {
      fail("INVALID", "move flags must be an object");
    }
    for (const [key, value] of Object.entries(action.flags)) {
      if (!profileModule.FLAG_KEYS.includes(key)) fail("INVALID", `unknown move flag ${key}`);
      if (typeof value !== "boolean") fail("INVALID", "move flags must be booleans");
      out.flags[key] = value;
    }
  }
  if (action.coachShown !== undefined) {
    if (typeof action.coachShown !== "boolean") fail("INVALID", "coachShown must be a boolean");
    out.coachShown = action.coachShown;
  }
  return out;
}

// REQ: player_profile - record the player's own moves in games against
// the computer: identities, halfmove number, FENs, the move, opponent,
// timing and visibility flags. Never throws: profiling must not break
// the game.
// REQ: adaptive_opponent - the player's own plies so far: each past
// snapshot carries the side to move, which made that ply.
function humanPlies(state) {
  return state.past.filter((snapshot) => snapshot.turn === state.humanColor).length;
}

function otherSide(color) {
  return color === "white" ? "black" : "white";
}

// REQ: opening_knowledge - the named book entry for a SAN order: the
// longest entry matching a prefix of the order, or null when no prefix
// is named. Game recording and the drill use it for the family and the
// line; the aggregation itself needs no book.
function entryFor(book, sans) {
  if (book === null || book === undefined || !(book.byKey instanceof Map)) return null;
  const moves = (sans ?? [])
    .map((san) => openingsModule.normalizeSan(san))
    .filter((san) => san.length > 0);
  for (let len = moves.length; len >= 1; len--) {
    const key = moves.slice(0, len).join(" ");
    const found = book.byKey.get(key);
    if (found !== undefined) {
      return { key, eco: found.eco, name: found.name, sans: key.split(" ") };
    }
  }
  return null;
}

// REQ: opening_knowledge - White-normalised centipawns for one engine
// score, mates as a large edge, for the drill and feedback quality.
function whiteCp(score, turn) {
  const white = coachFacts.toWhiteScore(score, turn);
  if (white === null || white === undefined) return null;
  if (white.mate !== null && white.mate !== undefined) {
    return white.mate > 0 ? 2000 : -2000;
  }
  if (white.cp === null || white.cp === undefined) return null;
  return Math.max(-2000, Math.min(2000, white.cp));
}

// REQ: opening_knowledge - the SAN the drill expects at this history
// length, or null when the drill already left its line.
function drillExpected(practice, sans) {
  if (practice === null || practice === undefined || practice.status !== "ongoing") return null;
  if (sans.length >= practice.sans.length) return null;
  for (let i = 0; i < sans.length; i++) {
    if (openingsModule.normalizeSan(sans[i]) !== openingsModule.normalizeSan(practice.sans[i])) {
      return null;
    }
  }
  return practice.sans[sans.length];
}

function recordPlayerMove(modules, profiler, id, state, next, extras, book, isPractice) {
  try {
    const mover = state.turn;
    if (state.mode !== "vs-computer" || mover !== state.humanColor) return;
    // REQ: opening_knowledge - drill moves never feed the skill profile
    // or the game statistics: the drill records them as ovning instead.
    if (isPractice === true) return;
    const fenBefore = modules.model.toFen(
      state.board,
      state.turn,
      state.castlingRights,
      state.enPassantTarget,
    );
    const fenAfter = modules.model.toFen(
      next.board,
      next.turn,
      next.castlingRights,
      next.enPassantTarget,
    );
    const action = extras.action;
    profiler.recordMove({
      sessionId: id,
      gameIndex: profiler.gameIndexOf(id),
      halfmove: state.past.length + 1,
      color: mover,
      fenBefore,
      fenAfter,
      from: action.from,
      to: action.to,
      san: next.lastMoveSan,
      opponent: state.opponent,
      aiLevel: state.aiLevel,
      maiaRating: state.maiaRating,
      createdAt: Date.now(),
      thinkMs: profiler.takeThinkMs(id),
      // REQ: player_profile - the server owns afterUndo: a redoable branch
      // in the pre-move state means this half-move was just undone, so the
      // player has seen its consequence. Any client value is overwritten.
      flags: { ...extras.flags, afterUndo: state.future.length > 0 },
      coachShown: extras.coachShown,
    });
    // REQ: opening_knowledge - one game occasion for the same clean move
    // while the pre-move position is still on a book line: book fidelity
    // now, engine quality in the background, per family plus the global
    // total. Unclean moves and post-book moves record nothing.
    const clean = profileModule.isCleanMove(
      { ...extras.flags, afterUndo: state.future.length > 0 },
      extras.coachShown,
      false,
    );
    if (clean === true) {
      const sansBefore = openingsModule.historySans(state);
      if (openingsModule.staysOnBook(book, sansBefore)) {
        const playedSan = next.lastMoveSan;
        if (typeof playedSan === "string" && playedSan.length > 0) {
          const extended = [...sansBefore, playedSan];
          const entry = entryFor(book, extended) ?? entryFor(book, sansBefore);
          const family =
            entry === null
              ? { id: "okand", name: "Okänd" }
              : knowledgeModule.familyOf(entry.eco, entry.name);
          profiler.recordOpening({
            sessionId: id,
            gameIndex: profiler.gameIndexOf(id),
            kind: "parti",
            color: mover,
            familyId: family.id,
            familyName: family.name,
            lineKey: entry === null ? extended.join(" ") : entry.key,
            lineName: entry === null ? "Okänd linje" : openingsModule.formatOpening(entry),
            halfmove: state.past.length + 1,
            fenBefore,
            fenAfter,
            from: action.from,
            to: action.to,
            san: playedSan,
            bookHit: openingsModule.staysOnBook(book, extended),
            createdAt: Date.now(),
          });
        }
      }
    }
  } catch {
    // Profiling must never break the game.
  }
}

// REQ: opening_knowledge - one drill occasion: the player's drill move is
// always recorded as ovning with the drill's family and line (the drill
// has no help layers to dirty it). Avbryt mode ends the drill on the
// first deviation; fortsatt mode keeps playing to the end of the line
// and the post-move feedback judges the deviation. Manual aborts record
// no misses for the unplayed moves. Returns the next state with the
// drill advanced, or null when no drill is ongoing.
function applyPracticeAttempt(modules, profiler, book, id, state, next, action) {
  const practice = state.practice ?? null;
  if (practice === null || practice.status !== "ongoing") return null;
  const mover = state.turn;
  if (mover !== practice.playerColor) return null;
  const sansBefore = openingsModule.historySans(state);
  const expected = drillExpected(practice, sansBefore);
  const playedSan = next.lastMoveSan;
  const bookHit =
    expected !== null &&
    typeof playedSan === "string" &&
    openingsModule.normalizeSan(playedSan) === openingsModule.normalizeSan(expected);
  const fenBefore = modules.model.toFen(
    state.board,
    state.turn,
    state.castlingRights,
    state.enPassantTarget,
  );
  const fenAfter = modules.model.toFen(
    next.board,
    next.turn,
    next.castlingRights,
    next.enPassantTarget,
  );
  try {
    profiler.recordOpening({
      sessionId: id,
      gameIndex: profiler.gameIndexOf(id),
      kind: "ovning",
      color: mover,
      familyId: practice.familyId,
      familyName: practice.familyName,
      lineKey: practice.lineKey,
      lineName: practice.lineName,
      halfmove: state.past.length + 1,
      fenBefore,
      fenAfter,
      from: action.from,
      to: action.to,
      san: typeof playedSan === "string" ? playedSan : "",
      bookHit,
      createdAt: Date.now(),
    });
  } catch {
    // Profiling must never break the game.
  }
  const playerPliesDone = practice.playerPliesDone + 1;
  let status = practice.status;
  if (bookHit !== true && practice.mode === "avbryt") {
    status = "done-deviation";
  } else if (playerPliesDone >= practice.totalPlayerPlies) {
    status = "done-complete";
  }
  return {
    ...next,
    practice: {
      ...practice,
      playerPliesDone,
      status,
      lastAttempt: {
        bookHit,
        expectedSan: expected,
        playedSan: typeof playedSan === "string" ? playedSan : null,
      },
    },
  };
}

// REQ: opening_knowledge - resolve the drill line for a validated practice
// spec: rekommenderad means the weakest practised line (game statistics
// first, otherwise practice statistics), huvudlinje the longest book
// line. Without a book every spec is rejected.
function resolvePractice(book, profiler, spec) {
  const families = knowledgeModule.listFamilies(book);
  const family = families.find((entry) => entry.id === spec.familyId);
  if (family === undefined) fail("INVALID", "unknown opening family");
  const main = knowledgeModule.mainLineOf(family.lines);
  if (main === null) fail("INVALID", "opening family has no lines");
  let line = main;
  if (spec.lineSource === "rekommenderad") {
    const openings = profiler.getProfile().openings;
    for (const kind of ["parti", "ovning"]) {
      const summary = openings?.[kind]?.families.find((entry) => entry.id === spec.familyId);
      if (summary === undefined) continue;
      const pick = knowledgeModule.pickLine(summary.lines, spec.color, null);
      if (pick !== null && pick.reason === "svagaste") {
        const found = family.lines.find((candidate) => candidate.key === pick.lineKey);
        if (found !== undefined) {
          line = found;
          break;
        }
      }
    }
  }
  const totalPlayerPlies = line.sans.filter(
    (_, index) => (index % 2 === 0 ? "white" : "black") === spec.color,
  ).length;
  if (totalPlayerPlies === 0) fail("INVALID", "nothing to practice in this line");
  return {
    familyId: family.id,
    familyName: family.name,
    lineKey: line.key,
    lineName: openingsModule.formatOpening({ eco: line.eco, name: line.name }),
    sans: [...line.sans],
    playerColor: spec.color,
    mode: spec.mode,
    totalPlayerPlies,
    playerPliesDone: 0,
    status: "ongoing",
    lastAttempt: null,
  };
}

function applyValidatedMove(modules, state, from, to) {
  const { controller, model } = modules;
  if (state.status !== "playing") fail("ILLEGAL", "game is over");
  // REQ: computer_opponent - the human moves only their own side: a
  // move action on the computer's turn is illegal and keeps the
  // position. Two-player games are unaffected.
  if (state.mode === "vs-computer" && state.turn !== state.humanColor) {
    fail("ILLEGAL", "not the player's turn");
  }
  const fromSq = squareToCoords(from);
  const toSq = squareToCoords(to);
  const piece = state.board[fromSq.row]?.[fromSq.file] ?? null;
  if (piece === null || piece.color !== state.turn) fail("ILLEGAL", "no movable piece on from square");
  const targets = model.legalMoves(
    state.board,
    fromSq.file,
    fromSq.row,
    state.enPassantTarget,
    state.castlingRights,
  );
  if (!targets.some((move) => move.file === toSq.file && move.row === toSq.row)) {
    fail("ILLEGAL", "illegal move");
  }
  return controller.advanceAfterMove(state, fromSq.file, fromSq.row, toSq.file, toSq.row);
}

function createMemoryBackend() {
  const rows = new Map();
  return {
    persistent: false,
    get(id) {
      return rows.get(id) ?? null;
    },
    set(id, state, now) {
      rows.set(id, { state, updatedAt: now });
    },
    delete(id) {
      rows.delete(id);
    },
    sweepOlderThan(cutoff) {
      let removed = 0;
      for (const [id, row] of rows) {
        if (row.updatedAt < cutoff) {
          rows.delete(id);
          removed += 1;
        }
      }
      return removed;
    },
    close() {},
  };
}

function createSqliteBackend(dbPath) {
  let closed = false;
  const dir = path.dirname(dbPath);
  fs.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec(
    "CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, state TEXT NOT NULL, updated_at INTEGER NOT NULL)",
  );
  const select = db.prepare("SELECT state, updated_at FROM sessions WHERE id = ?");
  const upsert = db.prepare(
    "INSERT INTO sessions (id, state, updated_at) VALUES (?, ?, ?) " +
      "ON CONFLICT(id) DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at",
  );
  const remove = db.prepare("DELETE FROM sessions WHERE id = ?");
  const sweepStmt = db.prepare("DELETE FROM sessions WHERE updated_at < ?");
  return {
    persistent: true,
    get(id) {
      const row = select.get(id);
      if (row === undefined) return null;
      return { state: row.state, updatedAt: row.updated_at };
    },
    set(id, state, now) {
      upsert.run(id, state, now);
    },
    delete(id) {
      remove.run(id);
    },
    sweepOlderThan(cutoff) {
      return Number(sweepStmt.run(cutoff).changes);
    },
    close() {
      if (!closed) {
        closed = true;
        db.close();
      }
    },
  };
}

function createStore(dbPath, overrides = {}) {
  const backend = DatabaseSync === null ? createMemoryBackend() : createSqliteBackend(dbPath);
  const backends = overrides.engines ?? realBackends();
  // REQ: opening_names - the book behind the answered names. Tests inject
  // rows directly; production loads the generated data file lazily and
  // plays nameless when it is missing.
  const bookOverride = overrides.openings;
  const bookOf = () =>
    bookOverride !== undefined ? bookOverride : openingsModule.loadBookSync();
  // REQ: player_profile - the profiler owns its own SQLite file next to
  // the sessions (data/ style, survives restarts), sharing the engine
  // backends for background analysis.
  const profileDbPath =
    process.env.PROFILE_DB_PATH ?? path.join(path.dirname(dbPath), "player_profile.db");
  const profiler = profileModule.createProfiler({ dbPath: profileDbPath, engines: backends });
  // REQ: adaptive_opponent - finished adaptive games land in their own
  // SQLite file next to the profile database (data/ style, survives
  // restarts). Existing game data is never touched: new tables only.
  const adaptiveDbPath =
    process.env.ADAPTIVE_DB_PATH ?? path.join(path.dirname(dbPath), "adaptive.db");
  const adaptiveStore = adaptiveModule.createAdaptiveStore(adaptiveDbPath);
  const chains = new Map();
  // REQ: stockfish_engine - per-session search generations: every write
  // bumps the generation and aborts pending engine analysis, so a stale
  // search never lands on a newer position.
  const generations = new Map();
  const pendingAnalysis = new Map();
  const engineCache = new Map();

  function read(id) {
    if (!isValidId(id)) return null;
    const row = backend.get(id);
    if (row === null) return null;
    if (row.updatedAt < Date.now() - SESSION_TTL_MS) {
      backend.delete(id);
      chains.delete(id);
      return null;
    }
    return { id, state: JSON.parse(row.state) };
  }

  function write(id, state) {
    backend.set(id, JSON.stringify(state), Date.now());
    // REQ: player_profile - think time starts when the position becomes
    // the human's turn against the computer; the next human move reads it.
    try {
      if (
        state.mode === "vs-computer" &&
        state.status === "playing" &&
        state.turn === state.humanColor
      ) {
        profiler.noteTurnStart(id);
      }
    } catch {
      // Profiling must never break the game.
    }
    generations.set(id, (generations.get(id) ?? 0) + 1);
    const pending = pendingAnalysis.get(id);
    if (pending !== undefined) {
      pendingAnalysis.delete(id);
      for (const controller of pending) {
        try {
          controller.abort();
        } catch {
          // A broken controller must not break the write.
        }
      }
    }
    return { id, state };
  }

  function generationOf(id) {
    return generations.get(id) ?? 0;
  }

  function trackController(id) {
    const controller = new AbortController();
    let set = pendingAnalysis.get(id);
    if (set === undefined) {
      set = new Set();
      pendingAnalysis.set(id, set);
    }
    set.add(controller);
    return controller;
  }

  function untrackController(id, controller) {
    const live = pendingAnalysis.get(id);
    if (live !== undefined) {
      live.delete(controller);
      if (live.size === 0) pendingAnalysis.delete(id);
    }
  }

  function checkOptions(options = {}) {
    const multipv = options.multipv === undefined ? 3 : options.multipv;
    const depth = options.depth === undefined ? 12 : options.depth;
    // Stockfish lines are capped at 5 inside the pool; Maia may report
    // the full legal move list.
    if (!Number.isInteger(multipv) || multipv < 1 || multipv > 64) fail("INVALID", "multipv must be 1-64");
    if (!Number.isInteger(depth) || depth < 1 || depth > 18) fail("INVALID", "depth must be 1-18");
    return { multipv, depth };
  }

  // Shared cached analysis for one FEN. The key includes the options the
  // answer depends on, so hint rows and the coach never share stale data.
  async function analyseFen(fen, { multipv, depth }, maiaElo, signal) {
    const key = `${fen}|${multipv}|${depth}|${maiaElo}`;
    const cached = engineCache.get(key);
    if (cached !== undefined) return { fen, ...cached };
    const [stockfish, maia] = await Promise.all([
      backends.stockfish.analyse(fen, { multipv, depth }, signal),
      backends.maia.analyse(fen, { elo: maiaElo, multipv }),
    ]);
    const result = { stockfish, maia };
    if (engineCache.size >= 200) engineCache.clear();
    engineCache.set(key, result);
    return { fen, ...result };
  }

  // REQ: stockfish_engine, maia_engine - engine analysis for one position:
  // Stockfish score plus best line plus Maia move probabilities. Cached by
  // FEN; superseded searches resolve to a 409 instead of stale data.
  async function engineAnalysis(id, options = {}) {
    const modules = await loadGameModules();
    const session = checkFound(read(id));
    const gen = generationOf(id);
    const fen = modules.model.toFen(
      session.state.board,
      session.state.turn,
      session.state.castlingRights,
      session.state.enPassantTarget,
    );
    const { multipv, depth } = checkOptions(options);
    const controller = trackController(id);
    try {
      const answer = await analyseFen(fen, { multipv, depth }, session.state.maiaRating, controller.signal);
      if (generationOf(id) !== gen) fail("SUPERSEDED", "position changed during analysis");
      return answer;
    } catch (error) {
      if (error?.code === "ABORTED" || generationOf(id) !== gen) {
        fail("SUPERSEDED", "position changed during analysis");
      }
      throw error;
    } finally {
      untrackController(id, controller);
    }
  }


  // REQ: coach_history - the shown, real feedback and coach texts per
  // session: memory only (a restart empties it), keyed by game plus the
  // move order at display time. Undo, redo, new branches and new games
  // filter the history back to what is actually on the board; fake and
  // fallback texts and hints never record. Bounded per session and in
  // session count so idle sessions cannot grow it without limit.
  const coachHistories = new Map();
  const MAX_COACH_HISTORY_ENTRIES = 20;
  const MAX_COACH_HISTORY_SESSIONS = 200;

  function coachHistoryState(id) {
    let entry = coachHistories.get(id);
    if (entry === undefined) {
      entry = { game: 0, entries: [] };
      coachHistories.set(id, entry);
      if (coachHistories.size > MAX_COACH_HISTORY_SESSIONS) {
        const oldest = coachHistories.keys().next();
        if (!oldest.done && oldest.value !== id) coachHistories.delete(oldest.value);
      }
    }
    return entry;
  }

  function sansOfHistory(history) {
    return (history ?? [])
      .map((entry) => entry?.san)
      .filter((san) => typeof san === "string" && san.length > 0);
  }

  function isSansPrefix(short, full) {
    if (short.length > full.length) return false;
    for (let i = 0; i < short.length; i++) {
      if (short[i] !== full[i]) return false;
    }
    return true;
  }

  // The history texts for a prompt: the last two entries from earlier
  // positions in this game, oldest first. Strict mode drops the current
  // position itself so a refetch answers identically (and hits the prompt
  // cache); the coach reply (step 2) includes it so the monolog
  // continues from the step 1 text at the same position.
  function coachHistoryTexts(id, game, sans, { strict = true } = {}) {
    const entries = coachHistoryState(id).entries.filter(
      (entry) =>
        entry.game === game &&
        isSansPrefix(entry.sans, sans) &&
        (strict ? entry.sans.length < sans.length : true),
    );
    return entries.slice(-coachModule.MAX_HISTORY_ITEMS).map((entry) => entry.text);
  }

  // Each position holds at most one feedback text and one coach text,
  // like the view: a re-shown text of the same kind replaces the older
  // one at that position instead of doubling it.
  function recordCoachHistory(id, game, sans, kind, text, fake) {
    if (fake === true) return;
    if (kind !== "feedback" && kind !== "advice") return;
    if (typeof text !== "string" || text.trim().length === 0) return;
    const state = coachHistoryState(id);
    const samePosition = (entry) =>
      entry.game === game &&
      entry.kind === kind &&
      entry.sans.length === sans.length &&
      entry.sans.every((san, index) => san === sans[index]);
    const previous = state.entries.findIndex(samePosition);
    if (previous !== -1) {
      if (state.entries[previous].text === text) return;
      state.entries.splice(previous, 1);
    }
    state.entries.push({ game, sans: [...sans], kind, text });
    while (state.entries.length > MAX_COACH_HISTORY_ENTRIES) state.entries.shift();
  }

  // REQ: coach_feedback - locate the player's move to comment: two plies
  // ago by the player, answered by the opponent (null when the reply is
  // still pending, the game just started, or the position moved on). The
  // mover check matters: without it the shape also matches the
  // opponent's move answered by the player. A game ended by the last move
  // comments that move instead.
  function feedbackWindow(state) {
    const past = state.past ?? [];
    if (past.length >= 2 && state.lastMoveSan !== null && state.lastMoveSan !== undefined) {
      const preMove = past[past.length - 2];
      const preReply = past[past.length - 1];
      const mover = preMove.turn;
      if (
        preReply.turn !== mover &&
        state.turn === mover &&
        (state.mode !== "vs-computer" || mover === state.humanColor)
      ) {
        return { preMove, preReply, ended: state.status !== "playing" };
      }
    }
    if (state.status !== "playing" && past.length >= 1 && state.lastMoveSan) {
      return { preMove: past[past.length - 1], preReply: null, ended: true };
    }
    return null;
  }

  // REQ: coach_feedback - facts for the feedback prompt, built from the
  // position before the player's move, the move, and the opponent's
  // reply. Current-position facts (chances, threats, hanging pieces,
  // evaluations, Maia) are used ONLY to filter the move's consequences
  // (see filterFeedbackFacts) and never reach the prompt.
  async function feedbackFacts(modules, state, window, controller, showOpening = true) {
    const { preMove, preReply } = window;
    const mover = preMove.turn;
    const fenBefore = modules.model.toFen(
      preMove.board,
      preMove.turn,
      preMove.castlingRights,
      preMove.enPassantTarget,
    );
    const midBoard = preReply !== null ? preReply.board : state.board;
    const midTurn = preReply !== null ? preReply.turn : state.turn;
    const midRights = preReply !== null ? preReply.castlingRights : state.castlingRights;
    const midTarget = preReply !== null ? preReply.enPassantTarget : state.enPassantTarget;
    const fenMid = modules.model.toFen(midBoard, midTurn, midRights, midTarget);
    const fenNow = modules.model.toFen(state.board, state.turn, state.castlingRights, state.enPassantTarget);
    const [beforeAnalysis, midAnalysis] = await Promise.all([
      analyseFen(fenBefore, { multipv: 3, depth: 10 }, state.maiaRating, controller.signal),
      analyseFen(fenMid, { multipv: 3, depth: 10 }, state.maiaRating, controller.signal),
    ]);
    const pseudo = {
      board: midBoard,
      turn: midTurn,
      castlingRights: midRights,
      enPassantTarget: midTarget,
      // With a reply the window ends at the pre-move snapshot; without one
      // (game over) the pre-move snapshot itself is the last past entry.
      past: preReply !== null ? state.past.slice(0, -1) : state.past,
      lastMoveSan: preReply !== null ? preReply.lastMoveSan : state.lastMoveSan,
      lastMove: preReply !== null ? preReply.lastMove : state.lastMove,
    };
    const playerFacts = coachFacts.describeLastMove(modules, pseudo, [beforeAnalysis], midAnalysis);
    if (playerFacts === null) fail("INVALID", "no player move to comment");
    let reply = null;
    if (preReply !== null) {
      const replyFacts = coachFacts.describeLastMove(modules, state, [midAnalysis], midAnalysis);
      if (replyFacts !== null) {
        const allowedTos = new Set((playerFacts.allowed?.captures ?? []).map((capture) => capture.to));
        const leftNow = new Set(playerFacts.leftHanging ?? []);
        const exploited =
          replyFacts.captured !== null &&
          replyFacts.captured !== undefined &&
          (allowedTos.has(replyFacts.to) || leftNow.has(replyFacts.to));
        reply = {
          san: replyFacts.san,
          from: replyFacts.from,
          to: replyFacts.to,
          piece: replyFacts.piece,
          captured: replyFacts.captured,
          mover: replyFacts.mover,
          gained: replyFacts.gained,
          exploited,
          exploitedSquare: exploited ? replyFacts.to : null,
          exploitedPiece: exploited ? replyFacts.captured : null,
        };
      }
    }
    // Current-position facts for the leak filter only.
    const nowPosition = coachFacts.describePosition(modules, state, fenNow);
    const hangingNow = cachedPayload(modules, state).hanging?.[mover] ?? [];
    const squaresOf = (moves) => (moves ?? []).map((move) => move?.to).filter(Boolean);
    const move = coachModule.filterFeedbackFacts(playerFacts, {
      chanceSquares: [
        ...squaresOf(nowPosition.chances?.captures),
        ...squaresOf(nowPosition.chances?.mateIn1),
        ...squaresOf(nowPosition.chances?.mateIn2),
      ],
      oppThreatSquares: [
        ...squaresOf(nowPosition.opponentThreats?.captures),
        ...squaresOf(nowPosition.opponentThreats?.mateIn1),
        ...squaresOf(nowPosition.opponentThreats?.mateIn2),
      ],
      hangingSquares: hangingNow,
      oppMateNow:
        (nowPosition.opponentThreats?.mateIn1 ?? []).length > 0 ||
        (nowPosition.opponentThreats?.mateIn2 ?? []).length > 0,
    });
    const history = coachFacts.describeHistory(state);
    // REQ: opening_names - feedback names only the opening before the
    // player's move: the trailing reply plies (reply plus player move, or
    // just the mating move) are cut before matching.
    const beforeSans = history
      .map((entry) => entry.san)
      .slice(0, Math.max(0, history.length - (preReply !== null ? 2 : 1)));
    // REQ: opening_knowledge - the commented move as an opening occasion:
    // the family, whether it stayed on the book, and the engine-judged
    // quality from the same two analyses. Only while the pre-move
    // position is still in the book, and gated by the opening toggle
    // like the opening name.
    let openingKnowledge = null;
    if (showOpening !== false) {
      const book = bookOf();
      if (book !== null && book !== undefined && openingsModule.staysOnBook(book, beforeSans)) {
        const playedSan = preReply !== null ? preReply.lastMoveSan : state.lastMoveSan;
        const extended =
          typeof playedSan === "string" && playedSan.length > 0
            ? [...beforeSans, playedSan]
            : [...beforeSans];
        const entry = entryFor(book, extended) ?? entryFor(book, beforeSans);
        if (entry !== null) {
          const mover = preMove.turn;
          const midTurn = preReply !== null ? preReply.turn : state.turn;
          const scoreBefore = beforeAnalysis?.stockfish?.score ?? null;
          const scoreMid = midAnalysis?.stockfish?.score ?? null;
          const lossCp = profileModule.moverLoss(scoreBefore, mover, scoreMid, midTurn);
          const lossWp = winPct.winPctLoss(
            whiteCp(scoreBefore, mover),
            mover,
            whiteCp(scoreMid, midTurn),
          );
          openingKnowledge = {
            familyName: knowledgeModule.familyOf(entry.eco, entry.name).name,
            bookHit: openingsModule.staysOnBook(book, extended),
            lossCp,
            verdict: winPct.classifyLoss(lossWp),
          };
        }
      }
    }
    return {
      sessionId: null,
      fenBefore,
      fenNow,
      history,
      openingBefore:
        showOpening === false
          ? undefined
          : openingsModule.formatOpening(openingsModule.lookupOpening(bookOf(), beforeSans)),
      openingKnowledge,
      move,
      reply,
      ended: window.ended,
      profile: profiler.getProfile(),
      level: state.aiLevel,
      humanColor: state.humanColor,
      opponent: state.opponent,
      maiaRating: state.maiaRating,
      mode: state.mode,
      adaptive: state.adaptive
        ? { level: state.adaptiveLevel, anchor: state.adaptiveAnchor }
        : null,
    };
  }

  // REQ: coach_feedback - feedback on the player's last move once the
  // opponent has replied. Never contains client text; superseded work
  // resolves to a 409 instead of stale feedback.
  async function feedbackAdvice(id, showOpening = true) {
    const modules = await loadGameModules();
    const session = checkFound(read(id));
    const gen = generationOf(id);
    const state = session.state;
    const window = feedbackWindow(state);
    if (window === null) fail("INVALID", "no player move to comment");
    const controller = trackController(id);
    try {
      const facts = await feedbackFacts(modules, state, window, controller, showOpening);
      if (generationOf(id) !== gen) fail("SUPERSEDED", "position changed during analysis");
      // REQ: coach_history - earlier shown texts join the prompt; only a
      // text that survives the position check records afterwards, so a
      // superseded answer never builds history.
      const game = coachHistoryState(id).game;
      const sans = sansOfHistory(facts.history);
      const advice = await coach.feedback({
        ...facts,
        coachHistory: coachHistoryTexts(id, game, sans),
        sessionId: id,
      });
      if (generationOf(id) !== gen) fail("SUPERSEDED", "position changed during analysis");
      recordCoachHistory(id, game, sans, "feedback", advice?.text, advice?.fake);
      return advice;
    } catch (error) {
      if (error?.code === "ABORTED" || generationOf(id) !== gen) {
        fail("SUPERSEDED", "position changed during analysis");
      }
      throw error;
    } finally {
      untrackController(controller, id);
    }
  }

  // REQ: coach_hint - a hint about the live position, one level at a
  // time, with the same full context the old per-position advice had:
  // move history, current and recent engine analysis, position facts,
  // best move with what it attacks and protects, level and color. The
  // prompt never contains client text; superseded work resolves to a 409
  // instead of stale hints. Hints need a live game.
  async function hintAdvice(id, hintLevel, showOpening = true) {
    if (hintLevel !== 1 && hintLevel !== 2) fail("INVALID", "hint level must be 1 or 2");
    const modules = await loadGameModules();
    const session = checkFound(read(id));
    const gen = generationOf(id);
    const state = session.state;
    if (state.status !== "playing") fail("INVALID", "hint needs a live game");
    const fen = modules.model.toFen(state.board, state.turn, state.castlingRights, state.enPassantTarget);
    const controller = trackController(id);
    try {
      const past = state.past.slice(-3).map((snapshot) => ({
        san: snapshot.lastMoveSan,
        fen: modules.model.toFen(
          snapshot.board,
          snapshot.turn,
          snapshot.castlingRights,
          snapshot.enPassantTarget,
        ),
      }));
      const [current, ...recentAnalyses] = await Promise.all([
        analyseFen(fen, { multipv: 3, depth: 10 }, state.maiaRating, controller.signal),
        ...past.map((entry) =>
          analyseFen(entry.fen, { multipv: 3, depth: 10 }, state.maiaRating, controller.signal),
        ),
      ]);
      if (generationOf(id) !== gen) fail("SUPERSEDED", "position changed during analysis");
      const payload = cachedPayload(modules, state);
      const facts = coachFacts.buildCoachFacts(modules, state, payload, current, past, recentAnalyses);
      const advice = await coach.hint(
        {
          sessionId: id,
          fen,
          history: facts.history,
          // REQ: opening_names - hints name the current opening state.
          opening:
            showOpening === false ? undefined : openingsModule.openingForState(bookOf(), state),
          stockfish: facts.stockfish,
          position: facts.position,
          lastMove: facts.lastMove,
          bestMove: facts.bestMove,
          bestLine: facts.bestLine,
          bestDetail: facts.bestDetail,
          maia: { probs: facts.maiaMoves },
          recents: facts.recents,
          facts: facts.facts,
          level: state.aiLevel,
          humanColor: state.humanColor,
          opponent: state.opponent,
          maiaRating: state.maiaRating,
          mode: state.mode,
          profile: profiler.getProfile(),
          adaptive: state.adaptive
            ? { level: state.adaptiveLevel, anchor: state.adaptiveAnchor }
            : null,
        },
        hintLevel,
      );
      if (generationOf(id) !== gen) fail("SUPERSEDED", "position changed during analysis");
      return advice;
    } catch (error) {
      if (error?.code === "ABORTED" || generationOf(id) !== gen) {
        fail("SUPERSEDED", "position changed during analysis");
      }
      throw error;
    } finally {
      untrackController(controller, id);
    }
  }

  // REQ: server_analysis - every answer carries the render payload for
  // its position alongside the authoritative state.
  // REQ: opening_names - ... plus the derived opening name for the move
  // history (null when the book is missing or the line left it): the view
  // renders the string, no game logic involved.
  async function withAnalysis(session) {
    const modules = await loadGameModules();
    return {
      ...session,
      analysis: cachedPayload(modules, session.state),
      opening: openingsModule.openingForState(bookOf(), session.state),
    };
  }

  // REQ: coach_game - tests inject a scripted coach; production uses the
  // real model-backed coach.
  const coach = overrides.coach ?? coachModule.createCoach();

  // REQ: coach_game - a UCI { from, to } suggestion in either backend
  // shape (Stockfish answers { move }, Maia answers the move directly).
  function asUciMove(played) {
    if (!played || typeof played !== "object") return null;
    if (played.move && typeof played.move.from === "string" && typeof played.move.to === "string") {
      return played.move;
    }
    if (typeof played.from === "string" && typeof played.to === "string") return played;
    return null;
  }

  // REQ: coach_opening_variety - where the previous coach game's line is
  // remembered: next to the session database (data/ style, survives
  // restarts) so consecutive coach games vary even across server
  // restarts. Tests point it elsewhere with COACH_OPENING_STATE_PATH.
  // Reads and writes never throw: variety must not break game start.
  function readLastCoachLine() {
    try {
      const override = process.env.COACH_OPENING_STATE_PATH;
      const file =
        typeof override === "string" && override.length > 0
          ? override
          : path.join(path.dirname(dbPath), "coach_opening_state.json");
      const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
      return typeof parsed?.lineKey === "string" && parsed.lineKey.length > 0
        ? parsed.lineKey
        : null;
    } catch {
      return null;
    }
  }

  function writeLastCoachLine(lineKey) {
    try {
      const override = process.env.COACH_OPENING_STATE_PATH;
      const file =
        typeof override === "string" && override.length > 0
          ? override
          : path.join(path.dirname(dbPath), "coach_opening_state.json");
      fs.writeFileSync(file, JSON.stringify({ lineKey, at: new Date().toISOString() }));
    } catch {
      // A forgotten last line only risks a repeat, never a broken game.
    }
  }

  // REQ: coach_game - starting a training game asks the model for the
  // human's color, the training opening and the focus, reading the
  // player profile and the adaptive level. A failed setup answer falls
  // back to a safe default (white, standard position, no focus) and
  // still starts a marked coach game instead of blocking the mode.
  // The game always starts from the standard position: the picked book
  // line stays a visible goal to play towards, with a help text for
  // the next opening move. The offered lines are adapted to the
  // player's level (shorter lines for beginners).
  // REQ: coach_opening_variety - the offered lines are narrowed to one
  // varied line before the model: weakest repetition or a weighted new
  // pick, never the previous game's line. Level filtering still
  // applies; a failed pick keeps the whole pool so the game starts.
  async function coachSetupGame(id, modules, state, picks) {
    let allLines = [];
    try {
      const book = bookOf();
      if (book !== null && book !== undefined) {
        for (const family of knowledgeModule.listFamilies(book)) {
          for (const line of family.lines) {
            allLines.push({
              lineKey: line.key,
              familyId: family.id,
              familyName: family.name,
              sans: [...line.sans],
            });
          }
        }
      }
    } catch {
      // An unreadable book just leaves no candidates.
      allLines = [];
    }
    const profile = profiler.getProfile();
    const rating = profile?.ratingEstimate?.rating ?? picks.maiaRating;
    const level = picks.aiLevel;
    let pool = allLines;
    try {
      pool = coachModule.filterCoachCandidates(allLines, level, rating);
    } catch {
      pool = allLines;
    }
    let offered = pool;
    try {
      const selected = knowledgeModule.chooseCoachOpeningLine({
        pool,
        profileOpenings: profile.openings ?? null,
        lastLineKey: readLastCoachLine(),
        random: Math.random,
      });
      if (selected !== null) {
        const match = pool.filter((entry) => entry.lineKey === selected.lineKey);
        if (match.length > 0) offered = match;
      }
    } catch {
      offered = pool;
    }
    let setup;
    try {
      setup = await coach.setup({ sessionId: id, profile, candidates: offered.length > 0 ? offered : pool });
    } catch {
      // REQ: coach_game - the setup fallback: a model answer that fails
      // (throw or off-contract) still starts a marked coach game with a
      // safe default instead of answering 503.
      setup = { humanColor: "white", lineKey: null, focus: "" };
    }
    picks.humanColor = setup.humanColor;
    const adaptiveStart = resolveAdaptiveStart(picks, profiler, adaptiveStore);
    const fresh = modules.controller.startNewGame(state, picks, adaptiveStart);
    // The goal resolves against the whole level-filtered pool (not the
    // narrowed offer), so the shown family and help text stay the same
    // however the model answered within the book.
    const lookup = pool.length > 0 ? pool : allLines;
    const goal =
      setup.lineKey === null || setup.lineKey === undefined
        ? null
        : buildCoachOpeningGoal(setup.lineKey, lookup, setup.humanColor);
    try {
      if (typeof setup.lineKey === "string" && setup.lineKey.length > 0) {
        writeLastCoachLine(setup.lineKey);
      }
    } catch {
      // A forgotten last line only risks a repeat, never a broken game.
    }
    return {
      ...fresh,
      coachGame: true,
      coachFocus: setup.focus ?? "",
      coachLineKey: setup.lineKey,
      coachOpeningGoal: goal,
      coachNote: `Coach – träningsläge, spelar på din nivå (cirka ${rating}).`,
      coachLayers: null,
    };
  }

  // REQ: coach_game - the opening goal to play towards: the family name
  // comes from the opening book (never free text), plus the full line
  // and a help text naming the player's next opening move.
  function buildCoachOpeningGoal(lineKey, candidates, humanColor) {
    const found = (candidates ?? []).find((entry) => entry.lineKey === lineKey) ?? null;
    if (found === null) return null;
    const sans = Array.isArray(found.sans)
      ? found.sans
      : String(lineKey).split(" ").filter((san) => san.length > 0);
    if (sans.length === 0) return null;
    const familyName = typeof found.familyName === "string" ? found.familyName : lineKey;
    return refreshCoachOpeningGoal({ lineKey, familyName, sans, helpText: "" }, humanColor, []);
  }

  // REQ: coach_game - the goal follows the book line as the game is
  // played: it names the next human move in the line (opponent replies
  // skipped), switches to the achieved state once every booked human
  // move is played, and disappears when a move leaves the line. The
  // family name and the line always come from the opening book.
  function refreshCoachOpeningGoal(goal, humanColor, playedSans) {
    if (goal === null || goal === undefined) return null;
    const line = Array.isArray(goal.sans) ? goal.sans : [];
    if (line.length === 0) return null;
    const played = (playedSans ?? []).filter((san) => typeof san === "string" && san.length > 0);
    for (let i = 0; i < played.length && i < line.length; i++) {
      if (openingsModule.normalizeSan(played[i]) !== openingsModule.normalizeSan(line[i])) return null;
    }
    const humanSide = humanColor !== "black" ? "white" : "black";
    const humanPlies = line
      .map((san, index) => ({ san, index }))
      .filter((entry) => (entry.index % 2 === 0 ? "white" : "black") === humanSide);
    if (humanPlies.length === 0) return null;
    const familyName = typeof goal.familyName === "string" ? goal.familyName : goal.lineKey;
    const next = humanPlies.find((entry) => entry.index >= played.length) ?? null;
    if (next === null) {
      const lastSan = humanPlies[humanPlies.length - 1].san;
      return {
        lineKey: goal.lineKey,
        familyName,
        sans: line,
        helpText: `Öppningsmål: ${familyName} (${line.join(" ")}). ${lastSan} spelat, öppning uppnådd.`,
      };
    }
    return {
      lineKey: goal.lineKey,
      familyName,
      sans: line,
      helpText: `Öppningsmål: ${familyName} (${line.join(" ")}). Din hjälp: sikta på ${next.san} som nästa öppningsdrag.`,
    };
  }

  // REQ: coach_game - Swedish notation and a brief opening mention on
  // both coach texts. Translation is idempotent, so stubbed and real
  // coaches end up the same; the opening name stays English inside the
  // Swedish sentence and is only added when the line is in the book.
  function swedishCoachText(text) {
    try {
      return coachModule.swedishFreeText(text);
    } catch {
      return text;
    }
  }
  function withOpeningMention(text, snapshot) {
    if (typeof text !== "string" || text.length === 0) return text;
    if (text.includes("Öppning:")) return text;
    let opening = null;
    try {
      opening = openingsModule.openingForState(bookOf(), snapshot);
    } catch {
      opening = null;
    }
    if (typeof opening !== "string" || opening.length === 0) return text;
    // REQ: coach_prompt_safety - the displayed opening name passes the
    // same strict character rules as prompt names.
    return `${text} Öppning: ${coachModule.safeOpeningName(opening)}.`;
  }

  // REQ: coach_game - the first of the two loading steps: the coach's
  // own ongoing thought after the student's move and before its reply,
  // with a teaching mission and freedom in formulation. The window
  // covers the single pending player move (no reply yet), so the text
  // stays on screen when the reply loads second. An LLM failure blocks
  // without moving.
  async function coachCommentGame(id, modules, state) {
    if (
      state.coachGame !== true ||
      state.mode !== "vs-computer" ||
      state.status !== "playing" ||
      state.turn === state.humanColor
    ) {
      fail("ILLEGAL", "no player move to comment");
    }
    const past = state.past ?? [];
    if (past.length === 0 || state.lastMoveSan === null || state.lastMoveSan === undefined) {
      fail("ILLEGAL", "no player move to comment");
    }
    const fen = modules.model.toFen(
      state.board,
      state.turn,
      state.castlingRights,
      state.enPassantTarget,
    );
    if (state.feedbackText !== null && state.feedbackText !== undefined && state.feedbackFen === fen) {
      return state;
    }
    const window = { preMove: past[past.length - 1], preReply: null, ended: false };
    const controller = trackController(id);
    try {
      const facts = await feedbackFacts(
        modules,
        state,
        window,
        controller,
        state.showOpeningName !== false,
      );
      // REQ: coach_history - step 1 reads and extends the same per-game
      // history as ordinary feedback.
      const game = coachHistoryState(id).game;
      const sans = sansOfHistory(facts.history);
      let advice;
      try {
        advice = await coach.feedback({
          ...facts,
          coachFirst: true,
          coachHistory: coachHistoryTexts(id, game, sans),
          sessionId: id,
        });
      } catch (error) {
        if (error?.code) throw error;
        fail("UNAVAILABLE", "coach is unavailable");
      }
      recordCoachHistory(id, game, sans, "feedback", advice?.text, advice?.fake);
      const text = withOpeningMention(
        swedishCoachText(typeof advice?.text === "string" ? advice.text : ""),
        state,
      );
      return {
        ...state,
        feedbackText: text.length > 0 ? text : null,
        feedbackFen: text.length > 0 ? fen : state.feedbackFen ?? null,
        feedbackIsDemo: advice?.fake === true,
        feedbackDebug: advice?.debug ?? null,
      };
    } finally {
      untrackController(id, controller);
    }
  }

  // REQ: coach_game - the coach's reply after the player's move: a short
  // wait, one engine or book candidate picked by the model on the
  // player's level, a helpful comment on the player's move plus a comment
  // on the coach's own move with what to watch, and automatic board
  // hints. An LLM failure blocks the reply without moving.
  // REQ: coach_pause - the paused reply: the same engine/book candidates
  // but no wait and no model calls. The move stays on the player's
  // level (book line first, then Stockfish, then Maia, then random) and
  // already shown texts stay untouched, so resuming continues from the
  // current position with nothing to catch up on.
  async function coachReplyGame(id, modules, state, opts = {}) {
    if (
      state.mode !== "vs-computer" ||
      state.status !== "playing" ||
      state.turn === state.humanColor
    ) {
      fail("ILLEGAL", "not the computer's turn");
    }
    const silent = opts.silent === true;
    if (!silent) {
      const rawDelay = Number(process.env.COACH_MOVE_DELAY_MS ?? "2000");
      const delayMs = Number.isFinite(rawDelay) ? Math.max(0, Math.round(rawDelay)) : 2000;
      if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
    const fen = modules.model.toFen(
      state.board,
      state.turn,
      state.castlingRights,
      state.enPassantTarget,
    );
    let legal = [];
    try {
      legal = modules.model.allLegalMoves(
        state.board,
        state.turn,
        state.enPassantTarget,
        state.castlingRights,
      );
    } catch {
      legal = [];
    }
    if (legal.length === 0) fail("ILLEGAL", "no legal moves");
    const named = [];
    for (const move of legal) {
      let san;
      try {
        san = modules.san.toSan(state.board, move, state.enPassantTarget, state.castlingRights);
      } catch {
        continue;
      }
      named.push({
        move,
        from: `${"abcdefgh"[move.fromFile]}${8 - move.fromRow}`,
        to: `${"abcdefgh"[move.toFile]}${8 - move.toRow}`,
        san,
      });
    }
    if (named.length === 0) fail("ILLEGAL", "no legal moves");
    const suggestions = [];
    const addUci = (uci, source) => {
      if (!uci || typeof uci.from !== "string" || typeof uci.to !== "string") return;
      const found = named.find((entry) => entry.from === uci.from && entry.to === uci.to);
      if (
        found &&
        !suggestions.some((entry) => entry.from === found.from && entry.to === found.to)
      ) {
        suggestions.push({ ...found, source });
      }
    };
    try {
      const { skill, movetimeMs } = stockfishModule.levelToPlay(state.aiLevel);
      addUci(asUciMove(await backends.stockfish.play(fen, { skill, movetimeMs })), "stockfish");
    } catch {
      // Suggestions only; the model still picks from legal moves.
    }
    try {
      addUci(asUciMove(await backends.maia.play(fen, { elo: state.maiaRating, temperature: 1 })), "maia");
    } catch {
      // Suggestions only; the model still picks from legal moves.
    }
    try {
      const sans = openingsModule.historySans(state);
      const book = bookOf();
      if (book) {
        for (const entry of named) {
          let on = false;
          try {
            on = openingsModule.staysOnBook(book, [...sans, entry.san]);
          } catch {
            on = false;
          }
          if (on) addUci({ from: entry.from, to: entry.to }, "book");
        }
      }
    } catch {
      // Suggestions only; the model still picks from legal moves.
    }
    if (silent) {
      const pick =
        suggestions.find((entry) => entry.source === "book") ??
        suggestions.find((entry) => entry.source === "stockfish") ??
        suggestions.find((entry) => entry.source === "maia") ??
        null;
      const silentMove = pick !== null ? pick.move : modules.engineClient.chooseRandomMove(legal);
      if (!silentMove) fail("ILLEGAL", "no legal moves");
      const silentReplied = modules.controller.advanceAfterMove(
        state,
        silentMove.fromFile,
        silentMove.fromRow,
        silentMove.toFile,
        silentMove.toRow,
      );
      const keptText =
        typeof state.feedbackText === "string" && state.feedbackText.length > 0
          ? state.feedbackText
          : null;
      return {
        ...silentReplied,
        coachGame: true,
        coachFocus: state.coachFocus ?? null,
        coachNote: state.coachNote ?? null,
        coachLineKey: state.coachLineKey ?? null,
        // REQ: coach_game - the opening goal follows the book line,
        // refreshed against the position after the reply.
        coachOpeningGoal: refreshCoachOpeningGoal(
          state.coachOpeningGoal ?? null,
          silentReplied.humanColor,
          openingsModule.historySans(silentReplied),
        ),
        feedbackText: keptText,
        feedbackFen: keptText === null ? null : (state.feedbackFen ?? null),
        feedbackIsDemo: state.feedbackIsDemo === true,
        feedbackDebug: state.feedbackDebug ?? null,
        coachAdvice: typeof state.coachAdvice === "string" && state.coachAdvice.length > 0
          ? state.coachAdvice
          : null,
        coachFen: state.coachFen ?? null,
        coachIsDemo: state.coachIsDemo === true,
        coachDemo: state.coachDemo === true,
        coachDebug: state.coachDebug ?? null,
        coachLayers: null,
      };
    }
    const candidates = (suggestions.length > 0 ? suggestions : named).map(
      ({ from, to, san }) => ({ from, to, san }),
    );
    let choice;
    try {
      // REQ: coach_history - step 2 continues the step 1 monolog, so it
      // sees the same history including the step 1 text at this position.
      const stepGame = coachHistoryState(id).game;
      const stepSans = openingsModule.historySans(state);
      choice = await coach.chooseMove({
        sessionId: id,
        fen,
        history: coachFacts.describeHistory(state),
        level: state.aiLevel,
        humanColor: state.humanColor,
        opponent: state.opponent,
        maiaRating: state.maiaRating,
        mode: state.mode,
        profile: profiler.getProfile(),
        candidates,
        coachHistory: coachHistoryTexts(id, stepGame, stepSans, { strict: false }),
      });
    } catch (error) {
      if (error?.code) throw error;
      fail("UNAVAILABLE", "coach is unavailable");
    }
    const picked = named.find((entry) => entry.from === choice.from && entry.to === choice.to) ?? null;
    const played = picked !== null ? picked.move : modules.engineClient.chooseRandomMove(legal);
    if (!played) fail("ILLEGAL", "no legal moves");
    const replied = modules.controller.advanceAfterMove(
      state,
      played.fromFile,
      played.fromRow,
      played.toFile,
      played.toRow,
    );
    const hadFeedback =
      typeof state.feedbackText === "string" && state.feedbackText.length > 0
        ? {
            text: state.feedbackText,
            fake: state.feedbackIsDemo === true,
            debug: state.feedbackDebug ?? null,
            fen: state.feedbackFen ?? null,
          }
        : null;
    let feedback = null;
    try {
      if (hadFeedback === null) {
        const window = feedbackWindow(replied);
        if (window !== null) {
          const controller = trackController(id);
          try {
            const facts = await feedbackFacts(
              modules,
              replied,
              window,
              controller,
              replied.showOpeningName !== false,
            );
            // REQ: coach_history - a step 1 text fetched here (no comment
            // ran first) builds history like any other shown feedback.
            const replyGame = coachHistoryState(id).game;
            const replySans = sansOfHistory(facts.history);
            feedback = await coach.feedback({
              ...facts,
              coachHistory: coachHistoryTexts(id, replyGame, replySans),
              sessionId: id,
            });
            recordCoachHistory(id, replyGame, replySans, "feedback", feedback?.text, feedback?.fake);
          } finally {
            untrackController(id, controller);
          }
        }
      }
    } catch {
      feedback = null;
    }
    const toggles = coachModule.coachLayersToToggles(choice.layers);
    const fenNow = modules.model.toFen(
      replied.board,
      replied.turn,
      replied.castlingRights,
      replied.enPassantTarget,
    );
    const rawAdvice = [choice.comment, choice.watch].filter(
      (part) => typeof part === "string" && part.length > 0,
    ).join(" ");
    const advice = swedishCoachText(rawAdvice);
    // REQ: coach_history - the shown step 2 text extends the history in
    // time order, after the step 1 text at the earlier position.
    recordCoachHistory(
      id,
      coachHistoryState(id).game,
      openingsModule.historySans(replied),
      "advice",
      advice,
      choice.fake,
    );
    const keptFeedbackText =
      hadFeedback !== null
        ? hadFeedback.text
        : typeof feedback?.text === "string"
          ? withOpeningMention(swedishCoachText(feedback.text), replied)
          : null;
    const keptFeedbackFen =
      hadFeedback !== null
        ? hadFeedback.fen
        : feedback === null
          ? null
          : fenNow;
    return {
      ...replied,
      coachGame: true,
      coachFocus: state.coachFocus ?? null,
      coachNote: state.coachNote ?? null,
      coachLineKey: state.coachLineKey ?? null,
      // REQ: coach_game - the opening goal follows the book line,
      // refreshed against the position after the reply.
      coachOpeningGoal: refreshCoachOpeningGoal(
        state.coachOpeningGoal ?? null,
        replied.humanColor,
        openingsModule.historySans(replied),
      ),
      feedbackText: keptFeedbackText,
      feedbackFen: keptFeedbackFen,
      feedbackIsDemo: hadFeedback !== null ? hadFeedback.fake : feedback?.fake === true,
      feedbackDebug: hadFeedback !== null ? hadFeedback.debug : feedback?.debug ?? null,
      coachAdvice: advice.length > 0 ? advice : null,
      coachFen: fenNow,
      coachIsDemo: choice.fake === true,
      // REQ: coach_game - demo flag next to the advice, mirroring the
      // client's coachIsDemo naming.
      coachDemo: choice.fake === true,
      coachDebug: choice.debug ?? null,
      coachLayers: toggles,
      hints: toggles.hints,
      showPins: toggles.showPins,
      showHanging: toggles.showHanging,
      showThreats: toggles.showThreats,
      showOverload: toggles.showOverload,
    };
  }

  // REQ: player_profile - node:sqlite throws when a closed database is
  // closed again, and teardown closes twice (explicitly, then the hook):
  // guard the whole close so the second call is a no-op.
  let closed = false;

  const store = {
    persistent: backend.persistent,

    create() {
      const id = crypto.randomUUID();
      return loadGameModules().then(({ controller }) => {
        const created = write(id, controller.createGame());
        store.sweep();
        return withAnalysis(created);
      });
    },

    get(id) {
      const session = read(id);
      if (session === null) return Promise.resolve(null);
      // Touch on read so actively used sessions survive.
      backend.set(id, JSON.stringify(session.state), Date.now());
      return withAnalysis(session);
    },

    applyAction(id, action) {
      const previous = chains.get(id) ?? Promise.resolve();
      const run = previous.then(() => store.applyActionNow(id, action));
      // The stored chain always settles so one bad action never blocks
      // the session; the caller still sees this action's own outcome.
      chains.set(
        id,
        run.then(
          () => undefined,
          () => undefined,
        ),
      );
      return run;
    },

    applyActionNow(id, action) {
      return loadGameModules().then((modules) => {
        const session = checkFound(read(id));
        const state = session.state;
        if (typeof action !== "object" || action === null || typeof action.type !== "string") {
          fail("INVALID", "action needs a type");
        }
        const done = (next) => withAnalysis(write(id, next));
        switch (action.type) {
          case "move": {
            rejectLegacyCoach(state);
            if (
              typeof action.from !== "string" ||
              typeof action.to !== "string" ||
              !SQUARE_RE.test(action.from) ||
              !SQUARE_RE.test(action.to)
            ) {
              fail("INVALID", "move needs from/to squares like e2e4");
            }
            const extras = checkMoveExtras(action);
            const next = applyValidatedMove(modules, state, action.from, action.to);
            // REQ: opening_knowledge - a drill move counts as ovning with
            // the drill advanced; any other own move feeds the skills and
            // the game statistics as usual.
            const practiced = applyPracticeAttempt(
              modules,
              profiler,
              bookOf(),
              id,
              state,
              next,
              action,
            );
            let final = practiced ?? next;
            // A finished or aborted drill stays visible on the game; the
            // controller rebuild drops it, so carry it explicitly. Later
            // moves then count as games, not drills.
            if ((final.practice ?? null) === null && (state.practice ?? null) !== null) {
              final = { ...final, practice: state.practice };
            }
            // REQ: coach_game - the controller rebuild drops the
            // server-only training markers, so carry them explicitly.
            // The per-reply layers go stale with the new position: the
            // next reply sets them again.
            if ((state.coachGame ?? false) === true && (final.coachGame ?? false) !== true) {
              final = {
                ...final,
                coachGame: true,
                coachFocus: state.coachFocus ?? null,
                coachNote: state.coachNote ?? null,
                coachLineKey: state.coachLineKey ?? null,
                coachOpeningGoal: state.coachOpeningGoal ?? null,
                coachLayers: null,
              };
            }
            // REQ: coach_game - the opening goal follows the book line:
            // refresh it against the new position so it names the next
            // human move, reports the achieved state, or hides.
            if ((final.coachGame ?? false) === true) {
              final = {
                ...final,
                coachOpeningGoal: refreshCoachOpeningGoal(
                  final.coachOpeningGoal ?? state.coachOpeningGoal ?? null,
                  final.humanColor,
                  openingsModule.historySans(final),
                ),
              };
            }
            // REQ: coach_game - training games are separate: the player's
            // moves never feed the profile, the opening statistics or the
            // adaptive record, so the rating is untouched.
            if (final.coachGame !== true) {
              recordPlayerMove(
                modules,
                profiler,
                id,
                state,
                final,
                { ...extras, action },
                bookOf(),
                practiced !== null,
              );
            }
            maybeRecordAdaptiveResult({ id, profiler, adaptiveStore, prev: state, next: final });
            return done(final);
          }
          case "undo": {
            rejectLegacyCoach(state);
            if (state.past.length === 0) fail("ILLEGAL", "nothing to undo");
            let next = modules.controller.undoMove(state);
            // REQ: player_profile - a later undone move is not clean.
            // REQ: opening_knowledge - a later undone occasion drops out
            // of the opening statistics the same way.
            try {
              profiler.markUndone(id, profiler.gameIndexOf(id), next.past.length + 1);
              profiler.markOpeningUndone(id, profiler.gameIndexOf(id), next.past.length + 1);
            } catch {
              // Profiling must never break the game.
            }
            // REQ: coach_game - taking back a move restores the goal
            // for the restored position.
            if ((next.coachGame ?? false) === true) {
              next = {
                ...next,
                coachOpeningGoal: refreshCoachOpeningGoal(
                  next.coachOpeningGoal ?? null,
                  next.humanColor,
                  openingsModule.historySans(next),
                ),
              };
            }
            return done(next);
          }
          case "redo": {
            rejectLegacyCoach(state);
            if (state.future.length === 0) fail("ILLEGAL", "nothing to redo");
            let next = modules.controller.redoMove(state);
            // REQ: coach_game - redoing a move advances the goal again.
            if ((next.coachGame ?? false) === true) {
              next = {
                ...next,
                coachOpeningGoal: refreshCoachOpeningGoal(
                  next.coachOpeningGoal ?? null,
                  next.humanColor,
                  openingsModule.historySans(next),
                ),
              };
            }
            return done(next);
          }
          case "resign": {
            rejectLegacyCoach(state);
            // REQ: adaptive_opponent - giving up an adaptive game ends it
            // as a loss: the status is resigned, the computer wins, and the
            // game records with reason "resigned".
            if (state.mode !== "vs-computer" || state.adaptive !== true) {
              fail("ILLEGAL", "resign needs an adaptive game");
            }
            if (state.status !== "playing") fail("ILLEGAL", "game is over");
            if (humanPlies(state) < 1) fail("ILLEGAL", "no moves played");
            const next = {
              ...state,
              selected: null,
              legalTargets: [],
              status: "resigned",
              winner: otherSide(state.humanColor),
              feedbackText: null,
              feedbackFen: null,
              feedbackIsDemo: false,
              feedbackDebug: null,
              coachAdvice: null,
              coachFen: null,
              coachIsDemo: false,
              coachDebug: null,
              tipLevel: 0,
              stockfishHint: null,
              maiaHint: null,
              hintFen: null,
            };
            maybeRecordAdaptiveResult({
              id,
              profiler,
              adaptiveStore,
              prev: state,
              next,
              reason: "resigned",
            });
            return done(next);
          }
          case "newGame": {
            // REQ: adaptive_opponent - starting over mid-game with 4+ own
            // moves abandons the adaptive game: it records as a loss with
            // reason "abandoned" before the fresh game starts.
            if (
              state.adaptive === true &&
              state.status === "playing" &&
              humanPlies(state) >= 4
            ) {
              maybeRecordAdaptiveResult({
                id,
                profiler,
                adaptiveStore,
                prev: state,
                next: { ...state, status: "resigned", winner: otherSide(state.humanColor) },
                reason: "abandoned",
              });
            }
            // REQ: player_profile - a new game starts a new game index;
            // moves already recorded (aborted games included) stay kept.
            try {
              profiler.nextGame(id);
            } catch {
              // Profiling must never break the game.
            }
            const picks = checkNewGame(action);
            // REQ: coach_history - a new game starts a new history: older
            // entries keep their game number and never match again, even
            // when the same moves are replayed.
            coachHistoryState(id).game += 1;
            // REQ: coach_game - a coach game starts through the model,
            // which picks the color, opening and focus.
            if (picks.coachGame === true) {
              return coachSetupGame(id, modules, state, picks).then((next) => done(next));
            }
            const adaptiveStart = resolveAdaptiveStart(picks, profiler, adaptiveStore);
            const fresh = modules.controller.startNewGame(state, picks, adaptiveStart);
            // REQ: opening_knowledge - a drill starts from the start
            // position with the resolved line and automatic replies; an
            // ordinary game carries no drill.
            if (picks.practice !== null && picks.practice !== undefined) {
              return done({
                ...fresh,
                practice: resolvePractice(bookOf(), profiler, picks.practice),
              });
            }
            return done(fresh);
          }
          // REQ: opening_knowledge - aborting a drill ends it without
          // recording the unplayed moves as misses; the game continues
          // normally and later moves count as games, not drills.
          case "abortPractice": {
            const practice = state.practice ?? null;
            if (practice === null || practice.status !== "ongoing") {
              fail("ILLEGAL", "no ongoing practice");
            }
            return done({ ...state, practice: { ...practice, status: "aborted" } });
          }
          case "coachComment": {
            rejectLegacyCoach(state);
            // REQ: coach_game - the first loading step: the comment on
            // the player's move, kept on screen when the reply loads.
            return coachCommentGame(id, modules, state).then((next) => done(next));
          }
          case "computerMove": {
            rejectLegacyCoach(state);
            // REQ: coach_pause - a paused coach game answers with a
            // silent engine/book move: no wait, no model calls, shown
            // advice kept. Silent replies are rejected outside coach
            // games, like any other misplaced action.
            const silent =
              action.silent === undefined ? false : checkSilentMove(action.silent);
            // REQ: coach_game - the coach answers through the model with
            // comments and automatic hints.
            if (state.coachGame === true) {
              return coachReplyGame(id, modules, state, { silent }).then((next) => {
                maybeRecordAdaptiveResult({ id, profiler, adaptiveStore, prev: state, next });
                return done(next);
              });
            }
            if (silent === true) fail("INVALID", "silent needs a coach game");
            return computerReply(modules, backends, state).then((next) => {
              maybeRecordAdaptiveResult({ id, profiler, adaptiveStore, prev: state, next });
              return done(next);
            });
          }
          case "settings": {
            rejectLegacyCoach(state);
            const patch = checkSettingsPatch(action.patch);
            // A new engine or rating answers differently: drop cached
            // strings so the client refetches for the live position.
            return done({
              ...state,
              ...patch,
              stockfishHint: null,
              maiaHint: null,
              hintFen: null,
            });
          }
          default:
            fail("INVALID", `unknown action ${action.type}`);
        }
      });
    },

    engineAnalysis(id, options) {
      return engineAnalysis(id, options);
    },

    // REQ: opening_knowledge - the drill picker data: every book family
    // with its line count, without any player statistics.
    openingFamilies() {
      const book = bookOf();
      if (book === null || book === undefined) return [];
      return knowledgeModule
        .listFamilies(book)
        .map((family) => ({ id: family.id, name: family.name, lines: family.lines.length }));
    },

    // REQ: opening_knowledge - one family with its lines, the main line,
    // and the per-color recommendation (weakest practised line from game
    // statistics first, otherwise practice statistics, otherwise the main
    // line). Null when the book is missing or the family is unknown.
    openingFamilyDetail(familyId) {
      const book = bookOf();
      if (book === null || book === undefined) return null;
      const family = knowledgeModule
        .listFamilies(book)
        .find((entry) => entry.id === familyId);
      if (family === undefined) return null;
      const openings = profiler.getProfile().openings;
      const recommended = {};
      for (const color of ["white", "black"]) {
        let pick = null;
        for (const kind of ["parti", "ovning"]) {
          const summary = openings?.[kind]?.families.find((entry) => entry.id === familyId);
          if (summary === undefined) continue;
          const candidate = knowledgeModule.pickLine(summary.lines, color, null);
          if (candidate !== null && candidate.reason === "svagaste") {
            pick = candidate;
            break;
          }
        }
        if (pick === null) {
          const main = knowledgeModule.mainLineOf(family.lines);
          pick =
            main === null
              ? null
              : { lineKey: main.key, lineName: main.name, reason: "huvudlinje" };
        }
        recommended[color] = pick;
      }
      const main = knowledgeModule.mainLineOf(family.lines);
      return {
        family: { id: family.id, name: family.name },
        lines: family.lines.map((line) => ({
          key: line.key,
          eco: line.eco,
          name: line.name,
          sans: [...line.sans],
        })),
        mainLine:
          main === null ? null : { lineKey: main.key, lineName: main.name },
        recommended,
      };
    },

    // REQ: player_profile - the deterministic profile over the analysed
    // clean moves, plus its maintenance hooks.
    // REQ: adaptive_opponent - the profile payload carries the adaptive
    // section: the last games with picked levels and results, plus how
    // the next level is computed.
    getProfile(playerId) {
      const profile = profiler.getProfile(playerId);
      const stored = adaptiveStore.getState();
      return Promise.resolve({
        ...profile,
        adaptive: adaptiveModule.summarizeAdaptive({
          profile,
          stored,
          recentGames: adaptiveStore.recentGames(20),
        }),
      });
    },

    waitForProfile() {
      return profiler.processQueue();
    },

    retagProfile(playerId) {
      return profiler.retagAll(playerId);
    },

    // REQ: coach_feedback - feedback on the player's last move.
    feedbackAdvice(id, showOpening) {
      return feedbackAdvice(id, showOpening);
    },

    // REQ: coach_hint - a hint about the live position, one level at a
    // time. Never contains client text.
    // REQ: opening_names - both answers carry the client's opening-name
    // toggle: a named section only when it is on.
    hintAdvice(id, hintLevel, showOpening) {
      return hintAdvice(id, hintLevel, showOpening);
    },

    sweep(now = Date.now()) {
      return backend.sweepOlderThan(now - SESSION_TTL_MS);
    },

    // Test-only: backdate a session to exercise expiry.
    touchForTest(id, updatedAt) {
      const row = backend.get(id);
      if (row === null) return;
      backend.set(id, row.state, updatedAt);
    },

    async close() {
      if (closed) return;
      closed = true;
      backend.close();
      profiler.close();
      adaptiveStore.close();
      await backends.stockfish.close?.();
      await backends.maia.close?.();
    },
  };
  return store;
}

module.exports = { SESSION_TTL_MS, createStore };
