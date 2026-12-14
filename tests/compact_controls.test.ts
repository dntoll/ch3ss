// REQ: compact_controls - the ingame controls are one compact row of
// symbol-only buttons: each button shows only its symbol while `title`
// and `aria-label` carry the accessible name, `data-icon` names the slot
// so the glyph can later be swapped for artwork, and the row never wraps
// (it shrinks and scrolls sideways on narrow screens).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderIconButton } from "../src/view.ts";
import type { ElementLike } from "../src/view.ts";

const html = readFileSync(join(process.cwd(), "index.html"), "utf8");
const css = readFileSync(join(process.cwd(), "styles.css"), "utf8");

const expected: Record<string, { symbol: string; label: string }> = {
  "flip-board": { symbol: "⇄", label: "Turn board" },
  undo: { symbol: "↩", label: "Undo" },
  redo: { symbol: "↪", label: "Redo" },
  "tip-button": { symbol: "💡", label: "Tips" },
  "coach-pause": { symbol: "⏸", label: "Pausa coaching" },
  resign: { symbol: "🏳", label: "Ge upp" },
  "drill-abort": { symbol: "✕", label: "Avbryt övning" },
  "game-menu": { symbol: "☰", label: "Menu" },
};

function buttonTag(id: string): string {
  const match = html.match(new RegExp(`<button[^>]*id="${id}"[^>]*>(.*?)</button>`, "s"));
  assert.ok(match, `missing button #${id}`);
  return match[0];
}

describe("compact controls", () => {
  for (const [id, { symbol, label }] of Object.entries(expected)) {
    it(`#${id} shows only its symbol with title and aria-label`, () => {
      const tag = buttonTag(id);
      assert.ok(tag.includes(`title="${label}"`), `${id} needs title="${label}"`);
      assert.ok(tag.includes(`aria-label="${label}"`), `${id} needs aria-label="${label}"`);
      assert.ok(tag.includes(`data-icon=`), `${id} needs a data-icon slot for future artwork`);
      const inner = tag.replace(/^<button[^>]*>/, "").replace(/<\/button>$/, "").trim();
      assert.equal(inner, symbol, `${id} shows only its symbol`);
    });
  }

  it("keeps the controls on a single row with sideways scroll as fallback", () => {
    const block = css.match(/#controls\s*\{[^}]*\}/s)?.[0];
    assert.ok(block, "missing #controls rule");
    assert.match(block, /flex-wrap:\s*nowrap/, "the row never wraps");
    assert.match(block, /overflow-x:\s*auto/, "narrow screens scroll sideways");
  });

  it("renderIconButton keeps the symbol while renaming the accessible label", () => {
    const attrs: Record<string, string> = {};
    const button = {
      className: "",
      textContent: null,
      innerHTML: "",
      setAttribute: (name: string, value: string) => void (attrs[name] = value),
      addEventListener: () => {},
    } as unknown as ElementLike;
    renderIconButton(button, "💡", "Mer tips");
    assert.equal(button.textContent, "💡");
    assert.equal(attrs["title"], "Mer tips");
    assert.equal(attrs["aria-label"], "Mer tips");
  });
});
