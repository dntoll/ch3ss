// Captures the Trumpet view screenshots in the preinstalled headless
// shell: `node tools/capture_views.cjs`. Never downloads anything;
// screenshots land in .trumpet/screenshots/ at 1280x800.
process.env.PLAYWRIGHT_BROWSERS_PATH = "/opt/playwright/browsers";
const { chromium } = require("/opt/playwright/node_modules/playwright-core");

const SHOTS = `${__dirname}/../.trumpet/screenshots`;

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

    console.log("screenshots done");
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
