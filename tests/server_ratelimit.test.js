// REQ: robustness - at most N requests per session and minute; the rest
// get 429 instead of loading the engines.
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createRateLimiter } = require("../server/ratelimit.js");
const { createStore } = require("../server/sessions.js");
const { handle, tempDir } = require("./server_helper.js");

describe("rate limiter", () => {
  it("allows up to the limit per window and session", () => {
    const limiter = createRateLimiter({ maxPerMinute: 3, windowMs: 60_000 });
    assert.equal(limiter.check("a"), true);
    assert.equal(limiter.check("a"), true);
    assert.equal(limiter.check("a"), true);
    assert.equal(limiter.check("a"), false);
  });

  it("tracks sessions independently", () => {
    const limiter = createRateLimiter({ maxPerMinute: 1, windowMs: 60_000 });
    assert.equal(limiter.check("a"), true);
    assert.equal(limiter.check("b"), true);
    assert.equal(limiter.check("a"), false);
    assert.equal(limiter.check("b"), false);
  });

  it("forgets old windows", () => {
    let now = 1_000_000;
    const limiter = createRateLimiter({ maxPerMinute: 1, windowMs: 60_000, now: () => now });
    assert.equal(limiter.check("a"), true);
    assert.equal(limiter.check("a"), false);
    now += 60_001;
    assert.equal(limiter.check("a"), true);
  });
});

describe("session rate limiting over HTTP", () => {
  it("answers 429 when a session exceeds its minute budget", async () => {
    const { requestHandler } = require("../server.js");
    const dir = tempDir();
    const store = createStore(path.join(dir, "sessions.db"));
    const limiter = createRateLimiter({ maxPerMinute: 2, windowMs: 60_000 });
    const call = (method, url, body) =>
      new Promise((resolve) => {
        const listeners = {};
        const res = {
          status: null,
          headers: null,
          body: "",
          writeHead(status, headers) {
            res.status = status;
            res.headers = headers;
          },
          end(data) {
            res.body += data ?? "";
            resolve(res);
          },
        };
        const req = { method, url, on: (ev, cb) => void (listeners[ev] = cb) };
        requestHandler(req, res, store, limiter);
        if (body !== undefined) listeners.data?.(Buffer.from(JSON.stringify(body)));
        listeners.end?.();
      });
    try {
      const created = JSON.parse((await call("POST", "/api/sessions")).body);
      const url = `/api/sessions/${created.id}`;
      assert.equal((await call("GET", url)).status, 200);
      assert.equal((await call("GET", url)).status, 200);
      const limited = await call("GET", url);
      assert.equal(limited.status, 429);
      assert.match(limited.body, /rate limited/);
    } finally {
      store.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
