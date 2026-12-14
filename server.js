//test comment
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");

const { createStore } = require("./server/sessions.js");
const { createRateLimiter } = require("./server/ratelimit.js");

// REQ: robustness - at most 120 requests per session and minute;
// over-budget sessions get 429 instead of loading the engines.
const defaultLimiter = createRateLimiter({ maxPerMinute: 120 });
// REQ: coach_prompt_safety - coach endpoints call a costly model, so hint
// and feedback get their own strict per-session budget instead of the
// general one: over-budget sessions get 429 before any engine or model
// work starts.
const coachLimiter = createRateLimiter({ maxPerMinute: 20 });

// REQ: trumpet_preview - a preview instance listens where Trumpet tells it
// (HOST/PORT); the production app keeps 0.0.0.0:3000.
function listenPort() {
  const port = Number(process.env.PORT);
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : 3000;
}
const PORT = listenPort();
const HOST = process.env.HOST || "0.0.0.0";

// REQ: trumpet_preview - the app can be served under a path prefix
// (BASE_PATH, e.g. /preview). Empty means the root, as in production.
function basePath() {
  const raw = (process.env.BASE_PATH || "").replace(/\/+$/, "");
  return /^(\/[A-Za-z0-9._-]+)+$/.test(raw) ? raw : "";
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
  ".wasm": "application/wasm",
  ".txt": "text/plain; charset=utf-8",
  ".onnx": "application/octet-stream",
  ".mjs": "text/javascript; charset=utf-8",
};

// REQ: maia_engine - onnxruntime-web ships only threaded WASM, which needs
// SharedArrayBuffer, which needs a cross-origin isolated page.
const ISOLATION_HEADERS = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
};

// REQ: static_server_only - pure static file server: no game logic lives
// here. Only these paths plus the /version endpoint exist.
function resolveFile(url) {
  if (url === "/" || url === "/index.html") return "index.html";
  if (url === "/styles.css") return "styles.css";
  const match = /^\/js\/([A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*\.js)$/.exec(url);
  if (match) {
    const normalized = path.normalize(path.join("public", "js", match[1]));
    const root = path.join("public", "js") + path.sep;
    if (!normalized.startsWith(root)) return null;
    return normalized;
  }
  // REQ: board_artwork - the board frame and the split piece images.
  const imageMatch = /^\/images\/([A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*\.png)$/.exec(url);
  if (imageMatch) {
    const normalized = path.normalize(path.join("public", "images", imageMatch[1]));
    const root = path.join("public", "images") + path.sep;
    if (!normalized.startsWith(root)) return null;
    return normalized;
  }
  // Engines run on the server since phase 3: the browser loads no engine
  // assets, so /maia and /stockfish are no longer served.
  return null;
}

// REQ: auto_reload - every served client file, including nested bundles,
// so any client change produces a new version.
// REQ: board_artwork - the board and piece artwork versions with the
// client, so new art reaches the browser after a reload.
function clientFiles() {
  const out = ["index.html", "styles.css"];
  const walk = (dir, prefix, suffix) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (entry.isDirectory()) {
        walk(path.join(dir, entry.name), path.join(prefix, entry.name), suffix);
      } else if (entry.name.endsWith(suffix)) {
        out.push(path.join(prefix, entry.name));
      }
    }
  };
  walk(path.join(__dirname, "public", "js"), path.join("public", "js"), ".js");
  walk(path.join(__dirname, "public", "images"), path.join("public", "images"), ".png");
  return out;
}

function computeVersion() {
  const hash = crypto.createHash("sha256");
  for (const relative of clientFiles()) {
    hash.update(fs.readFileSync(path.join(__dirname, relative)));
  }
  return hash.digest("hex").slice(0, 16);
}

// REQ: server_sessions - reads a bounded JSON action body for the
// session endpoints.
function readJsonBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) reject(new Error("body too large"));
      else chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch (error) {
        reject(error);
      }
    });
    req.on("error", reject);
  });
}

// REQ: server_sessions - the session API: each player owns a cryptographic
// session id, the server owns the game, and the client only sends actions.
const SESSIONS_DB = process.env.SESSIONS_DB || path.join(__dirname, "data", "sessions.db");

let defaultSessionStore = null;
function sessionStore() {
  if (defaultSessionStore === null) {
    defaultSessionStore = createStore(SESSIONS_DB);
    const sweepHourly = setInterval(() => {
      try {
        defaultSessionStore.sweep();
      } catch {
        // Expiry is best-effort; sessions also expire lazily on access.
      }
    }, 60 * 60 * 1000);
    if (typeof sweepHourly.unref === "function") sweepHourly.unref();
  }
  return defaultSessionStore;
}

