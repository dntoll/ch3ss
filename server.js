const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const { createStore } = require("./server/sessions.js");
const { createRateLimiter } = require("./server/ratelimit.js");

// REQ: robustness - at most 120 requests per session and minute;
// over-budget sessions get 429 instead of loading the engines.
const defaultLimiter = createRateLimiter({ maxPerMinute: 120 });

const PORT = 3000;
const HOST = "0.0.0.0";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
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
  // Engines run on the server since phase 3: the browser loads no engine
  // assets, so /maia and /stockfish are no longer served.
  return null;
}

// REQ: auto_reload - every served client file, including nested bundles,
// so any client change produces a new version.
function clientFiles() {
  const out = ["index.html", "styles.css"];
  const walk = (dir, prefix) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
      a.name < b.name ? -1 : 1,
    )) {
      if (entry.isDirectory()) {
        walk(path.join(dir, entry.name), path.join(prefix, entry.name));
      } else if (entry.name.endsWith(".js")) {
        out.push(path.join(prefix, entry.name));
      }
    }
  };
  walk(path.join(__dirname, "public", "js"), path.join("public", "js"));
  return out;
}

function computeVersion() {
  const hash = crypto.createHash("sha256");
  for (const relative of clientFiles()) {
    hash.update(fs.readFileSync(path.join(__dirname, relative)));
  }
  return hash.digest("hex").slice(0, 16);
}

// REQ: coach_teacher - the teacher endpoint. Reads a JSON CoachRequest,
// validates its shape, builds the real prompt (kept for the future model
// call), and answers with the fake while no model key is configured.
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
  const coach = /^\/api\/sessions\/([^/]+)\/coach$/.exec(url);
  if (coach !== null) {
    return method === "POST" ? { kind: "coach", id: coach[1] } : null;
  }
  const action = /^\/api\/sessions\/([^/]+)\/actions$/.exec(url);
  if (action !== null) {
    return method === "POST" ? { kind: "action", id: action[1] } : null;
  }
  return null;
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
  if (route.kind === "coach") {
    // REQ: coach_teacher - advice with full session context. The client
    // only asks; the prompt never contains client text.
    readJsonBody(req, 64 * 1024).then(
      () =>
        store.coachAdvice(route.id).then(
          (answer) => sessionJson(res, 200, answer),
          (error) => {
            if (error?.code === "NOT_FOUND") sessionJson(res, 404, { error: "unknown session" });
            else if (error?.code === "SUPERSEDED") sessionJson(res, 409, { error: "position changed during analysis" });
            else sessionJson(res, 500, { error: "could not advise" });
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
          else sessionJson(res, 500, { error: "could not apply action" });
        },
      ),
    () => sessionJson(res, 400, { error: "invalid JSON body" }),
  );
}

function requestHandler(req, res, store, limiter) {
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
    if (route.kind !== "create" && !check.check(route.id)) {
      sessionJson(res, 429, { error: "rate limited" });
      return;
    }
    handleSessionRoute(route, req, res, store ?? sessionStore());
    return;
  }
  // REQ: coach_teacher - the legacy client-pick endpoint is gone: advice
  // is served per session at /api/sessions/:id/coach, and the client
  // never contributes prompt text.
  if (req.url === "/api/coach") {
    res.writeHead(410, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "use POST /api/sessions/:id/coach" }));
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

if (require.main === module) {
  createServer().listen(PORT, HOST, () => {
    console.log(`Listening on http://${HOST}:${PORT}`);
    console.log(`Client version ${computeVersion()}`);
  });
}

module.exports = { clientFiles, computeVersion, createServer, requestHandler, resolveFile };
