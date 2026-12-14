import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();
const read = (name: string): string => readFileSync(join(ROOT, name), "utf8");

// REQ: engine_licenses
describe("engine licenses", () => {
  it("ships an MIT LICENSE file", () => {
    const text = read("LICENSE");
    assert.match(text, /MIT License/i);
  });

  it("records third-party engine licenses with official source links", () => {
    const text = read("THIRD_PARTY_LICENSES.md");
    assert.match(text, /Stockfish/i);
    assert.match(text, /GPL/i);
    assert.match(text, /github\.com\/official-stockfish\/Stockfish/);
    assert.match(text, /maia-?3/i);
    assert.match(text, /AGPL/i);
    assert.match(text, /github\.com\/CSSLab\/maia3/);
    assert.match(text, /onnxruntime-web/i);
    assert.match(text, /MIT/i);
    assert.match(text, /js-chess-engine/i);
  });

  it("links engine sources from the README", () => {
    const text = read("README.md");
    assert.match(text, /github\.com\/official-stockfish\/Stockfish/);
    assert.match(text, /github\.com\/CSSLab\/maia3/);
    assert.match(text, /github\.com\/CSSLab\/maia-platform-frontend/);
  });

  it("shows an about section listing engines with license and link", () => {
    const html = read("index.html");
    assert.match(html, /id="about"/);
    assert.match(html, /js-chess-engine/);
    assert.match(html, /Stockfish/);
    assert.match(html, /Maia-3/);
    assert.match(html, /MIT/);
    assert.match(html, /GPL/);
    assert.match(html, /AGPL/);
    assert.match(html, /github\.com\/official-stockfish\/Stockfish/);
    assert.match(html, /github\.com\/CSSLab\/maia3/);
  });

  it("credits the opening book with source and license", () => {
    const html = read("index.html");
    assert.match(html, /Credits/);
    assert.match(html, /Openings/);
    assert.match(html, /chess-openings/);
    assert.match(html, /CC0/);
    assert.match(html, /github\.com\/lichess-org\/chess-openings/);
  });
});
