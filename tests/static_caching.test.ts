import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const server = createRequire(import.meta.url)("../server.js") as {
  requestHandler: (req: unknown, res: unknown) => void;
  resolveFile: (url: string) => string | null;
};

function get(url: string): Promise<{ status: number; headers: Record<string, string> }> {
  return new Promise((resolve) => {
    const res = { status: 0, headers: {} as Record<string, string> };
    server.requestHandler(
      { method: "GET", url },
      {
        writeHead(status: number, headers: Record<string, string>) {
          res.status = status;
          res.headers = headers;
        },
        end() {
          resolve(res);
        },
      },
    );
  });
}

// REQ: static_server_only
describe("static file caching", () => {
  it("serves client files uncached so style fixes show up", async () => {
    for (const url of ["/", "/index.html", "/styles.css", "/js/main.js"]) {
      const seen = await get(url);
      assert.equal(seen.status, 200, url);
      assert.equal(seen.headers["Cache-Control"], "no-store", url);
    }
  });
});
