// REQ: server_analysis - the client bundle holds no analysis engine or
// motor code: nothing reachable from the client entry may statically
// import the analysis engine (except the FEN/square codecs the engine
// workers share), the classic engine, the shared game rules, or the
// server-only payload builder. Game rules and analysis run on the server;
// the client only renders.
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const SRC = path.join(ROOT, "src");

// Heavy analysis: everything that computes chess facts. The FEN/square
// codecs stay shared (engine workers and FEN handling need them).
const HEAVY_ANALYSIS = new Set([
  "analysis/analyze.ts",
  "analysis/attacks.ts",
  "analysis/context.ts",
  "analysis/control.ts",
  "analysis/diff.ts",
  "analysis/effective.ts",
  "analysis/facts.ts",
  "analysis/hanging.ts",
  "analysis/index.ts",
  "analysis/overload.ts",
  "analysis/pins.ts",
  "analysis/san.ts",
  "analysis/see.ts",
  "analysis/stockfish.ts",
  "analysis/threats.ts",
  "analysis/xray.ts",
]);

// Server-only, classic-motor, or worker-engine modules: never in the
// client bundle. The FEN/square codecs stay shared.
const FORBIDDEN = new Set([
  "controller.ts",
  "engine.ts",
  "position_payload.ts",
  "vendor/js-chess-engine-entry.js",
  "engines/index.ts",
  "engines/js_engine.ts",
  "engines/js_worker.ts",
  "engines/maia.ts",
  "engines/maia_encode.ts",
  "engines/maia_handler.ts",
  "engines/maia_policy.ts",
  "engines/maia_worker.ts",
  "engines/moves.ts",
  "engines/protocol.ts",
  "engines/runner.ts",
  "engines/stockfish_engine.ts",
  "engines/types.ts",
  ...HEAVY_ANALYSIS,
]);

function runtimeImports(file) {
  const text = fs.readFileSync(file, "utf8");
  const out = [];
  // Static imports only: `import type` is erased, dynamic import() is a
  // lazy chunk for the offline fallback, not the initial bundle.
  for (const match of text.matchAll(/^[ \t]*import\s+(?!type\b)([^;]*?)\s+from\s+["']([^"']+)["']/gm)) {
    out.push(match[2]);
  }
  return out;
}

function resolveImport(fromFile, spec) {
  if (!spec.startsWith(".")) return null;
  const full = path.normalize(path.join(path.dirname(fromFile), spec));
  if (fs.existsSync(full)) return full;
  return null;
}

function reachableEntries() {
  const seen = new Set();
  const queue = [path.join(SRC, "main.ts")];
  while (queue.length > 0) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    for (const spec of runtimeImports(file)) {
      const resolved = resolveImport(file, spec);
      if (resolved !== null && resolved.endsWith(".ts") && !seen.has(resolved)) {
        queue.push(resolved);
      }
    }
  }
  return seen;
}

describe("client bundle composition", () => {
  it("keeps analysis, motors, and shared rules out of the client bundle", () => {
    const reachable = reachableEntries();
    assert.ok(reachable.size > 3, "expected a real client graph");
    const violations = [...reachable]
      .map((file) => path.relative(ROOT, file))
      .filter((rel) => FORBIDDEN.has(rel.replace(/^src\//, "")) || rel === "src/controller.ts");
    assert.deepEqual(violations, []);
  });

  it("still bundles the renderer and the engine workers", () => {
    const reachable = reachableEntries();
    const rel = [...reachable].map((file) => path.relative(ROOT, file));
    assert.ok(rel.includes("src/view.ts"), "view must ship");
    assert.ok(rel.includes("src/session_client.ts"), "session client must ship");
  });
});
