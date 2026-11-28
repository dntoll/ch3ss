// REQ: static_server_only
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { resolveFile } = require("../server.js");

describe("static file whitelist", () => {
  it("serves the page, styles, and compiled client scripts", () => {
    assert.equal(resolveFile("/"), "index.html");
    assert.equal(resolveFile("/index.html"), "index.html");
    assert.equal(resolveFile("/styles.css"), "styles.css");
    assert.equal(resolveFile("/js/main.js"), path.join("public", "js", "main.js"));
    assert.equal(resolveFile("/js/view.js"), path.join("public", "js", "view.js"));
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
      "/../server.js",
    ]) {
      assert.equal(resolveFile(url), null, url);
    }
  });
});
