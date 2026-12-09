// REQ: static_server_only
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const net = require("node:net");
const path = require("node:path");
const { clientFiles, computeVersion, requestHandler, resolveFile } = require("../server.js");

describe("static file whitelist", () => {
  it("serves the page, styles, and compiled client scripts", () => {
    assert.equal(resolveFile("/"), "index.html");
    assert.equal(resolveFile("/index.html"), "index.html");
    assert.equal(resolveFile("/styles.css"), "styles.css");
    assert.equal(resolveFile("/js/main.js"), path.join("public", "js", "main.js"));
  });

  it("serves the engine worker bundle in its subdirectory", () => {
    assert.equal(
      resolveFile("/js/workers/maia-engine.js"),
      path.join("public", "js", "workers", "maia-engine.js"),
    );
  });

  it("rejects everything else, including traversal attempts", () => {
    for (const url of [
      "/server.js",
      "/package.json",
      "/src/model.ts",
      "/tests/model.test.ts",
      "/js/",
      "/js/main.css",
      "/js/app.ts",
      "/js/../server.js",
      "/js/..%2Fserver.js",
      "/js/workers/../../server.js",
      "/js/workers/%2e%2e/server.js",
      "/../server.js",
    ]) {
      assert.equal(resolveFile(url), null, url);
    }
  });
});

// REQ: auto_reload
describe("client version", () => {
  it("computes a stable version string for the served client", () => {
    assert.match(computeVersion(), /^[0-9a-f]{16}$/);
    assert.equal(computeVersion(), computeVersion());
  });

  it("hashes the client bundle into the version", () => {
    assert.ok(
      clientFiles().includes(path.join("public", "js", "main.js")),
      "client bundle is versioned",
    );
  });

  it("no longer ships the analysis engine to the client", () => {
    assert.ok(
      clientFiles().every((file) => !file.includes(`${path.sep}analysis${path.sep}`)),
      "no analysis files in the client bundle",
    );
  });

  it("serves the version as JSON and still 404s unknown paths", async () => {
    const version = await handle({ method: "GET", url: "/version" });
    assert.equal(version.status, 200);
    assert.match(version.headers["Content-Type"], /application\/json/);
    assert.equal(version.headers["Cache-Control"], "no-store");
    assert.equal(JSON.parse(version.body).version, computeVersion());
    assert.equal((await handle({ method: "GET", url: "/nope" })).status, 404);
  });
});

// REQ: trumpet_hosting
describe("trumpet hosting", () => {
  it("redirects /trumpet to /trumpet/", async () => {
    const seen = await handle({ method: "GET", url: "/trumpet" });
    assert.equal(seen.status, 308);
    assert.equal(seen.headers["Location"], "/trumpet/");
  });

  it("keeps the query string on the /trumpet redirect", async () => {
    const seen = await handle({ method: "GET", url: "/trumpet?x=1" });
    assert.equal(seen.status, 308);
    assert.equal(seen.headers["Location"], "/trumpet/?x=1");
  });

  it("answers 502 when the Trumpet backend is down", async () => {
    // REQ: trumpet_hosting - hermetic "down": a listener that drops every
    // connection stands in for the backend, so the test never depends on
    // whether a real Trumpet answers on the default port.
    const down = net.createServer((socket) => socket.destroy());
    await new Promise((resolve) => down.listen(0, "127.0.0.1", resolve));
    const saved = process.env.TRUMPET_PORT;
    process.env.TRUMPET_PORT = String(down.address().port);
    try {
      const seen = await handle({
        method: "GET",
        url: "/trumpet/",
        headers: {},
        on() {},
        // Like a real incoming request, ending the source ends the
        // proxied request; a no-op pipe would leave it hanging.
        pipe(dest) {
          dest.end();
        },
      });
      assert.equal(seen.status, 502);
    } finally {
      if (saved === undefined) delete process.env.TRUMPET_PORT;
      else process.env.TRUMPET_PORT = saved;
      await new Promise((resolve) => down.close(resolve));
    }
  });
});

// The sandbox blocks listening sockets, so the handler is exercised directly
// with fake request/response objects instead of HTTP.
function handle(req) {
  return new Promise((resolve) => {
    const res = {
      status: null,
      headers: null,
      body: "",
      writeHead(status, headers) {
        res.status = status;
        res.headers = headers;
      },
      write(data) {
        res.body += data ?? "";
        return true;
      },
      end(data) {
        res.body += data ?? "";
        resolve(res);
      },
    };
    requestHandler(req, res);
  });
}