function sessionRoute(url, method) {
  if (url === "/api/sessions") {
    return method === "POST" ? { kind: "create" } : null;
  }
  const get = /^\/api\/sessions\/([^/]+)$/.exec(url);
  if (get !== null) {
    return method === "GET" ? { kind: "get", id: get[1] } : null;
  }
  const analysis = /^\/api\/sessions\/([^/]+)\/engine-analysis$/.exec(url);
  if (analysis !== null) {
    return method === "POST" ? { kind: "engineAnalysis", id: analysis[1] } : null;
  }
  const feedback = /^\/api\/sessions\/([^/]+)\/feedback$/.exec(url);
  if (feedback !== null) {
    return method === "POST" ? { kind: "feedback", id: feedback[1] } : null;
  }
  const hint = /^\/api\/sessions\/([^/]+)\/hint$/.exec(url);
  if (hint !== null) {
    return method === "POST" ? { kind: "hint", id: hint[1] } : null;
  }
  const action = /^\/api\/sessions\/([^/]+)\/actions$/.exec(url);
  if (action !== null) {
    return method === "POST" ? { kind: "action", id: action[1] } : null;
  }
  return null;
}

// REQ: opening_knowledge - read-only drill picker routes: the book
// families and one family's lines with the per-color recommendation.
function openingRoute(url, method) {
  if (method !== "GET") return null;
  if (url === "/api/openings/families") return { kind: "families" };
  if (url === "/api/openings/lines" || url.startsWith("/api/openings/lines?")) {
    return { kind: "lines" };
  }
  return null;
}

function handleOpeningRoute(route, req, res, store) {
  if (route.kind === "families") {
    sessionJson(res, 200, store.openingFamilies());
    return;
  }
  let family = null;
  try {
    family = new URL(req.url, "http://localhost").searchParams.get("family");
  } catch {
    family = null;
  }
  if (typeof family !== "string" || family.length === 0) {
    sessionJson(res, 400, { error: "family is required" });
    return;
  }
  const detail = store.openingFamilyDetail(family);
  if (detail === null) sessionJson(res, 404, { error: "unknown family" });
  else sessionJson(res, 200, detail);
}

function sessionJson(res, status, body) {
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    ...ISOLATION_HEADERS,
  });
  res.end(JSON.stringify(body));
}

