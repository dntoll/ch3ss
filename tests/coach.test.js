// REQ: coach_teacher - server-side prompt, validation and fake answer.
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { createRequire } = require("node:module");

const coach = require("../server/coach.js");
const server = createRequire(__filename)("../server.js");

const REQUEST = {
  fen: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1",
  turn: "b",
  lastMoveSan: "e4",
  stockfishHint: "White e4: good move. White is slightly better.",
  maiaHint: "Most players at 1500 play e5 (45%)",
};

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

describe("coach prompt", () => {
  it("explains every hint field and the teacher role", () => {
    const prompt = coach.buildCoachPrompt(REQUEST);
    assert.match(prompt, /chess teacher/i);
    assert.match(prompt, /Swedish|svenska/i);
    assert.ok(prompt.includes(REQUEST.fen));
    assert.ok(prompt.includes("e4"));
    assert.ok(prompt.includes(REQUEST.stockfishHint));
    assert.ok(prompt.includes(REQUEST.maiaHint));
  });

  it("names missing analysis instead of leaving blanks", () => {
    const prompt = coach.buildCoachPrompt({ ...REQUEST, lastMoveSan: null, maiaHint: null });
    assert.match(prompt, /no move played yet/i);
    assert.match(prompt, /no analysis yet/i);
  });
});

describe("coach request validation", () => {
  it("accepts a complete request", () => {
    assert.equal(coach.isCoachRequest(REQUEST), true);
  });

  it("rejects shapes a model must never see", () => {
    assert.equal(coach.isCoachRequest(null), false);
    assert.equal(coach.isCoachRequest({ ...REQUEST, fen: "" }), false);
    assert.equal(coach.isCoachRequest({ ...REQUEST, turn: "x" }), false);
    assert.equal(coach.isCoachRequest({ ...REQUEST, stockfishHint: 42 }), false);
  });

  it("answers with one hardcoded sentence", () => {
    assert.equal(typeof coach.fakeCoachAnswer(), "string");
    assert.ok(coach.fakeCoachAnswer().length > 0);
    assert.equal(coach.fakeCoachAnswer(), coach.FAKE_ANSWER);
  });
});

describe("coach endpoint", () => {
  it("answers a valid request without caching", async () => {
    const res = await post("/api/coach", REQUEST);
    assert.equal(res.status, 200);
    assert.equal(res.headers["Cache-Control"], "no-store");
    assert.deepEqual(JSON.parse(res.payload), { text: coach.FAKE_ANSWER });
  });

  it("rejects invalid bodies and wrong methods", async () => {
    const bad = await post("/api/coach", { fen: "" });
    assert.equal(bad.status, 400);
    const seen = await new Promise((resolve) => {
      const res = { status: 0, end() { resolve(res); }, writeHead(s) { res.status = s; } };
      server.requestHandler({ method: "GET", url: "/api/coach" }, res);
    });
    assert.equal(seen.status, 405);
  });
});
