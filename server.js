const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

const PORT = 3000;
const HOST = "0.0.0.0";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
};

// REQ: static_server_only - pure static file server: no game logic lives
// here. Only these paths exist.
function resolveFile(url) {
  if (url === "/" || url === "/index.html") return "index.html";
  if (url === "/styles.css") return "styles.css";
  const match = /^\/js\/([A-Za-z0-9_.-]+\.js)$/.exec(url);
  if (match) return path.join("public", "js", match[1]);
  return null;
}

const server = http.createServer((req, res) => {
  if (req.method !== "GET") {
    res.writeHead(405, { "Content-Type": "text/plain" });
    res.end("Method not allowed\n");
    return;
  }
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
    res.writeHead(200, { "Content-Type": MIME[path.extname(filePath)] });
    res.end(data);
  });
});

if (require.main === module) {
  server.listen(PORT, HOST, () => {
    console.log(`Listening on http://${HOST}:${PORT}`);
  });
}

module.exports = { resolveFile };
