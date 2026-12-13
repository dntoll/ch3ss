// REQ: built_client_bundle - the client bundle is a build artifact, not a
// tracked file: starting the app must rebuild it (predev/prestart run the
// build), and the built file must stay untracked so merges and `git status`
// are unaffected by local rebuilds.
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");

function packageScripts() {
  return JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).scripts ?? {};
}

describe("built client bundle", () => {
  it("rebuilds the bundle when the app starts", () => {
    const scripts = packageScripts();
    for (const hook of ["predev", "prestart"]) {
      assert.ok(
        typeof scripts[hook] === "string" && scripts[hook].includes("npm run build"),
        `${hook} must run the build, got: ${scripts[hook]}`,
      );
    }
  });

  it("keeps the built bundle out of Git", () => {
    execFileSync("git", ["check-ignore", "-q", "public/js/main.js"], { cwd: ROOT });
  });
});
