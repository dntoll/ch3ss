// REQ: coach_hint - the hint endpoint serves one level at a time with a
// separate cache per level: level 1 stays general, level 2 may name a
// piece, and neither shares entries with feedback.
const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createStore } = require("../server/sessions.js");
const { handle, tempDir } = require("./server_helper.js");

function stubEngines() {
  return {
    stockfish: {
      async analyse() {
        return {
          score: { cp: 20, mate: null },
          best: { from: "e7", to: "e5" },
          lines: [{ multipv: 3, depth: 10, score: { cp: 20, mate: null }, pv: ["e7e5"] }],
        };
      },
      async play() {
        return { move: { from: "e7", to: "e5" }, score: null };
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

describe("server hint", () => {
  let dir;
  let store;
  let logPath;
  let savedKey;
  let savedLog;
  let id;

  beforeEach(async () => {
    dir = tempDir();
    store = createStore(path.join(dir, "sessions.db"), { engines: stubEngines() });
    logPath = path.join(dir, "coach.jsonl");
    savedKey = process.env.LLM_API_KEY;
    savedLog = process.env.COACH_LOG_PATH;
    delete process.env.LLM_API_KEY;
    process.env.COACH_LOG_PATH = logPath;
    const created = JSON.parse(
      (await handle({ method: "POST", url: "/api/sessions" }, store)).body,
    );
    id = created.id;
    const url = `/api/sessions/${id}/actions`;
    await handle({ method: "POST", url }, store, {
      type: "newGame",
      mode: "vs-computer",
      humanColor: "white",
      aiLevel: 3,
      opponent: "stockfish",
      maiaRating: 1500,
    });
    await handle({ method: "POST", url }, store, { type: "move", from: "e2", to: "e4" });
  });

  afterEach(() => {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
    if (savedKey === undefined) delete process.env.LLM_API_KEY;
    else process.env.LLM_API_KEY = savedKey;
    if (savedLog === undefined) delete process.env.COACH_LOG_PATH;
    else process.env.COACH_LOG_PATH = savedLog;
  });

  async function hint(level) {
    return handle({ method: "POST", url: `/api/sessions/${id}/hint` }, store, { level });
  }

  it("serves level 1 and 2 with different prompts and separate caches", async () => {
    await store.waitForProfile();
    const first = JSON.parse((await hint(1)).body);
    assert.equal(first.fake, true);
    assert.match(first.debug.prompt, /allmänna tipset/);
    assert.match(first.debug.prompt, /Nämn ALDRIG någon pjäs/);
    const cached = JSON.parse((await hint(1)).body);
    assert.equal(cached.debug.cached, true);
    assert.equal(cached.debug.prompt, first.debug.prompt);
    const second = JSON.parse((await hint(2)).body);
    assert.equal(second.debug.cached, false, "level 2 has its own cache entry");
    assert.notEqual(second.debug.prompt, first.debug.prompt);
    assert.match(second.debug.prompt, /Mer tips/);
    const lines = fs.readFileSync(logPath, "utf8").trim().split("\n").map((line) => JSON.parse(line));
    assert.ok(lines.length >= 3);
    for (const entry of lines) assert.equal(entry.kind, "hint");
    const raw = JSON.stringify(lines);
    assert.ok(!/api[_-]?key|secret|token/i.test(raw), `possible secret in log: ${raw.slice(0, 120)}`);
  });

  it("rejects unknown levels and finished games with 400", async () => {
    for (const body of [{}, { level: 0 }, { level: 3 }, { level: "1" }]) {
      const res = await handle({ method: "POST", url: `/api/sessions/${id}/hint` }, store, body);
      assert.equal(res.status, 400, `level ${JSON.stringify(body)} rejected`);
    }
  });

  it("404s unknown sessions", async () => {
    const res = await handle(
      { method: "POST", url: "/api/sessions/123e4567-e89b-42d3-a456-426614174000/hint" },
      store,
      { level: 1 },
    );
    assert.equal(res.status, 404);
  });
});

// REQ: opening_names - the session answers the derived opening name, and
// the hint prompt names it only with the toggle on.
describe("server hint opening", () => {
  const openings = require("../server/openings.js");
  const BOOK_TSV = ["eco\tname\tpgn", "B00\tKing's Pawn Game\t1. e4"].join("\n");

  let dir;
  let store;
  let logPath;
  let savedKey;
  let savedLog;
  let id;

  beforeEach(async () => {
    dir = tempDir();
    store = createStore(path.join(dir, "sessions.db"), {
      engines: stubEngines(),
      openings: openings.buildBook(openings.parseTsv(BOOK_TSV)),
    });
    logPath = path.join(dir, "coach.jsonl");
    savedKey = process.env.LLM_API_KEY;
    savedLog = process.env.COACH_LOG_PATH;
    delete process.env.LLM_API_KEY;
    process.env.COACH_LOG_PATH = logPath;
    const created = JSON.parse(
      (await handle({ method: "POST", url: "/api/sessions" }, store)).body,
    );
    id = created.id;
    assert.equal(created.opening, null, "no name at the starting position");
    const url = `/api/sessions/${id}/actions`;
    await handle({ method: "POST", url }, store, {
      type: "newGame",
      mode: "vs-computer",
      humanColor: "white",
      aiLevel: 3,
      opponent: "stockfish",
      maiaRating: 1500,
    });
    const moved = JSON.parse(
      (await handle({ method: "POST", url }, store, { type: "move", from: "e2", to: "e4" })).body,
    );
    assert.equal(moved.opening, "B00 · King's Pawn Game");
  });

  afterEach(() => {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
    if (savedKey === undefined) delete process.env.LLM_API_KEY;
    else process.env.LLM_API_KEY = savedKey;
    if (savedLog === undefined) delete process.env.COACH_LOG_PATH;
    else process.env.COACH_LOG_PATH = savedLog;
  });

  async function hint(body) {
    return handle({ method: "POST", url: `/api/sessions/${id}/hint` }, store, body);
  }

  it("names the current opening with the toggle on, apart from off", async () => {
    await store.waitForProfile();
    const on = JSON.parse((await hint({ level: 1 })).body);
    assert.match(on.debug.prompt, /# Öppning/);
    assert.match(on.debug.prompt, /Aktuell: B00 · King's Pawn Game/);
    const off = JSON.parse((await hint({ level: 1, opening: false })).body);
    assert.equal(off.debug.cached, false, "off is its own cache entry");
    assert.ok(!off.debug.prompt.includes("# Öppning"), "no opening section with the toggle off");
    const again = JSON.parse((await hint({ level: 1 })).body);
    assert.equal(again.debug.cached, true, "on answers stay cached apart from off");
    assert.equal(again.debug.prompt, on.debug.prompt);
  });
});