function handleSessionRoute(route, req, res, store) {
  if (route.kind === "create") {
    store.create().then(
      (session) => sessionJson(res, 201, session),
      () => sessionJson(res, 500, { error: "could not create session" }),
    );
    return;
  }
  if (route.kind === "get") {
    store.get(route.id).then(
      (session) =>
        session === null
          ? sessionJson(res, 404, { error: "unknown session" })
          : sessionJson(res, 200, session),
      () => sessionJson(res, 500, { error: "could not load session" }),
    );
    return;
  }
  if (route.kind === "engineAnalysis") {
    // REQ: stockfish_engine, maia_engine - engine analysis for the live
    // position: Stockfish score plus best line plus Maia probabilities.
    readJsonBody(req, 64 * 1024).then(
      (body) =>
        store.engineAnalysis(route.id, body ?? {}).then(
          (answer) => sessionJson(res, 200, answer),
          (error) => {
            if (error?.code === "NOT_FOUND") sessionJson(res, 404, { error: "unknown session" });
            else if (error?.code === "INVALID") sessionJson(res, 400, { error: "invalid analysis request" });
            else if (error?.code === "SUPERSEDED") sessionJson(res, 409, { error: "position changed during analysis" });
            else sessionJson(res, 500, { error: "could not analyse position" });
          },
        ),
      () => sessionJson(res, 400, { error: "invalid JSON body" }),
    );
    return;
  }
  if (route.kind === "hint") {
    // REQ: coach_hint - one hint level about the live position. The
    // client names only the level; the prompt never contains client text.
    // REQ: opening_names - the body may carry the opening-name toggle;
    // missing means on, matching new games.
    readJsonBody(req, 64 * 1024).then(
      (body) =>
        store.hintAdvice(route.id, body?.level, body?.opening !== false).then(
          (answer) => sessionJson(res, 200, answer),
          (error) => {
            if (error?.code === "NOT_FOUND") sessionJson(res, 404, { error: "unknown session" });
            else if (error?.code === "INVALID") sessionJson(res, 400, { error: "invalid hint request" });
            else if (error?.code === "SUPERSEDED") sessionJson(res, 409, { error: "position changed during analysis" });
            else sessionJson(res, 500, { error: "could not hint" });
          },
        ),
      () => sessionJson(res, 400, { error: "invalid JSON body" }),
    );
    return;
  }
  if (route.kind === "feedback") {
    // REQ: coach_feedback - feedback on the player's last move. The
    // client only asks; the prompt never contains client text and never
    // any facts about the current position.
    // REQ: opening_names - the body may carry the opening-name toggle;
    // missing means on, matching new games.
    readJsonBody(req, 64 * 1024).then(
      (body) =>
        store.feedbackAdvice(route.id, body?.opening !== false).then(
          (answer) => sessionJson(res, 200, answer),
          (error) => {
            if (error?.code === "NOT_FOUND") sessionJson(res, 404, { error: "unknown session" });
            else if (error?.code === "INVALID") sessionJson(res, 400, { error: "no player move to comment" });
            else if (error?.code === "SUPERSEDED") sessionJson(res, 409, { error: "position changed during analysis" });
            else sessionJson(res, 500, { error: "could not comment" });
          },
        ),
      () => sessionJson(res, 400, { error: "invalid JSON body" }),
    );
    return;
  }
  readJsonBody(req, 64 * 1024).then(
    (body) =>
      store.applyAction(route.id, body).then(
        (session) => sessionJson(res, 200, session),
        (error) => {
          if (error?.code === "NOT_FOUND") sessionJson(res, 404, { error: "unknown session" });
          else if (error?.code === "INVALID") sessionJson(res, 400, { error: "invalid action" });
          else if (error?.code === "ILLEGAL") sessionJson(res, 422, { error: "illegal action" });
          // REQ: coach_game - while the model is down the coach mode is
          // blocked until it answers again.
          else if (error?.code === "UNAVAILABLE") sessionJson(res, 503, { error: "coach is unavailable" });
          // REQ: coach_game - stored games with the removed coach
          // opponent cannot continue: 410 with a pointer to Öva.
          else if (error?.code === "GONE") {
            sessionJson(res, 410, { error: "gammalt coachparti: starta ett nytt coachparti under Öva" });
          }
          else sessionJson(res, 500, { error: "could not apply action" });
        },
      ),
    () => sessionJson(res, 400, { error: "invalid JSON body" }),
  );
}

// REQ: trumpet_hosting - Trumpet runs as a subprocess on loopback; the
// host keeps the public port and proxies /trumpet/ (path, query, method,
// body, Host and Origin preserved). /trumpet without slash redirects.
const TRUMPET_HOST = "127.0.0.1";
const TRUMPET_PORT = 3400;

// REQ: trumpet_hosting - the proxy target is configurable for tests: the
// test for a down backend points it at a port where nothing listens.
function trumpetTarget() {
  const port = Number(process.env.TRUMPET_PORT);
  return {
    host: process.env.TRUMPET_HOST || TRUMPET_HOST,
    port: Number.isInteger(port) && port > 0 && port < 65536 ? port : TRUMPET_PORT,
  };
}
const TRUMPET_DIR = path.join(__dirname, ".local-tools", "trumpet");
const TRUMPET_RESTART_CONTROL = path.join(__dirname, ".trumpet-state", "restart-control");
const TRUMPET_MAX_BODY = 25 * 1024 * 1024;
// The process group id of the running Trumpet, so a new host server can stop
// one that a previous host process left behind (e.g. killed without cleanup).
const TRUMPET_PIDFILE = path.join(__dirname, ".trumpet-state", "trumpet.pid");

function isTrumpetPath(url) {
  const pathname = url.split("?")[0];
  return pathname === "/trumpet" || pathname === "/trumpet/" || pathname.startsWith("/trumpet/");
}

// REQ: trumpet_preview - Trumpet serves the managed preview of a PR under
// /preview on the same public port, so the host proxies it like /trumpet
// (no redirect: Trumpet answers /preview itself).
function isPreviewPath(url) {
  const pathname = url.split("?")[0];
  return pathname === "/preview" || pathname.startsWith("/preview/");
}

