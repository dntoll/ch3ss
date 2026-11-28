// REQ: static_server_only
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { clientFiles, computeVersion, requestHandler, resolveFile } = require("../server.js");

describe("static file whitelist", () => {
  it("serves the page, styles, and compiled client scripts", () => {
    assert.equal(resolveFile("/"), "index.html");
    assert.equal(resolveFile("/index.html"), "index.html");
    assert.equal(resolveFile("/styles.css"), "styles.css");
    assert.equal(resolveFile("/js/main.js"), path.join("public", "js", "main.js"));
    assert.equal(resolveFile("/js/view.js"), path.join("public", "js", "view.js"));
  });

  it("serves compiled scripts in subdirectories", () => {
    assert.equal(
      resolveFile("/js/analysis/control.js"),
      path.join("public", "js", "analysis", "control.js"),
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
      "/js/analysis/../../server.js",
      "/js/analysis/%2e%2e/server.js",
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

  it("hashes nested client scripts into the version", () => {
    assert.ok(
      clientFiles().includes(path.join("public", "js", "analysis", "control.js")),
      "analysis bundle is versioned",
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
      end(data) {
        res.body += data ?? "";
        resolve(res);
      },
    };
    requestHandler(req, res);
  });
}
