// REQ: stockfish_engine, maia_engine - engine backends behind a tiny
// interface so tests can inject scripted fakes. Real backends spawn lazily
// on first use and are shared per store.
const stockfishModule = require("./stockfish.js");
const maiaModule = require("./maia.js");
const coachModule = require("./coach.js");
const coachFacts = require("./coach_facts.js");
const profileModule = require("./profile.js");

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

// REQ: stockfish_engine, maia_engine - every computer reply is computed
// on the server: classic synchronously, Stockfish through the native UCI
// pool, Maia through onnxruntime-node. A failed or illegal suggestion
// falls back to a random legal move so the game never stalls.
async function computerReply(modules, backends, state) {
  const { controller, engine, model } = modules;
  if (
    state.mode !== "vs-computer" ||
    state.status !== "playing" ||
    state.turn === state.humanColor
  ) {
    fail("ILLEGAL", "not the computer's turn");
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
    const { skill, movetimeMs } = stockfishModule.levelToPlay(state.aiLevel);
    const played = await backends.stockfish.play(fen, { skill, movetimeMs });
    uci = played.move;
  } else if (state.opponent === "maia") {
    uci = await backends.maia.play(fen, { elo: state.maiaRating, temperature: 1 });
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
  return controller.advanceAfterMove(state, move.fromFile, move.fromRow, move.toFile, move.toRow);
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
    if (patch.opponent !== "classic" && patch.opponent !== "stockfish" && patch.opponent !== "maia") {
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
    if (body.opponent !== "classic" && body.opponent !== "stockfish" && body.opponent !== "maia") {
      fail("INVALID", "unknown opponent");
    }
    picks.opponent = body.opponent;
  }
  if (body.maiaRating !== undefined) {
    if (!Number.isInteger(body.maiaRating) || body.maiaRating < 600 || body.maiaRating > 2600) {
      fail("INVALID", "maiaRating must be 600-2600");
    }
    picks.maiaRating = body.maiaRating;
  }
  return picks;
}

// REQ: player_profile - the client reports which help layers and tips
// were visible in the position and whether coach advice had been shown
// before the move. Strict where the server is authoritative: unknown keys
// or non-booleans are a 400, missing means nothing was visible (clean).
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
function recordPlayerMove(modules, profiler, id, state, next, extras) {
  try {
    const mover = state.turn;
    if (state.mode !== "vs-computer" || mover !== state.humanColor) return;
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
      flags: extras.flags,
      coachShown: extras.coachShown,
    });
  } catch {
    // Profiling must never break the game.
  }
}

function applyValidatedMove(modules, state, from, to) {
  const { controller, model } = modules;
  if (state.status !== "playing") fail("ILLEGAL", "game is over");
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
  // REQ: player_profile - the profiler owns its own SQLite file next to
  // the sessions (data/ style, survives restarts), sharing the engine
  // backends for background analysis.
  const profileDbPath =
    process.env.PROFILE_DB_PATH ?? path.join(path.dirname(dbPath), "player_profile.db");
  const profiler = profileModule.createProfiler({ dbPath: profileDbPath, engines: backends });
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

  // REQ: coach_teacher - advice for the live position with full context:
  // move history, current and recent engine analysis, position facts, best
  // move with what it attacks and protects, level and color. The prompt
  // never contains client text; superseded work resolves to a 409 instead
  // of stale advice.
  async function coachAdvice(id) {
    const modules = await loadGameModules();
    const session = checkFound(read(id));
    const gen = generationOf(id);
    const state = session.state;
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
      const advice = await coach.advise({
        sessionId: id,
        fen,
        history: facts.history,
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
      });
      if (generationOf(id) !== gen) fail("SUPERSEDED", "position changed during analysis");
      return advice;
    } catch (error) {
      if (error?.code === "ABORTED" || generationOf(id) !== gen) {
        fail("SUPERSEDED", "position changed during analysis");
      }
      throw error;
    } finally {
      untrackController(id, controller);
    }
  }

  // REQ: server_analysis - every answer carries the render payload for
  // its position alongside the authoritative state.
  async function withAnalysis(session) {
    const modules = await loadGameModules();
    return { ...session, analysis: cachedPayload(modules, session.state) };
  }

  const coach = coachModule.createCoach();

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
            recordPlayerMove(modules, profiler, id, state, next, { ...extras, action });
            return done(next);
          }
          case "undo": {
            if (state.past.length === 0) fail("ILLEGAL", "nothing to undo");
            const next = modules.controller.undoMove(state);
            // REQ: player_profile - a later undone move is not clean.
            try {
              profiler.markUndone(id, profiler.gameIndexOf(id), next.past.length + 1);
            } catch {
              // Profiling must never break the game.
            }
            return done(next);
          }
          case "redo": {
            if (state.future.length === 0) fail("ILLEGAL", "nothing to redo");
            return done(modules.controller.redoMove(state));
          }
          case "newGame": {
            // REQ: player_profile - a new game starts a new game index;
            // moves already recorded (aborted games included) stay kept.
            try {
              profiler.nextGame(id);
            } catch {
              // Profiling must never break the game.
            }
            return done(modules.controller.startNewGame(state, checkNewGame(action)));
          }
          case "computerMove": {
            return computerReply(modules, backends, state).then(done);
          }
          case "settings": {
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

    // REQ: player_profile - the deterministic profile over the analysed
    // clean moves, plus its maintenance hooks.
    getProfile(playerId) {
      return Promise.resolve(profiler.getProfile(playerId));
    },

    waitForProfile() {
      return profiler.processQueue();
    },

    retagProfile(playerId) {
      return profiler.retagAll(playerId);
    },

    coachAdvice(id) {
      return coachAdvice(id);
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
      await backends.stockfish.close?.();
      await backends.maia.close?.();
    },
  };
  return store;
}

module.exports = { SESSION_TTL_MS, createStore };