function handleTrumpetRoute(req, res) {
  const url = req.url;
  if (!isTrumpetPath(url) && !isPreviewPath(url)) return false;
  const queryIndex = url.indexOf("?");
  const query = queryIndex === -1 ? "" : url.slice(queryIndex);
  if (url.split("?")[0] === "/trumpet") {
    res.writeHead(308, { Location: `/trumpet/${query}`, "Cache-Control": "no-store" });
    res.end();
    return true;
  }
  const target = trumpetTarget();
  const proxy = http.request(
    {
      host: target.host,
      port: target.port,
      method: req.method,
      path: url,
      headers: { ...req.headers, connection: "close" },
    },
    (proxyRes) => {
      res.writeHead(proxyRes.statusCode, proxyRes.headers);
      proxyRes.pipe(res);
    },
  );
  proxy.on("error", () => {
    if (!res.headersSent) res.writeHead(502, { "Content-Type": "text/plain" });
    res.end("Trumpet is not running\n");
  });
  let size = 0;
  req.on("data", (chunk) => {
    size += chunk.length;
    if (size > TRUMPET_MAX_BODY) proxy.destroy(new Error("body too large"));
  });
  req.pipe(proxy);
  return true;
}

let trumpetChild = null;

// REQ: trumpet_hosting - a Trumpet left behind by an earlier host process
// (same pidfile, cwd in the Trumpet install) is stopped before a new one
// starts; otherwise the new one dies on the busy port and the old version
// keeps serving. Returns true when one was stopped.
function stopStaleTrumpet() {
  let pid = 0;
  try {
    pid = Number(fs.readFileSync(TRUMPET_PIDFILE, "utf8").trim());
  } catch {
    return false;
  }
  if (!Number.isInteger(pid) || pid <= 1) return false;
  let cwd = "";
  try {
    cwd = fs.readlinkSync(`/proc/${pid}/cwd`);
  } catch {
    return false;
  }
  if (cwd !== TRUMPET_DIR) return false;
  try {
    process.kill(-pid, "SIGKILL");
    console.log(`Stopped a Trumpet left behind by an earlier server (pgid ${pid})`);
    return true;
  } catch {
    return false;
  }
}

function startTrumpet() {
  if (!fs.existsSync(TRUMPET_DIR)) {
    console.log("Trumpet is not installed, skipping");
    return;
  }
  if (stopStaleTrumpet()) {
    // Give the kernel a moment to release the port.
    setTimeout(startTrumpet, 1000);
    return;
  }
  trumpetChild = spawn("npm", ["start"], {
    cwd: TRUMPET_DIR,
    env: { ...process.env, PORT: String(trumpetTarget().port) },
    stdio: ["ignore", "inherit", "inherit"],
    detached: true,
  });
  const me = trumpetChild;
  try {
    fs.writeFileSync(TRUMPET_PIDFILE, `${me.pid}\n`);
  } catch {
    // Without the pidfile only the exit handlers below stop it.
  }
  me.on("exit", (code, signal) => {
    console.log(`Trumpet exited code=${code} signal=${signal}`);
    if (trumpetChild === me) trumpetChild = null;
  });
}

function killTrumpet(child, signal) {
  try {
    if (child.pid !== undefined) process.kill(-child.pid, signal);
    else child.kill(signal);
  } catch {
    try {
      child.kill(signal);
    } catch {
      // Already gone.
    }
  }
}

function restartTrumpet() {
  const old = trumpetChild;
  trumpetChild = null;
  if (old === null) {
    startTrumpet();
    return;
  }
  old.once("exit", () => startTrumpet());
  killTrumpet(old, "SIGTERM");
  setTimeout(() => {
    if (old.exitCode === null && old.signalCode === null) killTrumpet(old, "SIGKILL");
  }, 5000).unref?.();
}

function watchTrumpetRestart() {
  try {
    fs.mkdirSync(path.dirname(TRUMPET_RESTART_CONTROL), { recursive: true });
  } catch {
    return;
  }
  fs.watchFile(TRUMPET_RESTART_CONTROL, { interval: 2000 }, (curr, prev) => {
    if (curr.mtimeMs === prev.mtimeMs) return;
    let content = "";
    try {
      content = fs.readFileSync(TRUMPET_RESTART_CONTROL, "utf8");
    } catch {
      return;
    }
    if (content.trim() !== "restart") return;
    console.log("Trumpet requested a restart");
    restartTrumpet();
    try {
      fs.writeFileSync(TRUMPET_RESTART_CONTROL, "ok\n");
    } catch {
      // The next restart request overwrites the file again.
    }
  });
}

