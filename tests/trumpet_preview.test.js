// REQ: trumpet_preview - the app runs under a base path for Trumpet's
// managed preview, and the production host proxies /preview to Trumpet.
const { describe, it, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");
const { basePath, requestHandler } = require("../server.js");

const ROOT = path.join(__dirname, "..");

function handle(req) {
  return new Promise((resolve) => {
    const res = {
      status: null,
      headers: null,
      body: "",
      headersSent: false,
      writeHead(status, headers) {
        res.status = status;
        res.headers = headers;
        res.headersSent = true;
      },
      write(data) {
        res.body += data ?? "";
        return true;
      },
      end(data) {
        res.body += data ?? "";
        resolve(res);
      },
    };
    requestHandler({ headers: {}, on() {}, pipe() {}, ...req }, res);
  });
}

function refusedPort() {
  return new Promise((resolve) => {
    let port = 49300;
    const probe = () => {
      const socket = net.connect(port, "127.0.0.1");
      socket.once("connect", () => {
        socket.end();
        port += 1;
        probe();
      });
      socket.once("error", () => resolve(port));
    };
    probe();
  });
}

afterEach(() => {
  delete process.env.BASE_PATH;
  delete process.env.TRUMPET_PREVIEW_COMMIT;
  delete process.env.TRUMPET_PORT;
});

describe("trumpet preview base path", () => {
  it("normalizes BASE_PATH and ignores invalid values", () => {
    assert.equal(basePath(), "");
    process.env.BASE_PATH = "/preview/";
    assert.equal(basePath(), "/preview");
    process.env.BASE_PATH = "preview";
    assert.equal(basePath(), "");
    process.env.BASE_PATH = "/pre view";
    assert.equal(basePath(), "");
  });

  it("redirects the bare base path to its directory, keeping the query", async () => {
    process.env.BASE_PATH = "/preview";
    const plain = await handle({ method: "GET", url: "/preview" });
    assert.equal(plain.status, 308);
    assert.equal(plain.headers["Location"], "/preview/");
    const query = await handle({ method: "GET", url: "/preview?x=1" });
    assert.equal(query.headers["Location"], "/preview/?x=1");
  });

  it("serves the app under the base path and nothing outside it", async () => {
    process.env.BASE_PATH = "/preview";
    assert.equal((await handle({ method: "GET", url: "/preview/" })).status, 200);
    assert.equal((await handle({ method: "GET", url: "/preview/styles.css" })).status, 200);
    const version = await handle({ method: "GET", url: "/preview/version" });
    assert.equal(version.status, 200);
    assert.match(JSON.parse(version.body).version, /^[0-9a-f]{16}$/);
    assert.equal((await handle({ method: "GET", url: "/" })).status, 404);
    assert.equal((await handle({ method: "GET", url: "/version" })).status, 404);
    assert.equal((await handle({ method: "GET", url: "/previewx/" })).status, 404);
  });

  it("never proxies Trumpet from a preview instance", async () => {
    process.env.BASE_PATH = "/preview";
    assert.equal((await handle({ method: "GET", url: "/trumpet/" })).status, 404);
    assert.equal((await handle({ method: "GET", url: "/preview/trumpet/" })).status, 404);
  });

  it("answers the preview commit on <base>/health", async () => {
    process.env.BASE_PATH = "/preview";
    process.env.TRUMPET_PREVIEW_COMMIT = "0123abcd";
    const health = await handle({ method: "GET", url: "/preview/health" });
    assert.equal(health.status, 200);
    assert.equal(health.body, "0123abcd");
    delete process.env.TRUMPET_PREVIEW_COMMIT;
    assert.equal((await handle({ method: "GET", url: "/preview/health" })).status, 404);
  });
});

describe("trumpet preview proxy", () => {
  it("proxies /preview and its subpaths to Trumpet without redirecting", async () => {
    process.env.TRUMPET_PORT = String(await refusedPort());
    for (const url of ["/preview", "/preview/", "/preview/js/main.js?v=1"]) {
      const seen = await handle({ method: "GET", url });
      assert.equal(seen.status, 502, url);
    }
  });
});

describe("trumpet preview client assets", () => {
  it("loads the page's styles and bundle relative to the page", () => {
    const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
    assert.match(html, /<link rel="stylesheet" href="styles\.css">/);
    assert.match(html, /<script type="module" src="js\/main\.js"><\/script>/);
    assert.doesNotMatch(html, /(href|src)="\/(?!\/)/);
  });

  it("loads the board artwork relative to the stylesheet", () => {
    const css = fs.readFileSync(path.join(ROOT, "styles.css"), "utf8");
    assert.doesNotMatch(css, /url\(\s*["']?\//);
  });

  it("ships an executable adapter for TRUMPET_PREVIEW_COMMAND", () => {
    const adapter = path.join(ROOT, "tools", "trumpet-preview.sh");
    assert.ok(fs.statSync(adapter).mode & 0o111, "adapter is executable");
    const text = fs.readFileSync(adapter, "utf8");
    assert.match(text, /BASE_PATH=\$\{TRUMPET_PREVIEW_BASE_PATH/);
    assert.match(text, /SESSIONS_DB=\$home\/data\/sessions\.db/);
    assert.match(text, /exec node server\.js/);
  });
});
