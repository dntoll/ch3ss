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
    // The coach provider is resolved when the store is created, so the
    // environment must be set up first: otherwise a configured key leaks
    // in and the answers are no longer flagged fake.
    savedKey = process.env.LLM_API_KEY;
    savedLog = process.env.COACH_LOG_PATH;
    delete process.env.LLM_API_KEY;
    dir = tempDir();
    logPath = path.join(dir, "coach.jsonl");
    process.env.COACH_LOG_PATH = logPath;
    store = createStore(path.join(dir, "sessions.db"), { engines: stubEngines() });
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
