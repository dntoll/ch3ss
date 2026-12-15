// REQ: trumpet_views - captures the Trumpet view screenshots in the
// preinstalled headless shell: `node tools/capture_views.cjs [out-dir]`.
// Never downloads anything. With an output dir (the test command passes
// $TRUMPET_VIEWS_DIR) screenshots land in <out-dir>/screenshots/ at
// 1280x800 and a matching views.json is written to <out-dir>/views.json;
// without one they land in .trumpet/screenshots/ as before.
// CH3SS_VIEWS_URL is the app to capture (test-commit starts the checkout's
// own server); http://localhost:3000/ is only the default for manual runs.
//
// The collection is the 7 base views plus the 6 older additional views:
// every game state comes from fixed demo data and fixed moves made through
// the real UI in this script, so a rerun shows the same screens. Moves are
// plain clicks on squares (data-square is algebraic whatever the board
// orientation). Waits poll the server session through the page's own fetch
// (the session id lives in localStorage), never the fragile turn text
// alone. Feedback and both hint levels use the flagged fake coach answer
// (no AI key on the views server), and the views server answers engine
// analysis with the scripted UCI engine (see .trumpet/test-commit), so the
// texts are the same on every run.
process.env.PLAYWRIGHT_BROWSERS_PATH = "/opt/playwright/browsers";
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("/opt/playwright/node_modules/playwright-core");

const APP_URL = process.env.CH3SS_VIEWS_URL || "http://localhost:3000/";
const OUT = process.argv[2] ? path.resolve(process.argv[2]) : path.join(__dirname, "..", ".trumpet");
const SHOTS = path.join(OUT, "screenshots");
fs.mkdirSync(SHOTS, { recursive: true });

const VIEWS = [
  { id: "menu", title: "Main menu", description: "Start screen with buttons for new game, continue, practice, settings, about and the player profile." },
  { id: "setup", title: "Start new game", description: "Default setup: player vs player with the classic engine at intermediate level." },
  { id: "game", title: "Game", description: "Fresh game with the standard starting position, White to move." },
  { id: "game-black", title: "Game as Black", description: "New computer game as Black: the board opens from Black's point of view and the computer (White) has made the first move." },
  { id: "game-feedback", title: "Game with feedback", description: "Post-move feedback in a two-player game after the fixed moves 1. e4 e5: the feedback row comments White's move in Swedish (flagged demo answer, no AI key)." },
  { id: "game-hint", title: "Game with hint", description: "Tips pressed twice in the same position: the level-2 hint with the feedback row below (both flagged demo answers)." },
  { id: "game-adaptive", title: "Adaptive game start", description: "New adaptive game as White: the picked level and its reason shown at game start (empty profile, so the manual rating applies)." },
  { id: "game-resign", title: "Give-up confirmation", description: "Give-up confirmation in an adaptive game after the fixed move 1. e4: 'Ge upp partiet? Det räknas som förlust.' with Ja and Fortsätt spela." },
  { id: "settings", title: "Settings", description: "Default board and hint preferences, including the off-by-default Preview toggle and the post-move feedback toggle." },
  { id: "practice", title: "Practice", description: "Practice menu with the opening drill picker (family, color, line, deviation handling, start and status) and the coach game section with one Starta coachparti button." },
  { id: "about", title: "About", description: "Credits for the engines and the opening book, with third-party license notes." },
  { id: "profile", title: "Player profile", description: "Player profile with clean move count, Maia rating and per-skill shares; no example boards, keeping the profile compact." },
  { id: "profile-adaptive", title: "Adaptive section", description: "Motståndare section of the player profile with an empty adaptive record: no rating yet, so the next level is the manual Maia rating." },
];

const POLL_MS = 250;

async function screenIs(page, name) {
  await page.waitForFunction(
    (id) => document.querySelector(`#screen-${id}`)?.style.display === "block",
    name,
    { timeout: 15000, polling: POLL_MS },
  );
}

// The authoritative session state, read through the page's own fetch so
// the waits see exactly what the client sees. Returns the state or null.
function readSessionState(page) {
  return page.evaluate(async () => {
    const sid = localStorage.getItem("chess-session-id");
    if (sid === null) return null;
    try {
      const response = await fetch(`api/sessions/${sid}`);
      if (!response.ok) return null;
      const session = await response.json();
      return session?.state ?? null;
    } catch {
      return null;
    }
  });
}

async function waitSession(page, pred, what) {
  const deadline = Date.now() + 60000;
  for (;;) {
    const state = await readSessionState(page);
    if (pred(state) === true) return;
    if (Date.now() > deadline) {
      throw new Error(`view capture stalled waiting for: ${what}`);
    }
    await page.waitForTimeout(POLL_MS);
  }
}

async function gotoScreen(page, button) {
  await page.click(button);
}

async function newGame(page, { mode, engine }) {
  if (mode !== undefined) await page.selectOption("#game-mode", mode);
  if (engine !== undefined) await page.selectOption("#engine", engine);
  await page.click("#new-game");
}

// Clicks from-square then to-square through the real UI and waits until
// the server session holds pastLength plies. The move posts async; the
// selection wait proves the first click landed before the second.
async function playMove(page, from, to, pastLength) {
  await page.click(`#board .square[data-square="${from}"]`);
  await page.waitForSelector(`#board .square[data-square="${from}"].selected`, {
    timeout: 15000,
  });
  await page.click(`#board .square[data-square="${to}"]`);
  await waitSession(page, (s) => s !== null && s.past.length === pastLength, `move ${from}${to}`);
  // Let the 180 ms move animation finish before the screenshot.
  await page.waitForTimeout(400);
}

