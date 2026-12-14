// REQ: app_theme - the card palette (page, panel, button, gold, text,
// muted, border, feedback colors) plus Source Serif 4 typography and the
// five shared button states live as CSS so every view renders one theme.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const css = () => readFileSync(join(process.cwd(), "styles.css"), "utf8");

function blockFor(selector: string): string {
  const bare = css().replace(/\/\*[\s\S]*?\*\//g, "");
  const re = /([^{}]+)\{([^}]*)\}/g;
  let match: RegExpExecArray | null;
  const out: string[] = [];
  while ((match = re.exec(bare)) !== null) {
    if (match[1].split(",").some((part) => part.trim() === selector)) out.push(match[2]);
  }
  assert.ok(out.length > 0, `${selector} rule exists`);
  return out.join("\n");
}

describe("app theme", () => {
  it("declares the card palette as CSS variables on :root", () => {
    const root = blockFor(":root");
    for (const token of [
      "--page: #101a18",
      "--panel: #192320",
      "--btn: #252c27",
      "--gold: #e9c382",
      "--ink: #f1e5cf",
      "--muted: #b8b8a7",
      "--line: #51594b",
      "--good: #bed48b",
      "--active: #94cf98",
      "--warn: #f0ab60",
      "--warn-bg: #35271d",
      "--mark: #d6ad43",
      "--arrow: #a77ce8",
    ]) {
      const [name, value] = token.split(": ");
      assert.match(root, new RegExp(`${name}\\s*:\\s*${value}`, "i"), `${name} is ${value}`);
    }
  });

  it("paints the page with the card background", () => {
    const body = blockFor("body");
    assert.ok(
      /background\s*:\s*#101a18/i.test(body) || /background\s*:\s*var\(--page\)/.test(body),
      "body uses the card page color",
    );
  });

  it("gives every button a 44px touch target and the five states", () => {
    const text = css();
    assert.match(text, /min-width\s*:\s*44px/);
    assert.match(text, /min-height\s*:\s*44px/);
    for (const state of [":hover", ":active", ":disabled", "focus-visible"]) {
      assert.ok(text.includes(state), `button ${state} state is styled`);
    }
    assert.ok(
      /\[aria-pressed="true"\]/.test(text) || /\.is-selected/.test(text),
      "a marked/selected button state is styled",
    );
  });

  it("keeps the marked state distinct: gold edge plus outer ring", () => {
    const text = css();
    assert.ok(/box-shadow/.test(text), "marked buttons glow");
    assert.ok(/outline/.test(text), "marked buttons carry a focus ring");
  });

  it("sets Source Serif 4 for headings and coach text with roomy line height", () => {
    const text = css();
    assert.ok(/Source Serif 4/.test(text), "Source Serif 4 is the typeface");
    assert.match(blockFor("#engine-hints"), /line-height\s*:\s*1\.5/);
  });

  it("styles panels, menus and credits from the same tokens", () => {
    const text = css();
    for (const selector of [".menu-group", "#about", ".menu-row button", "#controls button"]) {
      assert.ok(
        text.includes(selector),
        `${selector} keeps a rule in the themed stylesheet`,
      );
    }
    assert.ok(!/#2b2b2b/.test(text), "no old page gray survives");
  });
});
