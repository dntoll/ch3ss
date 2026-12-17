// REQ: coach_feedback - feedback on the player's last move once the
// opponent has replied: endpoint, leak guard, cache, log kind, and the
// 400 case when no player move can be commented.
const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createStore } = require("../server/sessions.js");
const { handle, tempDir } = require("./server_helper.js");

function stubEngines(seen, scripted) {
  const queue = scripted ?? [];
  return {
    stockfish: {
      async analyse(fen) {
        seen.push(fen);
        // Scores are side-to-move (UCI), like the real engine: after Nf3
        // Black is better, so White's edge has collapsed into a mistake.
        if (fen.includes("5N2")) return { score: { cp: 100, mate: null }, best: null, lines: [] };
        return {
          score: { cp: 100, mate: null },
          best: { from: "d2", to: "d4" },
          lines: [{ multipv: 3, depth: 10, score: { cp: 100, mate: null }, pv: ["d2d4"] }],
        };
      },
      // REQ: computer_opponent - the opponent's scripted replies come
      // through the server's computerMove, never through the human move
      // action.
      async play() {
        return { move: queue.length > 0 ? queue.shift() : { from: "e7", to: "e5" }, score: null };
      },
    },
    maia: {
      async analyse() {
        return { probs: [] };
      },
      async play() {
        return null;
      },
    },
  };
}

describe("server feedback", () => {
  let dir;
  let store;
  let logPath;
  let savedKey;
  let savedLog;
  let seen;
  let scriptedReplies;

  beforeEach(() => {
    dir = tempDir();
    seen = [];
    scriptedReplies = [];
    savedKey = process.env.LLM_API_KEY;
    savedLog = process.env.COACH_LOG_PATH;
    delete process.env.LLM_API_KEY;
    logPath = path.join(dir, "coach.jsonl");
    process.env.COACH_LOG_PATH = logPath;
    store = createStore(path.join(dir, "sessions.db"), { engines: stubEngines(seen, scriptedReplies) });
  });

  // REQ: computer_opponent - the opponent's replies go through
  // computerMove with a scripted stub answer, never the human move.
  async function reply(url, from, to) {
    scriptedReplies.push({ from, to });
    const res = await handle({ method: "POST", url }, store, { type: "computerMove" });
    assert.equal(res.status, 200);
  }

  afterEach(() => {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
    if (savedKey === undefined) delete process.env.LLM_API_KEY;
    else process.env.LLM_API_KEY = savedKey;
    if (savedLog === undefined) delete process.env.COACH_LOG_PATH;
    else process.env.COACH_LOG_PATH = savedLog;
  });

  async function setupGame() {
    const created = JSON.parse(
      (await handle({ method: "POST", url: "/api/sessions" }, store)).body,
    );
    const url = `/api/sessions/${created.id}/actions`;
    await handle({ method: "POST", url }, store, {
      type: "newGame",
      mode: "vs-computer",
      humanColor: "white",
      aiLevel: 3,
      opponent: "stockfish",
      maiaRating: 1500,
    });
    await handle({ method: "POST", url }, store, { type: "move", from: "e2", to: "e4" });
    await reply(url, "e7", "e5");
    await handle({ method: "POST", url }, store, { type: "move", from: "g1", to: "f3" });
    // Black hangs the queen: White to move with Nxh4 winning now.
    await reply(url, "d8", "h4");
    return created.id;
  }

  it("comments the player's move without any current-position facts", async () => {
    const id = await setupGame();
    await store.waitForProfile();
    const res = await handle({ method: "POST", url: `/api/sessions/${id}/feedback` }, store, {});
    assert.equal(res.status, 200);
    const body = JSON.parse(res.body);
    assert.equal(typeof body.text, "string");
    assert.equal(body.fake, true);
    const prompt = body.debug.prompt;
    // The player's move, the verdict, the better pre-move alternative.
    assert.match(prompt, /Sf3/);
    assert.match(prompt, /misstag/);
    assert.match(prompt, /d4/);
    // The opponent's reply.
    assert.match(prompt, /Dh4/);
    // The winning capture available NOW must not leak, neither as a
    // move nor as a threat section.
    assert.ok(!prompt.includes("Sxh4"), "current winning capture leaked");
    assert.ok(!prompt.includes("Lönsamma slag"), "current chances leaked");
    assert.ok(!prompt.includes("Hot från"), "current threats leaked");
    assert.ok(!prompt.includes("Möjligheter för"), "current chances leaked");
    assert.ok(!prompt.includes("Maia"), "current Maia data leaked");
    assert.ok(!prompt.includes("Aktuell Stockfish"), "current evaluation leaked");
    assert.equal(body.debug.provider, "fake");
    assert.equal(body.debug.cached, false);
    const second = JSON.parse(
      (await handle({ method: "POST", url: `/api/sessions/${id}/feedback` }, store, {})).body,
    );
    assert.equal(second.debug.cached, true);
    assert.equal(second.debug.prompt, body.debug.prompt);
  });

  it("logs feedback posts with kind feedback and no secrets", async () => {
    const id = await setupGame();
    await store.waitForProfile();
    await handle({ method: "POST", url: `/api/sessions/${id}/feedback` }, store, {});
    const lines = fs.readFileSync(logPath, "utf8").trim().split("\n");
    assert.ok(lines.length >= 1);
    const entry = JSON.parse(lines[lines.length - 1]);
    assert.equal(entry.kind, "feedback");
    assert.equal(entry.sessionId, id);
    assert.equal(typeof entry.prompt, "string");
    assert.equal(typeof entry.answer, "string");
    const raw = JSON.stringify(entry);
    assert.ok(!/api[_-]?key|secret|token/i.test(raw), `possible secret in log: ${raw.slice(0, 120)}`);
  });

  it("answers 400 when no player move can be commented", async () => {
    const created = JSON.parse(
      (await handle({ method: "POST", url: "/api/sessions" }, store)).body,
    );
    const fresh = await handle(
      { method: "POST", url: `/api/sessions/${created.id}/feedback` },
      store,
      {},
    );
    assert.equal(fresh.status, 400);
    // Reply pending: only the player's move is played.
    const url = `/api/sessions/${created.id}/actions`;
    await handle({ method: "POST", url }, store, {
      type: "newGame",
      mode: "vs-computer",
      humanColor: "white",
      aiLevel: 3,
      opponent: "stockfish",
      maiaRating: 1500,
    });
    await handle({ method: "POST", url }, store, { type: "move", from: "e2", to: "e4" });
    const pending = await handle(
      { method: "POST", url: `/api/sessions/${created.id}/feedback` },
      store,
      {},
    );
    assert.equal(pending.status, 400);
    // The player's latest move with no reply yet: still nothing to
    // comment, even though the two-ply shape is present.
    await reply(url, "e7", "e5");
    await handle({ method: "POST", url }, store, { type: "move", from: "g1", to: "f3" });
    const noReply = await handle(
      { method: "POST", url: `/api/sessions/${created.id}/feedback` },
      store,
      {},
    );
    assert.equal(noReply.status, 400);
  });

  it("404s unknown sessions", async () => {
    const res = await handle(
      { method: "POST", url: "/api/sessions/123e4567-e89b-42d3-a456-426614174000/feedback" },
      store,
      {},
    );
    assert.equal(res.status, 404);
  });
});