// REQ: trumpet_preview - under a base path only that prefix is served: the
// bare prefix redirects to prefix + "/", the prefix is stripped before
// routing, and everything else is 404. GET <base>/health answers the
// preview commit (TRUMPET_PREVIEW_COMMIT) once the app serves requests.
// Returns true when the request was answered here.
function handleBasePath(req, res, base) {
  const url = req.url;
  const queryIndex = url.indexOf("?");
  const pathname = queryIndex === -1 ? url : url.slice(0, queryIndex);
  const query = queryIndex === -1 ? "" : url.slice(queryIndex);
  if (pathname === base) {
    res.writeHead(308, { Location: `${base}/${query}`, "Cache-Control": "no-store" });
    res.end();
    return true;
  }
  if (!pathname.startsWith(`${base}/`)) {
    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("Not found\n");
    return true;
  }
  req.url = url.slice(base.length);
  const commit = process.env.TRUMPET_PREVIEW_COMMIT;
  if (req.url === "/health" && req.method === "GET" && commit) {
    res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
    res.end(commit);
    return true;
  }
  return false;
}

function requestHandler(req, res, store, limiter, coachLimit) {
  const base = basePath();
  if (base !== "") {
    if (handleBasePath(req, res, base)) return;
  } else if (handleTrumpetRoute(req, res)) return;
  // REQ: opening_knowledge - the drill picker reads families and lines.
  const opening = openingRoute(req.url, req.method);
  if (opening !== null) {
    handleOpeningRoute(opening, req, res, store ?? sessionStore());
    return;
  }
  // REQ: player_profile - debug JSON endpoint: the deterministic profile
  // over the analysed clean moves. No UI change in this phase besides this.
  if (req.url === "/api/profile" && req.method === "GET") {
    (store ?? sessionStore()).getProfile().then(
      (profile) => sessionJson(res, 200, profile),
      () => sessionJson(res, 500, { error: "could not load profile" }),
    );
    return;
  }
  const route = sessionRoute(req.url, req.method);
  if (route !== null) {
    const check = limiter ?? defaultLimiter;
    // REQ: coach_prompt_safety - hint and feedback pass the strict coach
    // budget; everything else keeps the general one.
    const gate =
      route.kind === "hint" || route.kind === "feedback" ? (coachLimit ?? coachLimiter) : check;
    if (route.kind !== "create" && !gate.check(route.id)) {
      sessionJson(res, 429, { error: "rate limited" });
      return;
    }
    handleSessionRoute(route, req, res, store ?? sessionStore());
    return;
  }
  if (req.method !== "GET") {
    res.writeHead(405, { "Content-Type": "text/plain" });
    res.end("Method not allowed\n");
    return;
  }
  if (req.url === "/version") {
    res.writeHead(200, {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      ...ISOLATION_HEADERS,
    });
    res.end(JSON.stringify({ version: computeVersion() }));
    return;
  }
  // REQ: static_server_only - never let the browser cache client files:
  // after an auto-reload the newest page, styles, and scripts must show.
  const noStore = { "Cache-Control": "no-store" };
  const relative = resolveFile(req.url);
  if (relative === null) {
    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("Not found\n");
    return;
  }
  const filePath = path.join(__dirname, relative);
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(500, { "Content-Type": "text/plain" });
      res.end("Server error\n");
      return;
    }
    res.writeHead(200, { "Content-Type": MIME[path.extname(filePath)], ...ISOLATION_HEADERS, ...noStore });
    res.end(data);
  });
}

function createServer() {
  return http.createServer(requestHandler);
}

// REQ: trumpet_hosting - Trumpet runs in its own process group, so it does
// not get the host's signals. Stop it when the host stops (node --watch
// restarts with SIGTERM, Ctrl-C sends SIGINT).
function stopTrumpetWithHost() {
  if (trumpetChild !== null) killTrumpet(trumpetChild, "SIGTERM");
}

if (require.main === module) {
  process.on("exit", stopTrumpetWithHost);
  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) {
    process.on(signal, () => {
      stopTrumpetWithHost();
      process.exit(0);
    });
  }
  // REQ: trumpet_preview - a preview instance never hosts Trumpet.
  if (basePath() === "") {
    startTrumpet();
    watchTrumpetRestart();
  }
  createServer().listen(PORT, HOST, () => {
    console.log(`Listening on http://${HOST}:${PORT}${basePath()}/`);
    console.log(`Client version ${computeVersion()}`);
  });
}

module.exports = { basePath, clientFiles, computeVersion, createServer, requestHandler, resolveFile };
