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
let gameModules = null;
function loadGameModules() {
  if (gameModules === null) {
    gameModules = Promise.all([
      import("../src/controller.ts"),
      import("../src/model.ts"),
      import("../src/engine.ts"),
      import("../src/position_payload.ts"),
      import("../src/engine_client.ts"),
    ]).then(([controller, model, engine, positionPayload, engineClient]) => ({
      controller,
      model,
      engine,
      positionPayload,
      engineClient,
    }));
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

// REQ: server_analysis - the classic computer reply, computed on the
// server. A failed or illegal engine suggestion falls back to a random
// legal move so the game never stalls, mirroring the client fallback.
function computerReply(modules, state) {
  const { controller, engine, model } = modules;
  if (
    state.mode !== "vs-computer" ||
    state.status !== "playing" ||
    state.turn === state.humanColor ||
    state.opponent !== "classic"
  ) {
    fail("ILLEGAL", "not the classic computer's turn");
  }
  const all = model.allLegalMoves(
    state.board,
    state.turn,
    state.enPassantTarget,
    state.castlingRights,
  );
  if (all.length === 0) fail("ILLEGAL", "no legal moves");
  let pick = null;
  try {
    pick = engine.engineChooseMove(
      state.board,
      state.turn,
      state.castlingRights,
      state.enPassantTarget,
      state.aiLevel,
    );
  } catch {
    pick = null;
  }
  const move =
    pick !== null && all.some((m) => sameMove(m, pick)) ? pick : modules.engineClient.chooseRandomMove(all);
  if (move === null) fail("ILLEGAL", "no legal moves");
  return controller.advanceAfterMove(state, move.fromFile, move.fromRow, move.toFile, move.toRow);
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

function createStore(dbPath) {
  const backend = DatabaseSync === null ? createMemoryBackend() : createSqliteBackend(dbPath);
  const chains = new Map();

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
    return { id, state };
  }

  // REQ: server_analysis - every answer carries the render payload for
  // its position alongside the authoritative state.
  async function withAnalysis(session) {
    const modules = await loadGameModules();
    return { ...session, analysis: cachedPayload(modules, session.state) };
  }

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
            return done(applyValidatedMove(modules, state, action.from, action.to));
          }
          case "undo": {
            if (state.past.length === 0) fail("ILLEGAL", "nothing to undo");
            return done(modules.controller.undoMove(state));
          }
          case "redo": {
            if (state.future.length === 0) fail("ILLEGAL", "nothing to redo");
            return done(modules.controller.redoMove(state));
          }
          case "newGame": {
            return done(modules.controller.startNewGame(state, checkNewGame(action)));
          }
          case "computerMove": {
            return done(computerReply(modules, state));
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

    sweep(now = Date.now()) {
      return backend.sweepOlderThan(now - SESSION_TTL_MS);
    },

    // Test-only: backdate a session to exercise expiry.
    touchForTest(id, updatedAt) {
      const row = backend.get(id);
      if (row === null) return;
      backend.set(id, row.state, updatedAt);
    },

    close() {
      backend.close();
    },
  };
  return store;
}

module.exports = { SESSION_TTL_MS, createStore };