// REQ: opening_names - feedback names only the opening before the
// player's move, never the current one, and only with the toggle on.
describe("server feedback opening", () => {
  const openings = require("../server/openings.js");
  const BOOK_TSV = [
    "eco\tname\tpgn",
    "B00\tKing's Pawn Game\t1. e4",
    "C20\tKing's Pawn Game\t1. e4 e5",
    "C40\tKing's Knight\t1. e4 e5 2. Nf3",
  ].join("\n");

  let dir;
  let store;
  let logPath;
  let savedKey;
  let savedLog;
  let scriptedReplies;

  beforeEach(() => {
    dir = tempDir();
    scriptedReplies = [];
    savedKey = process.env.LLM_API_KEY;
    savedLog = process.env.COACH_LOG_PATH;
    delete process.env.LLM_API_KEY;
    logPath = path.join(dir, "coach.jsonl");
    process.env.COACH_LOG_PATH = logPath;
    store = createStore(path.join(dir, "sessions.db"), {
      engines: stubEngines([], scriptedReplies),
      openings: openings.buildBook(openings.parseTsv(BOOK_TSV)),
    });
  });

  // REQ: computer_opponent - the opponent's replies go through
  // computerMove with a scripted stub answer, never the human move.
  async function reply(url, from, to) {
    scriptedReplies.push({ from, to });
    const res = await handle({ method: "POST", url }, store, { type: "computerMove" });
    assert.equal(res.status, 200);
  }

  afterEach(() => {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
    if (savedKey === undefined) delete process.env.LLM_API_KEY;
    else process.env.LLM_API_KEY = savedKey;
    if (savedLog === undefined) delete process.env.COACH_LOG_PATH;
    else process.env.COACH_LOG_PATH = savedLog;
  });

  async function setupGame() {
    const created = JSON.parse(
      (await handle({ method: "POST", url: "/api/sessions" }, store)).body,
    );
    const url = `/api/sessions/${created.id}/actions`;
    await handle({ method: "POST", url }, store, {
      type: "newGame",
      mode: "vs-computer",
      humanColor: "white",
      aiLevel: 3,
      opponent: "stockfish",
      maiaRating: 1500,
    });
    await handle({ method: "POST", url }, store, { type: "move", from: "e2", to: "e4" });
    await reply(url, "e7", "e5");
    await handle({ method: "POST", url }, store, { type: "move", from: "g1", to: "f3" });
    await reply(url, "d8", "h4");
    return created.id;
  }

  it("names the before-move opening, never the current one", async () => {
    const id = await setupGame();
    await store.waitForProfile();
    const res = await handle({ method: "POST", url: `/api/sessions/${id}/feedback` }, store, {});
    assert.equal(res.status, 200);
    const prompt = JSON.parse(res.body).debug.prompt;
    assert.match(prompt, /# Öppning/);
    assert.match(prompt, /Före draget: C20 · King's Pawn Game/);
    assert.ok(!prompt.includes("Aktuell:"), "no current-position name");
  });

  it("omits the section with the toggle off", async () => {
    const id = await setupGame();
    await store.waitForProfile();
    const res = await handle(
      { method: "POST", url: `/api/sessions/${id}/feedback` },
      store,
      { opening: false },
    );
    assert.equal(res.status, 200);
    assert.ok(!JSON.parse(res.body).debug.prompt.includes("# Öppning"));
  });
});
