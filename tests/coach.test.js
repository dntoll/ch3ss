// REQ: coach_teacher - the server builds the prompt from session data
// only: history, engine analysis, level and color.
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { createRequire } = require("node:module");

const coach = require("../server/coach.js");
const server = createRequire(__filename)("../server.js");

function post(url, body) {
  return new Promise((resolve) => {
    const handlers = {};
    const res = {
      status: 0,
      headers: {},
      payload: "",
      writeHead(status, headers) {
        res.status = status;
        res.headers = headers;
      },
      end(data) {
        res.payload = typeof data === "string" ? data : String(data);
        resolve(res);
      },
    };
    server.requestHandler(
      {
        method: "POST",
        url,
        on(event, callback) {
          handlers[event] = callback;
        },
      },
      res,
    );
    handlers["data"](Buffer.from(JSON.stringify(body)));
    handlers["end"]();
  });
}

function input(overrides = {}) {
  return {
    fen: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1",
    turn: "b",
    history: ["e4"],
    stockfish: {
      score: { cp: 35, mate: null },
      best: { from: "e7", to: "e5" },
      lines: [{ multipv: 1, depth: 12, score: { cp: 35, mate: null }, pv: ["e7e5", "g1f3"] }],
    },
    bestSan: "e5",
    maia: { probs: [{ move: "e7e5", from: "e7", to: "e5", probability: 0.45 }] },
    recents: [],
    level: 3,
    humanColor: "white",
    opponent: "stockfish",
    maiaRating: 1500,
    ...overrides,
  };
}

describe("coach prompt", () => {
  it("explains the position, history, engines, and the teacher role", () => {
    const prompt = coach.buildCoachPrompt(input());
    assert.match(prompt, /chess teacher/i);
    assert.match(prompt, /Swedish|svenska/i);
    assert.ok(prompt.includes("rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1"));
    assert.ok(prompt.includes("e4"));
    assert.ok(prompt.includes("level 3"));
    assert.ok(prompt.includes("1500"));
    assert.ok(prompt.includes("e7e5") || prompt.includes("e5"));
  });

  it("handles empty history and missing analysis", () => {
    const prompt = coach.buildCoachPrompt(
      input({ history: [], stockfish: null, maia: null, recents: [] }),
    );
    assert.match(prompt, /no moves played yet/i);
    assert.match(prompt, /no evaluation/i);
  });
});

describe("legacy coach endpoint", () => {
  it("points at the session endpoint with 410", async () => {
    const res = await post("/api/coach", { fen: "x" });
    assert.equal(res.status, 410);
    assert.match(res.payload, /sessions\/:id\/coach/);
  });
});