async function main() {
  // The app runs next to the browser on loopback, so no proxy is used.
  const browser = await chromium.launch({
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--no-proxy-server"],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    page.setDefaultTimeout(15000);
    const shot = (name) => page.screenshot({ path: `${SHOTS}/${name}.png` });

    // The sandbox proxy stalls at times; retry the load in the same page.
    let loaded = false;
    for (let attempt = 0; attempt < 3 && !loaded; attempt += 1) {
      try {
        await page.goto(APP_URL, { waitUntil: "commit" });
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
    await screenIs(page, "menu");
    await shot("menu");

    await gotoScreen(page, "#goto-setup");
    await screenIs(page, "setup");
    await shot("setup");

    // Fresh computer game as White: nobody has moved yet.
    await newGame(page, { mode: "white" });
    await waitSession(page, (s) => s !== null && s.mode === "vs-computer" && s.past.length === 0, "fresh game");
    await page.waitForSelector("#board .square");
    await shot("game");

    // The feedback toggle lives in Settings and persists with the other
    // view settings, so the two-player views below comment on the moves.
    // It is switched back off before the settings screenshot.
    await gotoScreen(page, "#game-menu");
    await screenIs(page, "menu");
    await gotoScreen(page, "#goto-settings");
    await screenIs(page, "settings");
    await page.check("#feedback-hints");

    // Two-player game with fixed moves: 1. e4 e5. White's e4 gets the
    // post-move feedback once Black has replied.
    await gotoScreen(page, "#settings-menu");
    await screenIs(page, "menu");
    await gotoScreen(page, "#goto-setup");
    await screenIs(page, "setup");
    await newGame(page, { mode: "two-player" });
    await waitSession(page, (s) => s !== null && s.mode === "two-player" && s.past.length === 0, "two-player game");
    await playMove(page, "e2", "e4", 1);
    await playMove(page, "e7", "e5", 2);
    // Feedback and hint texts live only in the client until shown, so
    // these waits read the rendered rows instead of the session.
    await page.waitForFunction(
      () => document.querySelector("#engine-hints")?.textContent?.includes("Bra spelat") === true,
      null,
      { timeout: 90000, polling: POLL_MS },
    );
    await shot("game-feedback");

    // Tips twice in the same position: level 1, then level 2.
    await page.click("#tip-button");
    await page.waitForFunction(
      () => document.querySelector("#tip-button")?.getAttribute("aria-label") === "Mer tips",
      null,
      { timeout: 60000, polling: POLL_MS },
    );
    await page.click("#tip-button");
    await page.waitForFunction(
      () => document.querySelector("#tip-button")?.getAttribute("aria-label") === "Tips visat",
      null,
      { timeout: 120000, polling: POLL_MS },
    );
    await shot("game-hint");

    // Computer game as Black: the classic engine replies as White.
    await gotoScreen(page, "#game-menu");
    await screenIs(page, "menu");
    await gotoScreen(page, "#goto-setup");
    await screenIs(page, "setup");
    await newGame(page, { mode: "black" });
    await waitSession(page, (s) => s !== null && s.past.length === 1, "computer first move");
    await shot("game-black");

    // Adaptive game as White with an empty profile: the note names the
    // manual rating. The human's fixed move 1. e4 follows at once, then
    // resign before the computer timer fires so the board shows only e4.
    await gotoScreen(page, "#game-menu");
    await screenIs(page, "menu");
    await gotoScreen(page, "#goto-setup");
    await screenIs(page, "setup");
    await newGame(page, { mode: "white", engine: "maia-adaptive" });
    await waitSession(
      page,
      (s) => s !== null && s.adaptive === true && typeof s.adaptiveNote === "string" && s.adaptiveNote.includes("Maia"),
      "adaptive game",
    );
    await shot("game-adaptive");
    await page.click(`#board .square[data-square="e2"]`);
    await page.waitForSelector('#board .square[data-square="e2"].selected', { timeout: 15000 });
    await page.click(`#board .square[data-square="e4"]`);
    await page.waitForSelector("#resign:not([disabled])", { timeout: 15000 });
    await page.click("#resign");
    await page.waitForFunction(
      () => document.querySelector("#confirm-text")?.textContent?.includes("Ge upp partiet") === true,
      null,
      { timeout: 15000, polling: POLL_MS },
    );
    await shot("game-resign");
    await page.click("#confirm-cancel");

    // Back to defaults before the settings screenshot.
    await gotoScreen(page, "#game-menu");
    await screenIs(page, "menu");
    await gotoScreen(page, "#goto-settings");
    await screenIs(page, "settings");
    await page.uncheck("#feedback-hints");
    await shot("settings");

    await gotoScreen(page, "#settings-menu");
    await screenIs(page, "menu");
    await gotoScreen(page, "#goto-practice");
    await screenIs(page, "practice");
    await shot("practice");

    await gotoScreen(page, "#practice-menu");
    await screenIs(page, "menu");
    await gotoScreen(page, "#goto-about");
    await screenIs(page, "about");
    await shot("about");

    await gotoScreen(page, "#about-menu");
    await screenIs(page, "menu");
    await gotoScreen(page, "#goto-profile");
    await page.waitForFunction(
      () => document.querySelector("#profile")?.textContent?.includes("Spelarprofil"),
      null,
      { timeout: 15000, polling: POLL_MS },
    );
    await shot("profile");

    await page.waitForSelector(".profile-adaptive", { timeout: 15000 });
    await page.evaluate(() => {
      document.querySelector(".profile-adaptive")?.scrollIntoView();
    });
    await page.waitForTimeout(400);
    await shot("profile-adaptive");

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
