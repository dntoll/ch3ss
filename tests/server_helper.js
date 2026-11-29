// Shared fake HTTP plumbing for server route tests: drives requestHandler
// directly since the sandbox blocks listening sockets.
const fs = require("node:fs");

function handle(req, store, body) {
  const { requestHandler } = require("../server.js");
  return new Promise((resolve) => {
    const listeners = {};
    const res = {
      status: null,
      headers: null,
      body: "",
      writeHead(status, headers) {
        res.status = status;
        res.headers = headers;
      },
      end(data) {
        res.body += data ?? "";
        resolve(res);
      },
    };
    requestHandler({ ...req, on: (ev, cb) => void (listeners[ev] = cb) }, res, store);
    if (body !== undefined) {
      listeners.data?.(Buffer.from(JSON.stringify(body)));
    }
    listeners.end?.();
  });
}

function tempDir() {
  const os = require("node:os");
  const path = require("node:path");
  return fs.mkdtempSync(path.join(os.tmpdir(), "chess-srv-"));
}

module.exports = { handle, tempDir };
