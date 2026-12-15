// REQ: trumpet_views - the view screenshots come from this checkout's own
// server, never production: this test statically checks .trumpet/test-commit.
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const script = fs.readFileSync(path.join(ROOT, ".trumpet", "test-commit"), "utf8");
const codeLines = script
  .split("\n")
  .filter((line) => !line.trim().startsWith("#"));

describe("trumpet_views", () => {
  it("captures views from the checkout's own server under a base path", () => {
    assert.ok(script.includes("node server.js"), "starts the checkout's own server");
    assert.ok(script.includes("listen(0"), "picks a free loopback port");
    assert.ok(script.includes('VIEWS_BASE="/views"'), "serves under a base path");
    assert.ok(
      script.includes('CH3SS_VIEWS_URL="$VIEWS_URL"'),
      "captures the started server, not a fixed URL",
    );
  });

  it("uses throwaway data without LLM settings and never production", () => {
    assert.ok(script.includes('SESSIONS_DB="$VIEWS_TMP/'), "throwaway session data");
    assert.ok(script.includes('COACH_LOG_PATH="$VIEWS_TMP/'), "throwaway coach data");
    assert.ok(script.includes("env -u LLM_API_URL"), "unsets the LLM settings");
    assert.ok(
      codeLines.every((line) => !line.includes("3000")),
      "no executable line touches production port 3000",
    );
  });
});
