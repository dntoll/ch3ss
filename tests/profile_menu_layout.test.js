// REQ: menu_screens - the profile screen keeps its Menu button at the top,
// sticky, so the way back is visible without scrolling past the profile.
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
const css = fs.readFileSync(path.join(ROOT, "styles.css"), "utf8");

function screenProfileSection() {
  const start = html.indexOf('<section id="screen-profile"');
  assert.ok(start !== -1, "profile screen exists");
  const end = html.indexOf("</section>", start);
  return html.slice(start, end);
}

describe("profile menu button placement", () => {
  it("sits at the top of the profile screen with the English label", () => {
    const section = screenProfileSection();
    const buttonAt = section.indexOf('id="profile-menu"');
    const contentAt = section.indexOf('id="profile"');
    assert.ok(buttonAt !== -1, "profile menu button exists");
    assert.ok(contentAt !== -1, "profile content exists");
    assert.ok(buttonAt < contentAt, "menu button comes before the profile content");
    assert.match(section, />Menu<\/button>/, "button keeps the English label");
  });

  it("stays visible while scrolling (sticky)", () => {
    const section = screenProfileSection();
    assert.match(section, /menu-row--sticky/, "menu row carries the sticky class");
    assert.match(css, /\.menu-row--sticky\s*\{[^}]*position:\s*sticky/, "sticky class pins to the viewport");
  });
});
