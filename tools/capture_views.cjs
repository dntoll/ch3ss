// Captures the Trumpet view screenshots in the preinstalled headless
// shell: `node tools/capture_views.cjs [out-dir]`. Never downloads
// anything. With an output dir (the test command passes
// $TRUMPET_VIEWS_DIR) screenshots land in <out-dir>/screenshots/ at
// 1280x800 and a matching views.json is written to <out-dir>/views.json;
// without one they land in .trumpet/screenshots/ as before.
process.env.PLAYWRIGHT_BROWSERS_PATH = "/opt/playwright/browsers";
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("/opt/playwright/node_modules/playwright-core");

const OUT = process.argv[2] ? path.resolve(process.argv[2]) : path.join(__dirname, "..", ".trumpet");
const SHOTS = path.join(OUT, "screenshots");
fs.mkdirSync(SHOTS, { recursive: true });

const VIEWS = [
  { id: "menu", title: "Main menu", description: "Start screen with buttons for new game, continue, practice, settings, about and the player profile." },
  { id: "setup", title: "Start new game", description: "Default setup: player vs player with the classic engine at intermediate level." },
  { id: "game", title: "Game", description: "Fresh game with the standard starting position, White to move." },
  { id: "settings", title: "Settings", description: "Default board and hint preferences, including the off-by-default Preview toggle and the post-move feedback toggle." },
  { id: "practice", title: "Practice", description: "Practice menu with the opening drill picker (family, color, line, deviation handling, start and status) and the coach game section with one Starta coachparti button." },
  { id: "about", title: "About", description: "Credits for the engines and the opening book, with third-party license notes." },
  { id: "profile", title: "Player profile", description: "Player profile with clean move count, Maia rating and per-skill shares; no example boards, keeping the profile compact." },
];

async function main() {
  const proxy = process.env.HTTP_PROXY || process.env.http_proxy;
  const browser = await chromium.launch({
    args: [
      "--no-sandbox",
      "--disable-dev-shm-usage",
      // The sandbox reaches the dev server only through its proxy
      // bridge, including for localhost: <-loopback disables Chromium's
      // built-in loopback bypass.
      ...(proxy ? [`--proxy-server=${proxy}`, "--proxy-bypass-list=<-loopback>"] : []),
    ],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    page.setDefaultTimeout(15000);
    const shot = (name) => page.screenshot({ path: `${SHOTS}/${name}.png` });

    // The sandbox proxy stalls at times; retry the load in the same page.
    let loaded = false;
    for (let attempt = 0; attempt < 3 && !loaded; attempt += 1) {
      try {
        await page.goto("http://localhost:3000/", { waitUntil: "commit" });
        loaded = true;
      } catch (error) {
        if (attempt === 2) throw error;
      }
    }
    await page.waitForSelector("#screen-menu");
    // The menu is visible pre-JS; wait until the bundle has booted and
    // the first version poll answered (also settles the footer text).
    await page.waitForFunction(
      () => document.querySelector("#client-version")?.textContent !== "checking for updates…",
      null,
      { timeout: 15000, polling: 500 },
    );
    await page.waitForFunction(
      () => document.querySelector("#screen-menu")?.style.display === "block",
      null,
      { timeout: 15000, polling: 500 },
    );
    await shot("menu");

    await page.click("#goto-setup");
    await page.waitForSelector("#screen-setup");
    await shot("setup");

    await page.selectOption("#game-mode", "white");
    await page.click("#new-game");
    await page.waitForSelector("#board .square");
    await shot("game");

    await page.click("#game-menu");
    await page.click("#goto-settings");
    await page.waitForSelector("#screen-settings");
    await shot("settings");

    await page.click("#settings-menu");
    await page.click("#goto-practice");
    await page.waitForSelector("#screen-practice");
    await shot("practice");

    await page.click("#practice-menu");
    await page.click("#goto-about");
    await page.waitForSelector("#screen-about");
    await shot("about");

    await page.click("#about-menu");
    await page.click("#goto-profile");
    await page.waitForFunction(
      () => document.querySelector("#profile")?.textContent?.includes("Spelarprofil"),
      null,
      { timeout: 15000, polling: 500 },
    );
    await shot("profile");

    if (process.argv[2]) {
      const views = VIEWS.map((v) => ({ ...v, image: `.trumpet/screenshots/${v.id}.png` }));
      fs.writeFileSync(path.join(OUT, "views.json"), JSON.stringify({ schemaVersion: 1, views }, null, 2));
    }
    console.log("screenshots done");
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
